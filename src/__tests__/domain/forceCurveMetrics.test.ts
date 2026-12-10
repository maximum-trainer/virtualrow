import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  peakPosition,
  smoothnessIndex,
  rmsDifference,
  meanCurve,
  sampleAt,
} from '../../lib/domain/forceCurveMetrics';

describe('peakPosition', () => {
  it('reports the fractional index of the maximum sample', () => {
    expect(peakPosition([0, 10, 5])).toBe(0.5);
    expect(peakPosition([0, 5, 10])).toBe(1);
    expect(peakPosition([10, 5, 0])).toBe(0);
  });

  it('is 0 on empty or singleton curves', () => {
    expect(peakPosition([])).toBe(0);
    expect(peakPosition([5])).toBe(0);
  });

  it('is always within [0, 1] for any non-empty curve (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: -1000, max: 1000, noNaN: true }), { minLength: 2, maxLength: 64 }), (c) => {
        const p = peakPosition(c);
        return p >= 0 && p <= 1;
      }),
    );
  });

  it('the AC: 20 strokes with the peak at 70% all come out ≥ 0.6 (late peak)', () => {
    const lateStroke = Array.from({ length: 21 }, (_, i) => (i === 14 ? 100 : 20));
    expect(peakPosition(lateStroke)).toBeGreaterThanOrEqual(0.65);
    expect(peakPosition(lateStroke)).toBeLessThanOrEqual(0.75);
  });
});

describe('smoothnessIndex', () => {
  it('counts a single hump as 1', () => {
    expect(smoothnessIndex([0, 5, 10, 5, 0])).toBe(1);
  });

  it('counts two humps as 2', () => {
    expect(smoothnessIndex([0, 5, 2, 7, 1])).toBe(2);
  });

  it('does not count endpoints or flat plateaus', () => {
    expect(smoothnessIndex([10, 10, 10])).toBe(0);
    expect(smoothnessIndex([10, 5, 0])).toBe(0);
  });

  it('is always non-negative (property)', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 100 }), { maxLength: 64 }), (c) => smoothnessIndex(c) >= 0),
    );
  });
});

describe('rmsDifference', () => {
  it('is 0 when the two curves are identical', () => {
    expect(rmsDifference([1, 2, 3], [1, 2, 3])).toBe(0);
  });

  it('grows with the magnitude of the difference', () => {
    const near = rmsDifference([1, 2, 3], [1, 2, 4]);
    const far = rmsDifference([1, 2, 3], [1, 2, 10]);
    expect(far).toBeGreaterThan(near);
  });

  it('is symmetric (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 200, noNaN: true }), { minLength: 1, maxLength: 32 }),
        fc.array(fc.double({ min: 0, max: 200, noNaN: true }), { minLength: 1, maxLength: 32 }),
        (a, b) => Math.abs(rmsDifference(a, b) - rmsDifference(b, a)) < 1e-9,
      ),
    );
  });
});

describe('meanCurve', () => {
  it('averages like-shaped curves element-wise', () => {
    expect(meanCurve([[0, 10, 0], [0, 20, 0]])).toEqual([0, 15, 0]);
  });

  it('resamples a shorter curve to the longest length', () => {
    const mean = meanCurve([[0, 10], [0, 5, 10]]);
    expect(mean).toHaveLength(3);
    expect(mean[0]).toBe(0);
    expect(mean[2]).toBe(10);
    expect(mean[1]).toBeCloseTo((5 + 5) / 2);
  });

  it('is empty on empty input', () => {
    expect(meanCurve([])).toEqual([]);
  });
});

describe('sampleAt', () => {
  it('returns the endpoints at t=0 and t=1', () => {
    expect(sampleAt([1, 3, 5], 0)).toBe(1);
    expect(sampleAt([1, 3, 5], 1)).toBe(5);
  });

  it('interpolates linearly between samples', () => {
    expect(sampleAt([0, 10], 0.25)).toBe(2.5);
  });

  it('clamps out-of-range t', () => {
    expect(sampleAt([2, 4], -1)).toBe(2);
    expect(sampleAt([2, 4], 2)).toBe(4);
  });
});
