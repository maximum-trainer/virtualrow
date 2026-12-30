import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DatabaseSync } from 'node:sqlite';
import { createHandler, type Env } from '../src/worker';
import { runGameSessionsRetention, SESSION_RETENTION_DAYS } from '../src/gameTelemetry';
import { migratedDb } from './helpers/sqliteD1';

const ORIGIN = 'https://maximum-trainer.github.io';
const DAY = 86_400_000;

let env: Env;
let raw: DatabaseSync;
let clock: number;
let handler: ReturnType<typeof createHandler>;

function post(path: string, body: unknown, ip = '203.0.113.9') {
  return handler.fetch(
    new Request(`https://api.test${path}`, {
      method: 'POST',
      headers: { Origin: ORIGIN, 'Content-Type': 'application/json', 'CF-Connecting-IP': ip },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
    env,
  );
}

function get(path: string, headers: Record<string, string> = {}) {
  return handler.fetch(
    new Request(`https://api.test${path}`, { method: 'GET', headers: { Origin: ORIGIN, ...headers } }),
    env,
  );
}

const session = (over: Record<string, unknown> = {}) => ({
  schemaVersion: 1,
  id: 'sess-1234567890',
  startedAt: clock - 20 * 60 * 1000,
  endedAt: clock,
  elapsedMs: 20 * 60 * 1000,
  routeId: 'charles',
  routeName: 'Charles River',
  selectedDurationS: 1200,
  playerCount: 1,
  deviceKind: 'pm5-ble',
  deviceLabel: 'PM5 1234',
  tier: 'high',
  deployEnv: 'production',
  anonUserId: 'anon-abcd',
  outcome: 'completed',
  ...over,
});

const count = (table: string) =>
  (raw.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;

beforeEach(() => {
  const db = migratedDb();
  raw = db.raw;
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN, TELEMETRY_READ_KEY: 'read-key' };
  clock = 100 * DAY;
  handler = createHandler({ fetchAthlete: vi.fn(async () => null), now: () => clock });
});

describe('POST /api/telemetry/session (#1086)', () => {
  it('stores one row per session with no auth and no IP', async () => {
    const res = await post('/api/telemetry/session', session());
    expect(res.status).toBe(202);
    await expect(res.json()).resolves.toEqual({ accepted: true });
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);

    const row = raw.prepare('SELECT * FROM game_sessions').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      id: 'sess-1234567890',
      route_id: 'charles',
      route_name: 'Charles River',
      selected_duration_s: 1200,
      player_count: 1,
      device_kind: 'pm5-ble',
      device_label: 'PM5 1234',
      tier: 'high',
      deploy_env: 'production',
      anon_user_id: 'anon-abcd',
      outcome: 'completed',
    });
    expect(row.received_at).toBe(clock);

    const dump = JSON.stringify(raw.prepare('SELECT * FROM game_sessions').all());
    expect(dump).not.toContain('203.0.113.9');
  });

  it('is idempotent on the client id (replayed beacons are a no-op)', async () => {
    await post('/api/telemetry/session', session());
    clock += 1_000;
    const res = await post('/api/telemetry/session', session({ outcome: 'abandoned' }));
    expect(res.status).toBe(202);
    expect(count('game_sessions')).toBe(1);
    const stored = raw.prepare('SELECT outcome FROM game_sessions').get() as { outcome: string };
    expect(stored.outcome).toBe('completed');
  });

  it('accepts a PM5 over FTMS and a SmartRow as their own device kinds', async () => {
    for (const [id, deviceKind] of [['kind-pm5-ftms-1', 'pm5-ftms'], ['kind-smartrow-1', 'smartrow-ble']] as const) {
      const res = await post('/api/telemetry/session', session({ id, deviceKind }));
      expect(res.status).toBe(202);
    }
    const kinds = raw.prepare('SELECT device_kind FROM game_sessions ORDER BY device_kind').all() as { device_kind: string }[];
    expect(kinds.map((k) => k.device_kind)).toEqual(['pm5-ftms', 'smartrow-ble']);
  });

  it('rejects an unknown deviceKind', async () => {
    const res = await post('/api/telemetry/session', session({ deviceKind: 'rogue-device' }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'invalid deviceKind' });
    expect(count('game_sessions')).toBe(0);
  });

  it('rejects an unknown outcome', async () => {
    const res = await post('/api/telemetry/session', session({ outcome: 'crashed' }));
    expect(res.status).toBe(400);
    expect(count('game_sessions')).toBe(0);
  });

  it('rejects endedAt earlier than startedAt', async () => {
    const res = await post('/api/telemetry/session', session({ endedAt: clock - 60_000, startedAt: clock }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'endedAt < startedAt' });
  });

  it('rejects an oversized body with 413', async () => {
    const huge = 'x'.repeat(16 * 1024);
    const res = await post('/api/telemetry/session', session({ deviceLabel: huge }));
    expect(res.status).toBe(413);
  });

  it('accepts a payload with minimal optional fields', async () => {
    const res = await post(
      '/api/telemetry/session',
      session({
        routeId: null,
        routeName: null,
        selectedDurationS: null,
        deviceLabel: null,
        tier: null,
        deployEnv: null,
        anonUserId: null,
      }),
    );
    expect(res.status).toBe(202);
    const row = raw.prepare('SELECT route_id, tier, anon_user_id FROM game_sessions').get() as Record<string, unknown>;
    expect(row).toEqual({ route_id: null, tier: null, anon_user_id: null });
  });

  it('keeps the ultra tier', async () => {
    const res = await post('/api/telemetry/session', session({ tier: 'ultra' }));
    expect(res.status).toBe(202);
    const row = raw.prepare('SELECT tier FROM game_sessions').get() as Record<string, unknown>;
    expect(row).toEqual({ tier: 'ultra' });
  });

  // #1187 FR7 — what the row cost to draw, so real devices replace guesswork.
  it('stores the row\'s render scale, governor steps and frame times', async () => {
    const res = await post(
      '/api/telemetry/session',
      session({ tier: 'medium', renderScale: 0.85, governorSteps: 1, frameP50Ms: 16.75, frameP95Ms: 33.25, gpuP95Ms: 29.5 }),
    );
    expect(res.status).toBe(202);
    const row = raw
      .prepare('SELECT tier, render_scale, governor_steps, frame_p50_ms, frame_p95_ms, gpu_p95_ms FROM game_sessions')
      .get() as Record<string, unknown>;
    expect(row).toEqual({
      tier: 'medium',
      render_scale: 0.85,
      governor_steps: 1,
      frame_p50_ms: 16.75,
      frame_p95_ms: 33.25,
      gpu_p95_ms: 29.5,
    });
  });

  it('stores null frame metrics from a client that sends none', async () => {
    expect((await post('/api/telemetry/session', session())).status).toBe(202);
    const row = raw
      .prepare('SELECT render_scale, governor_steps, frame_p50_ms, frame_p95_ms, gpu_p95_ms FROM game_sessions')
      .get() as Record<string, unknown>;
    expect(row).toEqual({ render_scale: null, governor_steps: null, frame_p50_ms: null, frame_p95_ms: null, gpu_p95_ms: null });
  });

  it('rejects a render scale or frame time outside its range', async () => {
    expect((await post('/api/telemetry/session', session({ renderScale: 3 }))).status).toBe(400);
    expect((await post('/api/telemetry/session', session({ id: 'sess-2234567890', frameP95Ms: -1 }))).status).toBe(400);
    expect((await post('/api/telemetry/session', session({ id: 'sess-3234567890', governorSteps: 1.5 }))).status).toBe(400);
  });

  // #1612 FR1 — whether the rower was signed in, so guest usage can be told apart.
  it('stores whether the row was a guest\'s or a signed-in rower\'s', async () => {
    expect((await post('/api/telemetry/session', session({ account: 'guest' }))).status).toBe(202);
    expect((await post('/api/telemetry/session', session({ id: 'sess-2234567890', account: 'signed-in' }))).status).toBe(202);
    expect((await post('/api/telemetry/session', session({ id: 'sess-3234567890' }))).status).toBe(202);
    const rows = raw.prepare('SELECT id, account FROM game_sessions ORDER BY id').all();
    expect(rows).toEqual([
      { id: 'sess-1234567890', account: 'guest' },
      { id: 'sess-2234567890', account: 'signed-in' },
      { id: 'sess-3234567890', account: null },
    ]);
  });

  it('rejects an unknown account', async () => {
    const res = await post('/api/telemetry/session', session({ account: 'admin' }));
    expect(res.status).toBe(400);
    await expect(res.json()).resolves.toEqual({ error: 'invalid account' });
    expect(count('game_sessions')).toBe(0);
  });

  // #1612 FR2 — a row left mid-row ships "abandoned"; the same row finishing
  // later (page restored from the back/forward cache) upgrades it.
  it('upgrades an abandoned row when the same row later completes', async () => {
    await post('/api/telemetry/session', session({ outcome: 'abandoned', endedAt: clock - 60_000, elapsedMs: 19 * 60 * 1000 }));
    clock += 60_000;
    const res = await post('/api/telemetry/session', session({ endedAt: clock, elapsedMs: 21 * 60 * 1000 }));
    expect(res.status).toBe(202);
    expect(count('game_sessions')).toBe(1);
    const row = raw.prepare('SELECT outcome, elapsed_ms, ended_at FROM game_sessions').get();
    expect(row).toEqual({ outcome: 'completed', elapsed_ms: 21 * 60 * 1000, ended_at: clock });
  });

  it('rate-limits a flood from one IP', async () => {
    let last = 202;
    for (let i = 0; i < 70; i++) {
      const res = await post('/api/telemetry/session', session({ id: `sess-aaaaaaaa${i.toString().padStart(2, '0')}` }));
      last = res.status;
    }
    expect(last).toBe(429);
  });
});

