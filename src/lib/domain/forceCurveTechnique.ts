/**
 * Per-interval technique breakdown for the post-row summary (#1137 FR4).
 *
 * Groups a row's recorded stroke curves by structured-workout interval and
 * summarises each group with `summariseForceCurves` + `techniqueNotes`.
 *
 * An `IntervalBoundary` marks the END of a segment and carries that
 * segment's intensity, so segment i covers (boundary[i-1].time,
 * boundary[i].time] and whatever follows the last boundary is the segment
 * the row ended in. Strokes in a rest segment are paddling, not technique,
 * so rest segments are left out. A row with no boundaries is one group.
 *
 * Pure and framework-free (strict under tsconfig.strict.json).
 */

import type { ForceCurveStroke, IntervalBoundary } from '../types/index';
import { summariseForceCurves } from './forceCurveInterval';
import { peakPosition } from './forceCurveMetrics';
import { techniqueNotes, type TechniqueSummary } from './techniqueNotes';

export interface IntervalTechnique {
  /** "Whole row" without boundaries, else "Interval n" counting work segments only. */
  readonly label: string;
  readonly strokeCount: number;
  readonly summary: TechniqueSummary;
  /** Mean of the per-stroke peak positions, 0..1 of the drive. */
  readonly meanPeakPosition: number;
  readonly notes: readonly string[];
}

interface Segment {
  readonly endTime: number;
  readonly intensity: 'active' | 'rest';
}

function segmentsOf(
  boundaries: readonly IntervalBoundary[],
  trailing: 'active' | 'rest',
): Segment[] {
  const sorted = [...boundaries].sort((a, b) => a.time - b.time);
  const segments: Segment[] = sorted.map((b) => ({ endTime: b.time, intensity: b.intensity }));
  // The segment the row ended in has no boundary of its own: the caller
  // says what it was (see `trailingIntensity`).
  segments.push({ endTime: Number.POSITIVE_INFINITY, intensity: trailing });
  return segments;
}

/**
 * What the segment after the last boundary was, from the row's final
 * workout progress: nothing worth reading once the plan completed (the
 * controller stamps a boundary for the last segment too, so anything after
 * it is paddling), a rest if the row ended in one, otherwise work.
 */
export function trailingIntensity(
  progress: { readonly isComplete?: boolean; readonly currentSegment: { readonly type: string } } | undefined,
): 'active' | 'rest' {
  if (!progress) return 'active';
  if (progress.isComplete) return 'rest';
  return progress.currentSegment.type === 'rest' ? 'rest' : 'active';
}

function summarise(label: string, curves: readonly (readonly number[])[]): IntervalTechnique {
  const summary = summariseForceCurves(curves);
  const peaks = curves.map((c) => peakPosition(c));
  const meanPeakPosition = peaks.length === 0 ? 0 : peaks.reduce((a, p) => a + p, 0) / peaks.length;
  return {
    label,
    strokeCount: curves.length,
    summary,
    meanPeakPosition,
    notes: techniqueNotes(summary),
  };
}

/**
 * One `IntervalTechnique` per work interval that has at least one stroke,
 * in row order. Empty when there are no strokes.
 */
export function techniqueByInterval(
  strokes: readonly ForceCurveStroke[],
  boundaries: readonly IntervalBoundary[] = [],
  trailing: 'active' | 'rest' = 'active',
): IntervalTechnique[] {
  const usable = strokes.filter((s) => s.curve.length >= 2);
  if (usable.length === 0) return [];
  if (boundaries.length === 0) {
    return [summarise('Whole row', usable.map((s) => s.curve))];
  }
  const segments = segmentsOf(boundaries, trailing);
  const groups: number[][][] = segments.map(() => []);
  for (const stroke of usable) {
    let index = segments.findIndex((seg) => stroke.t <= seg.endTime);
    if (index < 0) index = segments.length - 1;
    groups[index]?.push(stroke.curve);
  }
  const out: IntervalTechnique[] = [];
  let workNumber = 0;
  segments.forEach((segment, i) => {
    if (segment.intensity !== 'active') return;
    workNumber += 1;
    const curves = groups[i] ?? [];
    if (curves.length === 0) return;
    out.push(summarise(`Interval ${workNumber}`, curves));
  });
  return out;
}

/**
 * Remember each stroke's curve once. The PM5 adapter leaves the last curve
 * on every frame until the next stroke completes, so identity (not value)
 * is what tells a new stroke from a repeated frame.
 */
export class ForceCurveRecorder {
  private last: readonly number[] | null = null;
  private strokes: ForceCurveStroke[] = [];

  reset(): void {
    this.last = null;
    this.strokes = [];
  }

  /** True when `curve` was a new stroke and was recorded. */
  record(curve: readonly number[] | undefined, t: number, distance: number): boolean {
    if (!curve || curve === this.last || curve.length === 0) return false;
    this.last = curve;
    this.strokes.push({ t, distance, curve: [...curve] });
    return true;
  }

  getStrokes(): ForceCurveStroke[] {
    return this.strokes;
  }
}

/**
 * #1137 FR5 — the row's curves as a JSON sidecar to the FIT file.
 *
 * Why not a FIT developer field: a FIT field's size is fixed by its
 * definition message, but every PM5 stroke has its own point count, so each
 * stroke would need a new definition (or a resampled, padded array that no
 * longer has the PM5's points), and no reader we upload to (intervals.icu,
 * Garmin Connect, the C2 Logbook) shows array developer fields. The FIT keeps
 * the per-stroke numbers it already carries (#1004: peak and average force,
 * drive length, work); the curves live with the row's streams in IndexedDB
 * and download as this file.
 */
export const FORCE_CURVE_SIDECAR_FORMAT = 'virtualrow-force-curves';
export const FORCE_CURVE_SIDECAR_VERSION = 1;

export interface ForceCurveSidecar {
  readonly format: typeof FORCE_CURVE_SIDECAR_FORMAT;
  readonly version: typeof FORCE_CURVE_SIDECAR_VERSION;
  readonly sessionId: string;
  readonly startTime: string;
  readonly units: 'N';
  /** `t` in seconds and `distance` in metres since the row started. */
  readonly strokes: readonly ForceCurveStroke[];
}

export function forceCurveSidecar(
  sessionId: string,
  startTime: Date,
  strokes: readonly ForceCurveStroke[],
): ForceCurveSidecar {
  return {
    format: FORCE_CURVE_SIDECAR_FORMAT,
    version: FORCE_CURVE_SIDECAR_VERSION,
    sessionId,
    startTime: new Date(startTime).toISOString(),
    units: 'N',
    strokes: strokes.map((s) => ({
      t: Math.round(s.t * 100) / 100,
      distance: Math.round(s.distance * 10) / 10,
      curve: s.curve.map((n) => Math.round(n * 10) / 10),
    })),
  };
}
