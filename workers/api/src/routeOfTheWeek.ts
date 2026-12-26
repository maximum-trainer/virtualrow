// #1654 — route of the week: one catalogue course per week (Sunday 00:00 UTC
// to the next Sunday 00:00 UTC) with its own leaderboard.
//
// The pick is made lazily, the first time anyone asks once the week is
// revealed (Thursday 00:00 UTC before it, D2-a), and stored in D1 so it never
// changes. The pool is the catalogue courses whose published landscape
// bundle is complete (D1-a), read from the bundle index on GitHub Pages; if
// that index is unreachable the catalogue rules alone decide, and the row
// says so (`pool_source`).
//
// Entries need a sign-in (D4-a). The Worker recomputes the finish time over
// the full course from the uploaded 1 Hz stream (D6-a), the same way #1337
// rankings hold a claim to its stream, and keeps each athlete's best (D7-a).
import catalogueJson from '../../../public/assets/rownative/rownative-index.json';
import {
  MIN_SPLIT_SECONDS,
  REPEAT_WINDOW,
  WEEK_MS,
  eligibleCourseIds,
  finishSeconds,
  isRevealed,
  pickCourse,
  weekStartOf,
  type BundleLayers,
  type CatalogueCourse,
} from '../../../src/lib/domain/routeOfTheWeek';
import { checkStream } from './rankings';

/** Where the #1181 landscape bundle index is published (both deploys share it). */
export const DEFAULT_LANDSCAPE_INDEX_URL = 'https://maximum-trainer.github.io/virtualrow/landscape/v1/index.json';
/** A row that started before Sunday 00:00 may be posted up to this long after (FR7). */
export const LATE_POST_GRACE_MS = 6 * 3600_000;
/** A posted time may differ from the stream's own finish by this much. */
const SECONDS_TOLERANCE = 1;
const LEADERBOARD_LIMIT = 100;
const ARCHIVE_LIMIT = 52;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export const ROTW_ROUTE = /^\/api\/route-of-the-week(?:\/(weeks|\d{4}-\d{2}-\d{2}))?(\/leaderboard|\/entries)?$/;

export type FetchIndex = () => Promise<unknown>;

const catalogue: CatalogueCourse[] = (catalogueJson as unknown[]).flatMap((row) => {
  const r = row as Partial<CatalogueCourse>;
  return typeof r.id === 'string' && typeof r.name === 'string' && typeof r.distanceMeters === 'number' && typeof r.status === 'string'
    ? [{ id: r.id, name: r.name, distanceMeters: r.distanceMeters, status: r.status }]
    : [];
});
const courseById = new Map(catalogue.map((c) => [c.id, c]));

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** The bundle index's `courses` map, as `src/lib/adapters/landscapeBundleIndex.ts` reads it. */
export function readIndex(raw: unknown): ReadonlyMap<string, BundleLayers> | null {
  if (!raw || typeof raw !== 'object') return null;
  const courses = (raw as { courses?: unknown }).courses;
  if (!courses || typeof courses !== 'object' || Array.isArray(courses)) return null;
  const out = new Map<string, BundleLayers>();
  for (const [id, row] of Object.entries(courses as Record<string, unknown>)) {
    if (!row || typeof row !== 'object') continue;
    const r = row as Record<string, unknown>;
    out.set(id, { waterway: r['waterway'] === true, landscape: r['landscape'] === true, elevation: r['elevation'] === true });
  }
  return out;
}

