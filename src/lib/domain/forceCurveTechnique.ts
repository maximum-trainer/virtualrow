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
import { curveShape, peakPosition, type CurveShape } from './forceCurveMetrics';
import { FORCE_CURVE_POINT_METRES } from './forceCurveGeometry';
import { techniqueNotes, type TechniqueSummary } from './techniqueNotes';

export interface IntervalTechnique {
  /** "Whole row" without boundaries, else "Interval n" counting work segments only. */
  readonly label: string;
  readonly strokeCount: number;
  readonly summary: TechniqueSummary;
  /** Mean of the per-stroke peak positions, 0..1 of the drive. */
  readonly meanPeakPosition: number;
  readonly notes: readonly string[];
  /**
   * #1109 FR2/FR3 — the interval's mean curve shape (each measure averaged
   * over its strokes); `peakPositionMetres` only when every stroke knew it.
   * Null when no stroke had force.
   */
  readonly shape: CurveShape | null;
}

/** Mean of each shape measure over the strokes that have one. */
export function meanShape(strokes: readonly ForceCurveStroke[]): CurveShape | null {
  const shapes = strokes
    .map((s) => curveShape(s.curve, { axis: s.axis, pointMetres: FORCE_CURVE_POINT_METRES, driveLength: s.driveLength }))
    .filter((x): x is CurveShape => x !== null);
  if (shapes.length === 0) return null;
  const mean = (pick: (x: CurveShape) => number): number => shapes.reduce((a, x) => a + pick(x), 0) / shapes.length;
  const base: CurveShape = {
    peakForce: mean((x) => x.peakForce),
    averageForce: mean((x) => x.averageForce),
    rectangleIndex: mean((x) => x.rectangleIndex),
    peakPosition: mean((x) => x.peakPosition),
    catchGradient: mean((x) => x.catchGradient),
    finishPlateau: mean((x) => x.finishPlateau),
  };
  const metres = shapes.map((x) => x.peakPositionMetres);
  if (metres.every((m): m is number => m !== undefined)) {
    return { ...base, peakPositionMetres: metres.reduce((a, m) => a + m, 0) / metres.length };
  }
  return base;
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

function summarise(label: string, strokes: readonly ForceCurveStroke[]): IntervalTechnique {
  const curves = strokes.map((s) => s.curve);
  const summary = summariseForceCurves(curves);
  const peaks = curves.map((c) => peakPosition(c));
  const meanPeakPosition = peaks.length === 0 ? 0 : peaks.reduce((a, p) => a + p, 0) / peaks.length;
  return {
    label,
    strokeCount: curves.length,
    summary,
    meanPeakPosition,
    notes: techniqueNotes(summary),
    shape: meanShape(strokes),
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
    return [summarise('Whole row', usable)];
  }
  const segments = segmentsOf(boundaries, trailing);
  const groups: ForceCurveStroke[][] = segments.map(() => []);
  for (const stroke of usable) {
    let index = segments.findIndex((seg) => stroke.t <= seg.endTime);
    if (index < 0) index = segments.length - 1;
    groups[index]?.push(stroke);
  }
  const out: IntervalTechnique[] = [];
  let workNumber = 0;
  segments.forEach((segment, i) => {
    if (segment.intensity !== 'active') return;
    workNumber += 1;
    const group = groups[i] ?? [];
    if (group.length === 0) return;
    out.push(summarise(`Interval ${workNumber}`, group));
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
  record(
    curve: readonly number[] | undefined,
    t: number,
    distance: number,
    extra: { readonly axis?: 'distance' | 'time' | undefined; readonly driveLength?: number | undefined } = {},
  ): boolean {
    if (!curve || curve === this.last || curve.length === 0) return false;
    this.last = curve;
    const stroke: ForceCurveStroke = { t, distance, curve: [...curve] };
    if (extra.axis) stroke.axis = extra.axis;
    if (extra.driveLength !== undefined && extra.driveLength > 0) stroke.driveLength = extra.driveLength;
    this.strokes.push(stroke);
    return true;
  }

  getStrokes(): ForceCurveStroke[] {
    return this.strokes;
  }
}

/**
 * #1137 FR5 — the row's curves as a JSON sidecar to the FIT file.
 *
 * The FIT file also carries every curve, resampled to one point count per
 * file, as the RITA rowing standard's field 60 (`fitForceCurves.ts`). This
 * file keeps each stroke's own PM5 points unresampled, which the standard
 * allows as a companion file (§6.6).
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
