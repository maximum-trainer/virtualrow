import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ASHORE_MAX_REACH_METRES, pushAshore } from '../pushAshore';

// Water everywhere |x| < 100: a 200 m wide river along z.
const river = (x: number) => Math.abs(x) < 100;

describe('pushAshore', () => {
  it('leaves a point already on land where it is', () => {
    expect(pushAshore({ x: 150, z: 7, dirX: 1, dirZ: 0, radius: 10, inWater: river })).toEqual({ x: 150, z: 7 });
  });

  it('moves a point in the water outward until its whole footprint stands on land', () => {
    const out = pushAshore({ x: 40, z: 7, dirX: 1, dirZ: 0, radius: 10, inWater: river });
    expect(out).not.toBeNull();
    expect(out!.z).toBe(7);
    expect(out!.x).toBeGreaterThanOrEqual(110);
    expect(out!.x).toBeLessThan(120);
  });

  it('gives up past its reach: the item is not placed', () => {
    const sea = (x: number) => x < 10_000;
    expect(pushAshore({ x: 0, z: 0, dirX: 1, dirZ: 0, radius: 5, inWater: sea })).toBeNull();
  });

  it('never lands in the water and never moves further than its reach plus the footprint', () => {
    fc.assert(fc.property(
      fc.double({ min: -99, max: 99, noNaN: true }),
      fc.double({ min: 0, max: 30, noNaN: true }),
      (x, radius) => {
        // Outward from the river's middle, as the placement pushes from the route.
        const dir = x >= 0 ? 1 : -1;
        const out = pushAshore({ x, z: 0, dirX: dir, dirZ: 0, radius, inWater: river });
        expect(out).not.toBeNull();
        expect(river(out!.x)).toBe(false);
        expect(Math.abs(out!.x - x)).toBeLessThanOrEqual(ASHORE_MAX_REACH_METRES + radius + 1e-9);
      },
    ));
  });
});
