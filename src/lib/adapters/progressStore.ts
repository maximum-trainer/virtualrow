// #1144 — the rower's progression: PBs by standard piece (FR1), the PB
// badges in history (FR2), and lifetime metres for the Thames journey
// (FR5/FR6).
//
// the maintainer 12-12: only rows saved in VirtualRow count (this device's summaries
// and their 1 Hz streams). The PB record lives in localStorage next to the
// summaries, keyed by user; it is rebuilt from history when missing, so a
// browser that rowed before #1144 gets its PBs on the first Progress visit.

import { countsForRecords } from '../domain/startAlongside';
import type { WorkoutSession, WorkoutSummary } from '../types';
import { bestEffortsOf, mergePersonalBests, type PersonalBest, type PieceId } from '../domain/bestEfforts';
import { unlocksBetween, type Journey, type JourneyStage } from '../domain/journeys';

const KEY_PREFIX = 'virtualrow:progress:';
const VERSION = 1;

export interface ProgressRecord {
  readonly version: number;
  readonly bests: readonly PersonalBest[];
  /** Pieces each row set a PB on when it was rowed (history badges). */
  readonly pbsBySession: Readonly<Record<string, readonly PieceId[]>>;
}

export interface RowProgress {
  /** PBs this row set, each carrying the value it beat. */
  readonly improved: readonly PersonalBest[];
  /** Journey stages this row opened. */
  readonly unlocked: readonly JourneyStage[];
}

const key = (userId: string): string => `${KEY_PREFIX}${userId}`;

const empty = (): ProgressRecord => ({ version: VERSION, bests: [], pbsBySession: {} });

/** The stored record, or `null` when this browser has none yet. */
export function loadProgress(userId: string): ProgressRecord | null {
  try {
    const raw = localStorage.getItem(key(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ProgressRecord>;
    if (parsed.version !== VERSION || !Array.isArray(parsed.bests)) return null;
    return { version: VERSION, bests: parsed.bests, pbsBySession: parsed.pbsBySession ?? {} };
  } catch {
    return null;
  }
}

function saveProgress(userId: string, record: ProgressRecord): void {
  try {
    localStorage.setItem(key(userId), JSON.stringify(record));
  } catch (err) {
    console.warn('[progressStore] save failed:', err);
  }
}

export function clearProgress(userId: string): void {
  try {
    localStorage.removeItem(key(userId));
  } catch {
    // Ignore storage errors on clear.
  }
}

const startMs = (s: { startTime: Date | string | number }): number => new Date(s.startTime).getTime();

/** Lifetime metres over the saved rows. */
export const lifetimeMetres = (summaries: readonly Pick<WorkoutSummary, 'distance'>[]): number =>
  summaries.reduce((sum, s) => sum + (Number.isFinite(s.distance) ? s.distance : 0), 0);

const fold = (
  record: ProgressRecord,
  sessionId: string,
  achievedAt: number,
  samples: WorkoutSession['samples'],
): { record: ProgressRecord; improved: PersonalBest[] } => {
  if (record.pbsBySession[sessionId]) return { record, improved: [] };
  const { bests, improved } = mergePersonalBests(record.bests, bestEffortsOf(samples ?? []), sessionId, achievedAt);
  return {
    record: {
      version: VERSION,
      bests,
      pbsBySession: { ...record.pbsBySession, [sessionId]: improved.map((b) => b.pieceId) },
    },
    improved,
  };
};

/**
 * Fold a just-finished, saved row into the PBs and the journey. `history` is
 * the saved summaries including this row. Counting the same row twice is a
 * no-op for PBs.
 */
export function recordCompletedRow(
  userId: string,
  session: Pick<WorkoutSession, 'id' | 'startTime' | 'samples' | 'distance' | 'startOffsetM'>,
  history: readonly Pick<WorkoutSummary, 'id' | 'distance'>[],
  journey: Journey,
): RowProgress {
  const current = loadProgress(userId) ?? empty();
  // #1425 (RR-27) FR3 — a row begun part-way sets no PB (and so no ranking);
  // its metres still count toward the journey.
  const { record, improved } = countsForRecords(session)
    ? fold(current, session.id, startMs(session), session.samples)
    : { record: current, improved: [] };
  saveProgress(userId, record);
  const after = lifetimeMetres(history.some((s) => s.id === session.id) ? history : [...history, session]);
  const before = after - (Number.isFinite(session.distance) ? session.distance : 0);
  return { improved, unlocked: unlocksBetween(journey, before, after) };
}

/**
 * Rebuild the record from every saved row, oldest first, reading each row's
 * stream. Used when this browser has no record yet.
 */
export async function rebuildProgress(
  userId: string,
  summaries: readonly WorkoutSummary[],
  loadSamples: (sessionId: string) => Promise<WorkoutSession['samples'] | null>,
): Promise<ProgressRecord> {
  let record = empty();
  for (const s of [...summaries].sort((a, b) => startMs(a) - startMs(b))) {
    if (s.isActive || !countsForRecords(s)) continue;
    const samples = (await loadSamples(s.id)) ?? [];
    record = fold(record, s.id, startMs(s), samples).record;
  }
  saveProgress(userId, record);
  return record;
}
