/**
 * Structured-workout progression state (issue #445, formerly in
 * `workoutGeneratorService`).
 *
 * The controller sits between the ergometer's readings and the block panel's
 * view: it takes a stream of {@link PM5Data} in and returns the {@link
 * WorkoutProgress} that the panel renders. Pulled out of the deleted
 * `workoutGeneratorService` so a workout does not need a generator at all —
 * one is set imperatively by `useCurrentWorkout` after fetching it from
 * intervals.icu.
 *
 * The rules the panel actually cares about (see #67's original acceptance
 * criteria, ported here in {@link src/__tests__/workoutProgress.test.ts}):
 *
 * - Time-based segments advance on elapsed seconds; distance-based segments
 *   on metres. A distance segment never advances on time alone.
 * - Each new segment measures from the reading that started it, not from the
 *   row's own start.
 * - A `repeat` on a segment expands to that many concrete segments.
 * - A gap in the readings (a dropped ergometer that came back with a clock
 *   that kept running) is not counted against the rower: the caller says so
 *   through {@link resumeAfterGap} and the next reading's jump in elapsed
 *   time is discounted.
 */
import type {
  IntervalBoundaryEvent,
  StructuredWorkout,
  WorkoutProgress,
  WorkoutSegment,
} from '../types/index';
import type { RowReading } from '../domain/rowReading';
import { expandRepeats } from './workoutPlan';

/**
 * How the compliance light is judged.
 *
 * Pulled out of the service so the same rule the panel reads
 * (`complianceOf` in `workoutPlan.ts`) is fed by numbers we set here rather
 * than by a hidden branch inside the service.
 */
const PACE_TARGET_TOLERANCE_PERCENT = 0;
const POWER_TARGET_TOLERANCE_PERCENT = 10;

/**
 * #1127 FR4 — compliance is judged on a rolling mean of the last 4 strokes
 * (pace, power) or the last 5 s (HR), not on the instantaneous reading. A
 * pace sample swings 3–5 s within a single stroke (the drive is fast, the
 * recovery is slow) so the panel flashed "Ease off" on every drive and
 * "Push harder" on every recovery of a perfectly-on-target row.
 */
const COMPLIANCE_STROKE_WINDOW = 4;
const COMPLIANCE_HR_WINDOW_SECONDS = 5;
/**
 * #1179 FR3 — time-window fallback for a source that reports no stroke
 * count (FTMS rowers whose stroke-count field was being dropped, demo
 * rows). When no stroke sample has been seen the last {@link
 * COMPLIANCE_TIME_WINDOW_SECONDS} of pace / power readings are averaged
 * instead, so the panel moves off "Settling…" within six seconds.
 */
const COMPLIANCE_TIME_WINDOW_SECONDS = 6;

interface TimeSample {
  t: number;
  pace?: number;
  power?: number;
  spm?: number;
}

/**
 * #1139 FR2 — rate band tolerance, in spm. A segment that asks for r18–20
 * passes on a rolling mean of 17–21; outside that it goes "too-fast" or
 * "too-slow" with the "Rate down" / "Rate up" label.
 */
const RATE_BAND_TOLERANCE_SPM = 1;

interface StrokeSample {
  strokeCount: number;
  pace?: number;
  power?: number;
  spm?: number;
}

interface HrSample {
  t: number;
  hr: number;
}

export class WorkoutProgressController {
  private readonly workout: StructuredWorkout;
  private readonly segments: WorkoutSegment[];
  private progress: WorkoutProgress;

  private segmentStartElapsedSec = 0;
  private segmentStartDistanceM = 0;

  /**
   * #1127 FR4 — one entry per PM5 stroke seen in the current segment, in
   * stroke order. Reset on segment boundaries so a steady-state row's
   * window never mixes two different target bands.
   */
  private strokeSamples: StrokeSample[] = [];
  private lastStrokeCount = -1;
  /** #1127 FR4 — last 5 s of HR samples, same reset rules as strokes. */
  private hrSamples: HrSample[] = [];
  /** #1179 FR3 — time-windowed samples for sources with no stroke count. */
  private timeSamples: TimeSample[] = [];
  /** #1179 FR4 — when the segment began (session seconds) for the settle check. */
  private segmentStartT = 0;

