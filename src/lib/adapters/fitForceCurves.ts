/**
 * Handle force curves for the FIT file, in the Rowing Industry Trade
 * Association's rowing data standard (RITA FIT standard v1.0, §6): developer
 * field 60 `HandleForceCurve` plus the axis fields 90-92, under the standard's
 * own application id. Readers that know the standard (OpenRowingMonitor,
 * Rowsandall, intervals.icu once it adopts it) read the curve without knowing
 * anything about VirtualRow.
 *
 * This module only decides WHAT goes on which record: which 1 Hz record
 * carries which stroke's curve, resampled to one fixed point count, and the
 * axis that describes it. `fitEncoderService` writes the bytes.
 *
 * The standard lets a curve sit on a time-sampled record only when "each
 * Record carrying a curve describes exactly one stroke" (§6.1). A curve goes
 * on the first record at or after the moment its stroke completed, and at
 * most one curve goes on a record: two strokes inside one second (a rate
 * over 60) keep the later one.
 */
import type { ActivitySample, ForceCurveStroke } from '../types/index';

/** The standard's application id: uuid5(NAMESPACE_DNS, "rowingdata"). */
export const RITA_APPLICATION_ID: readonly number[] = [
  0x89, 0xe8, 0x61, 0x58, 0x6d, 0x47, 0x5c, 0x98, 0x9d, 0x46, 0x7d, 0x29, 0x43, 0x7f, 0x27, 0xb9,
];

/** Protocol version written in developer_data_id.application_version (§1.5). */
export const RITA_PROTOCOL_VERSION = 1;

/** Fixed developer field ids from the standard's registry (§6.2, §6.3). */
export const RITA_FIELD = {
  handleForceCurve: 60,
  abscissaType: 90,
  sampleInterval: 91,
  pointCount: 92,
} as const;

/** InstrokeAbscissaType values (§6.3). 0 (unknown) is never written. */
export const ABSCISSA = {
  timeUniformMs: 1,
  handleDistanceUniformMm: 2,
} as const;

/** FIT caps a field at 255 bytes, so a UINT16 curve holds at most 127 points (§6.5). */
export const MAX_CURVE_POINTS = 127;

/** Stored value is newtons × 10 (§6.4); 65535 is reserved for a missing sample. */
export const CURVE_SCALE = 10;
const CURVE_MAX_STORED = 65534;

export interface RecordCurve {
  /** Index into the session's samples (and so into the record rows). */
  recordIndex: number;
  /** Force in newtons, exactly `pointCount` points, uniformly spaced. */
  curve: number[];
  abscissaType: (typeof ABSCISSA)[keyof typeof ABSCISSA];
  /** Millimetres or milliseconds between points, per `abscissaType`. */
  sampleInterval: number;
}

/**
 * Linear resample of `curve` to `count` uniformly spaced points, end points
 * kept. A one-point curve is repeated.
 */
export function resampleCurve(curve: readonly number[], count: number): number[] {
  if (curve.length === 0 || count <= 0) return [];
  if (curve.length === 1 || count === 1) return Array.from({ length: count }, () => curve[0] ?? 0);
  const out: number[] = [];
  const step = (curve.length - 1) / (count - 1);
  for (let i = 0; i < count; i++) {
    const x = i * step;
    const lo = Math.floor(x);
    const hi = Math.min(lo + 1, curve.length - 1);
    const a = curve[lo] ?? 0;
    const b = curve[hi] ?? 0;
    out.push(a + (b - a) * (x - lo));
  }
  return out;
}

/** Newtons to the stored UINT16: ×10, negatives to 0, clipped below the invalid value. */
export function storedCurveValue(newtons: number): number {
  const stored = Math.round(Math.max(0, newtons) * CURVE_SCALE);
  return Math.min(CURVE_MAX_STORED, stored);
}

/**
 * The one point count used for every curve in a file. FIT fixes an array
 * field's size in the message definition, so every curve-carrying record
 * shares it: the longest curve's length, capped at 127.
 */
export function filePointCount(strokes: readonly ForceCurveStroke[]): number {
  let longest = 0;
  for (const stroke of strokes) longest = Math.max(longest, stroke.curve.length);
  return Math.min(MAX_CURVE_POINTS, longest);
}

/**
 * Place each stroke's curve on a record and describe its axis.
 *
 * The axis is handle distance when the record knows the drive length (the
 * standard's recommendation for an ergometer: the PM5 samples force along
 * the drive), otherwise time when it knows the drive time. A record that
 * knows neither carries no curve, because the standard forbids an unknown
 * axis.
 */
export function placeForceCurves(
  samples: readonly ActivitySample[],
  strokes: readonly ForceCurveStroke[],
): RecordCurve[] {
  const pointCount = filePointCount(strokes);
  if (pointCount < 2 || samples.length === 0) return [];
  const byRecord = new Map<number, RecordCurve>();
  let cursor = 0;
  const ordered = [...strokes].sort((a, b) => a.t - b.t);
  for (const stroke of ordered) {
    if (stroke.curve.length < 2) continue;
    while (cursor < samples.length && (samples[cursor]?.t ?? Infinity) < stroke.t) cursor++;
    if (cursor >= samples.length) break;
    const sample = samples[cursor];
    if (!sample) break;
    const axis = axisFor(sample, pointCount);
    if (!axis) continue;
    byRecord.set(cursor, {
      recordIndex: cursor,
      curve: resampleCurve(stroke.curve, pointCount),
      ...axis,
    });
  }
  return [...byRecord.values()].sort((a, b) => a.recordIndex - b.recordIndex);
}

function axisFor(
  sample: ActivitySample,
  pointCount: number,
): Pick<RecordCurve, 'abscissaType' | 'sampleInterval'> | null {
  const gaps = pointCount - 1;
  if (sample.driveLength !== undefined && sample.driveLength > 0) {
    return {
      abscissaType: ABSCISSA.handleDistanceUniformMm,
      sampleInterval: Math.round((sample.driveLength * 1000) / gaps),
    };
  }
  if (sample.driveTime !== undefined && sample.driveTime > 0) {
    return {
      abscissaType: ABSCISSA.timeUniformMs,
      sampleInterval: Math.round((sample.driveTime * 1000) / gaps),
    };
  }
  return null;
}
