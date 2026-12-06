import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BASIN_TURN_LENGTH_M, basinTurnLength, basinTurnPoseAt } from '../basinTurn';
import { BASIN_BUOY_OFFSET_M, BASIN_RADIUS_M, BASIN_TURN_RADIUS_M } from '../basinFootprint';

const D = BASIN_BUOY_OFFSET_M;
const R = BASIN_TURN_RADIUS_M;

describe('basinTurnPoseAt — the scull loops round the buoy and comes back', () => {
  it('leaves the terminus heading outward-ish and returns to it heading back', () => {
    const start = basinTurnPoseAt(0, D, R);
    const end = basinTurnPoseAt(BASIN_TURN_LENGTH_M, D, R);
    expect(start.forward).toBeCloseTo(0, 6);
    expect(start.lateral).toBeCloseTo(0, 6);
    // Heading matches the route line at the terminus: no snap on entry/exit.
    expect(start.dirForward).toBeCloseTo(1, 6);
    expect(end.forward).toBeCloseTo(0, 6);
    expect(end.lateral).toBeCloseTo(0, 6);
    expect(end.dirForward).toBeCloseTo(-1, 6);
  });

  it('passes the far side of the buoy halfway round', () => {
    const mid = basinTurnPoseAt(BASIN_TURN_LENGTH_M / 2, D, R);
    expect(mid.forward).toBeCloseTo(D + R, 6);
    expect(mid.lateral).toBeCloseTo(0, 6);
  });

  it('stays on water: inside the half-disc and never on the buoy', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: BASIN_TURN_LENGTH_M, noNaN: true }), (s) => {
        const p = basinTurnPoseAt(s, D, R);
        expect(Math.hypot(p.forward, p.lateral)).toBeLessThan(BASIN_RADIUS_M);
        expect(p.forward).toBeGreaterThanOrEqual(-1e-9);
        // Within a hull's beam of the terminus the boat is on the legs; past
        // that it keeps the loop radius off the buoy.
        if (s > 1) expect(Math.hypot(p.forward - D, p.lateral)).toBeGreaterThan(R * 0.5);
      }),
    );
  });

  it('moves continuously along its length', () => {
    const step = BASIN_TURN_LENGTH_M / 400;
    let prev = basinTurnPoseAt(0, D, R);
    for (let i = 1; i <= 400; i += 1) {
      const p = basinTurnPoseAt(i * step, D, R);
      expect(Math.hypot(p.forward - prev.forward, p.lateral - prev.lateral)).toBeLessThanOrEqual(step + 1e-6);
      expect(Math.hypot(p.dirForward, p.dirLateral)).toBeCloseTo(1, 6);
      prev = p;
    }
  });

  it('measures two legs plus the long arc', () => {
    expect(basinTurnLength(D, R)).toBeCloseTo(
      2 * Math.sqrt(D * D - R * R) + R * (2 * Math.PI - 2 * Math.acos(R / D)),
      9,
    );
  });
});
