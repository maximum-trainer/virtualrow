// #1714 FR3 / FR4 / FR5 — the pure pieces of full data capture: the heart
// rate measurement parser (RR intervals), the PM5's split and summary
// records, and the one-record-per-stroke stream.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { parseHeartRateMeasurement, RR_UNITS_PER_SECOND } from '../lib/adapters/heartRateMeasurement';
import {
  deviceLaps,
  isConnectedDevice,
  mergeDeviceSplit,
  mergeDeviceSummary,
  type DeviceSplit,
} from '../lib/domain/deviceRecords';
import { MAX_STROKES, StrokeStream } from '../lib/domain/strokeStream';
import type { RowReading } from '../lib/domain/rowReading';
import { kcal, metres, seconds, spm, watts } from '../lib/domain/units';

const view = (bytes: readonly number[]): DataView => new DataView(new Uint8Array(bytes).buffer);

describe('parseHeartRateMeasurement (0x2A37)', () => {
  it('reads a uint8 heart rate with no extras', () => {
    expect(parseHeartRateMeasurement(view([0x00, 142]))).toEqual({ bpm: 142, rrIntervals: [], energyExpended: undefined });
  });

  it('reads a uint16 heart rate, energy expended and RR intervals in 1/1024 s', () => {
    // flags: uint16 bpm | energy | RR; bpm 150; 210 kJ; RR 410 and 420 (1/1024 s)
    const parsed = parseHeartRateMeasurement(view([0x19, 150, 0, 210, 0, 0x9a, 0x01, 0xa4, 0x01]));
    expect(parsed?.bpm).toBe(150);
    expect(parsed?.energyExpended).toBe(210);
    expect(parsed?.rrIntervals[0]).toBeCloseTo(400.390625, 9);
    expect(parsed?.rrIntervals[1]).toBeCloseTo(410.15625, 9);
  });

  it('a 1024-unit RR interval is exactly one second', () => {
    expect(parseHeartRateMeasurement(view([0x10, 60, 0x00, 0x04]))?.rrIntervals).toEqual([1000]);
    expect(RR_UNITS_PER_SECOND).toBe(1024);
  });

  it('refuses a frame too short for what its flags promise', () => {
    expect(parseHeartRateMeasurement(view([0x01, 150]))).toBeNull();
    expect(parseHeartRateMeasurement(view([0x08, 150, 1]))).toBeNull();
    expect(parseHeartRateMeasurement(view([0x00]))).toBeNull();
  });

  it('round-trips any RR list a strap can send', () => {
    fc.assert(
      fc.property(fc.integer({ min: 30, max: 220 }), fc.array(fc.integer({ min: 1, max: 0xffff }), { maxLength: 9 }), (bpm, rr) => {
        const bytes = [0x10, bpm, ...rr.flatMap((u) => [u & 0xff, u >> 8])];
        const parsed = parseHeartRateMeasurement(view(bytes));
        expect(parsed?.bpm).toBe(bpm);
        expect(parsed?.rrIntervals.map((ms) => Math.round((ms * RR_UNITS_PER_SECOND) / 1000))).toEqual(rr);
      }),
    );
  });
});

