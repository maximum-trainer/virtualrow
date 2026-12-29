import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { lastCompleteWeek, TOP_ROUTES_LIMIT } from '../src/topRoutes';
import { migratedDb } from './helpers/sqliteD1';

const ORIGIN = 'https://maximum-trainer.github.io';
const DAY = 86_400_000;
// 2026-12-06 is a Sunday.
const SUN_DEC_6 = Date.UTC(2026, 11, 6);
const SUN_DEC_13 = Date.UTC(2026, 11, 13);

let env: Env;
let clock: number;
let handler: ReturnType<typeof createHandler>;
let seq = 0;

function get(path: string) {
  return handler.fetch(new Request(`https://api.test${path}`, { method: 'GET', headers: { Origin: ORIGIN } }), env);
}

async function row(over: Record<string, unknown>) {
  seq += 1;
  const body = {
    schemaVersion: 1,
    id: `sess-${String(seq).padStart(10, '0')}`,
    startedAt: SUN_DEC_6 + DAY,
    endedAt: SUN_DEC_6 + DAY + 60_000,
    elapsedMs: 60_000,
    routeId: 'rownative-142',
    routeName: 'Charles River',
    selectedDurationS: null,
    playerCount: 1,
    deviceKind: 'pm5-ble',
    deviceLabel: null,
    tier: null,
    deployEnv: 'production',
    anonUserId: `anon-${seq}`,
    outcome: 'completed',
    ...over,
  };
  const res = await handler.fetch(
    new Request('https://api.test/api/telemetry/session', {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': `203.0.113.${seq % 250}` },
      body: JSON.stringify(body),
    }),
    env,
  );
  expect(res.status).toBe(202);
}

interface TopRoutesBody {
  weekStart: string;
  weekEnd: string;
  routes: { routeId: string; routeName: string | null; riders: number; sessions: number }[];
}

beforeEach(() => {
  const db = migratedDb();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN };
  clock = SUN_DEC_13 + 3 * 3600_000; // Sunday 13 Dec, 03:00 UTC
  seq = 0;
  handler = createHandler({ fetchAthlete: vi.fn(async () => null), now: () => clock });
});

describe('lastCompleteWeek', () => {
  it('is the Sunday–Saturday week before the current one, in UTC', () => {
    expect(lastCompleteWeek(SUN_DEC_13 + 3 * 3600_000)).toEqual({ start: SUN_DEC_6, end: SUN_DEC_13 });
    expect(lastCompleteWeek(SUN_DEC_13 - 1)).toEqual({ start: SUN_DEC_6 - 7 * DAY, end: SUN_DEC_6 });
    expect(lastCompleteWeek(SUN_DEC_13 + 6 * DAY)).toEqual({ start: SUN_DEC_6, end: SUN_DEC_13 });
  });
});

