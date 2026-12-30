/**
 * Per-athlete workout persistence (issue #221, #1131).
 *
 * `localStorage` holds `WorkoutSummary[]` — under 1 kB per row — keyed by
 * intervals.icu athlete id. Streams (1 Hz samples, HR beats, splits) and
 * every heart-rate figure live
 * in IndexedDB via `WorkoutStreamsPort` so a handful of long rows no longer
 * exhausts the ~5 MB origin quota (#1131 FR1/AC1).
 *
 * Reads that only want the row's identity and headline numbers stay sync
 * (`loadSummaries`, `loadSessions`). Reads that need streams — ghost
 * replay, FIT export, the summary chart — go through `loadSessionStreams`.
 * The two-store split is transparent to `saveCompletedSession`: callers
 * still hand in a `WorkoutSession` and the module splits it.
 *
 * Storage keys:
 *   `virtualrow:sessions:{userId}`          — new layout (summaries only)
 *   `virtualrow:sessions-v1:{userId}`       — legacy layout (full sessions)
 *
 * On first load for an athlete `migrateLegacyLocalStorage` folds the legacy
 * key into the new layout: the summary moves to the new key, the streams go
 * to IndexedDB, and the legacy key is removed (#1131 FR3). Idempotent: the
 * second call is a no-op.
 */
import { countsForRecords } from '../domain/startAlongside';
import { clearProgress } from './progressStore';
import { Effect, Either } from 'effect';
import type {
  HeartRateSample,
  Split,
  WorkoutSession,
  WorkoutStreams,
  WorkoutSummary,
} from '../types/index';
import type { WorkoutStreamsPort } from '../ports/workoutStreamsPort';
import { indexedDbWorkoutStreamsStore } from './indexedDbWorkoutStreamsStore';

const STORAGE_KEY_PREFIX = 'virtualrow:sessions:';
/** The legacy (pre-#1131) key where whole sessions lived. */
const LEGACY_STORAGE_KEY_PREFIX = 'virtualrow:sessions-v1:';

/**
 * A caller supplies the IDB port once at test time; production uses the
 * module singleton. Kept as a mutable binding so Playwright and unit tests
 * can swap in an in-memory stub without wiring a provider.
 */
let streamsPort: WorkoutStreamsPort = indexedDbWorkoutStreamsStore;

/** For tests only — point the store at a fake adapter. */
export function __setWorkoutStreamsPortForTesting(port: WorkoutStreamsPort): void {
  streamsPort = port;
}

export function __resetWorkoutStreamsPortForTesting(): void {
  streamsPort = indexedDbWorkoutStreamsStore;
}

/**
 * Observers can subscribe to save failures (#1131 FR4). The summary screen's
 * banner will consume these; crash telemetry can forward them.
 */
export interface WorkoutStoreSaveFailure {
  readonly kind: 'quota-exceeded' | 'streams-unavailable' | 'streams-write' | 'unknown';
  readonly message: string;
  readonly sessionId: string;
  readonly userId: string;
}

type Listener = (failure: WorkoutStoreSaveFailure) => void;
const listeners = new Set<Listener>();

