// #1121 — RowReading and ReadingNormaliser.
//
// A `RowReading` is a session-relative, branded view over a PM5 reading. The
// `ReadingNormaliser` takes a stream of raw readings and offsets every
// cumulative field (time, distance, calories, stroke count) against the
// session's first reading, so a mid-piece PM5 connect does not launch the
// ghost 1250 m ahead or shift FIT timestamps by five minutes.
//
// The normaliser also rebases when the device resets mid-row (distance or
// time jumps backwards by more than 1 m / 1 s): session totals keep
// accumulating off their previous high, so a reset never stalls `distance`
// and never regresses it (#1121 FR4, R-05 in the independent review).
//
// Pure, framework-free, strict-ready. No DOM, no Effect — this is domain.

import type { DeviceSplitPart, DeviceSummary } from './deviceRecords';
import {
  kcal as asKcal,
  metres as asMetres,
  seconds as asSeconds,
  secondsPer500m as asSecondsPer500m,
  spm as asSpm,
  watts as asWatts,
  type Kcal,
  type Metres,
  type Seconds,
  type SecondsPer500m,
  type Spm,
  type Watts,
} from './units';

/**
 * The shape the normaliser consumes — a structural subset of `PM5Data` so an
 * adapter can pass the whole wire frame in. Keeps the pass-through fields
 * (per-stroke mechanics, drag factor, …) so {@link RowReading.raw} is a
 * faithful mirror of the wire frame for the FIT encoder and the debug panel.
 */
export interface RawReading {
  elapsedTime: number;
  distance: number;
  calories?: number | undefined;
  pace?: number | undefined;
  power?: number | undefined;
  cadence?: number | undefined;
  heartRate?: number | undefined;
  strokeCount?: number | undefined;
  driveLength?: number | undefined;
  driveTime?: number | undefined;
  strokeRecoveryTime?: number | undefined;
  strokeDistance?: number | undefined;
  peakDriveForce?: number | undefined;
  averageDriveForce?: number | undefined;
  workPerStroke?: number | undefined;
  /** PM5 says this reading is in an interval's rest (workout state 3). #1124. */
  resting?: boolean | undefined;
  dragFactor?: number | undefined;
  averagePace?: number | undefined;
  intervals?: number | undefined;
  /** #1137 — the latest PM5 stroke's force curve (Newtons), 0x003D. */
  forceCurve?: readonly number[] | undefined;
  /** #1109 D1 — `forceCurve`'s axis: handle travel (0x0043) or time. */
  forceCurveAxis?: 'distance' | 'time' | undefined;
  /** #1714 — the PM5's per-stroke drag factor (0x0031) and calorie rate (0x0036). */
  strokeDragFactor?: number | undefined;
  strokeCaloricBurnRate?: number | undefined;
  /** #1714 — an FTMS rower's resistance level. */
  resistanceLevel?: number | undefined;
  /** #1714 — the latest PM5 split half and end-of-workout summary frame. */
  deviceSplit?: DeviceSplitPart | undefined;
  deviceSummary?: DeviceSummary | undefined;
}

/**
 * One normalised reading. `t`, `d`, `kcal` and `strokes` are session-relative:
 * zero on the first reading, and monotonically non-decreasing across resets.
 * Instantaneous fields (`pace`, `power`, `spm`, `hr`) carry through unchanged.
 *
 * `raw` carries the original reading through so adapters that still need a
 * per-stroke frame or a pass-through field (the FIT encoder's dev fields,
 * the debug panel) are not forced to re-plumb the stream.
 */
export interface RowReading {
  readonly t: Seconds;
  readonly d: Metres;
  readonly kcal: Kcal;
  readonly strokes?: number | undefined;
  readonly pace?: SecondsPer500m | undefined;
  readonly power?: Watts | undefined;
  readonly spm?: Spm | undefined;
  readonly hr?: number | undefined;
  readonly raw: RawReading;
}

