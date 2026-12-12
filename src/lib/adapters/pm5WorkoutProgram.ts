/**
 * Program a connected PM5 with the loaded structured workout (#1315).
 *
 * `planPm5Workout` turns the app's segments into CSAFE frames (pure);
 * `programPm5Workout` sends them over the PM Control Service and reads each
 * answer. Behind `pm5WorkoutProgrammingFlag` (default off) until it has been
 * checked on a real PM5.
 *
 * Every plan is a PM5 variable-interval workout (Workout Type 8), as in the
 * spec's "Variable Interval" sample: a fixed time or distance interval
 * workout has no defined end on the PM5, so "4 × 500 m / 1:00 rest" needs
 * four programmed intervals to finish after the fourth. Per interval, in the
 * sample's order: WorkoutIntervalCount (zero-based), WorkoutType 8 on the
 * first interval only, IntervalType, WorkoutDuration, RestDuration,
 * TargetPaceTime when the segment has a pace, ConfigureWorkout; then
 * ScreenState (Workout, PrepareToRowWorkout) once at the end.
 *
 * Rate bands (`targetRateMin/Max`) stay in the app (FR4): the PM5 has no
 * rate cap.
 */
import type { StructuredWorkout, WorkoutSegment } from '../types/index';
import { expandRepeats } from '../utils/workoutPlan';
import type { Pm5ControlIo } from './pm5DragFactorReader';
import {
  CSAFE_MAX_FRAME_BYTES,
  DurationType,
  IntervalType,
  ScreenType,
  ScreenValueWorkout,
  WorkoutType,
  buildCsafeFrame,
  configureWorkout,
  parseFrameStatus,
  pmConfig,
  setIntervalType,
  setRestDuration,
  setScreenState,
  setTargetPaceTime,
  setWorkoutDuration,
  setWorkoutIntervalCount,
  setWorkoutType,
  type CsafeFrameStatus,
} from './pm5Csafe';

/**
 * PM5 limits for a programmed workout ("Programmed Workout Parameter
 * Limits", Table 19): time pieces 0:20-9:59:59, distance pieces at least
 * 100 m (we cap at 50,000 m, the older firmware's ceiling), rest 0-9:55.
 */
export const PM5_LIMITS = {
  minTimeSeconds: 20,
  maxTimeSeconds: 9 * 3600 + 59 * 60 + 59,
  minDistanceMetres: 100,
  maxDistanceMetres: 50_000,
  maxRestSeconds: 9 * 60 + 55,
  maxIntervals: 50,
} as const;

export interface Pm5Interval {
  readonly kind: 'time' | 'distance';
  /** Seconds for `time`, metres for `distance`. */
  readonly value: number;
  /** Whole seconds of rest after the piece. */
  readonly restSeconds: number;
  /** Target pace per 500 m in seconds, when the segment has one. */
  readonly targetPaceSeconds?: number;
}

export type Pm5Plan =
  | { readonly ok: true; readonly intervals: readonly Pm5Interval[]; readonly frames: readonly Uint8Array[] }
  | { readonly ok: false; readonly reason: string };

function targetPace(segment: WorkoutSegment): number | undefined {
  const { targetPaceMin: lo, targetPaceMax: hi } = segment;
  if (lo !== undefined && hi !== undefined) return (lo + hi) / 2;
  return lo ?? hi;
}

/** The app's segments as PM5 intervals: each piece takes the rest that follows it. */
export function pm5Intervals(workout: StructuredWorkout): Pm5Interval[] | string {
  const intervals: Array<{ -readonly [K in keyof Pm5Interval]: Pm5Interval[K] }> = [];
  for (const segment of expandRepeats(workout.segments)) {
    if (segment.type === 'rest') {
      const last = intervals[intervals.length - 1];
      if (!last) return 'the workout starts with a rest';
      if (segment.duration === undefined || segment.distance !== undefined) {
        return 'a rest is set by distance, which the PM5 cannot program';
      }
      last.restSeconds += Math.round(segment.duration);
      continue;
    }
    // A distance step wins over a duration estimate (#1139 FR6).
    if (segment.distance !== undefined && segment.distance > 0) {
      const pace = targetPace(segment);
      intervals.push({
        kind: 'distance',
        value: Math.round(segment.distance),
        restSeconds: 0,
        ...(pace !== undefined ? { targetPaceSeconds: pace } : {}),
      });
    } else if (segment.duration !== undefined && segment.duration > 0) {
      const pace = targetPace(segment);
      intervals.push({
        kind: 'time',
        value: Math.round(segment.duration),
        restSeconds: 0,
        ...(pace !== undefined ? { targetPaceSeconds: pace } : {}),
      });
    } else {
      return 'a step has neither a time nor a distance';
    }
  }
  if (intervals.length === 0) return 'the workout has no pieces';
  if (intervals.length > PM5_LIMITS.maxIntervals) {
    return `the PM5 takes at most ${PM5_LIMITS.maxIntervals} intervals`;
  }
  for (const interval of intervals) {
    if (interval.kind === 'time') {
      if (interval.value < PM5_LIMITS.minTimeSeconds || interval.value > PM5_LIMITS.maxTimeSeconds) {
        return 'a timed piece is shorter than 0:20 or longer than 9:59:59';
      }
    } else if (
      interval.value < PM5_LIMITS.minDistanceMetres ||
      interval.value > PM5_LIMITS.maxDistanceMetres
    ) {
      return 'a distance piece is shorter than 100 m or longer than 50,000 m';
    }
    if (interval.restSeconds > PM5_LIMITS.maxRestSeconds) return 'a rest is longer than 9:55';
  }
  return intervals;
}

