import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DOORS, STREET_DOORS_WGSL, doorPitch, streetDoors } from '../streetDoors';
import { shopStyleOf } from '../groundShops';

const shut = Array.from({ length: 400 }, (_, i) => i * 0.37 + 0.11).filter((s) => shopStyleOf(s) === 0);
const shops = Array.from({ length: 400 }, (_, i) => i * 0.37 + 0.11).filter((s) => shopStyleOf(s) === 1);
const isIdentity = (a: readonly number[]): boolean => a[3] === 1 && a[0] === 0 && a[1] === 0 && a[2] === 0;

describe('streetDoors (street-doors)', () => {
  it('leaves shop buildings to ground-shops', () => {
    for (const s of shops.slice(0, 40)) for (let u = 0; u < 40; u += 0.5) expect(isIdentity(streetDoors(u, 1.2, 0.02, s))).toBe(true);
  });

  it('opens about one door per pitch along a shut building, none above the canopy', () => {
    for (const s of shut.slice(0, 40)) {
      const pitch = doorPitch(s);
      expect(pitch).toBeGreaterThanOrEqual(DOORS.pitchM[0]);
      expect(pitch).toBeLessThanOrEqual(DOORS.pitchM[1]);
      let doors = 0;
      for (let k = 0; k < 20; k += 1) {
        const a = streetDoors((k + 0.5) * pitch, 1.2, 0.02, s);
        if (a[3] < 0.5) doors += 1;
      }
      expect(doors).toBeGreaterThanOrEqual(10);
      expect(isIdentity(streetDoors(pitch / 2, 3, 0.02, s))).toBe(true);
    }
  });

  it('keeps the wall factor and colour in range', () => {
    fc.assert(
      fc.property(fc.double({ min: -50, max: 50, noNaN: true }), fc.double({ min: -1, max: 4, noNaN: true }), fc.double({ min: 0.005, max: 2, noNaN: true }), fc.constantFrom(...shut.slice(0, 20)), (u, y, fp, s) => {
        const a = streetDoors(u, y, fp, s);
        for (const v of a) {
          expect(v).toBeGreaterThanOrEqual(0);
          expect(v).toBeLessThanOrEqual(1);
        }
      }),
    );
  });

  it('carries the same shop test and constants into the shader', () => {
    expect(STREET_DOORS_WGSL).toContain('fn streetDoors(');
    expect(STREET_DOORS_WGSL).toContain('sin(seed * 71.3 + 4.7)');
    expect(STREET_DOORS_WGSL).toContain(DOORS.topM.toFixed(4));
  });
});