describe('cron retention + aggregation (#1086)', () => {
  it('rolls row-level sessions into daily aggregates before purging the 90-day window', async () => {
    const old = clock - (SESSION_RETENTION_DAYS + 5) * DAY;
    const fresh = clock - DAY;
    raw
      .prepare(
        `INSERT INTO game_sessions (id, received_at, started_at, ended_at, elapsed_ms, route_id, route_name,
          selected_duration_s, player_count, device_kind, device_label, tier, deploy_env, anon_user_id, outcome)
        VALUES
          ('old-aaaaaaaa', ?, ?, ?, 600000, 'charles', 'Charles', 600, 1, 'pm5-ble', NULL, 'high', 'production', 'u-1', 'completed'),
          ('old-bbbbbbbb', ?, ?, ?, 300000, 'charles', 'Charles', 600, 1, 'pm5-ble', NULL, 'high', 'production', 'u-2', 'abandoned'),
          ('new-cccccccc', ?, ?, ?, 900000, 'thames',  'Thames',  900, 2, 'keyboard', NULL, 'low',  'dev',        'u-3', 'completed')`,
      )
      .run(old, old - 600000, old, old, old - 300000, old, fresh, fresh - 900000, fresh);

    await runGameSessionsRetention(env.DB, clock);

    expect(count('game_sessions')).toBe(1);
    const survived = raw.prepare('SELECT id FROM game_sessions').get() as { id: string };
    expect(survived.id).toBe('new-cccccccc');

    const rows = raw.prepare('SELECT * FROM game_sessions_daily ORDER BY day').all() as Record<string, unknown>[];
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const oldDay = rows.find((r) => r.route_id === 'charles');
    expect(oldDay).toMatchObject({
      sessions: 2,
      total_elapsed_ms: 900000,
      distinct_users: 2,
      completed: 1,
      abandoned: 1,
      disconnected: 0,
    });
  });
});

