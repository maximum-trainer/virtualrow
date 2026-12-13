import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  averageSplitSecondsPer500,
  metresPerStroke,
  projectedFinishMs,
} from '../../lib/domain/projectedFinish';

describe('projectedFinishMs', () => {
  it('matches the issue example: 2000 m target, 800 m in 200 s → 8:20.0', () => {
    const avg = averageSplitSecondsPer500(200_000, 800);
    expect(avg).toBeCloseTo(125, 6);
    const projection = projectedFinishMs({
      elapsedMs: 200_000,
      distanceMetres: 800,
      targetMetres: 2000,
      averageSplitSecondsPer500: avg,
    });
    // 8:20.0 → 500_000 ms.
    expect(projection).toBeCloseTo(500_000, 6);
  });

  it('returns null without a distance target', () => {
    expect(
      projectedFinishMs({
        elapsedMs: 10_000,
        distanceMetres: 50,
        targetMetres: null,
        averageSplitSecondsPer500: 120,
      }),
    ).toBeNull();
  });

  it('returns null before a split is known', () => {
    expect(
      projectedFinishMs({
        elapsedMs: 100,
        distanceMetres: 0,
        targetMetres: 2000,
        averageSplitSecondsPer500: null,
      }),
    ).toBeNull();
  });

  it('returns elapsed exactly once the rower crosses the finish', () => {
    const projection = projectedFinishMs({
      elapsedMs: 480_000,
      distanceMetres: 2000,
      targetMetres: 2000,
      averageSplitSecondsPer500: 120,
    });
    expect(projection).toBe(480_000);
  });

  it('is monotone non-decreasing in elapsed for a fixed split and target', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 1000, noNaN: true }),
        fc.double({ min: 0, max: 1999, noNaN: true }),
        fc.double({ min: 60, max: 300, noNaN: true }),
        (elapsedSeconds, distance, avg) => {
          const a = projectedFinishMs({
            elapsedMs: elapsedSeconds * 1000,
            distanceMetres: distance,
            targetMetres: 2000,
            averageSplitSecondsPer500: avg,
          });
          const b = projectedFinishMs({
            elapsedMs: (elapsedSeconds + 1) * 1000,
            distanceMetres: distance,
            targetMetres: 2000,
            averageSplitSecondsPer500: avg,
          });
          expect(a).not.toBeNull();
          expect(b).not.toBeNull();
          expect(b!).toBeGreaterThanOrEqual(a!);
        },
      ),
      { numRuns: 100 },
    );
  });
});

describe('averageSplitSecondsPer500', () => {
  it('returns null before a metre has been rowed', () => {
    expect(averageSplitSecondsPer500(5000, 0)).toBeNull();
    expect(averageSplitSecondsPer500(5000, 0.5)).toBeNull();
  });

  it('inverts distance / time correctly', () => {
    expect(averageSplitSecondsPer500(120_000, 500)).toBeCloseTo(120, 6);
    expect(averageSplitSecondsPer500(60_000, 250)).toBeCloseTo(120, 6);
  });
});

describe('metresPerStroke', () => {
  it('returns null before the first stroke', () => {
    expect(metresPerStroke(100, 0)).toBeNull();
  });
  it('divides distance by stroke count', () => {
    expect(metresPerStroke(100, 10)).toBeCloseTo(10, 6);
  });
});
