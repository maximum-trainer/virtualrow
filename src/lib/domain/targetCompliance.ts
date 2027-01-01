/**
 * How far a rolling mean sits outside a segment's target band (#1127 FR5,
 * #1139 FR2), one pure function per metric. Pulled out of
 * `WorkoutProgressController` so the panel's rule (`complianceOf` in
 * `workoutPlan.ts`) is fed by numbers judged here rather than by a hidden
 * branch inside the controller.
 *
 * Every deviation is a percentage: 0 inside the band. Pace, power and rate
 * are positive when too fast / too hard; heart rate is positive when too
 * high. Pure, framework-free.
 */
import type { WorkoutSegment } from '../types/index';

export const PACE_TARGET_TOLERANCE_PERCENT = 0;
export const POWER_TARGET_TOLERANCE_PERCENT = 10;
/**
 * #1139 FR2 — rate band tolerance, in spm. A segment that asks for r18–20
 * passes on a rolling mean of 17–21; outside that it goes "too-fast" or
 * "too-slow" with the "Rate down" / "Rate up" label.
 */
export const RATE_BAND_TOLERANCE_SPM = 1;

export interface Deviations {
  pace?: number;
  power?: number;
  hr?: number;
  rate?: number;
}

/** The rolling means a segment is judged on; a metric with no samples is undefined. */
export interface WindowMeans {
  readonly pace: number | undefined;
  readonly power: number | undefined;
  readonly hr: number | undefined;
  readonly rate: number | undefined;
}

/** The mean of the numbers among `values`; undefined when there are none. */
export function windowMean(values: readonly (number | undefined)[]): number | undefined {
  let sum = 0;
  let count = 0;
  for (const v of values) {
    if (typeof v === 'number') {
      sum += v;
      count++;
    }
  }
  return count > 0 ? sum / count : undefined;
}

/**
 * Pace is seconds per 500 m; lower is faster. "Positive = too fast" keeps
 * the old `deviationPercent` sign convention.
 */
export function paceDeviation(pace: number, targetMin: number, targetMax: number): number {
  const min = targetMin * (1 - PACE_TARGET_TOLERANCE_PERCENT / 100);
  const max = targetMax * (1 + PACE_TARGET_TOLERANCE_PERCENT / 100);
  if (pace < min) return ((min - pace) / min) * 100;
  if (pace > max) return -((pace - max) / max) * 100;
  return 0;
}

export function powerDeviation(power: number, target: number): number {
  const tolerance = target * (POWER_TARGET_TOLERANCE_PERCENT / 100);
  if (Math.abs(power - target) > tolerance) return ((power - target) / target) * 100;
  return 0;
}

export function heartRateDeviation(hr: number, targetMin: number, targetMax: number): number {
  if (hr < targetMin) return -((targetMin - hr) / targetMin) * 100;
  if (hr > targetMax) return ((hr - targetMax) / targetMax) * 100;
  return 0;
}

/**
 * #1139 FR2 — rate band judged with a ±1 spm tolerance so a rated r18–20
 * segment doesn't flicker on the monitor's half-spm quantisation of a rower
 * actually holding 20. Signed like pace/power: positive = too high a rate.
 */
export function rateDeviation(rate: number, targetMin: number, targetMax: number): number {
  const lo = targetMin - RATE_BAND_TOLERANCE_SPM;
  const hi = targetMax + RATE_BAND_TOLERANCE_SPM;
  if (rate > hi) return ((rate - hi) / hi) * 100;
  if (rate < lo) return -((lo - rate) / lo) * 100;
  return 0;
}

/** One deviation per target the segment sets and the window has a mean for. */
export function segmentDeviations(segment: WorkoutSegment, means: WindowMeans): Deviations {
  const deviations: Deviations = {};
  if (segment.targetPaceMin !== undefined && segment.targetPaceMax !== undefined && means.pace !== undefined) {
    deviations.pace = paceDeviation(means.pace, segment.targetPaceMin, segment.targetPaceMax);
  }
  if (segment.targetPower !== undefined && means.power !== undefined) {
    deviations.power = powerDeviation(means.power, segment.targetPower);
  }
  if (segment.targetHeartRateMin !== undefined && segment.targetHeartRateMax !== undefined && means.hr !== undefined) {
    deviations.hr = heartRateDeviation(means.hr, segment.targetHeartRateMin, segment.targetHeartRateMax);
  }
  if (segment.targetRateMin !== undefined && segment.targetRateMax !== undefined && means.rate !== undefined) {
    deviations.rate = rateDeviation(means.rate, segment.targetRateMin, segment.targetRateMax);
  }
  return deviations;
}

/** The deviations that were sampled, in pace, power, heart-rate, rate order. */
export function sampledDeviations(deviations: Deviations): number[] {
  return [deviations.pace, deviations.power, deviations.hr, deviations.rate].filter((v): v is number => v !== undefined);
}

/**
 * #1127 FR5 — the panel colours by the worst offender: the first sampled
 * deviation of the largest magnitude, or undefined when none was sampled.
 */
export function worstDeviation(sampled: readonly number[]): number | undefined {
  const worstMagnitude = sampled.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
  return sampled.find((v) => Math.abs(v) === worstMagnitude);
}

/** Whether the segment sets any target at all. */
export function segmentHasTargets(segment: WorkoutSegment): boolean {
  return (
    segment.targetPaceMin !== undefined ||
    segment.targetPower !== undefined ||
    segment.targetHeartRateMin !== undefined ||
    segment.targetRateMin !== undefined
  );
}
