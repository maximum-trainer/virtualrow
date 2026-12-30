// #1714 FR1 / AC1 — every byte the PM5 sends is parsed, and every parsed
// field is either mapped onto the app's data or on a commented ignore list.
//
// Offsets are the Concept2 PM5 Bluetooth Smart Interface Definition's,
// checked here against the maintainer's real 2026-12-13 capture
// (`fixtures/pm5/recorded-2x500-60rest-230tail.json`) wherever that capture
// has the characteristic, and against byte-exact spec frames where it does
// not (0x0037, 0x0038, 0x003A, 0x003C were not subscribed in 2026-12).

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import PM5, { type PM5MessageData } from '../lib/vendor/pm5-base.js';
import { pm5MessageToData } from '../lib/adapters/pm5MessageMap';
import type { PM5Recording } from './__helpers__/pm5Replay';

const recording = JSON.parse(
  readFileSync(resolve(__dirname, 'fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as PM5Recording;

const pm5 = new PM5(() => {}, () => {}, () => {}, () => {});

function event(bytes: readonly number[]): { target: { value: DataView } } {
  return { target: { value: new DataView(new Uint8Array(bytes).buffer) } };
}

function hex(h: string): number[] {
  return Array.from({ length: h.length / 2 }, (_, i) => Number.parseInt(h.slice(i * 2, i * 2 + 2), 16));
}

/** The first recorded frame on `char` whose bytes pass `pick`. */
function recorded(char: string, pick: (b: number[]) => boolean): number[] {
  const frame = recording.frames.find((f) => f.char === char && pick(hex(f.hex)));
  if (!frame) throw new Error(`no ${char} frame matches`);
  return hex(frame.hex);
}

describe('#1714 FR1: PM5 frames decoded against the real capture', () => {
  it('0x0031 reads every byte: work distance, duration, rowing state and the live drag factor', () => {
    // A frame in the first rest: workout state 3 with 501 m of work done.
    const bytes = recorded('0x0031', (b) => b[8] === 3 && b[11] === 0xf5);
    const data = pm5._extractGeneralStatus(event(bytes));
    expect(data).toMatchObject({
      workoutType: 8,
      workoutState: 3,
      rowingState: 1,
      totalWorkDistance: 501,
      workoutDuration: 500,
      workoutDurationType: 0x80,
      strokeDragFactor: 97,
    });
  });

  it('0x0032 reads the rest distance, rest time and machine type', () => {
    const bytes = recorded('0x0032', (b) => b[11] === 16 && (b[13]! | (b[14]! << 8)) === 2491);
    const data = pm5._extractAdditionalStatus(event(bytes));
    expect(data.restDistance).toBe(16);
    expect(data.restTime).toBeCloseTo(24.91, 6);
    expect(data.ergMachineType).toBe(0);
  });

  it('0x0033 last split time is in 0.01 s: 15032 is the first 500 m in 2:30.32', () => {
    const bytes = recorded('0x0033', (b) => b[3] === 1 && b[14] === 0xb8);
    const data = pm5._extractAdditionalStatus2(event(bytes));
    expect(data.lastSplitTime).toBeCloseTo(150.32, 6);
    expect(data.lastSplitDistance).toBe(0);
  });

  it('0x0039 is the work summary: 351.70 s, 1230.0 m, rate 35, drag 97, pace 1:42.9', () => {
    const bytes = recorded('0x0039', () => true);
    const data = pm5._extractEndOfWorkoutSummary(event(bytes));
    expect(data.elapsedTime).toBeCloseTo(351.7, 6);
    expect(data.distance).toBeCloseTo(1230, 6);
    expect(data).toMatchObject({ avgStrokeRate: 35, dragFactor: 97, workoutType: 8 });
    expect(data.summaryAveragePace).toBeCloseTo(142.9, 6);
    // Concept2 date: month in bits 0-3, day 4-8, year-2000 9-15 → 2026-12-13.
    const date = data.logEntryDate!;
    expect([date & 0x0f, (date >> 4) & 0x1f, 2000 + (date >> 9)]).toEqual([12, 13, 2026]);
    // The golden's own PM5 numbers agree.
    expect(recording.summary.totalDistance).toBe(1230);
    expect(recording.summary.totalErgTime).toBeCloseTo(351.7, 1);
  });

  it('the live drag factor is 0 before the first stroke and 85-102 while rowing', () => {
    const drags = recording.frames
      .filter((f) => f.char === '0x0031')
      .map((f) => pm5._extractGeneralStatus(event(hex(f.hex))).strokeDragFactor!);
    expect(drags[0]).toBe(0);
    const rowing = drags.filter((d) => d > 0);
    expect(Math.min(...rowing)).toBeGreaterThanOrEqual(85);
    expect(Math.max(...rowing)).toBeLessThanOrEqual(102);
  });
});

describe('#1714 FR1: split and summary records, spec frames', () => {
  // A 500 m interval in 1:50.3 with a 60 s rest in which the flywheel ran 16 m.
  const splitData = [
    0x1e, 0x2b, 0x00, // elapsed 110.38 s (0.01)
    0x88, 0x13, 0x00, // distance 500.0 m (0.1)
    0x4f, 0x04, 0x00, // split time 110.3 s (0.1)
    0xf4, 0x01, 0x00, // split distance 500 m
    0x3c, 0x00, // rest 60 s
    0x10, 0x00, // rest distance 16 m
    0x01, // interval type: distance
    0x01, // split number 1
  ];
  const additionalSplitData = [
    0x1e, 0x2b, 0x00, // elapsed
    0x1c, // 28 spm
    0x9f, // work HR 159
    0x7d, // rest HR 125
    0x4f, 0x04, // pace 110.3 s (0.1)
    0x23, 0x00, // 35 cal
    0x5a, 0x04, // 1114 cal/h
    0x89, 0x11, // 4.489 m/s (0.001)
    0x0b, 0x01, // 267 W
    0x61, // drag 97
    0x01, // split number 1
    0x00, // RowErg
  ];

  it('0x0037 decodes the split time, distance, rest and number', () => {
    expect(pm5._extractSplitData(event(splitData))).toEqual({
      elapsedTime: expect.closeTo(110.38, 6),
      distance: expect.closeTo(500, 6),
      splitTime: expect.closeTo(110.3, 6),
      splitDistance: 500,
      splitRestTime: 60,
      splitRestDistance: 16,
      splitType: 1,
      splitNumber: 1,
    });
  });

  it('0x0038 decodes the split averages', () => {
    const data = pm5._extractAdditionalSplitData(event(additionalSplitData));
    expect(data).toMatchObject({
      splitAvgStrokeRate: 28,
      splitWorkHeartRate: 159,
      splitRestHeartRate: 125,
      splitTotalCalories: 35,
      splitAvgCaloriesPerHour: 1114,
      splitPower: 267,
      splitDragFactor: 97,
      splitNumber: 1,
      ergMachineType: 0,
    });
    expect(data.splitAvgPace).toBeCloseTo(110.3, 6);
    expect(data.splitSpeed).toBeCloseTo(4.489, 6);
  });

  it('0x003A and 0x003C decode the rest of the summary', () => {
    const a = pm5._extractAdditionalWorkoutSummary(event([
      0xdc, 0x34, 0x1a, 0x08, 0x01, 0xf4, 0x01, 0x03, 0x52, 0x00, 0xd2, 0x00, 0x20, 0x00, 0x00, 0x78, 0x00, 0xd4, 0x03,
    ]));
    expect(a).toMatchObject({
      summarySplitType: 1,
      summarySplitSize: 500,
      summarySplitCount: 3,
      summaryTotalCalories: 82,
      summaryWatts: 210,
      summaryTotalRestDistance: 32,
      summaryIntervalRestTime: 120,
      summaryAverageCaloriesPerHour: 980,
    });
    const b = pm5._extractAdditionalWorkoutSummary2(event([0xdc, 0x34, 0x1a, 0x08, 0x95, 0x05, 0x00, 0x00, 0x00, 0x00]));
    expect(b.summaryAveragePace).toBeCloseTo(142.9, 6);
    expect(b.ergMachineType).toBe(0);
  });

  it('split records reach the app as split records, never as a live reading', () => {
    const split = pm5MessageToData(pm5._extractSplitData(event(splitData)), 'split-data');
    expect(split).toEqual({
      deviceSplit: { number: 1, time: expect.closeTo(110.3, 6), distance: 500, restTime: 60, restDistance: 16, type: 1 },
    });
    const more = pm5MessageToData(pm5._extractAdditionalSplitData(event(additionalSplitData)), 'additional-split-data');
    expect(more.elapsedTime).toBeUndefined();
    expect(more.deviceSplit).toMatchObject({ number: 1, strokeRate: 28, workHeartRate: 159, power: 267, dragFactor: 97 });
  });

  it('a frame cut short leaves out what it did not carry rather than storing NaN', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 21 }), (bytes) => {
        const parsed = pm5MessageToData(pm5._extractGeneralStatus(event(bytes)), 'general-status');
        for (const value of Object.values(parsed)) {
          if (typeof value === 'number') expect(Number.isFinite(value)).toBe(true);
        }
      }),
    );
  });
});

