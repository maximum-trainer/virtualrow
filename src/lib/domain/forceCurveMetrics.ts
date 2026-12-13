/**
 * Pure per-stroke force-curve metrics (#1137 FR3, FR4).
 *
 * The PM5's 0x003D force curve is a sequence of uint8 samples (0.1 lbf each on
 * the wire). Once the adapter reassembles the full stroke into Newtons, these
 * helpers derive the three numbers a coach reads off a curve: where the peak
 * sits on the drive, how smooth the pull is, and how similar it is to the
 * rolling mean of recent strokes.
 *
 * All helpers are framework-free and strict-typed per tsconfig.strict.json.
 */

/**
 * Index of the maximum-force sample as a fraction of the drive, 0..1.
 *
 * On a short or empty curve the function returns 0 (there is no meaningful
 * peak). Ties resolve to the first maximum encountered — that is what a
 * rower sees when the pull hits plateau right after the catch.
 */
export function peakPosition(curve: readonly number[]): number {
  if (curve.length < 2) return 0;
  let peakIndex = 0;
  let peak = curve[0] ?? 0;
  for (let i = 1; i < curve.length; i++) {
    const sample = curve[i] ?? 0;
    if (sample > peak) {
      peak = sample;
      peakIndex = i;
    }
  }
  return peakIndex / (curve.length - 1);
}

/**
 * Smoothness index = count of strict local maxima inside the curve
 * (excluding the two endpoints). A single-hump stroke scores 1; a bumpy
 * pull with multiple peaks scores higher. A flat or near-flat patch does
 * not add to the count — only a sample strictly greater than both of its
 * neighbours counts.
 */
export function smoothnessIndex(curve: readonly number[]): number {
  if (curve.length < 3) return 0;
  let maxima = 0;
  for (let i = 1; i < curve.length - 1; i++) {
    const prev = curve[i - 1] ?? 0;
    const sample = curve[i] ?? 0;
    const next = curve[i + 1] ?? 0;
    if (sample > prev && sample > next) maxima++;
  }
  return maxima;
}

/**
 * RMS of (curve - reference), after resampling the shorter of the two to the
 * longer's length with linear interpolation. The result is in the same units
 * as the inputs (Newtons when we feed force-curve samples). Zero means the
 * two curves are identical; higher means they drift apart.
 *
 * An empty or single-point input returns 0 — there is nothing to compare.
 */
export function rmsDifference(
  curve: readonly number[],
  reference: readonly number[],
): number {
  if (curve.length === 0 || reference.length === 0) return 0;
  const n = Math.max(curve.length, reference.length);
  if (n < 2) return Math.abs((curve[0] ?? 0) - (reference[0] ?? 0));
  let acc = 0;
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1);
    const a = sampleAt(curve, t);
    const b = sampleAt(reference, t);
    const d = a - b;
    acc += d * d;
  }
  return Math.sqrt(acc / n);
}

/**
 * Element-wise rolling mean of several curves, resampled to a shared length.
 * The output length is the longest input's length; each input is linearly
 * resampled to match before averaging. An empty input list returns an empty
 * curve.
 */
export function meanCurve(curves: readonly (readonly number[])[]): number[] {
  if (curves.length === 0) return [];
  let length = 0;
  for (const c of curves) if (c.length > length) length = c.length;
  if (length === 0) return [];
  const out = new Array<number>(length);
  for (let i = 0; i < length; i++) {
    const t = length === 1 ? 0 : i / (length - 1);
    let sum = 0;
    for (const c of curves) sum += sampleAt(c, t);
    out[i] = sum / curves.length;
  }
  return out;
}

/** Sample a curve at the normalised position t ∈ [0, 1] by linear interpolation. */
export function sampleAt(curve: readonly number[], t: number): number {
  if (curve.length === 0) return 0;
  if (curve.length === 1) return curve[0] ?? 0;
  const clamped = t <= 0 ? 0 : t >= 1 ? 1 : t;
  const pos = clamped * (curve.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, curve.length - 1);
  const frac = pos - lo;
  const a = curve[lo] ?? 0;
  const b = curve[hi] ?? 0;
  return a * (1 - frac) + b * frac;
}