/**
 * The normaliser's rebase threshold. A PM5 jitters by well under 1 m / 1 s
 * between packets, but a mid-row reset drops distance to 0 and time to 0;
 * either of those easily exceeds the threshold, so a reset is detected
 * without false positives from BLE jitter.
 */
export const REBASE_METRE_THRESHOLD = 1;
export const REBASE_SECOND_THRESHOLD = 1;

/**
 * Offsets every cumulative field against the session's first reading and
 * rebases on a device reset. One instance per session.
 *
 * The paused-time discount from `WorkoutProgressController.resumeAfterGap`
 * lives here too (#1121 FR6): a caller who paused the row (dropped BLE,
 * finish countdown) calls `resumeAfterGap()` before the next reading so the
 * next jump in elapsed time is not counted as rowed time.
 */
export class ReadingNormaliser {
  // The cumulative baseline for the current contiguous run of readings. On a
  // reset these advance to whatever the device last reported before the reset
  // so `session - baseline + carry` stays monotonic.
  #tBaseline: number | null = null;
  #dBaseline: number | null = null;
  #kcalBaseline: number | null = null;
  #strokesBaseline: number | null = null;

  // What was accumulated before the current run began. Zero at session start;
  // rises every time the device resets.
  #tCarry = 0;
  #dCarry = 0;
  #kcalCarry = 0;
  #strokesCarry = 0;

  // The last normalised totals, so a reset can carry them forward and the
  // output never regresses on a transient backwards packet either.
  #tLastSession = 0;
  #dLastSession = 0;
  #kcalLastSession = 0;
  #strokesLastSession = 0;

  // The device's last raw readings, used to detect a reset.
  #tLastRaw: number | null = null;
  #dLastRaw: number | null = null;
  #strokesLastRaw: number | null = null;

  // Time to discount from the next reading because the row was paused.
  #discountNextGap = false;
  #extraDiscountSec = 0;

