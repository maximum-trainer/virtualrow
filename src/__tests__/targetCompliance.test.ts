// The per-metric target judgement pulled out of WorkoutProgressController:
// zero inside the band, signed outside it, and the worst offender first.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  heartRateDeviation,
  paceDeviation,
  powerDeviation,
  rateDeviation,
  sampledDeviations,
  segmentDeviations,
  segmentHasTargets,
  windowMean,
  worstDeviation,
} from '../lib/domain/targetCompliance';
import type { WorkoutSegment } from '../lib/types/index';

const band = fc
  .tuple(fc.integer({ min: 60, max: 200 }), fc.integer({ min: 0, max: 30 }))
  .map(([lo, width]) => ({ lo, hi: lo + width }));

const seg: WorkoutSegment = { id: 's', order: 0, type: 'work' };

describe('targetCompliance', () => {
  it('is zero anywhere inside a pace, heart-rate or rate band', () => {
    fc.assert(
      fc.property(band, fc.double({ min: 0, max: 1, noNaN: true }), ({ lo, hi }, f) => {
        const v = lo + (hi - lo) * f;
        expect(paceDeviation(v, lo, hi)).toBe(0);
        expect(heartRateDeviation(v, lo, hi)).toBe(0);
        expect(rateDeviation(v, lo, hi)).toBe(0);
      }),
    );
  });

  it('signs pace positive when too fast (lower), heart rate positive when too high', () => {
    fc.assert(
      fc.property(band, fc.integer({ min: 1, max: 40 }), ({ lo, hi }, by) => {
        expect(paceDeviation(lo - by, lo, hi)).toBeGreaterThan(0);
        expect(paceDeviation(hi + by, lo, hi)).toBeLessThan(0);
        expect(heartRateDeviation(hi + by, lo, hi)).toBeGreaterThan(0);
        expect(heartRateDeviation(lo - by, lo, hi)).toBeLessThan(0);
      }),
    );
  });

  it('gives the rate band a 1 spm tolerance either side', () => {
    expect(rateDeviation(21, 18, 20)).toBe(0);
    expect(rateDeviation(17, 18, 20)).toBe(0);
    expect(rateDeviation(22, 18, 20)).toBeCloseTo((1 / 21) * 100);
    expect(rateDeviation(16, 18, 20)).toBeCloseTo(-(1 / 17) * 100);
  });

  it('lets power wander 10 % before it counts', () => {
    expect(powerDeviation(220, 200)).toBe(0);
    expect(powerDeviation(180, 200)).toBe(0);
    expect(powerDeviation(230, 200)).toBeCloseTo(15);
    expect(powerDeviation(170, 200)).toBeCloseTo(-15);
  });

  it('averages only the numbers in a window', () => {
    expect(windowMean([])).toBeUndefined();
    expect(windowMean([undefined, undefined])).toBeUndefined();
    expect(windowMean([2, undefined, 4])).toBe(3);
  });

  it('judges only the targets a segment sets and the window has a mean for', () => {
    const means = { pace: 150, power: 300, hr: 170, rate: 30 };
    expect(segmentDeviations(seg, means)).toEqual({});
    const full: WorkoutSegment = { ...seg, targetPaceMin: 120, targetPaceMax: 130, targetPower: 200, targetHeartRateMin: 140, targetHeartRateMax: 150, targetRateMin: 20, targetRateMax: 22 };
    expect(Object.keys(segmentDeviations(full, means))).toEqual(['pace', 'power', 'hr', 'rate']);
    expect(segmentDeviations(full, { pace: undefined, power: 200, hr: undefined, rate: undefined })).toEqual({ power: 0 });
    expect(segmentHasTargets(seg)).toBe(false);
    expect(segmentHasTargets(full)).toBe(true);
  });

  it('picks the first deviation of the largest magnitude as the worst', () => {
    expect(worstDeviation([])).toBeUndefined();
    expect(worstDeviation([3, -7, 7, 1])).toBe(-7);
    expect(sampledDeviations({ rate: 2, pace: 1 })).toEqual([1, 2]);
    fc.assert(
      fc.property(fc.array(fc.double({ min: -100, max: 100, noNaN: true }), { minLength: 1 }), (vs) => {
        const worst = worstDeviation(vs) ?? 0;
        expect(vs.every((v) => Math.abs(v) <= Math.abs(worst))).toBe(true);
      }),
    );
  });
});
