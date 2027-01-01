// #1608 FR1 — the row so far, as the pause card shows it.
//
// Every figure here is the one the summary shows for the same row (AC1):
// the average split is `WorkoutService.endSession`'s rule, the average
// watts the summary's mean over the 1 Hz samples, the average heart rate
// the time-weighted mean `endSession` persists. Both read these helpers, so
// the card and the summary cannot drift apart.
//
// Pure and framework-free.

import type { ActivitySample, HeartRateSample, WorkoutSession } from '../types/index';

/**
 * #1127 FR2 — time-weighted mean bpm over the row. Each sample's weight is
 * the elapsed time back to the previous sample, clamped to 10 s so a pause
 * (BLE dropped, the row was paused with HR still broadcasting) cannot let a
 * single sample claim ten minutes. The first sample weighs one second,
 * which lets a one-sample session still report an average.
 */
export function timeWeightedMeanBpm(samples: HeartRateSample[]): number {
  if (samples.length === 0) return 0;
  // Degenerate timestamps (every sample shares the same ms, which can happen
  // in synchronous test harnesses) fall back to the plain mean — nothing in
  // the timestamps tells us how long each sample stood for, so weighting by
  // them would just amplify noise. One real second of spread between the
  // first and last sample is enough to treat timestamps as meaningful.
  const first = samples[0];
  const last = samples[samples.length - 1];
  const spanMs =
    first && last ? last.timestamp.getTime() - first.timestamp.getTime() : 0;
  if (spanMs < 1000) {
    return samples.reduce((s, v) => s + v.bpm, 0) / samples.length;
  }
  const MAX_WEIGHT_SECONDS = 10;
  let totalWeight = 0;
  let weightedSum = 0;
  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    if (!sample) continue;
    let weight = 1;
    if (i > 0) {
      const prev = samples[i - 1];
      if (prev) {
        const deltaMs = sample.timestamp.getTime() - prev.timestamp.getTime();
        // A delta of zero means "same ms as the previous sample" — use a
        // 0.25 s nominal weight (4 Hz PM5 broadcast) rather than clamping
        // to a floor that would let a burst of coincident samples dominate.
        if (deltaMs > 0) {
          weight = Math.min(MAX_WEIGHT_SECONDS, deltaMs / 1000);
        } else {
          weight = 0.25;
        }
      }
    }
    totalWeight += weight;
    weightedSum += sample.bpm * weight;
  }
  return totalWeight > 0 ? weightedSum / totalWeight : 0;
}

/**
 * Average split, seconds per 500 m to a tenth, from the row's own distance
 * and time (#1122 FR2). Null before any distance or time.
 */
export function sessionAveragePace(distanceM: number, durationS: number): number | null {
  if (!(distanceM > 0) || !(durationS > 0)) return null;
  return Math.round((durationS / (distanceM / 500)) * 10) / 10;
}

/** The rounded mean of one field over the samples that carry it; null when none do. */
export function roundedMean(
  samples: readonly ActivitySample[],
  pick: (sample: ActivitySample) => number | undefined,
): number | null {
  let sum = 0;
  let n = 0;
  for (const sample of samples) {
    const value = pick(sample);
    if (value === undefined) continue;
    sum += value;
    n += 1;
  }
  return n === 0 ? null : Math.round(sum / n);
}

export interface RowSoFar {
  readonly distanceM: number;
  readonly durationS: number;
  readonly averagePace: number | null;
  readonly averagePower: number | null;
  readonly averageSpm: number | null;
  readonly strokes: number | null;
  readonly averageHr: number | null;
}

export function rowSoFar(
  session: Pick<WorkoutSession, 'distance' | 'duration' | 'samples' | 'heartRateSamples'>,
): RowSoFar {
  let strokes: number | null = null;
  for (const s of session.samples) {
    if (s.strokeCount !== undefined && (strokes === null || s.strokeCount > strokes)) strokes = s.strokeCount;
  }
  const hr = session.heartRateSamples ?? [];
  return {
    distanceM: session.distance,
    durationS: session.duration,
    averagePace: sessionAveragePace(session.distance, session.duration),
    averagePower: roundedMean(session.samples, (s) => s.power),
    averageSpm: roundedMean(session.samples, (s) => s.cadence),
    strokes,
    averageHr: hr.length > 0 ? Math.round(timeWeightedMeanBpm(hr)) : null,
  };
}
