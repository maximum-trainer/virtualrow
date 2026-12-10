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
