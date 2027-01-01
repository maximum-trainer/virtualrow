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
  if (!data) return {};
  const finished = type === undefined ? undefined : FINISHED_FRAMES.get(type);
  return finished ? finished(data) : liveReading(data);
}

type FrameMapper = (data: PM5MessageData) => Partial<PM5Data>;

// 0x0039 carries the workout's totals, not a live reading. On an interval
// workout the live frames reset to 0 each interval, so merging the totals
// read as a jump of every earlier interval's metres and time (#1124).
const endOfWorkoutSummary: FrameMapper = (data) => ({
  ...(data.dragFactor != null ? { dragFactor: Number(data.dragFactor) } : {}),
  deviceSummary: {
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
  },
});

// #1714 FR1 — the PM5's own split/interval records and the rest of its
// end-of-workout summary. Like 0x0039 they describe something finished,
// so none of their time or distance is merged as a live reading.
const splitData: FrameMapper = (data) => {
  const number = num(data.splitNumber);
  if (number === undefined) return {};
  return {
    deviceSplit: {
      number,
      time: num(data.splitTime),
      distance: num(data.splitDistance),
      restTime: num(data.splitRestTime),
      restDistance: num(data.splitRestDistance),
      type: num(data.splitType),
    },
  };
};

const additionalSplitData: FrameMapper = (data) => {
  const number = num(data.splitNumber);
  if (number === undefined) return {};
  return {
    deviceSplit: {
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
    },
    ...ergMachine(data),
  };
};

const additionalWorkoutSummary: FrameMapper = (data) => ({
  deviceSummary: {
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
  },
});

const additionalWorkoutSummary2: FrameMapper = (data) => ({
  deviceSummary: {
    averagePace: num(data.summaryAveragePace),
    ergMachineType: num(data.ergMachineType),
    logEntryDate: num(data.logEntryDate),
    logEntryTime: num(data.logEntryTime),
  },
  ...ergMachine(data),
});

/** The erg's machine type, when the frame carried one. */
function ergMachine(data: PM5MessageData): Partial<PM5Data> {
  const machine = num(data.ergMachineType);
  return machine !== undefined ? { ergMachineType: machine } : {};
}

/** Frames that describe something finished; every other frame is a live reading. */
const FINISHED_FRAMES: ReadonlyMap<string, FrameMapper> = new Map([
  ['end-of-workout-summary', endOfWorkoutSummary],
  ['split-data', splitData],
  ['additional-split-data', additionalSplitData],
  ['additional-workout-summary', additionalWorkoutSummary],
  ['additional-workout-summary2', additionalWorkoutSummary2],
]);

/** A live field copied as a number, when present and, if given, when `keep` accepts it. */
type LiveField = readonly [key: NumericKey, field: keyof PM5MessageData, keep?: (n: number) => boolean];

const LIVE_MOTION_FIELDS: readonly LiveField[] = [
  ['averagePace', 'averagePace'],
  ['elapsedTime', 'elapsedTime'],
  ['distance', 'distance'],
  ['cadence', 'strokeRate'],
  // #1509 UX-01 — 255 is the PM5's "no belt" value and 0 its "no lock yet".
  ['heartRate', 'heartRate', isHeartRate],
  // #1178: `power` is stroke power only; the stale-power fallback needs a
  // clock, so `Concept2BluetoothService` owns it on top of this mapping.
  ['power', 'strokePower'],
  ['averagePower', 'averagePower'],
  ['splitAvgPower', 'splitIntervalAvgPower'],
  ['splitAvgPace', 'splitIntervalAvgPace'],
  ['driveLength', 'driveLength'],
  ['driveTime', 'driveTime'],
  ['strokeRecoveryTime', 'strokeRecoveryTime'],
  ['strokeDistance', 'strokeDistance'],
  ['peakDriveForce', 'peakDriveForce'],
  ['averageDriveForce', 'averageDriveForce'],
  ['workPerStroke', 'workPerStroke'],
  ['strokeCount', 'strokeCount'],
  ['calories', 'totalCalories'],
  ['dragFactor', 'dragFactor'],
];

// #1714 FR1 — every other live field, copied as it is. A frame cut short
// reads undefined bytes as NaN; `num` drops those rather than store them.
const LIVE_STATE_FIELDS: readonly LiveField[] = [
  ['workoutType', 'workoutType'],
  ['intervalType', 'intervalType'],
  ['workoutState', 'workoutState'],
  ['rowingState', 'rowingState'],
  ['strokeState', 'strokeState'],
  ['totalWorkDistance', 'totalWorkDistance'],
  ['workoutDuration', 'workoutDuration'],
  ['workoutDurationType', 'workoutDurationType'],
  // 0 is "no stroke yet" on 0x0031 byte 18, not a drag factor of 0.
  ['strokeDragFactor', 'strokeDragFactor', (drag) => drag > 0],
  ['speed', 'speed'],
  ['restDistance', 'restDistance'],
  ['restTime', 'restTime'],
  ['ergMachineType', 'ergMachineType'],
  ['intervalCount', 'intervalCount'],
  ['splitAvgCalories', 'splitIntervalAvgCalories'],
  ['lastSplitTime', 'lastSplitTime'],
  ['lastSplitDistance', 'lastSplitDistance'],
  ['strokeCaloricBurnRate', 'strokeCaloricBurnRate'],
  ['projectedWorkTime', 'projectedWorkTime'],
  ['projectedWorkDistance', 'projectedWorkDistance'],
];

/** A live status/stroke frame: every field it carried, in the order the app has always written them. */
function liveReading(data: PM5MessageData): Partial<PM5Data> {
  const parsed: Partial<PM5Data> = {};
  const pace = num(data.currentPace) ?? num(data.averagePace);
  if (pace !== undefined) parsed.pace = pace;
  copyFields(parsed, data, LIVE_MOTION_FIELDS);
  const workoutState = num(data.workoutState);
  if (workoutState !== undefined) parsed.resting = workoutState === PM5_WORKOUT_STATE_INTERVAL_REST;
  copyFields(parsed, data, LIVE_STATE_FIELDS);
  return parsed;
}

function copyFields(parsed: Partial<PM5Data>, data: PM5MessageData, fields: readonly LiveField[]): void {
  for (const [key, field, keep] of fields) {
    const n = num(data[field]);
    if (n !== undefined && (!keep || keep(n))) parsed[key] = n;
  }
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

function isHeartRate(bpm: number): boolean {
  return bpm > 0 && bpm < 255;
}
