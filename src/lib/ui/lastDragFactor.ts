/**
 * #1147 FR2 — the drag factor of the rower's most recent saved row that has
 * one (from the PM5 end-of-workout summary, 0x0039). Stands in on the Row
 * screen until the PM5 answers a live read. Null for guests and for rowers
 * with no PM5 rows yet.
 */
import { loadSummaries } from '../adapters/localStorageWorkoutStore';
import type { WorkoutSummary } from '../types/index';

export function latestDragFactor(summaries: readonly Pick<WorkoutSummary, 'startTime' | 'dragFactor'>[]): number | null {
  let best: { at: number; df: number } | null = null;
  for (const s of summaries) {
    const df = s.dragFactor;
    if (typeof df !== 'number' || !(df > 0)) continue;
    const at = new Date(s.startTime).getTime();
    if (!Number.isFinite(at)) continue;
    if (!best || at > best.at) best = { at, df };
  }
  return best?.df ?? null;
}

export function lastDragFactorFor(userId: string | null | undefined): number | null {
  if (!userId) return null;
  try {
    return latestDragFactor(loadSummaries(userId));
  } catch {
    return null;
  }
}
