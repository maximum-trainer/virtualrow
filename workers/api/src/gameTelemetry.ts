import { builtCourseSummary } from './builtCourses';
// #1086: session-level game telemetry. One row per rowing session, written
// on session end. Fire-and-forget beacon from the client, no auth, bounded
// by the same per-IP rate limiter as #421. The client IP is never stored.
//
// Payload shape (schemaVersion = 1):
//   {
//     schemaVersion: 1,
//     id: <uuid, client-generated, dedupe key>,
//     startedAt: <epoch ms>,
//     endedAt: <epoch ms>,
//     elapsedMs: <non-negative integer>,
//     routeId: string | null,
//     routeName: string | null,
//     selectedDurationS: integer | null,
//     playerCount: 1..64,
//     deviceKind: 'pm5-ble' | 'pm5-ftms' | 'pm5-usb' | 'ftms-ble' | 'smartrow-ble' | 'keyboard' | 'demo' | 'unknown',
//     deviceLabel: string | null,
//     tier: 'basic' | 'low' | 'medium' | 'high' | 'extra-high' | 'ultra' | null,
//     deployEnv: 'production' | 'dev' | 'local' | null,
//     anonUserId: string | null,
//     outcome: 'completed' | 'abandoned' | 'disconnected',
//     // #1187 FR7 — optional; older clients omit them.
//     renderScale?: number | null,     (0.25..1)
//     governorSteps?: integer | null,  (0..1000)
//     frameP50Ms?: number | null,      (0..10000)
//     frameP95Ms?: number | null,      (0..10000)
//     gpuP95Ms?: number | null,        (0..10000)
//     // #1612 — optional; older clients omit it.
//     account?: 'guest' | 'signed-in' | null,
//   }
//
// #1612 FR2: a row left mid-row arrives as `abandoned`. A later beacon for
// the same row (page restored from the back/forward cache, then finished or
// left again) replaces it. A replay over any other outcome is a no-op.

const DAY_MS = 86_400_000;

export const SESSION_RETENTION_DAYS = 90;
export const MAX_SESSION_BYTES = 8 * 1024;

const ID = /^[A-Za-z0-9-]{8,64}$/;
const DEVICE_KINDS = new Set([
  'pm5-ble',
  'pm5-ftms',
  'pm5-usb',
  'ftms-ble',
  'smartrow-ble',
  'keyboard',
  'demo',
  'unknown',
]);
const TIERS = new Set(['basic', 'low', 'medium', 'high', 'extra-high', 'ultra']);
const ENVS = new Set(['production', 'dev', 'local']);
const OUTCOMES = new Set(['completed', 'abandoned', 'disconnected']);
const ACCOUNTS = new Set(['guest', 'signed-in']);

export interface GameSessionIn {
  id: string;
  startedAt: number;
  endedAt: number;
  elapsedMs: number;
  routeId: string | null;
  routeName: string | null;
  selectedDurationS: number | null;
  playerCount: number;
  deviceKind: string;
  deviceLabel: string | null;
  tier: string | null;
  deployEnv: string | null;
  anonUserId: string | null;
  outcome: string;
  renderScale: number | null;
  governorSteps: number | null;
  frameP50Ms: number | null;
  frameP95Ms: number | null;
  gpuP95Ms: number | null;
  account: string | null;
}

const bad = (error: string) => Response.json({ error }, { status: 400 });

function shortString(value: unknown, max: number): string | null {
  return typeof value === 'string' ? value.slice(0, max) : null;
}

function nonNegInt(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const n = Math.trunc(value);
  if (n < 0 || n > max) return null;
  return n;
}

/** A finite number in [min, max]; `undefined` for a bad value, `null` for absent. */
function optionalNumber(value: unknown, min: number, max: number): number | null | undefined {
  if (value == null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) return undefined;
  return value;
}