  /**
   * #1180 FR2 — previous reading in the current session, used to
   * interpolate the exact time/distance at which a boundary was crossed
   * between it and the arriving reading. Initialised to the session
   * origin (0, 0).
   */
  private lastReadingT = 0;
  private lastReadingD = 0;
  /**
   * #1180 FR2/FR3 — every boundary this controller has stamped, in order.
   * The values are the interpolated (t, d) at which the segment ended, so
   * lap distances match the planned geometry: no integer floor on t and no
   * reset-to-this-reading on d.
   */
  private boundaryTimes: number[] = [];
  private boundaryDistances: number[] = [];

  /** Wall clock in ms; a test injects its own. */
  private readonly now: () => number;
  /**
   * When the current rest segment began on the wall clock, or null off a
   * rest. A rest counts down on the wall clock (2026-12-31, the owner's
   * pick): on Just Row a stopped PM5 holds its elapsed time, so a rest timed
   * on the erg's clock never ran out while the rower sat it out.
   */
  private restWallStartMs: number | null = null;

  constructor(workout: StructuredWorkout, options: { readonly now?: () => number } = {}) {
    this.now = options.now ?? (() => Date.now());
    this.workout = workout;
    this.segments = expandRepeats(workout.segments);
    this.progress = {
      workoutId: workout.id,
      currentSegmentIndex: 0,
      currentSegment: this.segments[0]!,
      segmentElapsedTime: 0,
      segmentProgress: 0,
      totalElapsedTime: 0,
      totalProgress: 0,
      isOnTarget: true,
      deviationPercent: 0,
    };
  }

  /** Every segment the rower will row, `repeat` already expanded. */
  getExpandedSegments(): WorkoutSegment[] {
    return this.segments;
  }

  getProgress(): WorkoutProgress {
    return this.progress;
  }

  /**
   * #1121 — a kept pause-time discount for the normaliser that feeds the
   * `RowReading`. The controller no longer owns the discount itself (the
   * `ReadingNormaliser` applies it upstream), so this is a convenience
   * forwarder for callers who hand the controller a store and expect a
   * single switchboard. No-op if the controller is detached from a
   * normaliser.
   *
   * @deprecated route the gap signal through `ReadingNormaliser.resumeAfterGap()`
   *   directly where you can.
   */
  resumeAfterGap(): void {
    // Intentionally empty: the normaliser upstream owns the discount
    // (#1121 FR6). Kept so `CurrentWorkoutStore.setDeviceConnected` can
    // still call it while the switchboard moves.
  }

  /** All session-relative seconds at which this controller stamped a boundary. */
  getBoundaryTimes(): readonly number[] {
    return this.boundaryTimes;
  }
  /** All session-relative metres at which this controller stamped a boundary. */
  getBoundaryDistances(): readonly number[] {
    return this.boundaryDistances;
  }

