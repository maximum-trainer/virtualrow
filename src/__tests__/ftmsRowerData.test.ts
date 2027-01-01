import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { mergeRowerDataFrame, parseRowerDataFrame } from '../lib/adapters/ftmsRowerData';

function frame(flags: number, bytes: number[]): DataView {
  const view = new DataView(new ArrayBuffer(2 + bytes.length));
  view.setUint16(0, flags, true);
  bytes.forEach((b, i) => view.setUint8(2 + i, b));
  return view;
}

describe('parseRowerDataFrame', () => {
  it('reads basic data when bit 0 is clear, keeping the half stroke', () => {
    expect(parseRowerDataFrame(frame(0x0000, [49, 0x10, 0x00]))).toEqual({ cadence: 24.5, strokeCount: 16 });
  });

  it('reads nothing but the flags for a "More Data" frame with no other field', () => {
    expect(parseRowerDataFrame(frame(0x0001, []))).toEqual({});
  });

  it('reads every optional field in wire order (#1714 FR2)', () => {
    // More Data, Average Stroke Rate 99 half-spm, Total Distance 0x010203.
    expect(parseRowerDataFrame(frame(0x0007, [99, 0x03, 0x02, 0x01]))).toEqual({
      averageStrokeRate: 49.5,
      distance: 0x010203,
    });
    // Average Power 0x0040, Resistance 0x0080, Energy 0x0100 (kcal, kcal/h,
    // kcal/min), MET 0x0400 (0.1), Remaining Time 0x1000.
    const flags = 0x0001 | 0x0040 | 0x0080 | 0x0100 | 0x0400 | 0x1000;
    const bytes = [0xc8, 0x00, 0x05, 0x00, 0x2a, 0x00, 0x58, 0x02, 0x0a, 0x5f, 0x2c, 0x01];
    expect(parseRowerDataFrame(frame(flags, bytes))).toEqual({
      averagePower: 200,
      resistanceLevel: 5,
      calories: 42,
      energyPerHour: 600,
      energyPerMinute: 10,
      metabolicEquivalent: 9.5,
      remainingTime: 300,
    });
  });

  it('leaves out energy rates the rower marks "not available" (#1714 FR2)', () => {
    expect(parseRowerDataFrame(frame(0x0101, [7, 0, 0xff, 0xff, 0xff]))).toEqual({ calories: 7 });
  });

  it('refuses a frame cut short before a field its flags promise', () => {
    expect(parseRowerDataFrame(frame(0x0000, [49, 0x10]))).toBeNull();
    expect(parseRowerDataFrame(frame(0x0101, [1, 2, 3, 4]))).toBeNull();
  });

  it('never reads past the end of the frame (property)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 0x1fff }), fc.array(fc.integer({ min: 0, max: 255 }), { maxLength: 32 }), (flags, bytes) => {
        const result = parseRowerDataFrame(frame(flags, bytes));
        expect(result === null || typeof result === 'object').toBe(true);
      }),
    );
  });
});

describe('mergeRowerDataFrame', () => {
  it('replaces the fields a frame carries, explicit zeroes included, and keeps the rest', () => {
    const previous = { pace: 120, distance: 500, elapsedTime: 90, power: 200, cadence: 24, heartRate: 150, calories: 40 };
    expect(mergeRowerDataFrame(previous, { power: 0, distance: 510 })).toEqual({ ...previous, power: 0, distance: 510 });
  });
});
