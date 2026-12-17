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
    return parsed;
  }

  if (data.currentPace != null) parsed.pace = Number(data.currentPace);
  else if (data.averagePace != null) parsed.pace = Number(data.averagePace);
  if (data.elapsedTime != null) parsed.elapsedTime = Number(data.elapsedTime);
  if (data.distance != null) parsed.distance = Number(data.distance);
  if (data.strokeRate != null) parsed.cadence = Number(data.strokeRate);
  // #1509 UX-01 — 255 is the PM5's "no belt" value and 0 its "no lock yet".
  if (data.heartRate != null && isHeartRate(Number(data.heartRate))) parsed.heartRate = Number(data.heartRate);
  // #1178: `power` is stroke power only; the stale-power fallback needs a
  // clock, so `Concept2BluetoothService` owns it on top of this mapping.
  if (data.strokePower != null) parsed.power = Number(data.strokePower);
  if (data.averagePower != null) parsed.averagePower = Number(data.averagePower);
  if (data.splitIntervalAvgPower != null) parsed.splitAvgPower = Number(data.splitIntervalAvgPower);
  if (data.splitIntervalAvgPace != null) parsed.splitAvgPace = Number(data.splitIntervalAvgPace);
  if (data.driveLength != null) parsed.driveLength = Number(data.driveLength);
  if (data.driveTime != null) parsed.driveTime = Number(data.driveTime);
  if (data.strokeRecoveryTime != null) parsed.strokeRecoveryTime = Number(data.strokeRecoveryTime);
  if (data.strokeDistance != null) parsed.strokeDistance = Number(data.strokeDistance);
  if (data.peakDriveForce != null) parsed.peakDriveForce = Number(data.peakDriveForce);
  if (data.averageDriveForce != null) parsed.averageDriveForce = Number(data.averageDriveForce);
  if (data.workPerStroke != null) parsed.workPerStroke = Number(data.workPerStroke);
  if (data.strokeCount != null) parsed.strokeCount = Number(data.strokeCount);
  if (data.totalCalories != null) parsed.calories = Number(data.totalCalories);
  if (data.dragFactor != null) parsed.dragFactor = Number(data.dragFactor);
  if (data.workoutState != null) {
    parsed.resting = Number(data.workoutState) === PM5_WORKOUT_STATE_INTERVAL_REST;
  }
  return parsed;
}

function isHeartRate(bpm: number): boolean {
  return bpm > 0 && bpm < 255;
}