  /**
   * Feed the next reading in and get back the updated progress. Returns a
   * fresh object each time so a Svelte `$state` reassignment triggers an
   * update.
   *
   * #1180 FR2/FR3 — loops through every segment the reading crosses, so a
   * reading at t=31 after one at t=9 on 10 s segments advances three
   * indices and emits three boundary events. The crossing (t, d) is
   * interpolated from the previous reading so time segments don't drift
   * and distance reps don't overshoot.
   */
  update(reading: RowReading): WorkoutProgress {
    const readingT = reading.t as number;
    const readingD = reading.d as number;

    const boundariesCrossed: IntervalBoundaryEvent[] = [];
    if (this.progress.currentSegment.type === 'rest' && this.restWallStartMs === null) {
      this.restWallStartMs = this.now();
    }
    // Loop until the reading sits inside the current segment. Each
    // iteration either emits one boundary (segment ended, interpolated
    // t/d) or exits.
    for (let guard = 0; guard < this.segments.length + 1; guard++) {
      if (this.progress.isComplete) break;
      const segment = this.progress.currentSegment;
      if (segment.duration) {
        const boundaryT = this.segmentStartElapsedSec + segment.duration;
        if (readingT >= boundaryT) {
          const boundaryD = this.interpolateDistance(boundaryT, readingT, readingD);
          boundariesCrossed.push(this.recordBoundary(boundaryT, boundaryD, segment));
          this.advance(boundaryT, boundaryD);
          continue;
        }
        // A rest also ends on the wall clock. Its boundary is stamped at
        // this reading, on the erg's clock, where the row's laps live.
        if (this.restWallSeconds() >= segment.duration) {
          boundariesCrossed.push(this.recordBoundary(readingT, readingD, segment));
          this.advance(readingT, readingD);
          continue;
        }
      } else if (segment.distance) {
        const boundaryD = this.segmentStartDistanceM + segment.distance;
        if (readingD >= boundaryD) {
          const boundaryT = this.interpolateTime(boundaryD, readingT, readingD);
          boundariesCrossed.push(this.recordBoundary(boundaryT, boundaryD, segment));
          this.advance(boundaryT, boundaryD);
          continue;
        }
      }
      break;
    }

    const segment = this.progress.currentSegment;
    this.progress.totalElapsedTime = readingT;
    // On a rest the wall clock counts too, so the countdown runs while the
    // rower sits still.
    this.progress.segmentElapsedTime = Math.max(
      readingT - this.segmentStartElapsedSec,
      segment.type === 'rest' ? this.restWallSeconds() : 0,
    );
    if (segment.duration) {
      this.progress.segmentProgress = Math.min(
        100,
        (this.progress.segmentElapsedTime / segment.duration) * 100,
      );
    } else if (segment.distance) {
      const distanceInSegment = readingD - this.segmentStartDistanceM;
      this.progress.segmentProgress = Math.min(
        100,
        (distanceInSegment / segment.distance) * 100,
      );
    }

    if (!this.progress.isComplete) {
      this.progress.totalProgress = Math.min(
        100,
        (this.progress.totalElapsedTime / this.workout.totalDuration) * 100,
      );
    }

    // #1139 FR3 — on a rest segment the HUD shows a countdown. Drawn from
    // the segment's own duration, which is where every rest segment gets
    // its boundary; a distance-bounded "rest" is not a rest in the rowing
    // sense (the rower's drifting, not covering metres), so fall back to 0.
    if (this.progress.currentSegment.type === 'rest') {
      const duration = this.progress.currentSegment.duration ?? 0;
      this.progress.restSecondsRemaining = Math.max(
        0,
        duration - this.progress.segmentElapsedTime,
      );
    } else {
      this.progress.restSecondsRemaining = 0;
    }

    this.checkCompliance(reading);

    this.lastReadingT = readingT;
    this.lastReadingD = readingD;
    this.progress = { ...this.progress };
    if (boundariesCrossed.length > 0) {
      this.progress.boundariesCrossed = boundariesCrossed;
    } else {
      delete this.progress.boundariesCrossed;
    }
    return this.progress;
  }

  /** Seconds of wall time since the current rest began; 0 off a rest. */
  private restWallSeconds(): number {
    if (this.restWallStartMs === null) return 0;
    return Math.max(0, (this.now() - this.restWallStartMs) / 1000);
  }

  /** Linear interpolation between (lastReadingT, lastReadingD) and the new reading. */
  private interpolateDistance(targetT: number, readingT: number, readingD: number): number {
    const dt = readingT - this.lastReadingT;
    if (dt <= 0) return readingD;
    const frac = (targetT - this.lastReadingT) / dt;
    return this.lastReadingD + (readingD - this.lastReadingD) * frac;
  }
  private interpolateTime(targetD: number, readingT: number, readingD: number): number {
    const dd = readingD - this.lastReadingD;
    if (dd <= 0) return readingT;
    const frac = (targetD - this.lastReadingD) / dd;
    return this.lastReadingT + (readingT - this.lastReadingT) * frac;
  }
  private recordBoundary(
    t: number,
    d: number,
    endedSegment: WorkoutSegment,
  ): IntervalBoundaryEvent {
    this.boundaryTimes.push(t);
    this.boundaryDistances.push(d);
    return {
      time: t,
      distance: d,
      intensity: endedSegment.type === 'rest' ? 'rest' : 'active',
      segmentIndex: this.progress.currentSegmentIndex,
    };
  }

  private advance(elapsedSeconds: number, distanceMeters: number): void {
    const nextIndex = this.progress.currentSegmentIndex + 1;
    if (nextIndex < this.segments.length) {
      this.progress.currentSegmentIndex = nextIndex;
      const next = this.segments[nextIndex];
      if (next) this.progress.currentSegment = next;
      this.progress.segmentElapsedTime = 0;
      this.progress.segmentProgress = 0;
      this.segmentStartElapsedSec = elapsedSeconds;
      this.segmentStartDistanceM = distanceMeters;
      // #1127 FR4 — windows reset on segment boundaries so the first stroke
      // of a new target band isn't judged against the last one.
      this.strokeSamples = [];
      this.lastStrokeCount = -1;
      this.hrSamples = [];
      this.timeSamples = [];
      this.segmentStartT = elapsedSeconds;
      this.restWallStartMs = next?.type === 'rest' ? this.now() : null;
    } else {
      this.restWallStartMs = null;
      this.progress.isComplete = true;
      this.progress.segmentProgress = 100;
      this.progress.totalProgress = 100;
    }
  }

