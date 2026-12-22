/**
 * #1606 — the split tile's second line: how far the rower is from the pace
 * band of the current workout segment, e.g. "2.4 s faster".
 *
 * Read from the same rolling pace mean (`WorkoutProgress.paceWindowMean`)
 * and the same band the workout panel's compliance word is judged on
 * (`workoutProgress.ts`), and silent while that word says "Settling…", so
 * the tile and the panel never disagree (FR1, AC2).
 */
import type { WorkoutProgress, WorkoutSegment } from '../types/index';

export type PaceTargetGap =
  | { readonly kind: 'on'; readonly text: string; readonly label: string }
  | { readonly kind: 'faster' | 'slower'; readonly seconds: number; readonly text: string; readonly label: string };

/** Seconds as the tile shows them: tenths under 10 s, whole seconds above. */
const formatSeconds = (s: number): string => (s < 9.95 ? s.toFixed(1) : `${Math.round(s)}`);

/**
 * The gap, or null when the segment has no pace band (FR3), while the
 * compliance is still settling, or before any pace sample.
 */
export const paceTargetGap = (
  progress: Pick<WorkoutProgress, 'isOnTarget' | 'paceWindowMean' | 'deviations'> | null | undefined,
  segment: Pick<WorkoutSegment, 'targetPaceMin' | 'targetPaceMax'> | null | undefined,
): PaceTargetGap | null => {
  if (!progress || !segment) return null;
  const { targetPaceMin: min, targetPaceMax: max } = segment;
  if (min === undefined || max === undefined) return null;
  if (progress.isOnTarget === null) return null;
  const pace = progress.paceWindowMean;
  const deviation = progress.deviations?.pace;
  if (pace === undefined || deviation === undefined || !Number.isFinite(pace)) return null;
  // The side comes from the pace deviation the panel was judged on (positive
  // is too fast); the seconds from the same mean to the band's near edge.
  if (deviation > 0) {
    const seconds = Math.max(0, min - pace);
    const n = formatSeconds(seconds);
    return { kind: 'faster', seconds, text: `${n} s faster`, label: `${n} seconds faster than the target pace` };
  }
  if (deviation < 0) {
    const seconds = Math.max(0, pace - max);
    const n = formatSeconds(seconds);
    return { kind: 'slower', seconds, text: `${n} s slower`, label: `${n} seconds slower than the target pace` };
  }
  return { kind: 'on', text: 'on target', label: 'On the target pace' };
};

/** #1607 FR3 — the split the trends draw a target line at: the band's middle, or null without a band. */
export const targetSplitOf = (
  segment: Pick<WorkoutSegment, 'targetPaceMin' | 'targetPaceMax'> | null | undefined,
): number | null => {
  const min = segment?.targetPaceMin;
  const max = segment?.targetPaceMax;
  if (min === undefined || max === undefined) return min ?? max ?? null;
  return (min + max) / 2;
};
