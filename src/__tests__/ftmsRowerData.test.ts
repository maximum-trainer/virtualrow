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

  it('skips the fields it does not use and reads the ones after them', () => {
    // More Data, Average Stroke Rate (skipped), Total Distance 0x010203.
    expect(parseRowerDataFrame(frame(0x0007, [99, 0x03, 0x02, 0x01]))).toEqual({ distance: 0x010203 });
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