  private recordWindowSamples(reading: RowReading): void {
    const pace = reading.pace;
    const power = reading.power;
    const hr = reading.hr;
    const t = reading.t;
    const strokes = reading.strokes;

    // Stroke window: one entry per stroke seen, so four readings in quick
    // succession within the same stroke never flood the window — the PM5
    // notifies at 4 Hz and a stroke rate of 28 is 2.1 s per stroke.
    if (typeof strokes === 'number' && strokes > this.lastStrokeCount) {
      this.lastStrokeCount = strokes;
      const sample: StrokeSample = { strokeCount: strokes };
      if (pace !== undefined) sample.pace = pace;
      if (power !== undefined) sample.power = power;
      if (typeof reading.spm === 'number') sample.spm = reading.spm;
      this.strokeSamples.push(sample);
      if (this.strokeSamples.length > COMPLIANCE_STROKE_WINDOW) {
        this.strokeSamples.shift();
      }
    }

    // HR window: every HR-bearing reading, trimmed back by time.
    if (typeof hr === 'number') {
      this.hrSamples.push({ t, hr });
      const cutoff = t - COMPLIANCE_HR_WINDOW_SECONDS;
      while (this.hrSamples.length > 0 && (this.hrSamples[0]?.t ?? t) < cutoff) {
        this.hrSamples.shift();
      }
    }

    // #1179 FR3 — time window, populated for every reading. The compliance
    // check reads strokes first; this is only consulted when no stroke
    // sample is available.
    const timeSample: TimeSample = { t };
    if (pace !== undefined) timeSample.pace = pace;
    if (power !== undefined) timeSample.power = power;
    if (typeof reading.spm === 'number') timeSample.spm = reading.spm;
    this.timeSamples.push(timeSample);
    const timeCutoff = t - COMPLIANCE_TIME_WINDOW_SECONDS;
    while (this.timeSamples.length > 0 && (this.timeSamples[0]?.t ?? t) < timeCutoff) {
      this.timeSamples.shift();
    }
  }