function parse(body: Record<string, unknown>): GameSessionIn | string {
  if (body.schemaVersion !== 1) return 'unsupported schemaVersion';
  if (typeof body.id !== 'string' || !ID.test(body.id)) return 'invalid id';

  const startedAt = nonNegInt(body.startedAt, Number.MAX_SAFE_INTEGER);
  const endedAt = nonNegInt(body.endedAt, Number.MAX_SAFE_INTEGER);
  const elapsedMs = nonNegInt(body.elapsedMs, 48 * 3600 * 1000);
  if (startedAt == null || endedAt == null || elapsedMs == null) return 'invalid timestamps';
  if (endedAt < startedAt) return 'endedAt < startedAt';

  const playerCount = nonNegInt(body.playerCount, 64);
  if (playerCount == null || playerCount < 1) return 'invalid playerCount';

  if (typeof body.deviceKind !== 'string' || !DEVICE_KINDS.has(body.deviceKind)) {
    return 'invalid deviceKind';
  }
  if (typeof body.outcome !== 'string' || !OUTCOMES.has(body.outcome)) {
    return 'invalid outcome';
  }

  const tier = body.tier == null ? null : typeof body.tier === 'string' && TIERS.has(body.tier) ? body.tier : null;
  if (body.tier != null && tier == null) return 'invalid tier';
  const deployEnv =
    body.deployEnv == null ? null : typeof body.deployEnv === 'string' && ENVS.has(body.deployEnv) ? body.deployEnv : null;
  if (body.deployEnv != null && deployEnv == null) return 'invalid deployEnv';

  const selectedDurationS = body.selectedDurationS == null ? null : nonNegInt(body.selectedDurationS, 48 * 3600);
  if (body.selectedDurationS != null && selectedDurationS == null) return 'invalid selectedDurationS';

  const renderScale = optionalNumber(body.renderScale, 0.25, 1);
  if (renderScale === undefined) return 'invalid renderScale';
  const governorSteps = optionalNumber(body.governorSteps, 0, 1000);
  if (governorSteps === undefined || (governorSteps !== null && !Number.isInteger(governorSteps))) {
    return 'invalid governorSteps';
  }
  const frameP50Ms = optionalNumber(body.frameP50Ms, 0, 10_000);
  const frameP95Ms = optionalNumber(body.frameP95Ms, 0, 10_000);
  const gpuP95Ms = optionalNumber(body.gpuP95Ms, 0, 10_000);
  if (frameP50Ms === undefined || frameP95Ms === undefined || gpuP95Ms === undefined) return 'invalid frame time';

  const account = body.account == null ? null : typeof body.account === 'string' && ACCOUNTS.has(body.account) ? body.account : null;
  if (body.account != null && account == null) return 'invalid account';

  return {
    id: body.id,
    startedAt,
    endedAt,
    elapsedMs,
    routeId: shortString(body.routeId, 64),
    routeName: shortString(body.routeName, 128),
    selectedDurationS,
    playerCount,
    deviceKind: body.deviceKind,
    deviceLabel: shortString(body.deviceLabel, 64),
    tier,
    deployEnv,
    anonUserId: shortString(body.anonUserId, 64),
    outcome: body.outcome,
    renderScale,
    governorSteps,
    frameP50Ms,
    frameP95Ms,
    gpuP95Ms,
    account,
  };
}

export async function ingestGameSession(db: D1Database, request: Request, now: number): Promise<Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_SESSION_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return bad('invalid-json');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return bad('invalid-json');

  const parsed = parse(body as Record<string, unknown>);
  if (typeof parsed === 'string') return bad(parsed);

  await db
    .prepare(
      `INSERT INTO game_sessions (
        id, received_at, started_at, ended_at, elapsed_ms,
        route_id, route_name, selected_duration_s, player_count,
        device_kind, device_label, tier, deploy_env, anon_user_id, outcome,
        render_scale, governor_steps, frame_p50_ms, frame_p95_ms, gpu_p95_ms, account
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        received_at = excluded.received_at,
        ended_at = excluded.ended_at,
        elapsed_ms = excluded.elapsed_ms,
        tier = excluded.tier,
        outcome = excluded.outcome,
        render_scale = excluded.render_scale,
        governor_steps = excluded.governor_steps,
        frame_p50_ms = excluded.frame_p50_ms,
        frame_p95_ms = excluded.frame_p95_ms,
        gpu_p95_ms = excluded.gpu_p95_ms
      WHERE game_sessions.outcome = 'abandoned'`,
    )
    .bind(
      parsed.id,
      now,
      parsed.startedAt,
      parsed.endedAt,
      parsed.elapsedMs,
      parsed.routeId,
      parsed.routeName,
      parsed.selectedDurationS,
      parsed.playerCount,
      parsed.deviceKind,
      parsed.deviceLabel,
      parsed.tier,
      parsed.deployEnv,
      parsed.anonUserId,
      parsed.outcome,
      parsed.renderScale,
      parsed.governorSteps,
      parsed.frameP50Ms,
      parsed.frameP95Ms,
      parsed.gpuP95Ms,
      parsed.account,
    )
    .run();

  return Response.json({ accepted: true }, { status: 202 });
}

export interface StatsRow {
  day: string;
  route_id: string;
  device_kind: string;
  tier: string;
  deploy_env: string;
  sessions: number;
  total_elapsed_ms: number;
  distinct_users: number;
  completed: number;
  abandoned: number;
  disconnected: number;
  guest_sessions: number;
  guest_elapsed_ms: number;
  guest_users: number;
}

/** #1612 FR3 — guest (not signed-in) rows over the stats window. */
export interface GuestSummary {
  sessions: number;
  riders: number;
  elapsedMs: number;
  completed: number;
  abandoned: number;
  demo: number;
  routes: number;
}

