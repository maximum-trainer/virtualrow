// Pins the Worker's dispatch table: which status (and Allow header) each path
// and method gets before any handler body runs, and how the two WebSocket
// upgrades forward to their Durable Objects. Written before the router was
// split into one function per area, so the split can be shown to change no
// behaviour.
import { describe, it, expect, beforeEach, vi } from 'vitest';

vi.mock('../src/race/raceRoom', async (importOriginal) => {
  const real = await importOriginal<typeof import('../src/race/raceRoom')>();
  return {
    ...real,
    // WebSocketPair and status 101 exist only on the Workers runtime.
    refuseSocket: (code: number, reason: string, protocol: string | null) =>
      Response.json({ refused: code, reason, protocol }),
  };
});

import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

const ORIGIN = 'https://maximum-trainer.github.io';
const RACE = '00000000-0000-4000-8000-000000000001';
const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  'tok-a': { id: '111', name: 'Ada', email: 'ada@example.test' },
};

let env: Env;
let handler: ReturnType<typeof createHandler>;

function call(path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set('Origin', ORIGIN);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

type Asked = { url: string; headers: Headers };
function roomStub(asked: Asked[]) {
  const stub = {
    fetch: vi.fn(async (url: string, init?: RequestInit) => {
      asked.push({ url, headers: new Headers(init?.headers) });
      return Response.json({ forwarded: true });
    }),
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return { idFromName: (n: string) => n, get: () => stub } as any;
}

beforeEach(() => {
  const db = migratedDb();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN };
  handler = createHandler({
    fetchAthlete: vi.fn(async (token: string) => TOKENS[token] ?? null),
    now: () => 1_000,
    fetchLandscapeIndex: async () => [],
  });
});

describe('method not allowed', () => {
  const cases: Array<[string, string, string | null]> = [
    ['/api/presence/counts', 'POST', 'GET, OPTIONS'],
    ['/api/presence/roster/charles', 'POST', 'GET, OPTIONS'],
    [`/api/races/${RACE}/entries`, 'GET', null],
    ['/api/races', 'PUT', null],
    ['/api/events/mine', 'POST', null],
    ['/api/events', 'PUT', null],
    ['/api/rankings/entries', 'GET', null],
    ['/api/rankings/me', 'POST', null],
    ['/api/route-of-the-week', 'POST', null],
    ['/api/route-of-the-week/weeks', 'POST', null],
    ['/api/route-of-the-week/2026-12-27/entries', 'GET', null],
    ['/media/0123456789abcdef0123456789abcdef.jpg', 'POST', 'GET'],
    ['/api/media/sessions/abc', 'GET', 'PUT, OPTIONS'],
    ['/api/telemetry', 'GET', 'POST, OPTIONS'],
    ['/api/problem-reports', 'GET', 'POST, OPTIONS'],
    ['/api/telemetry/session', 'GET', 'POST, OPTIONS'],
    ['/api/routes/top', 'POST', 'GET, OPTIONS'],
    ['/api/telemetry/stats', 'POST', 'GET, OPTIONS'],
    ['/api/profile/appearance', 'POST', 'GET, PUT, OPTIONS'],
  ];
  it.each(cases)('%s %s → 405', async (path, method, allow) => {
    const res = await call(path, { method, token: 'tok-a' });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe(allow);
  });

  it('tokens: 503 without a key, then 404 for an unknown provider, then 405', async () => {
    expect((await call('/api/tokens/c2', { method: 'POST', token: 'tok-a' })).status).toBe(503);
    env = { ...env, TOKEN_ENCRYPTION_KEY: btoa('k'.repeat(32)) };
    expect((await call('/api/tokens/nope', { method: 'POST', token: 'tok-a' })).status).toBe(404);
    const res = await call('/api/tokens/c2', { method: 'POST', token: 'tok-a' });
    expect(res.status).toBe(405);
    expect(res.headers.get('Allow')).toBe('GET, PUT, DELETE, OPTIONS');
  });
});

describe('sign-in required', () => {
  const cases: Array<[string, string]> = [
    ['/api/races/mine', 'GET'],
    ['/api/races', 'GET'],
    ['/api/events', 'GET'],
    ['/api/rankings/me', 'GET'],
    ['/api/route-of-the-week/2026-12-27/entries', 'POST'],
    ['/api/media/sessions/abc', 'PUT'],
    ['/api/profile/appearance', 'GET'],
  ];
  it.each(cases)('%s %s → 401 without a bearer', async (path, method) => {
    expect((await call(path, { method })).status).toBe(401);
  });

  it('tokens → 401 without a bearer once configured', async () => {
    env = { ...env, TOKEN_ENCRYPTION_KEY: btoa('k'.repeat(32)) };
    expect((await call('/api/tokens/c2')).status).toBe(401);
  });

  it('profile: 401 comes before the unknown-field 404', async () => {
    expect((await call('/api/profile/nope')).status).toBe(401);
    expect((await call('/api/profile/nope', { token: 'tok-a' })).status).toBe(404);
  });

  it('unknown paths → 404', async () => {
    expect((await call('/api/nothing', { token: 'tok-a' })).status).toBe(404);
    expect((await call('/api/route-of-the-week/weeks/leaderboard')).status).toBe(404);
  });
});

describe('ingest rate limit', () => {
  it.each(['/api/telemetry', '/api/telemetry/session'])('%s answers 429 with Retry-After once over the limit', async (path) => {
    let last: Response | undefined;
    for (let i = 0; i < 200; i++) {
      last = await call(path, { method: 'POST', headers: { 'CF-Connecting-IP': '10.0.0.9' }, body: '{}' });
      if (last.status === 429) break;
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get('Retry-After')).toBe('60');
    expect(await last?.json()).toEqual({ error: 'rate-limited' });
  });
});

describe('presence WebSocket upgrade', () => {
  const ws = (path: string, protocol?: string) =>
    call(path, {
      headers: { Upgrade: 'websocket', ...(protocol ? { 'Sec-WebSocket-Protocol': protocol } : {}) },
    });

  it('426 without an Upgrade header', async () => {
    const res = await call('/api/presence/ws/charles');
    expect(res.status).toBe(426);
    expect(res.headers.get('Upgrade')).toBe('websocket');
  });

  it('503 when presence is off, 404 for a bad route id, 401 without a bearer', async () => {
    expect((await ws('/api/presence/ws/charles', 'bearer.tok-a')).status).toBe(503);
    // d1.yml's unsigned healthcheck relies on the 503 coming before any sign-in.
    expect((await ws('/api/presence/ws/charles')).status).toBe(503);
    env = { ...env, PRESENCE_ID_KEY: btoa('k'.repeat(32)), ROUTE_ROOM: roomStub([]) };
    expect((await ws('/api/presence/ws/Bad_Id', 'bearer.tok-a')).status).toBe(404);
    expect((await ws('/api/presence/ws/charles')).status).toBe(401);
    expect((await ws('/api/presence/ws/charles', 'bearer.nope')).status).toBe(401);
  });

  it('forwards to the route room with a hashed player id and echoes the bearer subprotocol', async () => {
    const asked: Asked[] = [];
    env = { ...env, PRESENCE_ID_KEY: btoa('k'.repeat(32)), ROUTE_ROOM: roomStub(asked) };
    const res = await ws('/api/presence/ws/charles', 'chat, bearer.tok-a');
    expect(res.status).toBe(200);
    expect(asked).toHaveLength(1);
    const url = new URL(asked[0]!.url);
    expect(url.pathname).toBe('/connect');
    expect(url.searchParams.get('routeId')).toBe('charles');
    expect(url.searchParams.get('playerId')).toMatch(/.+/);
    expect(url.searchParams.get('playerId')).not.toBe('111');
    expect(asked[0]!.headers.get('Upgrade')).toBe('websocket');
    expect(asked[0]!.headers.get('Sec-WebSocket-Protocol')).toBe('bearer.tok-a');
  });
});

describe('race WebSocket upgrade', () => {
  const ws = (path: string, protocol?: string) =>
    call(path, {
      headers: { Upgrade: 'websocket', ...(protocol ? { 'Sec-WebSocket-Protocol': protocol } : {}) },
    });

  it('426 without an Upgrade header', async () => {
    expect((await call(`/api/races/${RACE}/ws`)).status).toBe(426);
  });

  it('503 without the race room', async () => {
    const res = await ws(`/api/races/${RACE}/ws`, 'bearer.tok-a');
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'races-disabled' });
  });

  it('refuses an unsigned socket with close code 4401, echoing the subprotocol', async () => {
    env = { ...env, RACE_ROOM: roomStub([]) };
    const res = await ws(`/api/races/${RACE}/ws`, 'bearer.nope');
    expect(await res.json()).toEqual({ refused: 4401, reason: 'unauthorized', protocol: 'bearer.nope' });
    const bare = await ws(`/api/races/${RACE}/ws`);
    expect(await bare.json()).toEqual({ refused: 4401, reason: 'unauthorized', protocol: null });
  });

  it('forwards to the race room with the user id and echoes the bearer subprotocol', async () => {
    const asked: Asked[] = [];
    env = { ...env, RACE_ROOM: roomStub(asked) };
    const res = await ws(`/api/races/${RACE}/ws`, 'bearer.tok-a');
    expect(res.status).toBe(200);
    const url = new URL(asked[0]!.url);
    expect(url.pathname).toBe('/connect');
    expect(url.searchParams.get('raceId')).toBe(RACE);
    expect(url.searchParams.get('userId')).toMatch(/.+/);
    expect(asked[0]!.headers.get('Sec-WebSocket-Protocol')).toBe('bearer.tok-a');
  });
});
