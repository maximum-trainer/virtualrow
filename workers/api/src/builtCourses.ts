// #1713 — private landscape bundles for rownative built courses.
//
// A built course (rownative/courses#34) is private or link-shared on
// rownative, so its bundle can never go on Pages beside the catalogue's: that
// would publish it without the library PR (rownative/courses#36). Instead:
//
//   1. a signed-in rower imports the course file they downloaded from
//      rownative's My courses (FR1, D1-a): POST /api/me/built-courses;
//   2. the course waits in D1 keyed by `courseKey` (FR2), so rowers who
//      import the same course share one bake;
//   3. `.github/workflows/user-bundles.yml` reads the queue, bakes each course
//      with the catalogue's own pipeline and uploads the bundle (FR3–FR5),
//      authenticated with BAKE_TOKEN;
//   4. the bundle sits in the USER_BUNDLES KV namespace (FR6; D2 decided
//      2026-12-30: Workers KV, free plan, see kvBundleStore.ts) and is served
//      only to accounts that imported the course (FR7, D3-a);
//   5. at sign-in the client asks for its courses' states, which re-queues
//      missing and stale ones (FR9).

/** What the built-course routes need of bundle storage; `kvBundleStore` adapts the KV binding. */
export interface BundleStore {
  get(key: string): Promise<{ text(): Promise<string>; size: number } | null>;
  put(key: string, value: string, options?: { httpMetadata?: { contentType?: string } }): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix: string }): Promise<{ objects: { key: string }[] }>;
}

export interface BuiltCourseEnv {
  DB: D1Database;
  USER_BUNDLES?: import('./kvBundleStore').BundleKv;
  BAKE_TOKEN?: string;
}

const DAY_MS = 86_400_000;
/** A bundle older than this is baked again at the next sign-in check (FR9; the client refuses 180 days). */
export const BUNDLE_STALE_MS = 150 * DAY_MS;
/** A bundle nobody read for this long is dropped (FR10). */
export const BUNDLE_UNUSED_MS = 180 * DAY_MS;
/** A course that failed this many bakes in a row leaves the queue until the next day's sign-in check. */
export const BAKE_MAX_ATTEMPTS = 3;
const RETRY_AFTER_FAILURE_MS = DAY_MS;
export const MAX_COURSE_BYTES = 256 * 1024;
export const MAX_BUNDLE_BYTES = 8 * 1024 * 1024;
const QUEUE_DEFAULT = 20;
const QUEUE_MAX = 50;
const MAX_POLYGONS = 200;
const MAX_POINTS = 10_000;
export const BAKE_FAILURE_REASONS = ['geofabrik', 'overpass', 'open-meteo', 'budget', 'import', 'other'] as const;

const KEY = '([0-9a-f]{64})';
export const BUILT_COURSES_ROUTE = /^\/api\/me\/built-courses(?:\/(status|[0-9a-f]{64}))?$/;
export const MY_BUNDLE_ROUTE = new RegExp(`^/api/me/bundles/${KEY}(?:/chunks/(\\d{1,3}))?$`);
export const BAKE_ROUTE = new RegExp(`^/api/bake/(?:(queue)|bundles/${KEY}(?:/chunks/(\\d{1,3}))?|failures/${KEY})$`);

export type BuiltCourseState = 'ready' | 'queued' | 'stale' | 'failed' | 'missing';

interface LatLon {
  lat: number;
  lon: number;
}
interface Polygon {
  order: number;
  points: LatLon[];
}
interface CourseFile {
  name: string;
  polygons: Polygon[];
  path?: LatLon[];
}

const bad = (reason: string) => Response.json({ error: `invalid-${reason}` }, { status: 400 });
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isLatLon = (v: unknown): v is LatLon =>
  isRecord(v) &&
  typeof v['lat'] === 'number' &&
  typeof v['lon'] === 'number' &&
  Math.abs(v['lat']) <= 90 &&
  Math.abs(v['lon']) <= 180;

