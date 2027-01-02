import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { EAVE_SHADE, EAVE_SHADE_WGSL, eaveAmbient, eaveOverhang, eaveSunShadow } from '../eaveShade';

describe('eave-shade (eaveSunShadow)', () => {
  const overhang = 0.5;
  it('shades the wall under the eave where the sun faces it, to the depth the overhang casts', () => {
    // Sun 45 degrees up, straight at the wall: the shadow falls as deep as the eave overhangs.
    expect(eaveSunShadow(0.2, 0.02, overhang, Math.SQRT1_2, Math.SQRT1_2)).toBeCloseTo(1, 2);
    expect(eaveSunShadow(0.8, 0.02, overhang, Math.SQRT1_2, Math.SQRT1_2)).toBeCloseTo(0, 2);
  });

  it('casts deeper under a high sun, shallower under a low one', () => {
    const at = 0.9;
    expect(eaveSunShadow(at, 0.02, overhang, 0.9, 0.3)).toBeGreaterThan(0.9);
    expect(eaveSunShadow(at, 0.02, overhang, 0.3, 0.9)).toBeLessThan(0.1);
  });

  it('casts nothing on a wall turned from the sun (already in shade), nor above the eave', () => {
    expect(eaveSunShadow(0.2, 0.02, overhang, 0.7, -0.3)).toBe(0);
    expect(eaveSunShadow(-0.5, 0.02, overhang, 0.7, 0.7)).toBe(0);
  });

  it('law: the shadow is in [0, 1] and never grows further down the wall', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 6, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (d, up, facing) => {
        const a = eaveSunShadow(d, 0.03, overhang, up, facing);
        const b = eaveSunShadow(d + 0.3, 0.03, overhang, up, facing);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(a).toBeLessThanOrEqual(1);
        expect(b).toBeLessThanOrEqual(a + 1e-9);
      }),
    );
  });
});

describe('eave-shade (eaveAmbient, eaveOverhang)', () => {
  it('dims the sky light just under the eave and not lower down', () => {
    expect(eaveAmbient(0.05)).toBeCloseTo(1 - EAVE_SHADE.ambientDim, 2);
    expect(eaveAmbient(2)).toBe(1);
    expect(eaveAmbient(-1)).toBe(1);
  });

  it('gives a pitched roof a real overhang and a flat one only a lip', () => {
    for (let s = 0; s < 50; s++) {
      const o = eaveOverhang(s * 0.137, true);
      expect(o).toBeGreaterThanOrEqual(EAVE_SHADE.overhangM[0]);
      expect(o).toBeLessThanOrEqual(EAVE_SHADE.overhangM[1]);
    }
    expect(eaveOverhang(0.3, false)).toBe(EAVE_SHADE.lipM);
  });

  it('ships the same functions to the shader', () => {
    for (const fn of ['fn eaveSunShadow(', 'fn eaveAmbient(', 'fn eaveOverhang(']) expect(EAVE_SHADE_WGSL).toContain(fn);
  });
});

describe('eave-shade reads from mid-river', () => {
  it('casts at least 0.45 m under a pitched eave in a 45 degree sun, and dims the top metre by a quarter or more', () => {
    // 0.3-0.6 m and a fifth over 0.9 m drew a line a few pixels high from the water (Turin, 2027-01-01).
    const o = EAVE_SHADE.overhangM[0];
    expect(eaveSunShadow(0.4, 0.03, o, Math.SQRT1_2, Math.SQRT1_2)).toBeGreaterThan(0.9);
    expect(1 - eaveAmbient(0.3)).toBeGreaterThan(0.25 * (1 - 0.3));
  });
});
