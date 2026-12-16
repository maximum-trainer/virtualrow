// #1459 — the regatta lane water route scenery keeps out of.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { BOAT_OAR_HALF_SPAN_METRES } from '../bridgeSpan';
import { RACE_LANE_CLEARANCE_METRES, RACE_RUN_OUT_METRES, raceLaneHalfWidth, raceLaneWater } from '../raceLaneWater';

const straight = (metres: number): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -metres)], false);
const LANES = [-15.075, -9.045, -3.015, 3.015, 9.045, 15.075];

describe('raceLaneWater (#1459)', () => {
  it('reaches the outer lane plus a blade and a margin', () => {
    expect(raceLaneHalfWidth(LANES)).toBeCloseTo(15.075 + BOAT_OAR_HALF_SPAN_METRES + RACE_LANE_CLEARANCE_METRES, 9);
  });

  it('is nothing for a head race, a free row or a regatta with no lanes', () => {
    const curve = straight(2000);
    expect(raceLaneWater(curve, undefined, 2000)).toBeNull();
    expect(raceLaneWater(curve, { distanceM: 500, kind: 'head' }, 2000)).toBeNull();
    expect(raceLaneWater(curve, { distanceM: 500, kind: 'regatta', laneCentresM: [] }, 2000)).toBeNull();
  });

  it('on a straight course: inside the band along the race and its run-out, clear beyond either', () => {
    const half = raceLaneHalfWidth(LANES);
    const water = raceLaneWater(straight(2000), { distanceM: 500, kind: 'regatta', laneCentresM: LANES }, 2000)!;
    fc.assert(
      fc.property(
        fc.double({ min: -40, max: 40, noNaN: true }),
        fc.double({ min: 0, max: 500 + RACE_RUN_OUT_METRES - 1, noNaN: true }),
        fc.double({ min: 0, max: 3, noNaN: true }),
        (x, along, radius) => {
          const reach = half + radius;
          if (Math.abs(Math.abs(x) - reach) < 0.01) return; // on the edge either answer is fine
          expect(water(x, -along, radius)).toBe(Math.abs(x) < reach);
        },
      ),
    );
    // Far past the finish nothing is kept clear.
    expect(water(0, -(500 + RACE_RUN_OUT_METRES + 50), 0)).toBe(false);
  });
});