export const fetchIndexFrom =
  (url: string): FetchIndex =>
  async () => {
    const res = await fetch(url, { headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
  };

interface WeekRow {
  week_start: number;
  route_id: string;
  route_name: string;
  distance_m: number;
  pool_source: 'bundle-index' | 'catalogue';
}

const readWeek = (db: D1Database, weekStart: number) =>
  db
    .prepare('SELECT week_start, route_id, route_name, distance_m, pool_source FROM route_of_the_week WHERE week_start = ?')
    .bind(weekStart)
    .first<WeekRow>();

/** The stored pick for a week, making it now if nobody has asked yet. Null only for an empty pool. */
export async function ensureWeek(db: D1Database, weekStart: number, now: number, fetchIndex: FetchIndex): Promise<WeekRow | null> {
  const stored = await readWeek(db, weekStart);
  if (stored) return stored;
  const { results } = await db
    .prepare('SELECT route_id FROM route_of_the_week WHERE week_start < ? ORDER BY week_start DESC LIMIT ?')
    .bind(weekStart, REPEAT_WINDOW)
    .all<{ route_id: string }>();
  const recent = results.map((r) => r.route_id).reverse();
  let index: ReadonlyMap<string, BundleLayers> | null = null;
  try {
    index = readIndex(await fetchIndex());
  } catch {
    index = null;
  }
  const fromIndex = index ? eligibleCourseIds(catalogue, index) : [];
  const source: WeekRow['pool_source'] = fromIndex.length > 0 ? 'bundle-index' : 'catalogue';
  const pool = fromIndex.length > 0 ? fromIndex : eligibleCourseIds(catalogue, null);
  const routeId = pickCourse(weekStart, pool, recent);
  const course = routeId ? courseById.get(routeId) : undefined;
  if (!course) return null;
  // Two first requests at once: the first insert wins and both read it back.
  await db
    .prepare(
      `INSERT OR IGNORE INTO route_of_the_week (week_start, route_id, route_name, distance_m, pool_source, picked_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .bind(weekStart, course.id, course.name, Math.round(course.distanceMeters), source, now)
    .run();
  return readWeek(db, weekStart);
}

interface BoardRow {
  user_id: string;
  display_name: string;
  seconds: number;
  avg_split_s: number;
  avg_rate: number | null;
  avg_watts: number | null;
  stroke_count: number;
  machine: string;
  drag_factor: number | null;
  tier: string | null;
  country: string | null;
  started_at: number;
}

const weekJson = (w: WeekRow) => ({
  weekStart: isoDay(w.week_start),
  weekStartMs: w.week_start,
  endsAtMs: w.week_start + WEEK_MS,
  routeId: w.route_id,
  routeName: w.route_name,
  distanceMeters: w.distance_m,
});

const entryJson = (r: BoardRow, rank: number) => ({
  rank,
  displayName: r.display_name,
  seconds: r.seconds,
  avgSplitSeconds: r.avg_split_s,
  avgRate: r.avg_rate,
  avgWatts: r.avg_watts,
  strokeCount: r.stroke_count,
  machine: r.machine,
  dragFactor: r.drag_factor,
  tier: r.tier,
  country: r.country,
  rowedAt: r.started_at,
});

async function board(db: D1Database, weekStart: number): Promise<BoardRow[]> {
  const { results } = await db
    .prepare(
      `SELECT user_id, display_name, seconds, avg_split_s, avg_rate, avg_watts, stroke_count, machine, drag_factor, tier, country, started_at
       FROM route_of_the_week_entries WHERE week_start = ? ORDER BY seconds ASC, started_at ASC`,
    )
    .bind(weekStart)
    .all<BoardRow>();
  return results;
}

/** FR8: this week (with its leader and size), and next week once it is revealed. */
export async function getCurrent(db: D1Database, now: number, fetchIndex: FetchIndex): Promise<Response> {
  const start = weekStartOf(now);
  const current = await ensureWeek(db, start, now, fetchIndex);
  if (!current) return Response.json({ error: 'no-eligible-course' }, { status: 503 });
  const nextStart = start + WEEK_MS;
  const next = isRevealed(nextStart, now) ? await ensureWeek(db, nextStart, now, fetchIndex) : null;
  const rows = await board(db, start);
  const leader = rows[0];
  return Response.json({
    nowMs: now,
    current: { ...weekJson(current), entries: rows.length, leader: leader ? entryJson(leader, 1) : null },
    next: next ? weekJson(next) : null,
  });
}

/** D9-a: every finished week, newest first, with its winner. */
export async function getArchive(db: D1Database, now: number): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT w.week_start, w.route_id, w.route_name, w.distance_m, w.pool_source,
              (SELECT COUNT(*) FROM route_of_the_week_entries e WHERE e.week_start = w.week_start) AS entries,
              (SELECT display_name FROM route_of_the_week_entries e WHERE e.week_start = w.week_start ORDER BY seconds ASC, started_at ASC LIMIT 1) AS winner_name,
              (SELECT seconds FROM route_of_the_week_entries e WHERE e.week_start = w.week_start ORDER BY seconds ASC, started_at ASC LIMIT 1) AS winner_seconds
       FROM route_of_the_week w WHERE w.week_start < ? ORDER BY w.week_start DESC LIMIT ?`,
    )
    .bind(weekStartOf(now), ARCHIVE_LIMIT)
    .all<WeekRow & { entries: number; winner_name: string | null; winner_seconds: number | null }>();
  return Response.json({
    weeks: results.map((w) => ({
      ...weekJson(w),
      entries: w.entries,
      winner: w.winner_name === null ? null : { displayName: w.winner_name, seconds: w.winner_seconds },
    })),
  });
}

const parseWeek = (param: string): number | null => {
  if (!ISO_DAY.test(param)) return null;
  const start = Date.parse(`${param}T00:00:00Z`);
  return Number.isFinite(start) && new Date(start).getUTCDay() === 0 ? start : null;
};

/** FR6: one week's leaderboard; `userId` (when signed in) adds the athlete's own row. */
export async function getLeaderboard(db: D1Database, param: string, now: number, userId: string | null): Promise<Response> {
  const start = parseWeek(param);
  if (start === null) return Response.json({ error: 'weekStart must be a Sunday (YYYY-MM-DD)' }, { status: 400 });
  if (start > weekStartOf(now) + WEEK_MS) return Response.json({ error: 'week not revealed' }, { status: 404 });
  const week = await readWeek(db, start);
  if (!week) return Response.json({ error: 'no route for that week' }, { status: 404 });
  const rows = await board(db, start);
  const mineIndex = userId ? rows.findIndex((r) => r.user_id === userId) : -1;
  const mine = rows[mineIndex];
  return Response.json({
    week: weekJson(week),
    closed: now >= start + WEEK_MS,
    total: rows.length,
    entries: rows.slice(0, LEADERBOARD_LIMIT).map((r, i) => entryJson(r, i + 1)),
    mine: mine ? entryJson(mine, mineIndex + 1) : null,
  });
}

type Reject = { reject: true; status: number; error: string };
const fail = (status: number, error: string) => Response.json({ error }, { status });

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

/** FR4 + FR10: check one entry against its week and its stream. */
export function checkEntry(
  body: Record<string, unknown>,
  week: { weekStart: number; distanceMeters: number },
  now: number,
): { ok: true; seconds: number; startedAt: number } | { ok: false; status: number; error: string } {
  const no = (status: number, error: string) => ({ ok: false as const, status, error });
  if (body['simulated'] === true) return no(422, 'demo-row');
  const startedAt = num(body['startedAt']);
  if (startedAt === null) return no(400, 'started-at-required');
  if (startedAt > now + 60_000) return no(400, 'started-in-future');
  if (weekStartOf(startedAt) !== week.weekStart) return no(422, 'not-this-week');
  if (now >= week.weekStart + WEEK_MS + LATE_POST_GRACE_MS) return no(422, 'week-closed');
  const machine = body['machine'];
  if (machine !== 'pm5' && machine !== 'ftms') return no(400, 'machine-required');
  const strokes = num(body['strokeCount']);
  if (strokes === null || !Number.isInteger(strokes) || strokes < 1) return no(422, 'stroke-data-required');
  const stream = checkStream(body['stream']);
  if (!stream.ok) return no(stream.status, stream.error);
  const finish = finishSeconds(stream.points, week.distanceMeters);
  if (finish === null) return no(422, 'short-of-course');
  const claimed = num(body['seconds']);
  if (claimed === null || claimed <= 0) return no(400, 'seconds-required');
  if (Math.abs(claimed - finish) > SECONDS_TOLERANCE) return no(422, 'time-does-not-match-stream');
  if ((finish * 500) / week.distanceMeters < MIN_SPLIT_SECONDS) return no(422, 'impossible-pace');
  if (startedAt + finish * 1000 >= week.weekStart + WEEK_MS + LATE_POST_GRACE_MS) return no(422, 'week-closed');
  return { ok: true, seconds: finish, startedAt };
}

const readJson = async (request: Request): Promise<Record<string, unknown> | Reject> => {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return { reject: true, status: 413, error: 'too-large' };
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : { reject: true, status: 400, error: 'invalid-json' };
  } catch {
    return { reject: true, status: 400, error: 'invalid-json' };
  }
};

const isReject = (v: Record<string, unknown> | Reject): v is Reject => v['reject'] === true;

const optionalNumber = (v: unknown, min: number, max: number): number | null => {
  const n = num(v);
  return n !== null && n >= min && n <= max ? n : null;
};

/** FR4/FR5: post a row; stored only when the stream backs it, and only if it beats the athlete's best this week. */
export async function postEntry(db: D1Database, userId: string, param: string, request: Request, now: number): Promise<Response> {
  const start = parseWeek(param);
  if (start === null) return fail(400, 'weekStart must be a Sunday (YYYY-MM-DD)');
  const week = await readWeek(db, start);
  if (!week || start > weekStartOf(now)) return fail(404, 'no route for that week');
  const parsed = await readJson(request);
  if (isReject(parsed)) return fail(parsed.status, parsed.error);
  const body = parsed;
  const checked = checkEntry(body, { weekStart: start, distanceMeters: week.distance_m }, now);
  if (!checked.ok) return fail(checked.status, checked.error);
  const name = typeof body['displayName'] === 'string' ? body['displayName'].trim() : '';
  if (name.length < 1 || name.length > 40) return fail(400, 'display-name-1-40');
  const country = typeof body['country'] === 'string' && /^[A-Za-z]{2}$/.test(body['country']) ? body['country'].toUpperCase() : null;
  const tier = typeof body['tier'] === 'string' && /^[a-z-]{1,20}$/.test(body['tier']) ? body['tier'] : null;
  const drag = optionalNumber(body['dragFactor'], 50, 300);
  const split = (checked.seconds * 500) / week.distance_m;
  await db
    .prepare(
      `INSERT INTO route_of_the_week_entries
         (week_start, user_id, display_name, seconds, avg_split_s, avg_rate, avg_watts, stroke_count, machine, drag_factor, tier, country, started_at, submitted_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(week_start, user_id) DO UPDATE SET display_name = excluded.display_name, seconds = excluded.seconds,
         avg_split_s = excluded.avg_split_s, avg_rate = excluded.avg_rate, avg_watts = excluded.avg_watts,
         stroke_count = excluded.stroke_count, machine = excluded.machine, drag_factor = excluded.drag_factor,
         tier = excluded.tier, country = excluded.country, started_at = excluded.started_at, submitted_at = excluded.submitted_at
       WHERE excluded.seconds < route_of_the_week_entries.seconds`,
    )
    .bind(
      start,
      userId,
      name,
      checked.seconds,
      split,
      optionalNumber(body['avgRate'], 1, 80),
      optionalNumber(body['avgWatts'], 0, 2000),
      body['strokeCount'] as number,
      body['machine'] as string,
      drag === null ? null : Math.round(drag),
      tier,
      country,
      checked.startedAt,
      now,
    )
    .run();
  const rows = await board(db, start);
  const index = rows.findIndex((r) => r.user_id === userId);
  const best = rows[index];
  return Response.json(
    {
      seconds: checked.seconds,
      best: best ? entryJson(best, index + 1) : null,
      improved: best ? best.seconds === checked.seconds : false,
      total: rows.length,
    },
    { status: 201 },
  );
}