export function onSaveFailure(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emitSaveFailure(failure: WorkoutStoreSaveFailure): void {
  for (const l of listeners) {
    try {
      l(failure);
    } catch {
      // A listener's failure must not block the next one or the save path.
    }
  }
}

function reviveDates(_key: string, value: unknown): unknown {
  if (typeof value === 'string') {
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(value);
    if (iso) return new Date(value);
  }
  return value;
}

function storageKey(userId: string): string {
  return `${STORAGE_KEY_PREFIX}${userId}`;
}

function legacyStorageKey(userId: string): string {
  return `${LEGACY_STORAGE_KEY_PREFIX}${userId}`;
}

/** Project a `WorkoutSession` down to the summary that lives in localStorage. */
export function summaryOf(session: WorkoutSession): WorkoutSummary {
  const summary: WorkoutSummary = {
    id: session.id,
    routeId: session.routeId,
    routeName: session.routeName,
    startTime: session.startTime,
    duration: session.duration,
    distance: session.distance,
    averagePace: session.averagePace,
    calories: session.calories,
    isActive: session.isActive,
    sampleCount: session.samples?.length ?? 0,
    splitCount: session.splits?.length ?? 0,
  };
  if (session.endTime !== undefined) summary.endTime = session.endTime;
  if (session.isGuest !== undefined) summary.isGuest = session.isGuest;
  if (session.structuredWorkoutId !== undefined) {
    summary.structuredWorkoutId = session.structuredWorkoutId;
  }
  if (session.rowerType !== undefined) summary.rowerType = session.rowerType;
  if (session.hrConnectedAtStart !== undefined) {
    summary.hrConnectedAtStart = session.hrConnectedAtStart;
  }
  if (session.uploadedActivityId !== undefined) {
    summary.uploadedActivityId = session.uploadedActivityId;
  }
  if (session.dragFactor !== undefined) summary.dragFactor = session.dragFactor;
  if (session.enrichmentSource !== undefined) summary.enrichmentSource = session.enrichmentSource;
  if (session.startOffsetM !== undefined) summary.startOffsetM = session.startOffsetM;
  return summary;
}

/** Project a `WorkoutSession` down to the streams that live in IndexedDB. */
export function streamsOf(session: WorkoutSession): WorkoutStreams {
  const streams: WorkoutStreams = {
    id: session.id,
    samples: session.samples ?? [],
    splits: session.splits ?? [],
  };
  if (session.heartRateSamples !== undefined) streams.heartRateSamples = session.heartRateSamples;
  if (session.heartRateAvg !== undefined) streams.heartRateAvg = session.heartRateAvg;
  if (session.heartRateMax !== undefined) streams.heartRateMax = session.heartRateMax;
  if (session.intervalBoundaries !== undefined) streams.intervalBoundaries = session.intervalBoundaries;
  if (session.workoutProgress !== undefined) streams.workoutProgress = session.workoutProgress;
  if (session.forceCurves !== undefined) streams.forceCurves = session.forceCurves;
  // #1714 — kept with the streams (IndexedDB), so a retried upload rebuilds
  // the same full file. RR intervals and the PM5's heart-rate summary are
  // health data: they stay out of the localStorage summary.
  if (session.strokes !== undefined) streams.strokes = session.strokes;
  if (session.deviceSplits !== undefined) streams.deviceSplits = session.deviceSplits;
  if (session.deviceSummary !== undefined) streams.deviceSummary = session.deviceSummary;
  if (session.rrIntervals !== undefined) streams.rrIntervals = session.rrIntervals;
  if (session.devices !== undefined) streams.devices = session.devices;
  return streams;
}

/** Hydrate a stored summary back into a `WorkoutSession` shape with empty streams. */
function sessionFromSummary(summary: WorkoutSummary): WorkoutSession {
  const session: WorkoutSession = {
    id: summary.id,
    routeId: summary.routeId,
    routeName: summary.routeName,
    startTime: summary.startTime,
    duration: summary.duration,
    distance: summary.distance,
    averagePace: summary.averagePace,
    calories: summary.calories,
    samples: [],
    splits: [],
    isActive: summary.isActive,
  };
  if (summary.endTime !== undefined) session.endTime = summary.endTime;
  if (summary.isGuest !== undefined) session.isGuest = summary.isGuest;
  if (summary.structuredWorkoutId !== undefined) {
    session.structuredWorkoutId = summary.structuredWorkoutId;
  }
  if (summary.rowerType !== undefined) session.rowerType = summary.rowerType;
  if (summary.hrConnectedAtStart !== undefined) {
    session.hrConnectedAtStart = summary.hrConnectedAtStart;
  }
  if (summary.uploadedActivityId !== undefined) {
    session.uploadedActivityId = summary.uploadedActivityId;
  }
  if (summary.dragFactor !== undefined) session.dragFactor = summary.dragFactor;
  if (summary.enrichmentSource !== undefined) session.enrichmentSource = summary.enrichmentSource;
  if (summary.startOffsetM !== undefined) session.startOffsetM = summary.startOffsetM;
  return session;
}

function loadSummariesFromLocalStorage(userId: string): WorkoutSummary[] {
  if (!userId) return [];
  try {
    const raw = localStorage.getItem(storageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw, reviveDates) as unknown;
    if (!Array.isArray(parsed)) return [];
    const stored = parsed as WorkoutSummary[];
    const clean = stored.map(storableSummary);
    // An older build kept heart rate in the summary: rewrite without it.
    if (/heart/i.test(raw)) writeSummaries(userId, clean);
    return clean;
  } catch (err) {
    console.warn('[LocalStorageWorkoutStore] Failed to load summaries:', err);
    return [];
  }
}

/**
 * Copy only the fields a summary may keep in localStorage. An allow-list, so
 * heart rate (health data, CodeQL js/clear-text-storage-of-sensitive-data)
 * or any field a future build adds to the session never reaches clear-text
 * storage by accident; heart rate goes to IndexedDB with the streams.
 */
function storableSummary(s: WorkoutSummary): WorkoutSummary {
  const out: WorkoutSummary = {
    id: s.id,
    routeId: s.routeId,
    routeName: s.routeName,
    startTime: s.startTime,
    duration: s.duration,
    distance: s.distance,
    averagePace: s.averagePace,
    calories: s.calories,
    isActive: s.isActive,
    sampleCount: s.sampleCount,
    splitCount: s.splitCount,
  };
  if (s.endTime !== undefined) out.endTime = s.endTime;
  if (s.isGuest !== undefined) out.isGuest = s.isGuest;
  if (s.structuredWorkoutId !== undefined) out.structuredWorkoutId = s.structuredWorkoutId;
  if (s.rowerType !== undefined) out.rowerType = s.rowerType;
  if (s.hrConnectedAtStart !== undefined) out.hrConnectedAtStart = s.hrConnectedAtStart;
  if (s.uploadedActivityId !== undefined) out.uploadedActivityId = s.uploadedActivityId;
  if (s.dragFactor !== undefined) out.dragFactor = s.dragFactor;
  if (s.enrichmentSource !== undefined) out.enrichmentSource = s.enrichmentSource;
  if (typeof s.startOffsetM === 'number' && Number.isFinite(s.startOffsetM)) out.startOffsetM = s.startOffsetM;
  return out;
}

function writeSummaries(userId: string, summaries: WorkoutSummary[]): boolean {
  try {
    localStorage.setItem(storageKey(userId), JSON.stringify(summaries.map(storableSummary)));
    return true;
  } catch (err) {
    console.warn('[LocalStorageWorkoutStore] Failed to save summaries:', err);
    return false;
  }
}

/**
 * Read a row's full streams (samples, HR beats, splits), or `null` if there
 * are none. Returns a tagged Effect so callers can distinguish an
 * IDB-unavailable failure from a legitimately missing record.
 */
export function loadSessionStreams(sessionId: string): Promise<WorkoutStreams | null> {
  return Effect.runPromise(Effect.either(streamsPort.get(sessionId))).then((outcome) => {
    if (Either.isRight(outcome)) return outcome.right;
    console.warn('[LocalStorageWorkoutStore] stream read failed:', outcome.left);
    return null;
  });
}

/**
 * Hydrate the best match for `routeId` from history. Combines `bestRowOnRoute`'s
 * `sampleCount`-based pick with an async stream read, so callers that need
 * ghost replay can `await` the full session.
 */
export async function loadBestSessionOnRoute(
  userId: string,
  routeId: string,
  options: { excludeId?: string } = {},
): Promise<WorkoutSession | null> {
  const summaries = loadSummariesFromLocalStorage(userId);
  const candidates = summaries.filter(
    (s) =>
      s.routeId === routeId &&
      s.id !== options.excludeId &&
      // #1425 (RR-27) FR3 — a row begun part-way is no ghost for the course.
      countsForRecords(s) &&
      !s.isActive &&
      !s.isGuest &&
      Number.isFinite(s.averagePace) &&
      s.averagePace > 0 &&
      s.sampleCount > 1,
  );
  const best = candidates.reduce<WorkoutSummary | null>(
    (acc, s) => (acc === null || s.averagePace < acc.averagePace ? s : acc),
    null,
  );
  if (!best) return null;
  const streams = await loadSessionStreams(best.id);
  const session = sessionFromSummary(best);
  if (streams) {
    session.samples = streams.samples;
    session.splits = streams.splits;
    if (streams.heartRateSamples !== undefined) {
      session.heartRateSamples = streams.heartRateSamples;
    }
    if (streams.heartRateAvg !== undefined) session.heartRateAvg = streams.heartRateAvg;
    if (streams.heartRateMax !== undefined) session.heartRateMax = streams.heartRateMax;
    if (streams.intervalBoundaries !== undefined) {
      session.intervalBoundaries = streams.intervalBoundaries;
    }
    if (streams.workoutProgress !== undefined) {
      session.workoutProgress = streams.workoutProgress;
    }
    if (streams.forceCurves !== undefined) session.forceCurves = streams.forceCurves;
    if (streams.strokes !== undefined) session.strokes = streams.strokes;
    if (streams.deviceSplits !== undefined) session.deviceSplits = streams.deviceSplits;
    if (streams.deviceSummary !== undefined) session.deviceSummary = streams.deviceSummary;
    if (streams.rrIntervals !== undefined) session.rrIntervals = streams.rrIntervals;
    if (streams.devices !== undefined) session.devices = streams.devices;
  }
  return session;
}

/**
 * Persist a completed workout session. Splits the session: summary to
 * localStorage (idempotent on id), streams to IndexedDB through the port.
 *
 * Save failures are observable (quota on the summary write, write failure
 * on the stream write) via `onSaveFailure` so the summary screen can light
 * the FR4 banner.
 */
export function saveSession(userId: string, session: WorkoutSession): void {
  if (!userId) return;
  const existing = loadSummariesFromLocalStorage(userId);
  const deduped = existing.filter((s) => s.id !== session.id);
  deduped.push(summaryOf(session));
  const ok = writeSummaries(userId, deduped);
  if (!ok) {
    emitSaveFailure({
      kind: 'quota-exceeded',
      message: 'summary write failed',
      sessionId: session.id,
      userId,
    });
  }
  // Streams write is best-effort and never blocks summary persistence.
  void Effect.runPromise(Effect.either(streamsPort.put(streamsOf(session)))).then((outcome) => {
    if (Either.isLeft(outcome)) {
      const tag = outcome.left._tag;
      const kind: WorkoutStoreSaveFailure['kind'] =
        tag === 'WorkoutStreamsUnavailable'
          ? 'streams-unavailable'
          : tag === 'WorkoutStreamsWriteFailed'
            ? 'streams-write'
            : 'unknown';
      emitSaveFailure({
        kind,
        message: outcome.left.message,
        sessionId: session.id,
        userId,
      });
      console.warn('[LocalStorageWorkoutStore] stream write failed:', outcome.left);
    }
  });
}

/**
 * Persist a finished row, if it is one that belongs in an athlete's history
 * (issue #221, R6). Guests and demo rows are dropped at the call-site.
 */
export function saveCompletedSession(
  userId: string,
  session: WorkoutSession,
  { isDemo }: { isDemo: boolean },
): void {
  if (isDemo || session.isGuest) return;
  saveSession(userId, session);
}

/**
 * Record that a stored row reached intervals.icu, and under which activity id
 * (issue #221, AC6.2). Only touches the summary; streams are untouched.
 */
export function markSessionUploaded(userId: string, sessionId: string, activityId: string): void {
  const summaries = loadSummariesFromLocalStorage(userId);
  const index = summaries.findIndex((s) => s.id === sessionId);
  if (index < 0) return;
  const existing = summaries[index];
  if (existing === undefined) return;
  summaries[index] = { ...existing, uploadedActivityId: activityId };
  writeSummaries(userId, summaries);
}

/**
 * Load all stored workout sessions for an authenticated user — summaries
 * only. Streams are empty arrays; callers that need samples read them
 * through `loadSessionStreams` (or `loadBestSessionOnRoute`).
 *
 * Kept sync and name-compatible so #955 FR5 (`bestPaceOnRoute`) and the
 * history list on `/search` continue to work without an `await`.
 */
export function loadSessions(userId: string): WorkoutSession[] {
  return loadSummariesFromLocalStorage(userId).map(sessionFromSummary);
}

/** Summaries only — the type-honest version of `loadSessions`. */
export function loadSummaries(userId: string): WorkoutSummary[] {
  return loadSummariesFromLocalStorage(userId);
}

/**
 * Remove all stored sessions for a user. Called on sign-out to clear
 * personal data from the browser. Clears both stores; the IDB wipe is
 * fire-and-forget so a slow database never blocks the UI.
 */
export function clearSessions(userId: string): void {
  if (!userId) return;
  try {
    localStorage.removeItem(storageKey(userId));
    localStorage.removeItem(legacyStorageKey(userId));
  } catch {
    // Ignore storage errors on clear.
  }
  // #1144: PBs are personal data too.
  clearProgress(userId);
  const summaries = loadSummariesFromLocalStorage(userId);
  for (const s of summaries) {
    void Effect.runPromise(Effect.either(streamsPort.delete(s.id)));
  }
}

/**
 * One-shot migration from the legacy whole-session layout. Idempotent — on a
 * browser that has already migrated, the legacy key is absent and the call
 * returns `{ migrated: 0 }` without touching anything.
 *
 * Writes summaries to the new localStorage key first, then schedules the
 * stream puts. Removes the legacy key only after the summary write succeeds
 * — so a crash mid-migration leaves the legacy key in place, and the next
 * boot retries.
 */
export async function migrateLegacyLocalStorage(userId: string): Promise<{ migrated: number }> {
  if (!userId) return { migrated: 0 };
  let raw: string | null;
  try {
    raw = localStorage.getItem(legacyStorageKey(userId));
  } catch {
    return { migrated: 0 };
  }
  if (!raw) return { migrated: 0 };
  let legacy: WorkoutSession[];
  try {
    const parsed = JSON.parse(raw, reviveDates) as unknown;
    if (!Array.isArray(parsed)) return { migrated: 0 };
    legacy = parsed as WorkoutSession[];
  } catch {
    return { migrated: 0 };
  }
  // Fold in any summaries already written to the new key (a half-migrated
  // run): new wins on id collision.
  const existingSummaries = loadSummariesFromLocalStorage(userId);
  const byId = new Map<string, WorkoutSummary>();
  for (const s of legacy) byId.set(s.id, summaryOf(s));
  for (const s of existingSummaries) byId.set(s.id, s);
  const ok = writeSummaries(userId, Array.from(byId.values()));
  if (!ok) return { migrated: 0 };
  try {
    localStorage.removeItem(legacyStorageKey(userId));
  } catch {
    // Legacy key removal is best-effort — the next migration call will catch it.
  }
  for (const session of legacy) {
    const streams = streamsOf(session);
    if (streams.samples.length === 0 && streams.splits.length === 0) continue;
    const outcome = await Effect.runPromise(Effect.either(streamsPort.put(streams)));
    if (Either.isLeft(outcome)) {
      console.warn('[LocalStorageWorkoutStore] migration stream put failed:', outcome.left);
    }
  }
  return { migrated: legacy.length };
}

/**
 * Utility for tests: the size of the summary blob for a user, in bytes.
 * Used by AC1 ("30 stored 60-minute sessions, localStorage under 100 kB").
 */
export function localStorageBytesFor(userId: string): number {
  if (!userId) return 0;
  try {
    const raw = localStorage.getItem(storageKey(userId));
    return raw ? new Blob([raw]).size : 0;
  } catch {
    return 0;
  }
}

// `HeartRateSample` and `Split` are re-exported so tests and callers don't
// have to reach into `types/index` for them.
export type { HeartRateSample, Split };