/** The rownative course schema (courses/SCHEMA.md), as much of it as a bake needs; the reason it fails otherwise. */
export function checkCourse(raw: unknown): { course: CourseFile } | { reason: string } {
  if (!isRecord(raw)) return { reason: 'course' };
  const name = raw['name'];
  if (typeof name !== 'string' || name.trim().length === 0 || name.length > 200) return { reason: 'name' };
  const polygons = raw['polygons'];
  if (!Array.isArray(polygons) || polygons.length < 2 || polygons.length > MAX_POLYGONS) return { reason: 'polygons' };
  let points = 0;
  for (const p of polygons) {
    if (!isRecord(p) || typeof p['order'] !== 'number' || !Array.isArray(p['points'])) return { reason: 'polygons' };
    const pts: unknown[] = p['points'];
    if (pts.length < 3 || !pts.every(isLatLon)) return { reason: 'polygons' };
    points += pts.length;
  }
  const path = raw['path'];
  if (path !== undefined) {
    if (!Array.isArray(path) || path.length < 2 || !path.every(isLatLon)) return { reason: 'path' };
    points += path.length;
  }
  if (points > MAX_POINTS) return { reason: 'polygons' };
  const course: unknown = raw;
  return { course: course as CourseFile };
}

const round6 = (n: number) => Math.round(n * 1e6) / 1e6;
const canonicalPoints = (points: LatLon[]) => points.map((p) => [round6(p.lat), round6(p.lon)]);

/**
 * The course's identity for the bake: sha256 of its gates (in course order)
 * and path, rounded to 6 decimals. Name, id, notes and key order do not count,
 * so one course imported twice, or renamed, shares a bundle.
 */
export async function courseKey(course: CourseFile): Promise<string> {
  const gates = [...course.polygons].sort((a, b) => a.order - b.order).map((p) => canonicalPoints(p.points));
  const canonical = JSON.stringify({ gates, path: course.path ? canonicalPoints(course.path) : null });
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const bundleKey = (key: string) => `v1/${key}.json`;
const chunkKey = (key: string, index: number) => `v1/${key}.c${index}.json`;

async function readBody(request: Request, limit: number): Promise<string | Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > limit) return Response.json({ error: 'too-large' }, { status: 413 });
  return text;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** POST /api/me/built-courses — save the course for this account and queue it (FR1, FR2). */
export async function importBuiltCourse(db: D1Database, userId: string, request: Request, now: number): Promise<Response> {
  const text = await readBody(request, MAX_COURSE_BYTES);
  if (text instanceof Response) return text;
  const body = parseJson(text);
  if (!isRecord(body)) return bad('json');
  const checked = checkCourse(body['course']);
  if ('reason' in checked) return bad(checked.reason);
  const key = await courseKey(checked.course);
  await db
    .prepare(
      `INSERT INTO built_courses (course_key, course, name, created_at, queued_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(course_key) DO NOTHING`,
    )
    .bind(key, JSON.stringify(checked.course), checked.course.name.trim(), now, now)
    .run();
  await db
    .prepare('INSERT INTO user_built_courses (user_id, course_key, added_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING')
    .bind(userId, key, now)
    .run();
  const row = await courseRow(db, key);
  return Response.json({ courseKey: key, state: row ? stateOf(row, now) : 'queued' }, { status: 201 });
}

interface CourseRow {
  course_key: string;
  name: string;
  queued_at: number | null;
  baked_at: number | null;
  bake_outcome: string | null;
  bake_attempts: number;
  last_failed_at: number | null;
}

const COURSE_COLUMNS = 'c.course_key, c.name, c.queued_at, c.baked_at, c.bake_outcome, c.bake_attempts, c.last_failed_at';