describe('guest usage in the daily aggregate (#1612 FR3)', () => {
  it('keeps guest sessions, guest time and guest riders per day', async () => {
    const fresh = clock - DAY;
    raw
      .prepare(
        `INSERT INTO game_sessions (id, received_at, started_at, ended_at, elapsed_ms, route_id, route_name,
          selected_duration_s, player_count, device_kind, device_label, tier, deploy_env, anon_user_id, outcome, account)
        VALUES
          ('g-aaaaaaaa', ?, 0, 0, 600000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-1', 'completed', 'guest'),
          ('g-bbbbbbbb', ?, 0, 0, 120000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-1', 'abandoned', 'guest'),
          ('s-cccccccc', ?, 0, 0, 900000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-2', 'completed', 'signed-in'),
          ('o-dddddddd', ?, 0, 0, 300000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-3', 'completed', NULL)`,
      )
      .run(fresh, fresh, fresh, fresh);

    await runGameSessionsRetention(env.DB, clock);

    const row = raw.prepare('SELECT * FROM game_sessions_daily').get() as Record<string, unknown>;
    expect(row).toMatchObject({
      sessions: 4,
      distinct_users: 3,
      guest_sessions: 2,
      guest_elapsed_ms: 720000,
      guest_users: 1,
    });
  });
});