// ── AC1: field coverage ────────────────────────────────────────────────────

type Extract = (e: { target: { value: DataView } }) => PM5MessageData;

interface Coverage {
  /** Frame length in bytes, per the spec. */
  length: number;
  extract: Extract;
  /** The pm5-base event type, as pm5MessageToData takes it. */
  type: string;
  /** Each byte's field. Every byte from 0 to length-1 must be listed once. */
  bytes: Record<string, string>;
  /** Parsed fields deliberately not carried into the app, with why. */
  ignored?: Record<string, string>;
}

const COVERAGE: Record<string, Coverage> = {
  '0x0031': {
    length: 19,
    extract: (e) => pm5._extractGeneralStatus(e),
    type: 'general-status',
    bytes: {
      '0-2': 'elapsedTime', '3-5': 'distance', '6': 'workoutType', '7': 'intervalType', '8': 'workoutState',
      '9': 'rowingState', '10': 'strokeState', '11-13': 'totalWorkDistance', '14-16': 'workoutDuration',
      '17': 'workoutDurationType', '18': 'strokeDragFactor',
    },
  },
  '0x0032': {
    length: 17,
    extract: (e) => pm5._extractAdditionalStatus(e),
    type: 'additional-status',
    bytes: {
      '0-2': 'elapsedTime', '3-4': 'speed', '5': 'strokeRate', '6': 'heartRate', '7-8': 'currentPace',
      '9-10': 'averagePace', '11-12': 'restDistance', '13-15': 'restTime', '16': 'ergMachineType',
    },
  },
  '0x0033': {
    length: 20,
    extract: (e) => pm5._extractAdditionalStatus2(e),
    type: 'additional-status2',
    bytes: {
      '0-2': 'elapsedTime', '3': 'intervalCount', '4-5': 'averagePower', '6-7': 'totalCalories',
      '8-9': 'splitIntervalAvgPace', '10-11': 'splitIntervalAvgPower', '12-13': 'splitIntervalAvgCalories',
      '14-16': 'lastSplitTime', '17-19': 'lastSplitDistance',
    },
  },
  '0x0035': {
    length: 20,
    extract: (e) => pm5._extractStrokeData(e),
    type: 'stroke-data',
    bytes: {
      '0-2': 'elapsedTime', '3-5': 'distance', '6': 'driveLength', '7': 'driveTime', '8-9': 'strokeRecoveryTime',
      '10-11': 'strokeDistance', '12-13': 'peakDriveForce', '14-15': 'averageDriveForce', '16-17': 'workPerStroke',
      '18-19': 'strokeCount',
    },
  },
  '0x0036': {
    length: 15,
    extract: (e) => pm5._extractAdditionalStrokeData(e),
    type: 'additional-stroke-data',
    bytes: {
      '0-2': 'elapsedTime', '3-4': 'strokePower', '5-6': 'strokeCaloricBurnRate', '7-8': 'strokeCount',
      '9-11': 'projectedWorkTime', '12-14': 'projectedWorkDistance',
    },
  },
  '0x0037': {
    length: 18,
    extract: (e) => pm5._extractSplitData(e),
    type: 'split-data',
    bytes: {
      '0-2': 'elapsedTime', '3-5': 'distance', '6-8': 'splitTime', '9-11': 'splitDistance', '12-13': 'splitRestTime',
      '14-15': 'splitRestDistance', '16': 'splitType', '17': 'splitNumber',
    },
    ignored: {
      elapsedTime: 'the interval clock at the moment the record was sent; splitTime is the split itself',
      distance: 'the interval distance at that moment; splitDistance is the split itself',
    },
  },
  '0x0038': {
    length: 19,
    extract: (e) => pm5._extractAdditionalSplitData(e),
    type: 'additional-split-data',
    bytes: {
      '0-2': 'elapsedTime', '3': 'splitAvgStrokeRate', '4': 'splitWorkHeartRate', '5': 'splitRestHeartRate',
      '6-7': 'splitAvgPace', '8-9': 'splitTotalCalories', '10-11': 'splitAvgCaloriesPerHour', '12-13': 'splitSpeed',
      '14-15': 'splitPower', '16': 'splitDragFactor', '17': 'splitNumber', '18': 'ergMachineType',
    },
    ignored: { elapsedTime: 'as 0x0037' },
  },
  '0x0039': {
    length: 20,
    extract: (e) => pm5._extractEndOfWorkoutSummary(e),
    type: 'end-of-workout-summary',
    bytes: {
      '0-1': 'logEntryDate', '2-3': 'logEntryTime', '4-6': 'elapsedTime', '7-9': 'distance', '10': 'avgStrokeRate',
      '11': 'endingHeartRate', '12': 'averageHeartRate', '13': 'minHeartRate', '14': 'maxHeartRate',
      '15': 'dragFactor', '16': 'recoveryHeartRate', '17': 'workoutType', '18-19': 'summaryAveragePace',
    },
  },
  '0x003A': {
    length: 19,
    extract: (e) => pm5._extractAdditionalWorkoutSummary(e),
    type: 'additional-workout-summary',
    bytes: {
      '0-1': 'logEntryDate', '2-3': 'logEntryTime', '4': 'summarySplitType', '5-6': 'summarySplitSize',
      '7': 'summarySplitCount', '8-9': 'summaryTotalCalories', '10-11': 'summaryWatts',
      '12-14': 'summaryTotalRestDistance', '15-16': 'summaryIntervalRestTime', '17-18': 'summaryAverageCaloriesPerHour',
    },
  },
  '0x003C': {
    length: 10,
    extract: (e) => pm5._extractAdditionalWorkoutSummary2(e),
    type: 'additional-workout-summary2',
    bytes: {
      '0-1': 'logEntryDate', '2-3': 'logEntryTime', '4-5': 'summaryAveragePace', '6': 'gameId', '7-8': 'gameScore',
      '9': 'ergMachineType',
    },
    ignored: { gameId: 'the PM5 games (fish, darts, target), not rowing data', gameScore: 'as gameId' },
  },
};