/** The commands for one interval, in the spec sample's order. */
export function intervalCommands(interval: Pm5Interval, index: number): number[] {
  const duration =
    interval.kind === 'time'
      ? setWorkoutDuration(DurationType.time, interval.value * 100)
      : setWorkoutDuration(DurationType.distance, interval.value);
  return [
    ...setWorkoutIntervalCount(index),
    ...(index === 0 ? setWorkoutType(WorkoutType.variableInterval) : []),
    ...setIntervalType(interval.kind === 'time' ? IntervalType.time : IntervalType.distance),
    ...duration,
    ...setRestDuration(interval.restSeconds),
    ...(interval.targetPaceSeconds !== undefined
      ? setTargetPaceTime(Math.round(interval.targetPaceSeconds * 100))
      : []),
    ...configureWorkout(),
  ];
}

const PREPARE_TO_ROW = setScreenState(ScreenType.workout, ScreenValueWorkout.prepareToRowWorkout);

/**
 * Pack the intervals into as few frames as fit the PM's 120-byte limit.
 * A command never straddles two frames: each frame is a whole 0x76 wrapper
 * of whole intervals, and the last one ends with the screen change.
 */
export function packFrames(intervals: readonly Pm5Interval[]): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let pending: number[] = [];
  const fits = (commands: readonly number[]): boolean =>
    buildCsafeFrame(pmConfig(commands)).length <= CSAFE_MAX_FRAME_BYTES;
  intervals.forEach((interval, index) => {
    const commands = intervalCommands(interval, index);
    const isLast = index === intervals.length - 1;
    const tail = isLast ? PREPARE_TO_ROW : [];
    if (pending.length > 0 && !fits([...pending, ...commands, ...tail])) {
      frames.push(buildCsafeFrame(pmConfig(pending)));
      pending = [];
    }
    pending.push(...commands, ...tail);
  });
  if (pending.length > 0) frames.push(buildCsafeFrame(pmConfig(pending)));
  return frames;
}

export function planPm5Workout(workout: StructuredWorkout): Pm5Plan {
  const intervals = pm5Intervals(workout);
  if (typeof intervals === 'string') return { ok: false, reason: intervals };
  return { ok: true, intervals, frames: packFrames(intervals) };
}

export type Pm5ProgramResult =
  | { readonly ok: true; readonly intervals: number }
  | { readonly ok: false; readonly reason: string };

/** How long to wait for the PM's answer to one frame. */
export const PM5_FRAME_ANSWER_TIMEOUT_MS = 2000;
/** The PM's minimum gap between frames ("Link Layer Definition", Table 10). */
export const PM5_INTER_FRAME_GAP_MS = 50;

const STATUS_REASON: Record<Exclude<CsafeFrameStatus, 'ok'>, string> = {
  reject: 'the PM5 rejected the workout',
  bad: 'the PM5 could not read the workout',
  'not-ready': 'the PM5 was not ready',
};

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Send the plan frame by frame, waiting for each answer before the next
 * (and at least 50 ms between frames). Resolves `{ ok: false }` on an
 * unsupported plan, a failed write, a timeout or any status but Ok: the
 * caller then rows as Just Row (FR3). Never throws.
 */
export async function programPm5Workout(
  io: Pm5ControlIo,
  workout: StructuredWorkout,
  timeoutMs: number = PM5_FRAME_ANSWER_TIMEOUT_MS,
): Promise<Pm5ProgramResult> {
  const plan = planPm5Workout(workout);
  if (!plan.ok) return plan;
  let waiting: ((status: CsafeFrameStatus) => void) | null = null;
  let unsubscribe: (() => void) | null = null;
  try {
    unsubscribe = await io.subscribe((bytes) => {
      const status = parseFrameStatus(bytes);
      if (status !== null && waiting) {
        const resolve = waiting;
        waiting = null;
        resolve(status);
      }
    });
    for (const [i, frame] of plan.frames.entries()) {
      if (i > 0) await sleep(PM5_INTER_FRAME_GAP_MS);
      let timer: ReturnType<typeof setTimeout> | null = null;
      const answer = new Promise<CsafeFrameStatus | 'timeout'>((resolve) => {
        waiting = resolve;
        timer = setTimeout(() => resolve('timeout'), timeoutMs);
      });
      await io.write(Uint8Array.from(frame));
      const status = await answer;
      if (timer !== null) clearTimeout(timer);
      waiting = null;
      if (status === 'timeout') return { ok: false, reason: 'the PM5 did not answer' };
      if (status !== 'ok') return { ok: false, reason: STATUS_REASON[status] };
    }
    return { ok: true, intervals: plan.intervals.length };
  } catch {
    return { ok: false, reason: 'the PM5 control channel failed' };
  } finally {
    unsubscribe?.();
  }
}
