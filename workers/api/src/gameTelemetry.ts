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
//     deviceKind: 'pm5-ble' | 'pm5-usb' | 'ftms-ble' | 'keyboard' | 'demo' | 'unknown',
//     deviceLabel: string | null,
//     tier: 'basic' | 'low' | 'medium' | 'high' | 'extra-high' | null,
//     deployEnv: 'production' | 'dev' | 'local' | null,
//     anonUserId: string | null,
//     outcome: 'completed' | 'abandoned' | 'disconnected',
//   }

const DAY_MS = 86_400_000;

export const SESSION_RETENTION_DAYS = 90;
export const MAX_SESSION_BYTES = 8 * 1024;

const ID = /^[A-Za-z0-9-]{8,64}$/;
const DEVICE_KINDS = new Set([
  'pm5-ble',
  'pm5-usb',
  'ftms-ble',
  'keyboard',
  'demo',
  'unknown',
]);
const TIERS = new Set(['basic', 'low', 'medium', 'high', 'extra-high']);
const ENVS = new Set(['production', 'dev', 'local']);
const OUTCOMES = new Set(['completed', 'abandoned', 'disconnected']);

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
        device_kind, device_label, tier, deploy_env, anon_user_id, outcome
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`,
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
              completed, abandoned, disconnected
       FROM game_sessions_daily
       WHERE day >= date('now', ?)
       ORDER BY day DESC, sessions DESC`,
    )
    .bind(`-${days} days`)
    .all<StatsRow>();
  return Response.json({ days, rows: results });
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
         completed, abandoned, disconnected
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
         SUM(CASE WHEN outcome = 'disconnected' THEN 1 ELSE 0 END) AS disconnected
       FROM game_sessions
       GROUP BY day, COALESCE(route_id, ''), device_kind, COALESCE(tier, ''), COALESCE(deploy_env, '')
       ON CONFLICT(day, route_id, device_kind, tier, deploy_env) DO UPDATE SET
         sessions = excluded.sessions,
         total_elapsed_ms = excluded.total_elapsed_ms,
         distinct_users = excluded.distinct_users,
         completed = excluded.completed,
         abandoned = excluded.abandoned,
         disconnected = excluded.disconnected`,
    )
    .run();

  await db.prepare('DELETE FROM game_sessions WHERE received_at < ?').bind(cutoff).run();
}
