// #1714 FR5 — one record per stroke, for the FIT file and the Logbook.
//
// The 1 Hz activity stream keeps the first reading of each second, so a
// stroke's mechanics rode on whichever second they happened to land in and
// repeated until the next stroke: not tied to a stroke at all. This stream
// keeps exactly one record per stroke, keyed by the session-relative stroke
// count (the same cut `StrokeLog` uses for the live panel).
//
// A stroke stays open until the next one starts and takes each value as it
// lands: the PM5 sends the stroke's mechanics (0x0035, at the end of the
// drive and again at the end of the recovery), then its power and calorie
// rate (0x0036), so the last value before the next stroke is the stroke's
// own. A stroke is stamped where it opened, at the end of its drive.
//
// Memory: a record is ~16 numbers. An hour at 36 spm is about 2,200 strokes,
// well under {@link MAX_STROKES}, which only guards a runaway stream (a
// stroke count that never stops climbing) from growing without bound.
//
// Pure, framework-free.

import type { RowReading } from './rowReading';

export interface StrokeRecord {
  /** Session-relative stroke count. */
  readonly count: number;
  /** Seconds into the row (fractional, record timeline) when the stroke opened. */
  readonly t: number;
  /** Metres into the row when the stroke opened. */
  readonly d: number;
  readonly spm?: number | undefined;
  /** Watts. */
  readonly power?: number | undefined;
  /** Seconds per 500 m. */
  readonly pace?: number | undefined;
  readonly heartRate?: number | undefined;
  /** Metres of handle travel. */
  readonly driveLength?: number | undefined;
  /** Seconds. */
  readonly driveTime?: number | undefined;
  /** Seconds. */
  readonly recoveryTime?: number | undefined;
  /** Metres the boat travelled on this stroke. */
  readonly strokeDistance?: number | undefined;
  /** Newtons. */
  readonly peakForce?: number | undefined;
  /** Newtons. */
  readonly averageForce?: number | undefined;
  /** Joules. */
  readonly work?: number | undefined;
  /** The PM5's drag factor as measured on this stroke. */
  readonly dragFactor?: number | undefined;
  /** kcal per hour at this stroke's effort. */
  readonly caloriesPerHour?: number | undefined;
  /** FTMS resistance level. */
  readonly resistance?: number | undefined;
}

/** Ceiling on strokes kept for one row (about nine hours at 36 spm). */
export const MAX_STROKES = 20_000;

const positive = (n: number | undefined): number | undefined =>
  n !== undefined && Number.isFinite(n) && n > 0 ? n : undefined;

/** The per-stroke values a reading carries; a value it lacks stays absent. */
export function strokeFieldsOf(reading: RowReading): Omit<StrokeRecord, 'count' | 't' | 'd'> {
  const raw = reading.raw;
  const out: Record<string, number> = {};
  const put = (key: keyof StrokeRecord, value: number | undefined): void => {
    const v = positive(value);
    if (v !== undefined) out[key] = v;
  };
  put('spm', reading.spm);
  put('power', reading.power);
  put('pace', reading.pace);
  put('heartRate', reading.hr);
  put('driveLength', raw.driveLength);
  put('driveTime', raw.driveTime);
  put('recoveryTime', raw.strokeRecoveryTime);
  put('strokeDistance', raw.strokeDistance);
  put('peakForce', raw.peakDriveForce);
  put('averageForce', raw.averageDriveForce);
  put('work', raw.workPerStroke);
  put('dragFactor', raw.strokeDragFactor);
  put('caloriesPerHour', raw.strokeCaloricBurnRate);
  put('resistance', raw.resistanceLevel);
  return out;
}

export class StrokeStream {
  #strokes: StrokeRecord[] = [];
  /** The device's own count when the open stroke began (the PM5 restarts it each interval). */
  #openRaw: number | undefined;

  reset(): void {
    this.#strokes = [];
    this.#openRaw = undefined;
  }

  /** Every stroke so far, the open one last. */
  strokes(): readonly StrokeRecord[] {
    return this.#strokes;
  }

  /** Feed one reading. Returns true when a stroke opened or changed. */
  push(reading: RowReading): boolean {
    const count = reading.strokes;
    if (count === undefined || count <= 0) return false;
    const open = this.#strokes[this.#strokes.length - 1];
    if (open === undefined || count > open.count) {
      if (this.#strokes.length >= MAX_STROKES) return false;
      this.#strokes.push({ count, t: reading.t, d: reading.d, ...strokeFieldsOf(reading) });
      this.#openRaw = reading.raw.strokeCount;
      return true;
    }
    // A frame whose device count moved without a new stroke (the PM5 zeroes
    // it at an interval change) belongs to no stroke.
    if (count !== open.count || reading.raw.strokeCount !== this.#openRaw) return false;
    this.#strokes[this.#strokes.length - 1] = { ...open, ...strokeFieldsOf(reading) };
    return true;
  }
}
