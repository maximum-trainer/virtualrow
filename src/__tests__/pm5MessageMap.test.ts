import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { pm5MessageToData } from '../lib/adapters/pm5MessageMap';

// #1124: a real PM5 interval row (2 × 500 m + 230 m) replayed as 2,246 m /
// 640 s because the end-of-workout summary's workout totals (1,230 m,
// 351.7 s) were merged into the live reading after interval 3 had reset to
// 0 and reached 230 m — a +1,000 m / +283 s jump.
describe('pm5MessageToData', () => {
  it('takes an end-of-workout summary as a summary, not a live reading (#1714 FR1)', () => {
    const parsed = pm5MessageToData(
      { elapsedTime: 351.7, distance: 1230, dragFactor: 97, avgStrokeRate: 35 },
      'end-of-workout-summary',
    );
    expect(parsed.dragFactor).toBe(97);
    expect(parsed.elapsedTime).toBeUndefined();
    expect(parsed.distance).toBeUndefined();
    expect(parsed.deviceSummary).toMatchObject({ workTime: 351.7, workDistance: 1230, dragFactor: 97, averageStrokeRate: 35 });
  });

  it('keeps elapsed time and distance from a live status frame', () => {
    const parsed = pm5MessageToData({ elapsedTime: 68.09, distance: 230 }, 'general-status');
    expect(parsed).toEqual({ elapsedTime: 68.09, distance: 230 });
  });

  it('never lets a summary frame move distance or time, whatever its totals', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 1e6, noNaN: true }),
        fc.double({ min: 0, max: 1e5, noNaN: true }),
        (distance, elapsedTime) => {
          const parsed = pm5MessageToData({ distance, elapsedTime }, 'end-of-workout-summary');
          return parsed.distance === undefined && parsed.elapsedTime === undefined;
        },
      ),
    );
  });

  // #1509 UX-01 FR3 — with no belt paired the PM5 reports 255 on every
  // additional-status frame (the real capture in fixtures/pm5 holds nothing
  // else), and 0 before a belt locks. Neither is a heart rate: a strapless row
  // must summarise and export with heart rate empty.
  it('drops the PM5 "no heart rate" values 255 and 0', () => {
    expect(pm5MessageToData({ heartRate: 255, strokeRate: 24 }, 'additional-status')).toEqual({ cadence: 24 });
    expect(pm5MessageToData({ heartRate: 0 }, 'additional-status')).toEqual({});
    expect(pm5MessageToData({ heartRate: 142 }, 'additional-status')).toEqual({ heartRate: 142 });
  });
});
