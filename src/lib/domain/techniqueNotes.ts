/**
 * Plain-language technique notes from aggregated force-curve metrics (#1137 FR4).
 *
 * Rules are intentionally boring: a coach reads a mean curve and says "peak
 * late", "flat shoulder", "ragged pull". These are the three commonest calls,
 * and the only ones we commit to in this pass. Thresholds are the ones the maintainer
 * agreed in #1137 — an explicit D in the PR body lets him tune them.
 */

import { peakPosition, smoothnessIndex } from './forceCurveMetrics';

export interface TechniqueSummary {
  /** Average curve across the interval (Newtons). */
  readonly meanCurve: readonly number[];
  /** RMS consistency to the rolling mean, Newtons. Low is consistent. */
  readonly consistencyRms: number;
  /** Histogram of peak positions (fractions 0..1), 10 bins. */
  readonly peakPositionHistogram: readonly number[];
}

/**
 * Up to three fixed-rule notes on the interval. In priority order:
 * 1. Late peak (peak at ≥ 60% of drive on the mean curve).
 * 2. Ragged pull (smoothness index ≥ 3 on the mean curve).
 * 3. Low consistency (RMS over ⅕ of the mean peak).
 */
export function techniqueNotes(summary: TechniqueSummary): string[] {
  const notes: string[] = [];
  const peak = peakPosition(summary.meanCurve);
  if (peak >= 0.6) {
    notes.push('Peak force late: drive with the legs first, then swing the back.');
  }
  const smoothness = smoothnessIndex(summary.meanCurve);
  if (smoothness >= 3) {
    notes.push('Ragged pull: aim for one smooth hump through the drive.');
  }
  const peakForce = summary.meanCurve.reduce((m, s) => (s > m ? s : m), 0);
  if (peakForce > 0 && summary.consistencyRms / peakForce > 0.2) {
    notes.push('Strokes vary stroke-to-stroke: lock the rhythm with the catch.');
  }
  return notes;
}

/** 10-bin histogram of peak positions. Each bin covers 10% of the drive. */
export function peakPositionHistogram(peaks: readonly number[]): number[] {
  const bins = new Array<number>(10).fill(0);
  for (const p of peaks) {
    const clamped = p <= 0 ? 0 : p >= 1 ? 1 : p;
    let bin = Math.floor(clamped * 10);
    if (bin > 9) bin = 9;
    bins[bin] = (bins[bin] ?? 0) + 1;
  }
  return bins;
}