describe('PM5 split records', () => {
  it('joins the two halves of a split by number, in either order', () => {
    const a = mergeDeviceSplit([], { number: 1, time: 150.3, distance: 500, restTime: 60, restDistance: 16 });
    const ab = mergeDeviceSplit(a, { number: 1, strokeRate: 28, power: 210, time: undefined });
    const b = mergeDeviceSplit([], { number: 1, strokeRate: 28, power: 210 });
    const ba = mergeDeviceSplit(b, { number: 1, time: 150.3, distance: 500, restTime: 60, restDistance: 16 });
    expect(ab).toEqual(ba);
    expect(ab).toEqual([{ number: 1, time: 150.3, distance: 500, restTime: 60, restDistance: 16, strokeRate: 28, power: 210 }]);
  });

  it('starts a new record for a new number, and for a number that restarts', () => {
    let splits = mergeDeviceSplit([], { number: 1, time: 100, distance: 400 });
    splits = mergeDeviceSplit(splits, { number: 2, time: 110, distance: 400 });
    splits = mergeDeviceSplit(splits, { number: 1, time: 90, distance: 400 });
    expect(splits.map((s) => s.number)).toEqual([1, 2, 1]);
  });

  it('a summary keeps what an earlier frame said and adds what a later one says', () => {
    const one = mergeDeviceSummary(undefined, { workTime: 351.7, workDistance: 1230, recoveryHeartRate: undefined });
    const two = mergeDeviceSummary(one, { recoveryHeartRate: 112, totalCalories: 82 });
    expect(two).toEqual({ workTime: 351.7, workDistance: 1230, recoveryHeartRate: 112, totalCalories: 82 });
  });

  it('turns the real 2×500 m r1:00 + 230 m row into five laps that add up to work plus rest', () => {
    // The PM5's own numbers for the 2026-12-13 capture (its golden summary).
    const splits: DeviceSplit[] = [
      { number: 1, time: 150.3, distance: 500, restTime: 60, restDistance: 16, strokeRate: 34, workHeartRate: 255 },
      { number: 2, time: 133.3, distance: 500, restTime: 0, restDistance: 0, strokeRate: 37 },
      { number: 3, time: 68.1, distance: 230, strokeRate: 35 },
    ];
    const laps = deviceLaps(splits);
    expect(laps.map((l) => [l.intensity, l.start, l.seconds, l.distance])).toEqual([
      ['active', 0, 150.3, 500],
      ['rest', 150.3, 60, 16],
      ['active', 210.3, 133.3, 500],
      ['active', expect.closeTo(343.6, 6), 68.1, 230],
    ]);
    // 255 is the PM5's "no belt" byte, never a heart rate.
    expect(laps[0]?.heartRate).toBeUndefined();
    const work = laps.filter((l) => l.intensity === 'active');
    expect(work.reduce((s, l) => s + l.seconds, 0)).toBeCloseTo(351.7, 6);
    expect(work.reduce((s, l) => s + l.distance, 0)).toBe(1230);
  });

  it('skips a half record that never got its time', () => {
    expect(deviceLaps([{ number: 1, strokeRate: 30 }])).toEqual([]);
  });

  it('laps never overlap and never leave a gap (property)', () => {
    const split = fc.record({
      number: fc.integer({ min: 1, max: 30 }),
      time: fc.double({ min: 1, max: 600, noNaN: true }),
      distance: fc.integer({ min: 0, max: 5000 }),
      restTime: fc.integer({ min: 0, max: 300 }),
      restDistance: fc.integer({ min: 0, max: 50 }),
    });
    fc.assert(
      fc.property(fc.array(split, { maxLength: 20 }), (splits) => {
        const laps = deviceLaps(splits);
        let clock = 0;
        for (const lap of laps) {
          expect(lap.start).toBeCloseTo(clock, 6);
          expect(lap.seconds).toBeGreaterThan(0);
          clock += lap.seconds;
        }
        const expected = splits.reduce((s, x) => s + x.time + x.restTime, 0);
        expect(clock).toBeCloseTo(expected, 6);
      }),
    );
  });

  it('recognises a device-info payload', () => {
    expect(isConnectedDevice({ role: 'rower', kind: 'pm5' })).toBe(true);
    expect(isConnectedDevice({ role: 'heart-rate' })).toBe(true);
    expect(isConnectedDevice({ role: 'other' })).toBe(false);
    expect(isConnectedDevice(null)).toBe(false);
  });
});

function reading(
  t: number,
  strokes: number | undefined,
  raw: Partial<RowReading['raw']> = {},
  extra: Partial<RowReading> = {},
): RowReading {
  return { t: seconds(t), d: metres(t * 4), kcal: kcal(0), strokes, raw: { distance: t * 4, elapsedTime: t, ...raw }, ...extra };
}

describe('StrokeStream', () => {
  it('keeps one record per stroke, stamped where it opened, with its last values', () => {
    const s = new StrokeStream();
    s.push(reading(0.5, 0));
    s.push(reading(1.0, 1, { strokeCount: 1, driveLength: 1.38, driveTime: 0.8 }, { spm: spm(30) }));
    s.push(reading(1.6, 1, { strokeCount: 1, strokeRecoveryTime: 1.2, workPerStroke: 410 }, { power: watts(220) }));
    s.push(reading(3.0, 2, { strokeCount: 2, driveLength: 1.41 }));
    expect(s.strokes()).toEqual([
      { count: 1, t: 1.0, d: 4, spm: 30, driveLength: 1.38, driveTime: 0.8, recoveryTime: 1.2, work: 410, power: 220 },
      { count: 2, t: 3.0, d: 12, driveLength: 1.41 },
    ]);
  });

  it('does not credit a frame from the next interval to the last stroke', () => {
    const s = new StrokeStream();
    s.push(reading(1, 85, { strokeCount: 85, driveLength: 1.4 }));
    // Interval change: the PM5 zeroes its count while the session count holds.
    s.push(reading(2, 85, { strokeCount: 0, driveLength: 0.2 }));
    expect(s.strokes()[0]?.driveLength).toBe(1.4);
  });

  it('ignores zero and missing values rather than storing them', () => {
    const s = new StrokeStream();
    s.push(reading(1, 1, { strokeCount: 1, strokeDragFactor: 0, peakDriveForce: Number.NaN }));
    expect(s.strokes()[0]).toEqual({ count: 1, t: 1, d: 4 });
  });

  it('stops at MAX_STROKES', () => {
    const s = new StrokeStream();
    for (let i = 1; i <= MAX_STROKES + 5; i++) s.push(reading(i, i, { strokeCount: i }));
    expect(s.strokes()).toHaveLength(MAX_STROKES);
  });

  it('counts are strictly increasing and times never go back (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 3 }), { maxLength: 200 }), (steps) => {
        const s = new StrokeStream();
        let count = 0;
        steps.forEach((step, i) => {
          count += step;
          s.push(reading(i, count, { strokeCount: count }));
        });
        const strokes = s.strokes();
        for (let i = 1; i < strokes.length; i++) {
          expect(strokes[i]!.count).toBeGreaterThan(strokes[i - 1]!.count);
          expect(strokes[i]!.t).toBeGreaterThanOrEqual(strokes[i - 1]!.t);
        }
      }),
    );
  });
});