function courseRow(db: D1Database, key: string): Promise<CourseRow | null> {
  return db.prepare(`SELECT ${COURSE_COLUMNS} FROM built_courses c WHERE c.course_key = ?`).bind(key).first<CourseRow>();
}

export function stateOf(row: CourseRow, now: number): BuiltCourseState {
  if (row.queued_at != null) return 'queued';
  if (row.baked_at != null) return now - row.baked_at > BUNDLE_STALE_MS ? 'stale' : 'ready';
  if (row.bake_outcome === 'failed') return 'failed';
  return 'missing';
}

/** Whether the sign-in check should put this course back on the queue. */
function wantsBake(row: CourseRow, now: number): boolean {
  const state = stateOf(row, now);
  if (state === 'missing' || state === 'stale') return true;
  return state === 'failed' && row.last_failed_at != null && now - row.last_failed_at > RETRY_AFTER_FAILURE_MS;
}

/** GET /api/me/built-courses/status — the sign-in check (FR9): states, and re-queue what needs a bake. */
export async function builtCourseStatus(db: D1Database, userId: string, now: number): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT ${COURSE_COLUMNS} FROM built_courses c
       JOIN user_built_courses u ON u.course_key = c.course_key
       WHERE u.user_id = ? ORDER BY u.added_at`,
    )
    .bind(userId)
    .all<CourseRow>();
  const courses: { courseKey: string; name: string; state: BuiltCourseState }[] = [];
  for (const row of results) {
    if (wantsBake(row, now)) {
      await db
        .prepare('UPDATE built_courses SET queued_at = ?, bake_attempts = 0 WHERE course_key = ?')
        .bind(now, row.course_key)
        .run();
      row.queued_at = now;
    }
    courses.push({ courseKey: row.course_key, name: row.name, state: stateOf(row, now) });
  }
  return Response.json({ courses });
}

async function deleteBundles(store: BundleStore, key: string): Promise<void> {
  const { objects } = await store.list({ prefix: `v1/${key}.` });
  if (objects.length > 0) await store.delete(objects.map((o) => o.key));
}

/** DELETE /api/me/built-courses/{key} — the last account out takes the course and its bundle with it (FR10). */
export async function removeBuiltCourse(db: D1Database, store: BundleStore, userId: string, key: string): Promise<Response> {
  await db.prepare('DELETE FROM user_built_courses WHERE user_id = ? AND course_key = ?').bind(userId, key).run();
  const holders = await db.prepare('SELECT count(*) AS n FROM user_built_courses WHERE course_key = ?').bind(key).first<number>('n');
  if (!holders) {
    await db.prepare('DELETE FROM built_courses WHERE course_key = ?').bind(key).run();
    await deleteBundles(store, key);
  }
  return new Response(null, { status: 204 });
}

/** GET /api/me/bundles/{key}[/chunks/{n}] — only for an account holding the course (FR7, D3-a). */
export async function readMyBundle(
  db: D1Database,
  store: BundleStore,
  userId: string,
  key: string,
  chunk: number | null,
  now: number,
): Promise<Response> {
  const held = await db
    .prepare('SELECT 1 AS ok FROM user_built_courses WHERE user_id = ? AND course_key = ?')
    .bind(userId, key)
    .first<number>('ok');
  const notFound = Response.json({ error: 'not-found' }, { status: 404 });
  if (!held) return notFound;
  const object = await store.get(chunk == null ? bundleKey(key) : chunkKey(key, chunk));
  if (!object) return notFound;
  if (chunk == null) await db.prepare('UPDATE built_courses SET last_used_at = ? WHERE course_key = ?').bind(now, key).run();
  return new Response(await object.text(), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store' },
  });
}

/** Constant-time comparison of the bake token, so its length is all a timing probe learns. */
function sameToken(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  let diff = a.length ^ b.length;
  for (let i = 0; i < b.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export function bakeAuthorised(request: Request, token: string): boolean {
  const match = /^Bearer\s+(\S+)$/.exec(request.headers.get('Authorization') ?? '');
  return !!match?.[1] && sameToken(match[1], token);
}

/** GET /api/bake/queue — the oldest queued courses, for user-bundles.yml (FR3). */
export async function bakeQueue(db: D1Database, url: URL): Promise<Response> {
  const asked = Number(url.searchParams.get('limit') ?? QUEUE_DEFAULT) | 0;
  const limit = Math.min(Math.max(asked, 1), QUEUE_MAX);
  const { results } = await db
    .prepare('SELECT course_key, course FROM built_courses WHERE queued_at IS NOT NULL ORDER BY queued_at LIMIT ?')
    .bind(limit)
    .all<{ course_key: string; course: string }>();
  return Response.json({ courses: results.map((r) => ({ courseKey: r.course_key, course: JSON.parse(r.course) as unknown })) });
}

/** PUT /api/bake/bundles/{key}[/chunks/{n}] — store a baked bundle (FR5, FR6). */
export async function storeBakedBundle(
  db: D1Database,
  store: BundleStore,
  key: string,
  chunk: number | null,
  request: Request,
  now: number,
): Promise<Response> {
  if (!(await courseRow(db, key))) return Response.json({ error: 'unknown-course' }, { status: 404 });
  const text = await readBody(request, MAX_BUNDLE_BYTES);
  if (text instanceof Response) return text;
  const body = parseJson(text);
  if (!isRecord(body)) return bad('bundle');
  if (chunk != null) {
    await store.put(chunkKey(key, chunk), text, { httpMetadata: { contentType: 'application/json' } });
    return new Response(null, { status: 204 });
  }
  if (body['schemaVersion'] !== 1 || body['courseId'] !== `built-${key}`) return bad('bundle');
  await store.put(bundleKey(key), text, { httpMetadata: { contentType: 'application/json' } });
  await db
    .prepare(
      `UPDATE built_courses SET queued_at = NULL, baked_at = ?, bundle_bytes = ?, bake_outcome = 'baked',
         bake_reason = NULL, bake_attempts = 0 WHERE course_key = ?`,
    )
    .bind(now, new TextEncoder().encode(text).byteLength, key)
    .run();
  return new Response(null, { status: 204 });
}

/** POST /api/bake/failures/{key} — a bake that failed; the course leaves the queue after BAKE_MAX_ATTEMPTS. */
export async function recordBakeFailure(db: D1Database, key: string, request: Request, now: number): Promise<Response> {
  const body = parseJson(await request.text());
  const reason = isRecord(body) ? body['reason'] : undefined;
  if (typeof reason !== 'string' || !(BAKE_FAILURE_REASONS as readonly string[]).includes(reason)) return bad('reason');
  const result = await db
    .prepare(
      `UPDATE built_courses SET bake_outcome = 'failed', bake_reason = ?, last_failed_at = ?,
         bake_attempts = bake_attempts + 1,
         queued_at = CASE WHEN bake_attempts + 1 >= ? THEN NULL ELSE queued_at END
       WHERE course_key = ?`,
    )
    .bind(reason, now, BAKE_MAX_ATTEMPTS, key)
    .run();
  return result.meta.changes > 0 ? new Response(null, { status: 204 }) : Response.json({ error: 'unknown-course' }, { status: 404 });
}

/** Daily (FR10): courses nobody holds go; bundles nobody read for 180 days go, the course stays. */
export async function runBuiltCourseRetention(db: D1Database, store: BundleStore | undefined, now: number): Promise<void> {
  const { results: orphans } = await db
    .prepare('SELECT course_key FROM built_courses c WHERE NOT EXISTS (SELECT 1 FROM user_built_courses u WHERE u.course_key = c.course_key)')
    .all<{ course_key: string }>();
  for (const { course_key } of orphans) {
    await db.prepare('DELETE FROM built_courses WHERE course_key = ?').bind(course_key).run();
    if (store) await deleteBundles(store, course_key);
  }
  const { results: unused } = await db
    .prepare('SELECT course_key FROM built_courses WHERE baked_at IS NOT NULL AND COALESCE(last_used_at, baked_at) < ?')
    .bind(now - BUNDLE_UNUSED_MS)
    .all<{ course_key: string }>();
  for (const { course_key } of unused) {
    if (store) await deleteBundles(store, course_key);
    await db
      .prepare("UPDATE built_courses SET baked_at = NULL, bundle_bytes = NULL, bake_outcome = NULL, last_used_at = NULL WHERE course_key = ?")
      .bind(course_key)
      .run();
  }
}

/** #1713 FR11 — the `builtCourses` block of GET /api/telemetry/stats. Counts only (D6-a). */
export interface BuiltCourseSummary {
  imports: number;
  refusals: number;
  courses: number;
  accounts: number;
  queued: number;
  waitP50Ms: number | null;
  waitP95Ms: number | null;
  failures: Record<string, number>;
  rowsWithBundle: number;
  rowsLive: number;
  bundleBytes: number;
}

const percentile = (sorted: number[], p: number): number | null =>
  sorted.length === 0 ? null : (sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))] ?? null);

export async function builtCourseSummary(db: D1Database, sinceMs: number): Promise<BuiltCourseSummary> {
  const totals = await db
    .prepare(
      `SELECT (SELECT count(*) FROM built_courses) AS courses,
              (SELECT count(DISTINCT user_id) FROM user_built_courses) AS accounts,
              (SELECT count(*) FROM built_courses WHERE queued_at IS NOT NULL) AS queued,
              (SELECT COALESCE(SUM(bundle_bytes), 0) FROM built_courses) AS bundleBytes`,
    )
    .first<{ courses: number; accounts: number; queued: number; bundleBytes: number }>();
  const { results: waits } = await db
    .prepare('SELECT baked_at - created_at AS wait FROM built_courses WHERE baked_at IS NOT NULL AND created_at >= ? ORDER BY wait')
    .bind(sinceMs)
    .all<{ wait: number }>();
  const { results: failed } = await db
    .prepare("SELECT bake_reason AS reason, count(*) AS n FROM built_courses WHERE bake_outcome = 'failed' AND last_failed_at >= ? GROUP BY bake_reason")
    .bind(sinceMs)
    .all<{ reason: string; n: number }>();
  const { results: events } = await db
    .prepare(
      `SELECT kind, json_extract(detail, '$.outcome') AS outcome, json_extract(detail, '$.source') AS source, count(*) AS n
       FROM telemetry_events
       WHERE kind IN ('built-course:import', 'built-course:bundle') AND received_at >= ?
       GROUP BY kind, outcome, source`,
    )
    .bind(sinceMs)
    .all<{ kind: string; outcome: string | null; source: string | null; n: number }>();
  const count = (kind: string, test: (e: { outcome: string | null; source: string | null }) => boolean) =>
    events.filter((e) => e.kind === kind && test(e)).reduce((sum, e) => sum + e.n, 0);
  const sorted = waits.map((w) => w.wait);
  return {
    imports: count('built-course:import', (e) => e.outcome === 'ok'),
    refusals: count('built-course:import', (e) => e.outcome === 'refused'),
    courses: totals?.courses ?? 0,
    accounts: totals?.accounts ?? 0,
    queued: totals?.queued ?? 0,
    waitP50Ms: percentile(sorted, 50),
    waitP95Ms: percentile(sorted, 95),
    failures: Object.fromEntries(failed.map((f) => [f.reason, f.n])),
    rowsWithBundle: count('built-course:bundle', (e) => e.source === 'private' || e.source === 'catalogue'),
    rowsLive: count('built-course:bundle', (e) => e.source === 'live'),
    bundleBytes: totals?.bundleBytes ?? 0,
  };
}
