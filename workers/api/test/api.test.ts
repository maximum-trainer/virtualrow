import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import type { FetchAthlete } from '../src/auth';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';
import { COUNT_ROW_TTL_MS, resetCountPrune } from '../src/presence/counts';
import type { DatabaseSync } from 'node:sqlite';

const ORIGIN = 'https://maximum-trainer.github.io';
const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  'tok-a': { id: '111', name: 'Ada', email: 'ada@example.test' },
  'tok-b': { id: '222', name: 'Bo', email: 'bo@example.test' },
};

let env: Env;
let raw: DatabaseSync;
let fetchAthlete: Mock<FetchAthlete>;
let handler: ReturnType<typeof createHandler>;

function call(path: string, init: RequestInit & { token?: string; origin?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set('Origin', init.origin ?? ORIGIN);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

function put(path: string, token: string, body: unknown) {
  return call(path, {
    method: 'PUT',
    token,
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  const db = migratedDb();
  raw = db.raw;
  env = { DB: db.d1, ALLOWED_ORIGINS: `${ORIGIN},http://localhost:5173` };
  fetchAthlete = vi.fn(async (token: string) => TOKENS[token] ?? null);
  handler = createHandler({ fetchAthlete, now: () => 1_000 });
});

describe('CORS', () => {
  it('answers a preflight from an allowed origin', async () => {
    const res = await call('/api/profile/appearance', { method: 'OPTIONS' });
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    expect(res.headers.get('Access-Control-Allow-Headers')).toMatch(/Authorization/);
    expect(res.headers.get('Access-Control-Allow-Methods')).toMatch(/PUT/);
  });

  it('refuses a preflight from any other origin', async () => {
    const res = await call('/api/profile/appearance', { method: 'OPTIONS', origin: 'https://evil.test' });
    expect(res.status).toBe(403);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });

  it('adds CORS headers to real responses for allowed origins only', async () => {
    const ok = await call('/api/profile/appearance', { token: 'tok-a' });
    expect(ok.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const other = await call('/api/profile/appearance', { token: 'tok-a', origin: 'https://evil.test' });
    expect(other.headers.get('Access-Control-Allow-Origin')).toBeNull();
  });
});

describe('auth', () => {
  it('rejects a request with no bearer token', async () => {
    const res = await call('/api/profile/appearance');
    expect(res.status).toBe(401);
  });

  it('rejects a token intervals.icu does not recognise', async () => {
    const res = await call('/api/profile/appearance', { token: 'nope' });
    expect(res.status).toBe(401);
  });

  it('verifies a token once and caches the athlete', async () => {
    await call('/api/profile/appearance', { token: 'tok-a' });
    await call('/api/profile/colours', { token: 'tok-a' });
    expect(fetchAthlete).toHaveBeenCalledTimes(1);
  });

  it('creates the user row on first verified call', async () => {
    await call('/api/profile/appearance', { token: 'tok-a' });
    const row = raw.prepare('SELECT intervals_icu_id, display_name FROM users').get() as Record<string, string>;
    expect(row).toEqual({ intervals_icu_id: '111', display_name: 'Ada' });
  });
});

describe('profile fields', () => {
  it('returns null before anything is stored', async () => {
    const res = await call('/api/profile/appearance', { token: 'tok-a' });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ value: null, updatedAt: null });
  });

  it('stores and reads back a value', async () => {
    const value = { top: 'red', hair: 'short' };
    const saved = await put('/api/profile/appearance', 'tok-a', { value, updatedAt: 500 });
    expect(saved.status).toBe(200);
    const res = await call('/api/profile/appearance', { token: 'tok-a' });
    await expect(res.json()).resolves.toEqual({ value, updatedAt: 500 });
  });

  it('keeps appearance and colours independent', async () => {
    await put('/api/profile/appearance', 'tok-a', { value: { top: 'red' }, updatedAt: 1 });
    await put('/api/profile/colours', 'tok-a', { value: { hull: '#fff' }, updatedAt: 2 });
    const a = await (await call('/api/profile/appearance', { token: 'tok-a' })).json();
    const c = await (await call('/api/profile/colours', { token: 'tok-a' })).json();
    expect(a).toEqual({ value: { top: 'red' }, updatedAt: 1 });
    expect(c).toEqual({ value: { hull: '#fff' }, updatedAt: 2 });
  });

  // The Concept2 push setting (c2) and the heart-rate profile (heart_rate) never
  // reached D1: the route took letters only, so both 404'd and the setting lived
  // in one browser tab (dev, 2026-12-30).
  it.each(['c2', 'heart_rate', 'strava'])('stores and reads back the %s field', async (field) => {
    const value = { enabled: true };
    const saved = await put(`/api/profile/${field}`, 'tok-a', { value, updatedAt: 700 });
    expect(saved.status).toBe(200);
    const res = await call(`/api/profile/${field}`, { token: 'tok-a' });
    await expect(res.json()).resolves.toEqual({ value, updatedAt: 700 });
  });

  // #438 FR6 — public per-route presence counts.
  it('returns no rows, and the server clock, when no rooms have snapshots yet (#1423 FR3)', async () => {
    resetCountPrune();
    const before = Date.now();
    const res = await call('/api/presence/counts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { serverNowMs: number; rows: unknown[] };
    expect(body.rows).toEqual([]);
    expect(body.serverNowMs).toBeGreaterThanOrEqual(before);
  });

  it('returns rows written by the RouteRoom snapshot writer', async () => {
    resetCountPrune();
    const t = Date.now();
    raw.exec(`INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('r1', 3, ${t - 500})`);
    raw.exec(`INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('r2', 0, ${t - 400})`);
    const res = await call('/api/presence/counts');
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Array<{ routeId: string; count: number; updatedAtMs: number }> };
    expect(body.rows.map((r) => r.routeId).sort()).toEqual(['r1', 'r2']);
    expect(body.rows.find((r) => r.routeId === 'r1')).toEqual({ routeId: 'r1', count: 3, updatedAtMs: t - 500 });
  });

  it('deletes rows untouched for 24 h, at most once an hour (#1423 FR4)', async () => {
    resetCountPrune();
    const t = Date.now();
    raw.exec(`INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('old', 1, ${t - COUNT_ROW_TTL_MS - 1000})`);
    raw.exec(`INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('new', 2, ${t})`);
    const first = (await (await call('/api/presence/counts')).json()) as { rows: Array<{ routeId: string }> };
    expect(first.rows.map((r) => r.routeId)).toEqual(['new']);
    // Inside the hour, a newly stale row is left until the next prune.
    raw.exec(`INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES ('old2', 1, ${t - COUNT_ROW_TTL_MS - 1000})`);
    const second = (await (await call('/api/presence/counts')).json()) as { rows: Array<{ routeId: string }> };
    expect(second.rows.map((r) => r.routeId).sort()).toEqual(['new', 'old2']);
  });

  it('refuses non-GET on the counts endpoint', async () => {
    const res = await call('/api/presence/counts', { method: 'POST' });
    expect(res.status).toBe(405);
  });

  // #438 FR9 — the opt-in setting rides the same per-field path.
  it('round-trips the presence opt-in through /api/profile/presence', async () => {
    const saved = await put('/api/profile/presence', 'tok-a', { value: true, updatedAt: 1 });
    expect(saved.status).toBe(200);
    const body = await (await call('/api/profile/presence', { token: 'tok-a' })).json();
    expect(body).toEqual({ value: true, updatedAt: 1 });
    await put('/api/profile/presence', 'tok-a', { value: false, updatedAt: 2 });
    const body2 = await (await call('/api/profile/presence', { token: 'tok-a' })).json();
    expect(body2).toEqual({ value: false, updatedAt: 2 });
  });

  it('rejects an older write and returns the newer stored copy', async () => {
    await put('/api/profile/appearance', 'tok-a', { value: { top: 'new' }, updatedAt: 900 });
    const res = await put('/api/profile/appearance', 'tok-a', { value: { top: 'old' }, updatedAt: 100 });
    expect(res.status).toBe(409);
    await expect(res.json()).resolves.toEqual({ value: { top: 'new' }, updatedAt: 900 });
  });

  it('keeps athletes apart', async () => {
    await put('/api/profile/appearance', 'tok-a', { value: { top: 'red' }, updatedAt: 1 });
    const res = await call('/api/profile/appearance', { token: 'tok-b' });
    await expect(res.json()).resolves.toEqual({ value: null, updatedAt: null });
  });

  it('404s an unknown field', async () => {
    const res = await put('/api/profile/password', 'tok-a', { value: 1, updatedAt: 1 });
    expect(res.status).toBe(404);
  });

  it('400s a malformed body', async () => {
    expect((await put('/api/profile/appearance', 'tok-a', '{oops')).status).toBe(400);
    expect((await put('/api/profile/appearance', 'tok-a', { value: 1 })).status).toBe(400);
  });

  it('413s a body over 16 KB', async () => {
    const res = await put('/api/profile/appearance', 'tok-a', { value: 'x'.repeat(17_000), updatedAt: 1 });
    expect(res.status).toBe(413);
  });
});

// #1425 (RR-27) FR1 — GET /api/presence/roster/<routeId>: signed in only.
describe('GET /api/presence/roster/<routeId> (#1425)', () => {
  const withRoom = () => {
    const asked: string[] = [];
    const stub = { fetch: vi.fn(async (u: string) => { asked.push(u); return Response.json({ serverNowMs: 5, rowers: [] }); }) };
    env = {
      ...env,
      PRESENCE_ID_KEY: btoa('k'.repeat(32)),
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ROUTE_ROOM: { idFromName: (n: string) => n, get: () => stub } as any,
    };
    return asked;
  };

  it('refuses a rower who is not signed in', async () => {
    withRoom();
    const res = await call('/api/presence/roster/willowbrook');
    expect(res.status).toBe(401);
  });

  it("asks the route's room, leaving the asker out", async () => {
    const asked = withRoom();
    const res = await call('/api/presence/roster/willowbrook', { token: 'tok-a' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ serverNowMs: 5, rowers: [] });
    expect(asked).toHaveLength(1);
    expect(new URL(asked[0]!).pathname).toBe('/roster');
    expect(new URL(asked[0]!).searchParams.get('exclude')).toMatch(/.+/);
  });

  it('is off without presence configured, and refuses a bad route id', async () => {
    expect((await call('/api/presence/roster/willowbrook', { token: 'tok-a' })).status).toBe(503);
    withRoom();
    expect((await call('/api/presence/roster/Bad_Id', { token: 'tok-a' })).status).toBe(404);
  });
});