/**
 * Characteristics the app does not subscribe to, and why. 0x0080 (the
 * multiplexed stream) repeats the frames above, which are each subscribed
 * directly; 0x003D / 0x0043 are force curves (#1137 / #1109).
 */
export const NOT_SUBSCRIBED = {
  '0x003B': 'heart-rate belt information: the app writes it to the PM5, the PM5 does not notify it',
  '0x003E': 'additional status 3: screen number, error code and BikeErg calibration, no rowing data',
  '0x003F': 'logged workout: an internal log hash and address, no rowing data',
  '0x0080': 'multiplexed: the same frames as the characteristics above, each of which is subscribed',
} as const;

/** Where a parsed PM5 field lands in the app's data, by name. */
function landed(parsed: Record<string, unknown>): Set<string> {
  const out = new Set<string>();
  for (const [key, value] of Object.entries(parsed)) {
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      for (const inner of Object.keys(value)) out.add(`${key}.${inner}`);
    } else out.add(key);
  }
  return out;
}

describe('#1714 AC1: every PM5 byte is mapped or explicitly ignored', () => {
  for (const [char, spec] of Object.entries(COVERAGE)) {
    it(`${char}: each byte belongs to one field and each field reaches the app`, () => {
      // Every byte listed exactly once.
      const seen = new Array<number>(spec.length).fill(0);
      for (const range of Object.keys(spec.bytes)) {
        const [lo, hi] = range.split('-').map(Number);
        for (let i = lo!; i <= (hi ?? lo!); i++) seen[i] = (seen[i] ?? 0) + 1;
      }
      expect(seen, `${char} byte coverage`).toEqual(new Array(spec.length).fill(1));

      // The extractor returns exactly the listed fields, each a finite number.
      const frame = Array.from({ length: spec.length }, (_, i) => 1 + i);
      const data = spec.extract(event(frame));
      const fields = Object.values(spec.bytes).sort();
      expect(Object.keys(data).sort(), `${char} extractor fields`).toEqual(fields);
      for (const f of fields) expect(Number.isFinite(data[f])).toBe(true);

      // Each field changes what pm5MessageToData hands the app, unless ignored.
      const base = landed(pm5MessageToData(data, spec.type));
      for (const f of fields) {
        if (spec.ignored?.[f]) continue;
        const bumped = { ...data, [f]: Number(data[f]) + 7 };
        const out = pm5MessageToData(bumped, spec.type);
        expect(JSON.stringify(out), `${char}.${f} reaches the app`).not.toBe(
          JSON.stringify(pm5MessageToData(data, spec.type)),
        );
      }
      expect(base.size).toBeGreaterThan(0);
    });
  }
});
