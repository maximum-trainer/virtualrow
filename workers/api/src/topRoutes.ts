// #1194 FR4: the week's most-rowed routes, read from the #1086 session rows.
// A week runs Sunday 00:00 to the next Sunday 00:00 UTC. Only aggregate counts
// leave the Worker, so the endpoint is public, like /api/presence/counts.
// Local builds are left out. Guest rows count, demo rows included (maintainer,
// 26 Dec 2026): a signed-out visitor rowing the demo course is real use. A
// signed-in demo row still does not count. Rows from before the #1612 guest
// flag carry no account; a demo row then came from a signed-out visitor, so
// it counts as a guest row.

const DAY_MS = 86_400_000;
const WEEK_MS = 7 * DAY_MS;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const TOP_ROUTES_LIMIT = 20;

export interface Week {
  start: number;
  end: number;
}

export interface TopRoute {
  routeId: string;
  routeName: string | null;
  riders: number;
  sessions: number;
}

export function lastCompleteWeek(now: number): Week {
  const today = Math.floor(now / DAY_MS) * DAY_MS;
  const thisSunday = today - new Date(today).getUTCDay() * DAY_MS;
  return { start: thisSunday - WEEK_MS, end: thisSunday };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function requestedWeek(param: string | null, now: number): Week | string {
  const latest = lastCompleteWeek(now);
  if (param == null) return latest;
  if (!ISO_DAY.test(param)) return 'invalid weekStart';
  const start = Date.parse(`${param}T00:00:00Z`);
  if (!Number.isFinite(start) || new Date(start).getUTCDay() !== 0) return 'weekStart must be a Sunday';
  if (start > latest.start) return 'week not complete';
  return { start, end: start + WEEK_MS };
}

export async function getTopRoutes(db: D1Database, url: URL, now: number): Promise<Response> {
  const week = requestedWeek(url.searchParams.get('weekStart'), now);
  if (typeof week === 'string') return Response.json({ error: week }, { status: 400 });

  const { results } = await db
    .prepare(
      `SELECT route_id AS routeId,
              MAX(route_name) AS routeName,
              COUNT(DISTINCT COALESCE(anon_user_id, id)) AS riders,
              COUNT(*) AS sessions
       FROM game_sessions
       WHERE started_at >= ? AND started_at < ?
         AND route_id IS NOT NULL AND route_id <> ''
         AND (device_kind <> 'demo' OR COALESCE(account, 'guest') = 'guest')
         AND COALESCE(deploy_env, '') <> 'local'
       GROUP BY route_id
       ORDER BY riders DESC, sessions DESC, route_id ASC
       LIMIT ?`,
    )
    .bind(week.start, week.end, TOP_ROUTES_LIMIT)
    .all<TopRoute>();

  return Response.json({
    weekStart: isoDay(week.start),
    weekEnd: isoDay(week.end - DAY_MS),
    routes: results,
  });
}
