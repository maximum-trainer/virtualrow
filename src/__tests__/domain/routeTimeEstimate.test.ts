// #1193 RV2-17. Time estimates run on a rowing pace, not 3.5 km/h.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PACE_SEC_PER_500,
  difficultyFromDistanceKm,
  estimateRowMinutes,
  formatRouteTimeEstimate,
  medianPaceFromSummaries,
  routeTimeEstimate,
} from '../../lib/domain/routeTimeEstimate';

describe('estimateRowMinutes', () => {
  it('returns 8 min for 2 000 m at 2:00/500 m (issue test case 1)', () => {
    expect(estimateRowMinutes(2000, 120)).toBe(8);
  });

  it('returns 0 for zero or NaN distance (issue test case 2)', () => {
    expect(estimateRowMinutes(0, DEFAULT_PACE_SEC_PER_500)).toBe(0);
    expect(estimateRowMinutes(Number.NaN, DEFAULT_PACE_SEC_PER_500)).toBe(0);
  });

  it('returns 190 min for 42 195 m at 2:15/500 m (issue test case 3)', () => {
    expect(estimateRowMinutes(42195, 135)).toBe(190);
  });

  it('falls back to default pace on 0 or negative pace (issue test case 4)', () => {
    expect(estimateRowMinutes(2000, 0)).toBe(estimateRowMinutes(2000, DEFAULT_PACE_SEC_PER_500));
    expect(estimateRowMinutes(2000, -1)).toBe(estimateRowMinutes(2000, DEFAULT_PACE_SEC_PER_500));
  });

  it('distance ↑ ⇒ estimate non-decreasing (issue test case 5)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        fc.integer({ min: 60, max: 300 }),
        (a, b, pace) => {
          const [low, high] = a < b ? [a, b] : [b, a];
          return estimateRowMinutes(low, pace) <= estimateRowMinutes(high, pace);
        },
      ),
      { seed: 1193, numRuns: 200 },
    );
  });
});

describe('routeTimeEstimate', () => {
  it('shows a 2:00–2:30 range when no personal pace is known', () => {
    const est = routeTimeEstimate(6740);
    expect(est.kind).toBe('range');
    expect(formatRouteTimeEstimate(est)).toBe('27 min–34 min');
  });

  it('shows a single figure at a personal pace', () => {
    const est = routeTimeEstimate(6740, 138);
    expect(est.kind).toBe('single');
    expect(formatRouteTimeEstimate(est)).toBe('about 31 min at your 2:18');
  });

  it('returns a "none" estimate for zero or NaN distance', () => {
    expect(routeTimeEstimate(0).kind).toBe('none');
    expect(routeTimeEstimate(Number.NaN).kind).toBe('none');
    expect(formatRouteTimeEstimate({ kind: 'none' })).toBe('—');
  });

  it('formats long rows with hours', () => {
    const est = routeTimeEstimate(42195, 135);
    expect(formatRouteTimeEstimate(est)).toBe('about 3 h 10 min at your 2:15');
  });
});

describe('medianPaceFromSummaries', () => {
  it('returns null with no valid rows', () => {
    expect(medianPaceFromSummaries([])).toBeNull();
    expect(medianPaceFromSummaries([0, Number.NaN, -1])).toBeNull();
  });

  it('takes the median over the last five valid rows', () => {
    // Older rows ignored; window is the last five.
    expect(medianPaceFromSummaries([999, 100, 110, 120, 130, 140])).toBe(120);
  });

  it('averages the two middle entries for an even window', () => {
    expect(medianPaceFromSummaries([120, 130, 140, 150])).toBe(135);
  });
});

describe('difficultyFromDistanceKm (#1193 FR4)', () => {
  it('bands at ≤ 3 km easy, ≤ 8 km moderate, else hard (inclusive bounds)', () => {
    expect(difficultyFromDistanceKm(2)).toBe('easy');
    expect(difficultyFromDistanceKm(3)).toBe('easy');
    expect(difficultyFromDistanceKm(3.001)).toBe('moderate');
    expect(difficultyFromDistanceKm(8)).toBe('moderate');
    expect(difficultyFromDistanceKm(8.001)).toBe('hard');
    expect(difficultyFromDistanceKm(Number.NaN)).toBe('easy');
  });

  it('is monotonic in distance', () => {
    const rank = { easy: 0, moderate: 1, hard: 2 } as const;
    fc.assert(
      fc.property(fc.double({ min: 0, max: 100, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), (a, b) => {
        const [lo, hi] = a <= b ? [a, b] : [b, a];
        return rank[difficultyFromDistanceKm(lo)] <= rank[difficultyFromDistanceKm(hi)];
      }),
    );
  });
});