// ---------------------------------------------------------------------------
// #1109 FR2 — the curve-shape measures pm5-force-logger scores against
// Valery Kleshnev's targets for elite rowers. Each is measured over the
// drive: the curve trimmed to the samples at or above
// DRIVE_THRESHOLD_SHARE of its peak, so the time channel's leading zeros
// and the low-force ends of a stroke do not count.
// ---------------------------------------------------------------------------

/** Force at or above this share of the peak counts as the drive. */
export const DRIVE_THRESHOLD_SHARE = 0.05;
/** Catch gradient and finish plateau are measured at this share of the peak. */
export const SHAPE_THRESHOLD_SHARE = 0.7;

/** Kleshnev's targets, as shares of the drive (pm5-force-logger's table). */
export const KLESHNEV_TARGETS = {
  /** Peak at or before 40 % of the drive; after 55 % is late. */
  peakPosition: { max: 0.4, late: 0.55 },
  /** Force reaches 70 % of peak within 17 % of the drive. */
  catchGradient: { max: 0.17 },
  /** Force stays above 70 % of peak for 28–40 % of the drive after the peak. */
  finishPlateau: { min: 0.28, max: 0.4 },
  /** Average ÷ peak force, 38–64 %; higher is a fuller curve. */
  rectangleIndex: { min: 0.38, max: 0.64 },
} as const;

export interface CurveShape {
  /** Newtons. */
  readonly peakForce: number;
  /** Mean over the drive, Newtons. */
  readonly averageForce: number;
  /** averageForce ÷ peakForce, 0..1. */
  readonly rectangleIndex: number;
  /** Where the peak falls, share of the drive, 0..1. */
  readonly peakPosition: number;
  /** Share of the drive before force first reaches 70 % of peak, 0..1. */
  readonly catchGradient: number;
  /** Share of the drive after the peak that force stays at or above 70 % of peak, 0..1. */
  readonly finishPlateau: number;
  /**
   * Peak position as handle travel from the catch, metres, when known: from
   * the point spacing on the distance channel, else from the PM5's drive
   * length on the time channel (an estimate). Absent otherwise.
   */
  readonly peakPositionMetres?: number;
}

/** [first, last] index of the drive, or null when the curve has no force. */
export function driveSpan(curve: readonly number[]): [number, number] | null {
  let peak = 0;
  for (const v of curve) if (v > peak) peak = v;
  if (!(peak > 0)) return null;
  const floor = peak * DRIVE_THRESHOLD_SHARE;
  let first = 0;
  while (first < curve.length && (curve[first] ?? 0) < floor) first++;
  let last = curve.length - 1;
  while (last > first && (curve[last] ?? 0) < floor) last--;
  return [first, last];
}

export function curveShape(
  curve: readonly number[],
  options: {
    readonly axis?: 'distance' | 'time' | undefined;
    /** Metres of handle travel per point on the distance channel. */
    readonly pointMetres?: number | undefined;
    /** The PM5's drive length for the stroke, metres. */
    readonly driveLength?: number | undefined;
  } = {},
): CurveShape | null {
  const span = driveSpan(curve);
  if (!span) return null;
  const [first, last] = span;
  const drive = curve.slice(first, last + 1);
  const n = drive.length;
  let peak = 0;
  let peakAt = 0;
  let sum = 0;
  drive.forEach((v, i) => {
    sum += v;
    if (v > peak) {
      peak = v;
      peakAt = i;
    }
  });
  const steps = Math.max(1, n - 1);
  const high = peak * SHAPE_THRESHOLD_SHARE;
  let reach = 0;
  while (reach < n && (drive[reach] ?? 0) < high) reach++;
  let hold = peakAt;
  while (hold + 1 < n && (drive[hold + 1] ?? 0) >= high) hold++;
  const peakPosition = n > 1 ? peakAt / steps : 0;
  const shape: CurveShape = {
    peakForce: peak,
    averageForce: sum / n,
    rectangleIndex: sum / n / peak,
    peakPosition,
    catchGradient: n > 1 ? reach / steps : 0,
    finishPlateau: n > 1 ? (hold - peakAt) / steps : 0,
  };
  if (options.axis === 'distance' && options.pointMetres && options.pointMetres > 0) {
    return { ...shape, peakPositionMetres: peakAt * options.pointMetres };
  }
  if (options.driveLength && options.driveLength > 0) {
    return { ...shape, peakPositionMetres: peakPosition * options.driveLength };
  }
  return shape;
}