describe('GET /api/routes/top', () => {
  it('ranks last week\'s routes by distinct riders, then sessions', async () => {
    for (let i = 0; i < 3; i++) await row({ routeId: 'rownative-142', routeName: 'Charles River' });
    for (let i = 0; i < 2; i++) await row({ routeId: 'rownative-61', routeName: 'Boston' });
    // One rider, five sessions: fewer riders than Boston, so it ranks third.
    for (let i = 0; i < 5; i++) await row({ routeId: 'rownative-180', routeName: 'Loch Ness', anonUserId: 'anon-solo' });

    const res = await get('/api/routes/top');
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const body = (await res.json()) as TopRoutesBody;
    expect(body.weekStart).toBe('2026-12-06');
    expect(body.weekEnd).toBe('2026-12-12');
    expect(body.routes).toEqual([
      { routeId: 'rownative-142', routeName: 'Charles River', riders: 3, sessions: 3 },
      { routeId: 'rownative-61', routeName: 'Boston', riders: 2, sessions: 2 },
      { routeId: 'rownative-180', routeName: 'Loch Ness', riders: 1, sessions: 5 },
    ]);
  });

  it('counts only sessions started inside the Sunday–Saturday window', async () => {
    await row({ routeId: 'before', startedAt: SUN_DEC_6 - 1, endedAt: SUN_DEC_6 });
    await row({ routeId: 'first-ms', startedAt: SUN_DEC_6, endedAt: SUN_DEC_6 + 1 });
    await row({ routeId: 'last-ms', startedAt: SUN_DEC_13 - 1, endedAt: SUN_DEC_13 });
    await row({ routeId: 'after', startedAt: SUN_DEC_13, endedAt: SUN_DEC_13 + 1 });

    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes.map((r) => r.routeId).sort()).toEqual(['first-ms', 'last-ms']);
  });

  it('leaves out signed-in demo rows, local builds and sessions with no route', async () => {
    await row({ routeId: 'demo-route', deviceKind: 'demo', account: 'signed-in' });
    await row({ routeId: 'local-route', deployEnv: 'local' });
    await row({ routeId: 'local-guest-demo', deviceKind: 'demo', account: 'guest', deployEnv: 'local' });
    await row({ routeId: null });
    await row({ routeId: 'real' });

    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes.map((r) => r.routeId)).toEqual(['real']);
  });

  it('counts guest rows, demo rows included (maintainer, 26 Dec 2026)', async () => {
    await row({ routeId: 'rownative-142', deviceKind: 'demo', account: 'guest' });
    await row({ routeId: 'rownative-142', deviceKind: 'demo', account: 'guest' });
    await row({ routeId: 'rownative-61', deviceKind: 'pm5-ble', account: 'guest' });
    await row({ routeId: 'rownative-61', deviceKind: 'ftms-ble', account: 'guest', outcome: 'abandoned' });
    await row({ routeId: 'rownative-180', deviceKind: 'pm5-ble', account: 'signed-in' });

    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes.map((r) => [r.routeId, r.sessions])).toEqual([
      ['rownative-142', 2],
      ['rownative-61', 2],
      ['rownative-180', 1],
    ]);
  });

  it('counts a demo row from before the guest flag (#1612) as a guest row', async () => {
    // Rows sent before 22 Dec 2026 carry no account; signed-out demo was their source.
    await row({ routeId: 'rownative-142', deviceKind: 'demo' });

    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes.map((r) => r.routeId)).toEqual(['rownative-142']);
  });

  it(`returns at most ${TOP_ROUTES_LIMIT} routes`, async () => {
    for (let i = 0; i < TOP_ROUTES_LIMIT + 3; i++) await row({ routeId: `r-${i}` });
    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes).toHaveLength(TOP_ROUTES_LIMIT);
  });

  it('reads an earlier week when asked for its Sunday', async () => {
    await row({ routeId: 'older', startedAt: SUN_DEC_6 - 3 * DAY, endedAt: SUN_DEC_6 - 3 * DAY + 1 });
    const body = (await (await get('/api/routes/top?weekStart=2026-11-29')).json()) as TopRoutesBody;
    expect(body.weekStart).toBe('2026-11-29');
    expect(body.routes.map((r) => r.routeId)).toEqual(['older']);
  });

  it('rejects a weekStart that is not a Sunday, or a week not yet over', async () => {
    expect((await get('/api/routes/top?weekStart=2026-12-07')).status).toBe(400);
    expect((await get('/api/routes/top?weekStart=nope')).status).toBe(400);
    expect((await get('/api/routes/top?weekStart=2026-12-13')).status).toBe(400);
  });

  it('returns an empty list for a week with no rows', async () => {
    const body = (await (await get('/api/routes/top')).json()) as TopRoutesBody;
    expect(body.routes).toEqual([]);
  });

  it('is GET only', async () => {
    const res = await handler.fetch(
      new Request('https://api.test/api/routes/top', { method: 'POST', headers: { Origin: ORIGIN } }),
      env,
    );
    expect(res.status).toBe(405);
  });
});
