// =============================================================================
// Map a decoded PM5 message's field bag to the `PM5Data` the app runs against.
//
// Pulled out of `Concept2BluetoothService.handlePM5Message` (`bluetoothService.ts`)
// so the end-to-end replay harness (#1124) can walk real recorded PM5
// characteristic frames through the same wire-to-domain translation the live
// Bluetooth path uses — if the live mapping changes shape, the replay test
// changes with it.
// =============================================================================

import type { PM5MessageData } from '../vendor/pm5-base.js';
import type { PM5Data } from '../types/index';

/** Concept2 BT spec workout state for an interval's rest period. */
export const PM5_WORKOUT_STATE_INTERVAL_REST = 3;

/**
 * Translate a PM5 wrapper field bag (whatever subset of fields the frame type
 * carried) to the partial `PM5Data` the app merges into its running state.
 *
 * Pure and total: every field is copied under the invariant that it is only
 * written when present. `Concept2BluetoothService.handlePM5Message` calls it, then adds the
 * stateful parts (stale stroke power, force-curve assembly).
 */
export function pm5MessageToData(
  data: PM5MessageData | undefined | null,
  type?: string,
): Partial<PM5Data> {
  const parsed: Partial<PM5Data> = {};
  if (!data) return parsed;

  // 0x0039 carries the workout's totals, not a live reading. On an interval
  // workout the live frames reset to 0 each interval, so merging the totals
  // read as a jump of every earlier interval's metres and time (#1124).
  if (type === 'end-of-workout-summary') {
    if (data.dragFactor != null) parsed.dragFactor = Number(data.dragFactor);
    parsed.deviceSummary = {
      workTime: num(data.elapsedTime),
      workDistance: num(data.distance),
      averageStrokeRate: num(data.avgStrokeRate),
      endingHeartRate: num(data.endingHeartRate),
      averageHeartRate: num(data.averageHeartRate),
      minHeartRate: num(data.minHeartRate),
      maxHeartRate: num(data.maxHeartRate),
      recoveryHeartRate: num(data.recoveryHeartRate),
      dragFactor: num(data.dragFactor),
      workoutType: num(data.workoutType),
      averagePace: num(data.summaryAveragePace),
      logEntryDate: num(data.logEntryDate),
      logEntryTime: num(data.logEntryTime),
    };
    return parsed;
  }
  // #1714 FR1 — the PM5's own split/interval records and the rest of its
  // end-of-workout summary. Like 0x0039 they describe something finished,
  // so none of their time or distance is merged as a live reading.
  if (type === 'split-data') {
    const number = num(data.splitNumber);
    if (number === undefined) return parsed;
    parsed.deviceSplit = {
      number,
      time: num(data.splitTime),
      distance: num(data.splitDistance),
      restTime: num(data.splitRestTime),
      restDistance: num(data.splitRestDistance),
      type: num(data.splitType),
    };
    return parsed;
  }
  if (type === 'additional-split-data') {
    const number = num(data.splitNumber);
    if (number === undefined) return parsed;
    parsed.deviceSplit = {
      number,
      strokeRate: num(data.splitAvgStrokeRate),
      workHeartRate: num(data.splitWorkHeartRate),
      restHeartRate: num(data.splitRestHeartRate),
      pace: num(data.splitAvgPace),
      calories: num(data.splitTotalCalories),
      caloriesPerHour: num(data.splitAvgCaloriesPerHour),
      speed: num(data.splitSpeed),
      power: num(data.splitPower),
      dragFactor: num(data.splitDragFactor),
    };
    const machine = num(data.ergMachineType);
    if (machine !== undefined) parsed.ergMachineType = machine;
    return parsed;
  }
  if (type === 'additional-workout-summary') {
    parsed.deviceSummary = {
      splitType: num(data.summarySplitType),
      splitSize: num(data.summarySplitSize),
      splitCount: num(data.summarySplitCount),
      totalCalories: num(data.summaryTotalCalories),
      averagePower: num(data.summaryWatts),
      totalRestDistance: num(data.summaryTotalRestDistance),
      intervalRestTime: num(data.summaryIntervalRestTime),
      averageCaloriesPerHour: num(data.summaryAverageCaloriesPerHour),
      logEntryDate: num(data.logEntryDate),
      logEntryTime: num(data.logEntryTime),
    };
    return parsed;
  }
  if (type === 'additional-workout-summary2') {
    parsed.deviceSummary = {
      averagePace: num(data.summaryAveragePace),
      ergMachineType: num(data.ergMachineType),
      logEntryDate: num(data.logEntryDate),
      logEntryTime: num(data.logEntryTime),
    };
    const machine = num(data.ergMachineType);
    if (machine !== undefined) parsed.ergMachineType = machine;
    return parsed;
  }

  const pace = num(data.currentPace) ?? num(data.averagePace);
  if (pace !== undefined) parsed.pace = pace;
  copy(parsed, 'averagePace', data.averagePace);
  copy(parsed, 'elapsedTime', data.elapsedTime);
  copy(parsed, 'distance', data.distance);
  copy(parsed, 'cadence', data.strokeRate);
  // #1509 UX-01 — 255 is the PM5's "no belt" value and 0 its "no lock yet".
  const bpm = num(data.heartRate);
  if (bpm !== undefined && isHeartRate(bpm)) parsed.heartRate = bpm;
  // #1178: `power` is stroke power only; the stale-power fallback needs a
  // clock, so `Concept2BluetoothService` owns it on top of this mapping.
  copy(parsed, 'power', data.strokePower);
  copy(parsed, 'averagePower', data.averagePower);
  copy(parsed, 'splitAvgPower', data.splitIntervalAvgPower);
  copy(parsed, 'splitAvgPace', data.splitIntervalAvgPace);
  copy(parsed, 'driveLength', data.driveLength);
  copy(parsed, 'driveTime', data.driveTime);
  copy(parsed, 'strokeRecoveryTime', data.strokeRecoveryTime);
  copy(parsed, 'strokeDistance', data.strokeDistance);
  copy(parsed, 'peakDriveForce', data.peakDriveForce);
  copy(parsed, 'averageDriveForce', data.averageDriveForce);
  copy(parsed, 'workPerStroke', data.workPerStroke);
  copy(parsed, 'strokeCount', data.strokeCount);
  copy(parsed, 'calories', data.totalCalories);
  copy(parsed, 'dragFactor', data.dragFactor);
  const workoutState = num(data.workoutState);
  if (workoutState !== undefined) parsed.resting = workoutState === PM5_WORKOUT_STATE_INTERVAL_REST;
  // #1714 FR1 — every other live field, copied as it is. A frame cut short
  // reads undefined bytes as NaN; `num` drops those rather than store them.
  copy(parsed, 'workoutType', data.workoutType);
  copy(parsed, 'intervalType', data.intervalType);
  copy(parsed, 'workoutState', data.workoutState);
  copy(parsed, 'rowingState', data.rowingState);
  copy(parsed, 'strokeState', data.strokeState);
  copy(parsed, 'totalWorkDistance', data.totalWorkDistance);
  copy(parsed, 'workoutDuration', data.workoutDuration);
  copy(parsed, 'workoutDurationType', data.workoutDurationType);
  // 0 is "no stroke yet" on 0x0031 byte 18, not a drag factor of 0.
  const drag = num(data.strokeDragFactor);
  if (drag !== undefined && drag > 0) parsed.strokeDragFactor = drag;
  copy(parsed, 'speed', data.speed);
  copy(parsed, 'restDistance', data.restDistance);
  copy(parsed, 'restTime', data.restTime);
  copy(parsed, 'ergMachineType', data.ergMachineType);
  copy(parsed, 'intervalCount', data.intervalCount);
  copy(parsed, 'splitAvgCalories', data.splitIntervalAvgCalories);
  copy(parsed, 'lastSplitTime', data.lastSplitTime);
  copy(parsed, 'lastSplitDistance', data.lastSplitDistance);
  copy(parsed, 'strokeCaloricBurnRate', data.strokeCaloricBurnRate);
  copy(parsed, 'projectedWorkTime', data.projectedWorkTime);
  copy(parsed, 'projectedWorkDistance', data.projectedWorkDistance);
  return parsed;
}

/** A finite number, or undefined. */
function num(value: unknown): number | undefined {
  if (value == null) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

type NumericKey = {
  [K in keyof PM5Data]-?: NonNullable<PM5Data[K]> extends number ? K : never;
}[keyof PM5Data];

function copy(parsed: Partial<PM5Data>, key: NumericKey, value: unknown): void {
  const n = num(value);
  if (n !== undefined) parsed[key] = n;
}

function isHeartRate(bpm: number): boolean {
  return bpm > 0 && bpm < 255;
}
