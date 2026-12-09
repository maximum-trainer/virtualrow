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
import type { StructuredWorkout, WorkoutProgress, WorkoutSegment } from '../types/index';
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

export class WorkoutProgressController {
  private readonly workout: StructuredWorkout;
  private readonly segments: WorkoutSegment[];
  private progress: WorkoutProgress;

  private segmentStartElapsedSec = 0;
  private segmentStartDistanceM = 0;

  constructor(workout: StructuredWorkout) {
    this.workout = workout;
    this.segments = expandRepeats(workout.segments);
    this.progress = {
      workoutId: workout.id,
      currentSegmentIndex: 0,
      currentSegment: this.segments[0],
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

  /**
   * Feed the next reading in and get back the updated progress. Returns a
   * fresh object each time so a Svelte `$state` reassignment triggers an
   * update.
   */
  update(reading: RowReading): WorkoutProgress {
    const elapsedSeconds = Math.floor(reading.t as number);
    const distanceMeters = reading.d as number;
    this.progress.totalElapsedTime = elapsedSeconds;
    this.progress.segmentElapsedTime = elapsedSeconds - this.segmentStartElapsedSec;

    const segment = this.progress.currentSegment;
    if (segment.duration) {
      this.progress.segmentProgress = Math.min(
        100,
        (this.progress.segmentElapsedTime / segment.duration) * 100,
      );
      if (this.progress.segmentElapsedTime >= segment.duration) {
        this.advance(elapsedSeconds, distanceMeters);
      }
    } else if (segment.distance) {
      const distanceInSegment = distanceMeters - this.segmentStartDistanceM;
      this.progress.segmentProgress = Math.min(
        100,
        (distanceInSegment / segment.distance) * 100,
      );
      if (distanceInSegment >= segment.distance) {
        this.advance(elapsedSeconds, distanceMeters);
      }
    }

    if (!this.progress.isComplete) {
      this.progress.totalProgress = Math.min(
        100,
        (this.progress.totalElapsedTime / this.workout.totalDuration) * 100,
      );
    }

    this.checkCompliance(reading);

    this.progress = { ...this.progress };
    return this.progress;
  }

  private advance(elapsedSeconds: number, distanceMeters: number): void {
    const nextIndex = this.progress.currentSegmentIndex + 1;
    if (nextIndex < this.segments.length) {
      this.progress.currentSegmentIndex = nextIndex;
      this.progress.currentSegment = this.segments[nextIndex];
      this.progress.segmentElapsedTime = 0;
      this.progress.segmentProgress = 0;
      this.segmentStartElapsedSec = elapsedSeconds;
      this.segmentStartDistanceM = distanceMeters;
    } else {
      this.progress.isComplete = true;
      this.progress.segmentProgress = 100;
      this.progress.totalProgress = 100;
    }
  }

  private checkCompliance(reading: RowReading): void {
    const segment = this.progress.currentSegment;
    let isOnTarget = true;
    let deviation = 0;

    const pace = reading.pace as number | undefined;
    const power = reading.power as number | undefined;
    const hr = reading.hr;

    if (
      segment.targetPaceMin !== undefined &&
      segment.targetPaceMax !== undefined &&
      pace
    ) {
      const min = segment.targetPaceMin * (1 - PACE_TARGET_TOLERANCE_PERCENT / 100);
      const max = segment.targetPaceMax * (1 + PACE_TARGET_TOLERANCE_PERCENT / 100);
      if (pace < min) {
        isOnTarget = false;
        deviation = ((min - pace) / min) * 100;
      } else if (pace > max) {
        isOnTarget = false;
        deviation = -((pace - max) / max) * 100;
      }
    }

    if (segment.targetPower !== undefined && power) {
      const tolerance = segment.targetPower * (POWER_TARGET_TOLERANCE_PERCENT / 100);
      if (Math.abs(power - segment.targetPower) > tolerance) {
        isOnTarget = false;
        deviation = ((power - segment.targetPower) / segment.targetPower) * 100;
      }
    }

    if (
      segment.targetHeartRateMin !== undefined &&
      segment.targetHeartRateMax !== undefined &&
      hr
    ) {
      if (hr < segment.targetHeartRateMin || hr > segment.targetHeartRateMax) {
        isOnTarget = false;
        deviation =
          hr < segment.targetHeartRateMin
            ? -((segment.targetHeartRateMin - hr) / segment.targetHeartRateMin) * 100
            : ((hr - segment.targetHeartRateMax) / segment.targetHeartRateMax) * 100;
      }
    }

    this.progress.isOnTarget = isOnTarget;
    this.progress.deviationPercent = deviation;
  }
}

/**
 * The simulator's speed factor as a function of the workout's current
 * segment (issue #445, replaces the deleted
 * `workoutGeneratorService.getSpeedAdjustmentFactor`). Reads only the
 * segment's intensity, so it does not need the controller.
 */
export function segmentSpeedFactor(segment: WorkoutSegment | undefined): number {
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
