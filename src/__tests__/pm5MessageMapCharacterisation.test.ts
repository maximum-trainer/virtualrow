/**
 * Pins `pm5MessageToData` over 120 seeded random PM5 field bags, each read
 * as every frame type the mapper treats apart (and as an ordinary live
 * frame). Values include null, NaN, numeric strings, 0 and 255, so the
 * "only when present", no-belt and no-stroke-yet rules are pinned too, and
 * the keys are kept in the order they are written. Recorded before the
 * mapper was split into a frame-type table and a live-field table.
 */
import { describe, expect, it } from 'vitest';
import { pm5MessageToData } from '../lib/adapters/pm5MessageMap';
import type { PM5MessageData } from '../lib/vendor/pm5-base.js';

/** mulberry32: a small seeded generator, so the bags are the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Every field the mapper reads. */
const FIELDS = [
  'averageDriveForce',
  'averageHeartRate',
  'averagePace',
  'averagePower',
  'avgStrokeRate',
  'currentPace',
  'distance',
  'dragFactor',
  'driveLength',
  'driveTime',
  'elapsedTime',
  'endingHeartRate',
  'ergMachineType',
  'heartRate',
  'intervalCount',
  'intervalType',
  'lastSplitDistance',
  'lastSplitTime',
  'logEntryDate',
  'logEntryTime',
  'maxHeartRate',
  'minHeartRate',
  'peakDriveForce',
  'projectedWorkDistance',
  'projectedWorkTime',
  'recoveryHeartRate',
  'restDistance',
  'restTime',
  'rowingState',
  'speed',
  'splitAvgCaloriesPerHour',
  'splitAvgPace',
  'splitAvgStrokeRate',
  'splitDistance',
  'splitDragFactor',
  'splitIntervalAvgCalories',
  'splitIntervalAvgPace',
  'splitIntervalAvgPower',
  'splitNumber',
  'splitPower',
  'splitRestDistance',
  'splitRestHeartRate',
  'splitRestTime',
  'splitSpeed',
  'splitTime',
  'splitTotalCalories',
  'splitType',
  'splitWorkHeartRate',
  'strokeCaloricBurnRate',
  'strokeCount',
  'strokeDistance',
  'strokeDragFactor',
  'strokePower',
  'strokeRate',
  'strokeRecoveryTime',
  'strokeState',
  'summaryAverageCaloriesPerHour',
  'summaryAveragePace',
  'summaryIntervalRestTime',
  'summarySplitCount',
  'summarySplitSize',
  'summarySplitType',
  'summaryTotalCalories',
  'summaryTotalRestDistance',
  'summaryWatts',
  'totalCalories',
  'totalWorkDistance',
  'workPerStroke',
  'workoutDuration',
  'workoutDurationType',
  'workoutState',
  'workoutType',
] as const;

const TYPES = [undefined, 'general-status', 'end-of-workout-summary', 'split-data', 'additional-split-data', 'additional-workout-summary', 'additional-workout-summary2'];

function randomValue(next: () => number): unknown {
  const pick = Math.floor(next() * 10);
  if (pick === 0) return null;
  if (pick === 1) return Number.NaN;
  if (pick === 2) return 0;
  if (pick === 3) return 255;
  if (pick === 4) return String(Math.floor(next() * 300));
  if (pick === 5) return 3;
  return Math.round(next() * 5000) / 10;
}

function randomBag(next: () => number): PM5MessageData {
  const bag: Record<string, unknown> = {};
  for (const field of FIELDS) if (next() < 0.4) bag[field] = randomValue(next);
  // The vendored type is a loose field bag; a record of unknowns is what the wire gives.
  return bag as PM5MessageData;
}

/** Keeps a key whose value is `undefined` or NaN, which JSON would hide. */
function describeData(data: object): string {
  return JSON.stringify(data, (_key, value: unknown) => (value === undefined ? '<undefined>' : typeof value === 'number' && Number.isNaN(value) ? '<NaN>' : value));
}

describe('pm5MessageToData — characterisation', () => {
  it('gives the recorded data for 120 seeded field bags under every frame type', () => {
    const next = seeded(1124);
    const lines: string[] = [`null ${describeData(pm5MessageToData(null))}`, `undefined ${describeData(pm5MessageToData(undefined, 'split-data'))}`];
    for (let i = 0; i < 120; i++) {
      const bag = randomBag(next);
      for (const type of TYPES) lines.push(`${i} ${type ?? '-'} ${describeData(pm5MessageToData(bag, type))}`);
    }
    expect(lines.join('\n')).toMatchSnapshot();
  });
});