  // A backwards jump sets this. We only rebase on the NEXT reading if it
  // confirms the reset (still below the pre-jump high); otherwise the dip
  // was a transient stale/zero packet from BLE and the baselines stay put.
  // `atJump` holds the raw values seen at the reset point so a confirmed
  // rebase takes its baselines from THAT frame (the real t=0 of the new
  // run), not from the next frame (which is already a few seconds later).
  #pendingReset: {
    pmaxD: number;
    atJump: {
      elapsedTime: number;
      distance: number;
      calories: number;
      strokeCount: number;
    };
  } | null = null;

  /**
   * The next reading's jump in elapsed time is a gap, not rowed time
   * (#1121 FR6): discount it so the row's own elapsed seconds do not
   * include the pause. Does nothing on the session's very first reading.
   */
  resumeAfterGap(): void {
    this.#discountNextGap = true;
  }

  /** Reset every baseline — call on `endSession` so the next row starts clean. */
  reset(): void {
    this.#tBaseline = null;
    this.#dBaseline = null;
    this.#kcalBaseline = null;
    this.#strokesBaseline = null;
    this.#tCarry = 0;
    this.#dCarry = 0;
    this.#kcalCarry = 0;
    this.#strokesCarry = 0;
    this.#tLastSession = 0;
    this.#dLastSession = 0;
    this.#kcalLastSession = 0;
    this.#strokesLastSession = 0;
    this.#tLastRaw = null;
    this.#dLastRaw = null;
    this.#strokesLastRaw = null;
    this.#discountNextGap = false;
    this.#extraDiscountSec = 0;
    this.#pendingReset = null;
  }

  /** Feed the next raw reading in and get back the session-relative view. */
  next(raw: RawReading): RowReading {
    // Rebase is deferred by one frame: a single stale BLE packet reporting
    // zero distance between two 1500 m readings must not rebase and lose the
    // climb, but a device reset (two consecutive readings both below the
    // previous high) must carry the previous run forward (#1121 FR4).
    const backwardsDistance =
      this.#dLastRaw !== null &&
      raw.distance < this.#dLastRaw - REBASE_METRE_THRESHOLD;

    if (this.#pendingReset !== null) {
      // The previous reading jumped backwards. If this one is still below
      // the pre-jump high, confirm the reset: carry forward the totals the
      // session had at the moment of the jump, and rebase baselines from
      // the jump frame (the real t=0 of the new run). If the current reading
      // has climbed back past the high, the dip was transient — forget it.
      if (raw.distance < this.#pendingReset.pmaxD - REBASE_METRE_THRESHOLD) {
        this.#tCarry = this.#tLastSession;
        this.#dCarry = this.#dLastSession;
        this.#kcalCarry = this.#kcalLastSession;
        this.#strokesCarry = this.#strokesLastSession;
        this.#tBaseline = this.#pendingReset.atJump.elapsedTime;
        this.#dBaseline = this.#pendingReset.atJump.distance;
        this.#kcalBaseline = this.#pendingReset.atJump.calories;
        this.#strokesBaseline = this.#pendingReset.atJump.strokeCount;
        this.#extraDiscountSec = 0;
        this.#discountNextGap = false;
        this.#pendingReset = null;
      } else {
        this.#pendingReset = null;
      }
    } else if (backwardsDistance) {
      // Mark pending — the next reading will confirm or clear it.
      this.#pendingReset = {
        pmaxD: this.#dLastRaw as number,
        atJump: {
          elapsedTime: raw.elapsedTime,
          distance: raw.distance,
          calories: raw.calories ?? 0,
          strokeCount: raw.strokeCount ?? 0,
        },
      };
    }

    if (this.#tBaseline === null && this.#pendingReset === null) {
      // First reading of the session.
      this.#tBaseline = raw.elapsedTime;
      this.#dBaseline = raw.distance;
      this.#kcalBaseline = raw.calories ?? 0;
      this.#strokesBaseline = raw.strokeCount ?? 0;
    } else if (this.#discountNextGap && this.#tLastRaw !== null) {
      this.#extraDiscountSec += Math.max(0, raw.elapsedTime - this.#tLastRaw);
      this.#discountNextGap = false;
    } else {
      this.#discountNextGap = false;
    }

    this.#tLastRaw = raw.elapsedTime;
    this.#dLastRaw = raw.distance;
    this.#strokesLastRaw = raw.strokeCount ?? this.#strokesLastRaw;

    const tRun = Math.max(0, raw.elapsedTime - (this.#tBaseline ?? 0) - this.#extraDiscountSec);
    const dRun = Math.max(0, raw.distance - (this.#dBaseline ?? 0));
    const kcalRun = Math.max(0, (raw.calories ?? 0) - (this.#kcalBaseline ?? 0));
    const strokesRun = Math.max(0, (raw.strokeCount ?? 0) - (this.#strokesBaseline ?? 0));

    // Monotonic — never regress on a transient backwards packet within a run.
    const tSession = Math.max(this.#tLastSession, this.#tCarry + tRun);
    const dSession = Math.max(this.#dLastSession, this.#dCarry + dRun);
    const kcalSession = Math.max(this.#kcalLastSession, this.#kcalCarry + kcalRun);
    const strokesSession = Math.max(this.#strokesLastSession, this.#strokesCarry + strokesRun);

    this.#tLastSession = tSession;
    this.#dLastSession = dSession;
    this.#kcalLastSession = kcalSession;
    this.#strokesLastSession = strokesSession;

    const reading: RowReading = {
      t: asSeconds(tSession),
      d: asMetres(dSession),
      kcal: asKcal(kcalSession),
      ...(raw.strokeCount != null ? { strokes: strokesSession } : {}),
      ...(raw.pace != null ? { pace: asSecondsPer500m(raw.pace) } : {}),
      ...(raw.power != null ? { power: asWatts(raw.power) } : {}),
      ...(raw.cadence != null ? { spm: asSpm(raw.cadence) } : {}),
      ...(raw.heartRate != null ? { hr: raw.heartRate } : {}),
      raw,
    };
    return reading;
  }
}