describe('GET /api/telemetry/stats (#1086)', () => {
  it('requires the bearer token', async () => {
    const res = await get('/api/telemetry/stats');
    expect(res.status).toBe(401);
  });

  it('returns the aggregate rows when authorised', async () => {
    raw
      .prepare(
        `INSERT INTO game_sessions_daily (day, route_id, device_kind, tier, deploy_env,
          sessions, total_elapsed_ms, distinct_users, completed, abandoned, disconnected)
        VALUES (date('now'), 'charles', 'pm5-ble', 'high', 'production', 3, 1800000, 2, 2, 1, 0)`,
      )
      .run();
    const res = await get('/api/telemetry/stats?days=7', { Authorization: 'Bearer read-key' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { rows: Record<string, unknown>[] };
    expect(body.rows[0]).toMatchObject({ route_id: 'charles', sessions: 3, distinct_users: 2 });
  });

  it('summarises guest usage over the window (#1612 FR3)', async () => {
    const at = Date.now() - DAY;
    raw
      .prepare(
        `INSERT INTO game_sessions (id, received_at, started_at, ended_at, elapsed_ms, route_id, route_name,
          selected_duration_s, player_count, device_kind, device_label, tier, deploy_env, anon_user_id, outcome, account)
        VALUES
          ('g-aaaaaaaa', ?, 0, 0, 600000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-1', 'completed', 'guest'),
          ('g-bbbbbbbb', ?, 0, 0, 120000, 'thames', 'Thames', NULL, 1, 'ftms-ble', NULL, 'high', 'production', 'u-1', 'abandoned', 'guest'),
          ('g-cccccccc', ?, 0, 0, 300000, 'charles', 'Charles', NULL, 1, 'demo', NULL, 'high', 'production', 'u-4', 'completed', 'guest'),
          ('g-dddddddd', ?, 0, 0, 300000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'local', 'u-5', 'completed', 'guest'),
          ('s-eeeeeeee', ?, 0, 0, 900000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-2', 'completed', 'signed-in'),
          ('g-ffffffff', ?, 0, 0, 900000, 'charles', 'Charles', NULL, 1, 'pm5-ble', NULL, 'high', 'production', 'u-6', 'completed', 'guest')`,
      )
      .run(at, at, at, at, at, at - 40 * DAY);
    const res = await get('/api/telemetry/stats?days=30', { Authorization: 'Bearer read-key' });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { guest: Record<string, unknown> };
    // Local builds are left out, like the top-20; the 40-day-old row is outside the window.
    expect(body.guest).toEqual({
      sessions: 3,
      riders: 2,
      elapsedMs: 1_020_000,
      completed: 2,
      abandoned: 1,
      demo: 1,
      routes: 2,
    });
  });

  it('answers 503 when no read key is configured', async () => {
    env = { ...env, TELEMETRY_READ_KEY: undefined };
    handler = createHandler({ fetchAthlete: vi.fn(async () => null), now: () => clock });
    const res = await get('/api/telemetry/stats', { Authorization: 'Bearer read-key' });
    expect(res.status).toBe(503);
  });
});