  private windowMean(values: Array<number | undefined>): number | undefined {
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

  private checkCompliance(reading: RowReading): void {
    this.recordWindowSamples(reading);

    const segment = this.progress.currentSegment;

    // #1179 FR3 — judge on strokes when any have been seen; otherwise the
    // 6 s time window picks up FTMS rowers and the demo row, which never
    // emitted a strokeCount. HR stays on its own time window as before.
    const useStrokes = this.strokeSamples.length > 0;
    const windowPace = useStrokes
      ? this.windowMean(this.strokeSamples.map((s) => s.pace))
      : this.windowMean(this.timeSamples.map((s) => s.pace));
    const windowPower = useStrokes
      ? this.windowMean(this.strokeSamples.map((s) => s.power))
      : this.windowMean(this.timeSamples.map((s) => s.power));
    const windowHr = this.windowMean(this.hrSamples.map((s) => s.hr));
    const windowRate = useStrokes
      ? this.windowMean(this.strokeSamples.map((s) => s.spm))
      : this.windowMean(this.timeSamples.map((s) => s.spm));

    const deviations: { pace?: number; power?: number; hr?: number; rate?: number } = {};

    if (
      segment.targetPaceMin !== undefined &&
      segment.targetPaceMax !== undefined &&
      windowPace !== undefined
    ) {
      const min = segment.targetPaceMin * (1 - PACE_TARGET_TOLERANCE_PERCENT / 100);
      const max = segment.targetPaceMax * (1 + PACE_TARGET_TOLERANCE_PERCENT / 100);
      // Pace is seconds per 500 m; lower is faster. "Positive = too fast"
      // keeps the old `deviationPercent` sign convention.
      if (windowPace < min) {
        deviations.pace = ((min - windowPace) / min) * 100;
      } else if (windowPace > max) {
        deviations.pace = -((windowPace - max) / max) * 100;
      } else {
        deviations.pace = 0;
      }
    }

    if (segment.targetPower !== undefined && windowPower !== undefined) {
      const tolerance = segment.targetPower * (POWER_TARGET_TOLERANCE_PERCENT / 100);
      if (Math.abs(windowPower - segment.targetPower) > tolerance) {
        deviations.power = ((windowPower - segment.targetPower) / segment.targetPower) * 100;
      } else {
        deviations.power = 0;
      }
    }

    if (
      segment.targetHeartRateMin !== undefined &&
      segment.targetHeartRateMax !== undefined &&
      windowHr !== undefined
    ) {
      if (windowHr < segment.targetHeartRateMin) {
        deviations.hr = -((segment.targetHeartRateMin - windowHr) /
          segment.targetHeartRateMin) * 100;
      } else if (windowHr > segment.targetHeartRateMax) {
        deviations.hr = ((windowHr - segment.targetHeartRateMax) /
          segment.targetHeartRateMax) * 100;
      } else {
        deviations.hr = 0;
      }
    }

    // #1139 FR2 — rate band judged on the same 4-stroke rolling mean, with a
    // ±1 spm tolerance so a rated r18–20 segment doesn't flicker on the
    // monitor's half-spm quantisation of a rower actually holding 20.
    if (
      segment.targetRateMin !== undefined &&
      segment.targetRateMax !== undefined &&
      windowRate !== undefined
    ) {
      const lo = segment.targetRateMin - RATE_BAND_TOLERANCE_SPM;
      const hi = segment.targetRateMax + RATE_BAND_TOLERANCE_SPM;
      if (windowRate > hi) {
        // Signed like pace/power: positive = too fast / too high rate.
        deviations.rate = ((windowRate - hi) / hi) * 100;
      } else if (windowRate < lo) {
        deviations.rate = -((lo - windowRate) / lo) * 100;
      } else {
        deviations.rate = 0;
      }
    }

    // #1127 FR5 — the panel colours by the worst offender, so the summary
    // numbers describe the metric that's furthest off: `deviationPercent`
    // carries that one, `isOnTarget` is true only when every sampled target
    // is inside its band, and `deviations` carries the per-metric breakdown.
    const sampled = [deviations.pace, deviations.power, deviations.hr, deviations.rate].filter(
      (v): v is number => v !== undefined,
    );
    const worstMagnitude = sampled.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const worst = sampled.find((v) => Math.abs(v) === worstMagnitude);
    // #1179 FR4 — during the first second of a targeted segment, or before
    // any usable sample lands, isOnTarget is null so the panel shows a
    // neutral "Settling…" rather than a false "On target". A segment
    // without targets stays `true` as before.
    const hasTargets =
      segment.targetPaceMin !== undefined ||
      segment.targetPower !== undefined ||
      segment.targetHeartRateMin !== undefined ||
      segment.targetRateMin !== undefined;
    const sinceSegmentStart = reading.t - this.segmentStartT;
    // A real stroke sample is trusted at once; without strokes we wait a
    // second of time-windowed data before leaving the settle state so a
    // single out-of-band reading doesn't flash "Ease off" at t=0.1.
    const stillSettling =
      hasTargets &&
      (sampled.length === 0 || (!useStrokes && sinceSegmentStart < 1));
    const isOnTarget = stillSettling ? null : sampled.every((v) => v === 0);

    this.progress.isOnTarget = isOnTarget;
    this.progress.deviationPercent = worst ?? 0;
    // #1606 FR1 — the split tile's gap reads the same rolling mean.
    if (windowPace !== undefined) this.progress.paceWindowMean = windowPace;
    else delete this.progress.paceWindowMean;
    const hasAny =
      deviations.pace !== undefined ||
      deviations.power !== undefined ||
      deviations.hr !== undefined ||
      deviations.rate !== undefined;
    if (hasAny) {
      this.progress.deviations = deviations;
    } else {
      delete this.progress.deviations;
    }
  }
}

/**
 * The simulator's speed factor as a function of the workout's current
 * segment (issue #445, replaces the deleted
 * `workoutGeneratorService.getSpeedAdjustmentFactor`). Reads only the
 * segment's intensity, so it does not need the controller.
 */
export function segmentSpeedFactor(segment: WorkoutSegment | undefined): number {
  // #1139 FR3 — on a rest segment the crew stops pulling. The boat keeps
  // following the PM5's metres (D1, the maintainer 12-12), so it slows as the
  // flywheel spins down.
  if (segment?.type === 'rest') return 0;
  const table: Record<NonNullable<WorkoutSegment['intensity']>, number> = {
    recovery: 0.6,
    zone1: 0.7,
    zone2: 0.8,
    zone3: 0.9,
    zone4: 1.0,
    zone5: 1.1,
    max: 1.2,
  };
  return segment?.intensity ? table[segment.intensity] : 1.0;
}
