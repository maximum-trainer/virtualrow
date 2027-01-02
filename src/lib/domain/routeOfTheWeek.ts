/**
 * #1654 — route of the week: which week it is, which course it rows, and how
 * an entry's time is read from the row.
 *
 * A week runs from Sunday 00:00 UTC to the next Sunday 00:00 UTC, the same
 * week as the #1194 top-routes list (the Worker's `src/topRoutes.ts`, maximum-trainer/virtualrow-api). The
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

/** What a finished row needs to be posted (a slice of `WorkoutSession`). */
export interface RowForEntry {
  readonly startTime: Date;
  readonly samples: readonly { t: number; distance: number; power?: number | undefined; cadence?: number | undefined; strokeCount?: number | undefined }[];
  readonly rowerType?: string | undefined;
  readonly dragFactor?: number | undefined;
  readonly isGuest?: boolean | undefined;
  readonly startOffsetM?: number | undefined;
}

/** The Worker's entry body (`POST /api/route-of-the-week/:week/entries`). */
export interface RouteOfTheWeekEntryBody {
  readonly displayName: string;
  readonly startedAt: number;
  readonly seconds: number;
  readonly strokeCount: number;
  readonly avgRate: number | null;
  readonly avgWatts: number | null;
  readonly machine: 'pm5' | 'ftms';
  readonly dragFactor: number | null;
  readonly tier: string | null;
  readonly simulated: false;
  readonly stream: { t: number; d: number }[];
}

export type EntryRefusal = 'demo' | 'guest' | 'start-alongside' | 'machine' | 'short-of-course' | 'no-strokes' | 'other-week';

const mean = (values: readonly (number | undefined)[]): number | null => {
  let sum = 0;
  let n = 0;
  for (const v of values) {
    if (v === undefined || !Number.isFinite(v)) continue;
    sum += v;
    n += 1;
  }
  return n > 0 ? Math.round((sum / n) * 10) / 10 : null;
};

/**
 * FR4: the entry a finished row makes for the week starting `weekStart` on a
 * course of `courseMetres`, or why it makes none. Demo, guest (D4-a) and
 * start-alongside rows never count, nor does a row on a machine other than a
 * PM5 or FTMS rower.
 */
export function entryFromRow(
  row: RowForEntry,
  week: { readonly weekStart: number; readonly courseMetres: number },
  options: { readonly isDemo: boolean; readonly displayName: string; readonly tier: string | null },
): { ok: true; body: RouteOfTheWeekEntryBody } | { ok: false; reason: EntryRefusal } {
  if (options.isDemo) return { ok: false, reason: 'demo' };
  if (row.isGuest) return { ok: false, reason: 'guest' };
  if (row.startOffsetM !== undefined && row.startOffsetM > 0) return { ok: false, reason: 'start-alongside' };
  const machine = row.rowerType;
  if (machine !== 'pm5' && machine !== 'ftms') return { ok: false, reason: 'machine' };
  const startedAt = row.startTime.getTime();
  if (weekStartOf(startedAt) !== week.weekStart) return { ok: false, reason: 'other-week' };
  const seconds = finishSeconds(row.samples, week.courseMetres);
  if (seconds === null) return { ok: false, reason: 'short-of-course' };
  const finished = row.samples.filter((s) => s.t <= Math.ceil(seconds));
  let strokes = 0;
  for (const s of finished) if (s.strokeCount !== undefined && s.strokeCount > strokes) strokes = s.strokeCount;
  if (strokes < 1) return { ok: false, reason: 'no-strokes' };
  return {
    ok: true,
    body: {
      displayName: options.displayName.trim().slice(0, 40),
      startedAt,
      seconds,
      strokeCount: strokes,
      avgRate: mean(finished.map((s) => s.cadence)),
      avgWatts: mean(finished.map((s) => s.power)),
      machine,
      dragFactor: row.dragFactor ?? null,
      tier: options.tier,
      simulated: false,
      stream: row.samples.map((s) => ({ t: s.t, d: s.distance })),
    },
  };
}

/** "4th of 23 this week". */
export function rankLine(rank: number, total: number): string {
  const mod100 = rank % 100;
  const mod10 = rank % 10;
  const suffix = mod100 >= 11 && mod100 <= 13 ? 'th' : mod10 === 1 ? 'st' : mod10 === 2 ? 'nd' : mod10 === 3 ? 'rd' : 'th';
  return `${rank}${suffix} of ${total} this week`;
}

/** "2d 4h left", "3h 12m left", "9m left" until `endsAtMs`. */
export function timeLeft(endsAtMs: number, nowMs: number): string {
  const ms = Math.max(0, endsAtMs - nowMs);
  const days = Math.floor(ms / DAY_MS);
  const hours = Math.floor((ms % DAY_MS) / 3600_000);
  const minutes = Math.floor((ms % 3600_000) / 60_000);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${minutes}m left`;
}

/** A row time as m:ss.t, or h:mm:ss.t past the hour. */
export function formatRowTime(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const h = Math.floor(tenths / 36000);
  const m = Math.floor((tenths % 36000) / 600);
  const s = (tenths % 600) / 10;
  const ss = s < 10 ? `0${s.toFixed(1)}` : s.toFixed(1);
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}
