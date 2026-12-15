import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  START_BEHIND_M,
  countsForRecords,
  remainingCourseM,
  routePositionOf,
  startAlongside,
} from '../../lib/domain/startAlongside';

// #1425 (RR-27) — "Start alongside" and the record-eligibility law.
describe('startAlongside (#1425 FR2)', () => {
  it('joins Sam 2,300 m along the route 30 m behind, facing their way', () => {
    expect(startAlongside({ routeM: 2_300, dir: 1 }, 5_000)).toEqual({ direction: 1, routeM: 2_270, offsetM: 2_270 });
  });

  it('behind a rower heading down the route is further up it', () => {
    expect(startAlongside({ routeM: 2_300, dir: -1 }, 5_000)).toEqual({ direction: -1, routeM: 2_330, offsetM: 2_670 });
  });

  it('never starts off the route', () => {
    expect(startAlongside({ routeM: 10, dir: 1 }, 5_000).routeM).toBe(0);
    expect(startAlongside({ routeM: 4_990, dir: -1 }, 5_000).routeM).toBe(5_000);
  });

  it('law: the start is on the route, and route position at 0 m rowed is the start', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 20_000, noNaN: true }),
        fc.double({ min: -100, max: 1.2, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        (L, frac, dir) => {
          const s = startAlongside({ routeM: frac * L, dir }, L);
          expect(s.routeM).toBeGreaterThanOrEqual(0);
          expect(s.routeM).toBeLessThanOrEqual(L);
          expect(s.offsetM).toBeGreaterThanOrEqual(0);
          expect(s.offsetM).toBeLessThanOrEqual(L + 1e-9);
          expect(routePositionOf(s, 0, L)).toBeCloseTo(s.routeM, 6);
          // Rowing moves the boat along the chosen direction.
          expect((routePositionOf(s, 10, L) - s.routeM) * dir).toBeCloseTo(10, 6);
        },
      ),
    );
  });

  it('a part-way row has only the rest of the course left', () => {
    expect(remainingCourseM(5_000, 2_270)).toBe(2_730);
    expect(remainingCourseM(5_000, undefined)).toBe(5_000);
    expect(remainingCourseM(5_000, 6_000)).toBe(0);
  });
});

describe('countsForRecords (#1425 FR3)', () => {
  it('law: a row counts exactly when it started at the start of the course', () => {
    fc.assert(
      fc.property(fc.option(fc.double({ min: 0, max: 50_000, noNaN: true }), { nil: undefined }), (offset) => {
        expect(countsForRecords({ startOffsetM: offset })).toBe(offset === undefined || offset === 0);
      }),
    );
  });

  it('START_BEHIND_M is 30 m', () => {
    expect(START_BEHIND_M).toBe(30);
  });
});
