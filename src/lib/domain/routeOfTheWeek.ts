/**
 * #1654 — route of the week: which week it is, which course it rows, and how
 * an entry's time is read from the row.
 *
 * A week runs from Sunday 00:00 UTC to the next Sunday 00:00 UTC, the same
 * week as the #1194 top-routes list (`workers/api/src/topRoutes.ts`). The
 * next week's course is picked and revealed on the Thursday before (D2-a),
 * so the bake has three days to finish before it goes live.
 *
 * The pick is a pure function of the week, the eligible pool and the recent
 * picks, so the Worker (which stores each pick in D1), the tests and any
 * script agree on it. Pure, framework-free (#892 Phase 1).
 */

export const DAY_MS = 86_400_000;
export const WEEK_MS = 7 * DAY_MS;
/** D2-a: next week's course is picked and shown from Thursday 00:00 UTC. */
export const REVEAL_LEAD_MS = 3 * DAY_MS;
/** D1-a: no course comes back within this many weeks (shrinks for a tiny pool). */
export const REPEAT_WINDOW = 12;
/** D1-a: course length bounds, metres. */
export const MIN_COURSE_M = 1_000;
export const MAX_COURSE_M = 10_000;
/** D8-a: no entry's average split may be faster than 1:10 /500 m. */
export const MIN_SPLIT_SECONDS = 70;

/** Sunday 00:00 UTC of the week holding `nowMs`. */
export const weekStartOf = (nowMs: number): number => {
  const day = Math.floor(nowMs / DAY_MS) * DAY_MS;
  return day - new Date(day).getUTCDay() * DAY_MS;
};

export const nextWeekStart = (nowMs: number): number => weekStartOf(nowMs) + WEEK_MS;

/** When the week starting `weekStart` is picked and shown as "next week". */
export const revealAt = (weekStart: number): number => weekStart - REVEAL_LEAD_MS;

export const isRevealed = (weekStart: number, nowMs: number): boolean => nowMs >= revealAt(weekStart);

/** The catalogue row fields the pool reads (`public/assets/rownative/rownative-index.json`). */
export interface CatalogueCourse {
  readonly id: string;
  readonly name: string;
  readonly distanceMeters: number;
  readonly status: string;
}

/** The published landscape bundle index row (#1181), as `sceneryStatus.ts` reads it. */
export interface BundleLayers {
  readonly waterway: boolean;
  readonly landscape: boolean;
  readonly elevation: boolean;
}

const byId = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/**
 * D1-a: established catalogue courses of 1–10 km whose pre-baked bundle has
 * every layer, so nobody rowing it calls Overpass or Open-Meteo (FR3). With no
 * index (unreachable), the catalogue rules alone decide.
 */
export function eligibleCourseIds(
  catalogue: readonly CatalogueCourse[],
  index: ReadonlyMap<string, BundleLayers> | null,
): string[] {
  const ids = new Set<string>();
  for (const c of catalogue) {
    if (c.status !== 'established') continue;
    if (!(c.distanceMeters >= MIN_COURSE_M && c.distanceMeters <= MAX_COURSE_M)) continue;
    if (index) {
      const layers = index.get(c.id);
      if (!layers || !layers.waterway || !layers.landscape || !layers.elevation) continue;
    }
    ids.add(c.id);
  }
  return [...ids].sort(byId);
}

/** 32-bit integer mix (murmur3 finaliser): a well-spread hash of the week. */
const mix32 = (n: number): number => {
  let h = n | 0;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
};

/**
 * FR1: the course for the week starting `weekStart`. `recentPicks` are the
 * earlier weeks' courses, oldest first; the last `REPEAT_WINDOW` of them (or
 * one fewer than the pool, for a tiny pool) are left out. Null for an empty pool.
 */
export function pickCourse(weekStart: number, eligibleIds: readonly string[], recentPicks: readonly string[]): string | null {
  const ids = [...new Set(eligibleIds)].sort(byId);
  if (ids.length === 0) return null;
  const window = Math.min(REPEAT_WINDOW, ids.length - 1);
  const recent = new Set(window > 0 ? recentPicks.slice(-window) : []);
  const candidates = ids.filter((id) => !recent.has(id));
  const from = candidates.length > 0 ? candidates : ids;
  return from[mix32(Math.floor(weekStart / DAY_MS)) % from.length] ?? null;
}

/** `count` consecutive weeks of picks from `firstWeekStart`, each seeing the ones before. */
export function pickHistory(firstWeekStart: number, count: number, eligibleIds: readonly string[]): string[] {
  const picks: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const pick = pickCourse(firstWeekStart + i * WEEK_MS, eligibleIds, picks);
    if (pick === null) break;
    picks.push(pick);
  }
  return picks;
}

/**
 * D6-a: seconds from the start until the row first covers `courseMetres`,
 * interpolated between samples. Null when it never gets there.
 */
export function finishSeconds(samples: readonly { t: number; distance: number }[], courseMetres: number): number | null {
  let prev: { t: number; distance: number } | undefined;
  for (const s of samples) {
    if (s.distance >= courseMetres) {
      if (!prev || s.distance === prev.distance) return s.t;
      const f = (courseMetres - prev.distance) / (s.distance - prev.distance);
      return prev.t + f * (s.t - prev.t);
    }
    prev = s;
  }
  return null;
}
