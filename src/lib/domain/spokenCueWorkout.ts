// #1138 FR1 — what a running structured workout tells the spoken-cue
// controller: which segment the rower is on (so a new one is announced and
// the ten-second warning fires before it ends) and which way to correct when
// they are off target ("rate up two", "ease off").
//
// Laws (property-tested in src/__tests__/domain/spokenCueWorkout.test.ts):
// - `secondsToBoundary` is never negative; it is null when it cannot be known.
// - "Interval N" counts only work segments, so N runs 1…(work segments).
// - A prompt is given only when the rower is off target on a targeted,
//   non-rest segment, and it points the same way as the deviation.

import type { WorkoutProgress, WorkoutSegment } from '../types/index';
import type { SpokenCueInputs } from './spokenCues';

export type SpokenInterval = NonNullable<SpokenCueInputs['interval']>;
export type SpokenCompliancePrompt = NonNullable<SpokenCueInputs['compliancePrompt']>;

const isWork = (segment: WorkoutSegment): boolean =>
  segment.type === 'work' || segment.type === 'interval';

const hasTarget = (segment: WorkoutSegment): boolean =>
  segment.targetPaceMin !== undefined ||
  segment.targetPower !== undefined ||
  segment.targetHeartRateMin !== undefined ||
  segment.targetRateMin !== undefined;

const segmentName = (segments: readonly WorkoutSegment[], index: number): string => {
  const segment = segments[index];
  switch (segment?.type) {
    case 'warmup':
      return 'Warm up';
    case 'cooldown':
      return 'Cool down';
    case 'rest':
      return 'Rest';
    default: {
      let ordinal = 0;
      for (let i = 0; i <= index && i < segments.length; i++) {
        const s = segments[i];
        if (s && isWork(s)) ordinal++;
      }
      return `Interval ${Math.max(1, ordinal)}`;
    }
  }
};

const secondsLeft = (
  progress: WorkoutProgress,
  splitSecondsPer500: number | null,
): number | null => {
  const segment = progress.currentSegment;
  if (typeof segment.duration === 'number' && segment.duration > 0) {
    return Math.max(0, segment.duration - progress.segmentElapsedTime);
  }
  if (typeof segment.distance === 'number' && segment.distance > 0) {
    if (splitSecondsPer500 === null || !Number.isFinite(splitSecondsPer500) || splitSecondsPer500 <= 0) {
      return null;
    }
    const done = Math.min(100, Math.max(0, progress.segmentProgress)) / 100;
    const metresLeft = segment.distance * (1 - done);
    return metresLeft * (splitSecondsPer500 / 500);
  }
  return null;
};

/**
 * The controller's `interval` input for the running workout, or null when no
 * workout is running. `segments` is the expanded plan (repeats unrolled), in
 * rowing order, as `CurrentWorkoutStore.segments` gives it.
 */
export const spokenInterval = (
  progress: WorkoutProgress | null,
  segments: readonly WorkoutSegment[],
  splitSecondsPer500: number | null,
): SpokenInterval | null => {
  if (!progress) return null;
  const complete = progress.isComplete === true;
  return {
    index: progress.currentSegmentIndex,
    inRest: progress.currentSegment.type === 'rest',
    secondsToBoundary: complete ? null : secondsLeft(progress, splitSecondsPer500),
    name: segmentName(segments, progress.currentSegmentIndex),
    complete,
  };
};

const dominant = (
  deviations: WorkoutProgress['deviations'],
): 'pace' | 'power' | 'hr' | 'rate' | undefined => {
  if (!deviations) return undefined;
  let best: 'pace' | 'power' | 'hr' | 'rate' | undefined;
  let bestMag = 0;
  for (const metric of ['pace', 'power', 'hr', 'rate'] as const) {
    const value = deviations[metric];
    if (typeof value !== 'number') continue;
    if (Math.abs(value) > bestMag) {
      bestMag = Math.abs(value);
      best = metric;
    }
  }
  return best;
};

/**
 * The correction to speak, matching the block panel's badge (#1127, #1139):
 * a rate band asks for the rate, everything else for effort. Deviations are
 * signed positive = above the band (too fast, too much power, HR too high).
 */
export const spokenCompliancePrompt = (
  progress: WorkoutProgress | null,
): SpokenCompliancePrompt | null => {
  if (!progress || progress.isComplete === true) return null;
  const segment = progress.currentSegment;
  if (segment.type === 'rest' || !hasTarget(segment)) return null;
  if (progress.isOnTarget !== false) return null;
  const deviation = progress.deviationPercent ?? 0;
  if (deviation === 0 || !Number.isFinite(deviation)) return null;
  const tooHigh = deviation > 0;
  if (dominant(progress.deviations) === 'rate') return tooHigh ? 'rate down' : 'rate up';
  return tooHigh ? 'ease off' : 'push on';
};