export async function getStats(db: D1Database, request: Request, env: { TELEMETRY_READ_KEY?: string }): Promise<Response> {
  if (!env.TELEMETRY_READ_KEY) return Response.json({ error: 'stats-disabled' }, { status: 503 });
  const header = request.headers.get('Authorization') ?? '';
  const token = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : new URL(request.url).searchParams.get('token');
  if (!token || token !== env.TELEMETRY_READ_KEY) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const days = Math.min(Math.max(Number(new URL(request.url).searchParams.get('days') ?? '30') | 0, 1), 365);
  const { results } = await db
    .prepare(
      `SELECT day, route_id, device_kind, tier, deploy_env,
              sessions, total_elapsed_ms, distinct_users,
              completed, abandoned, disconnected,
              guest_sessions, guest_elapsed_ms, guest_users
       FROM game_sessions_daily
       WHERE day >= date('now', ?)
       ORDER BY day DESC, sessions DESC`,
    )
    .bind(`-${days} days`)
    .all<StatsRow>();
  // #1612 FR3 — read from the row-level table, so riders are distinct across
  // the whole window (the daily table can only sum per-day riders). Row
  // level data is kept 90 days, so a longer window counts those 90 days.
  // Local builds are left out, like the weekly top 20.
  const guest = await db
    .prepare(
      `SELECT COUNT(*) AS sessions,
              COUNT(DISTINCT COALESCE(anon_user_id, id)) AS riders,
              COALESCE(SUM(elapsed_ms), 0) AS elapsedMs,
              COALESCE(SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END), 0) AS completed,
              COALESCE(SUM(CASE WHEN outcome = 'abandoned' THEN 1 ELSE 0 END), 0) AS abandoned,
              COALESCE(SUM(CASE WHEN device_kind = 'demo' THEN 1 ELSE 0 END), 0) AS demo,
              COUNT(DISTINCT route_id) AS routes
       FROM game_sessions
       WHERE account = 'guest'
         AND received_at >= ?
         AND COALESCE(deploy_env, '') <> 'local'`,
    )
    .bind(Date.now() - days * DAY_MS)
    .first<GuestSummary>();
  // #1713 FR11 — built courses: imports, the bake queue and bundle use, counts only (D6-a).
  const builtCourses = await builtCourseSummary(db, Date.now() - days * DAY_MS);
  return Response.json({ days, rows: results, guest, builtCourses });
}

/**
 * Daily retention + aggregation (cron). Order matters: aggregate rows that
 * are about to be purged into the indefinite daily table first, then delete
 * the 90-day-old row-level rows.
 */
export async function runGameSessionsRetention(db: D1Database, now: number): Promise<void> {
  const cutoff = now - SESSION_RETENTION_DAYS * DAY_MS;

  // Roll any row-level session whose UTC day is not yet in game_sessions_daily
  // into the aggregate table. Running this every night catches new sessions;
  // ON CONFLICT replaces the day's row with the current totals, so a late
  // arrival for an older day still folds in correctly.
  await db
    .prepare(
      `INSERT INTO game_sessions_daily (
         day, route_id, device_kind, tier, deploy_env,
         sessions, total_elapsed_ms, distinct_users,
         completed, abandoned, disconnected,
         guest_sessions, guest_elapsed_ms, guest_users
       )
       SELECT
         date(received_at / 1000, 'unixepoch') AS day,
         COALESCE(route_id, '') AS route_id,
         device_kind,
         COALESCE(tier, '') AS tier,
         COALESCE(deploy_env, '') AS deploy_env,
         COUNT(*) AS sessions,
         SUM(elapsed_ms) AS total_elapsed_ms,
         COUNT(DISTINCT COALESCE(anon_user_id, id)) AS distinct_users,
         SUM(CASE WHEN outcome = 'completed' THEN 1 ELSE 0 END) AS completed,
         SUM(CASE WHEN outcome = 'abandoned' THEN 1 ELSE 0 END) AS abandoned,
         SUM(CASE WHEN outcome = 'disconnected' THEN 1 ELSE 0 END) AS disconnected,
         SUM(CASE WHEN account = 'guest' THEN 1 ELSE 0 END) AS guest_sessions,
         SUM(CASE WHEN account = 'guest' THEN elapsed_ms ELSE 0 END) AS guest_elapsed_ms,
         COUNT(DISTINCT CASE WHEN account = 'guest' THEN COALESCE(anon_user_id, id) END) AS guest_users
       FROM game_sessions
       GROUP BY day, COALESCE(route_id, ''), device_kind, COALESCE(tier, ''), COALESCE(deploy_env, '')
       ON CONFLICT(day, route_id, device_kind, tier, deploy_env) DO UPDATE SET
         sessions = excluded.sessions,
         total_elapsed_ms = excluded.total_elapsed_ms,
         distinct_users = excluded.distinct_users,
         completed = excluded.completed,
         abandoned = excluded.abandoned,
         disconnected = excluded.disconnected,
         guest_sessions = excluded.guest_sessions,
         guest_elapsed_ms = excluded.guest_elapsed_ms,
         guest_users = excluded.guest_users`,
    )
    .run();

  await db.prepare('DELETE FROM game_sessions WHERE received_at < ?').bind(cutoff).run();
}
