import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ROOF_EAVES, ROOF_EAVES_WGSL, roofEave } from '../roofEaves';

describe('roof-eaves (roofEave)', () => {
  it('draws the gutter dark and the fascia above it darker than the tiles, close up', () => {
    const fp = 0.01;
    expect(roofEave(0.03, fp)).toBeCloseTo(1 - ROOF_EAVES.gutterDark, 2);
    expect(roofEave(ROOF_EAVES.gutterM + 0.04, fp)).toBeCloseTo(1 - ROOF_EAVES.edgeDark, 2);
    expect(roofEave(ROOF_EAVES.gutterM + ROOF_EAVES.edgeM + 0.1, fp)).toBe(1);
  });

  it('keeps the band\'s mean darkness when a pixel covers more than the band, instead of flickering', () => {
    const band = ROOF_EAVES.gutterM * ROOF_EAVES.gutterDark + ROOF_EAVES.edgeM * ROOF_EAVES.edgeDark;
    const fp = 1;
    expect(1 - roofEave(0, fp)).toBeGreaterThan(band * 0.3);
    expect(1 - roofEave(0, fp)).toBeLessThan(ROOF_EAVES.gutterDark);
  });

  it('law: a factor in (0, 1], 1 well above the eave and below it', () => {
    fc.assert(
      fc.property(fc.double({ min: -2, max: 6, noNaN: true }), fc.double({ min: 0.001, max: 2, noNaN: true }), (h, fp) => {
        const f = roofEave(h, fp);
        expect(f).toBeGreaterThan(0);
        expect(f).toBeLessThanOrEqual(1);
        if (h > ROOF_EAVES.gutterM + ROOF_EAVES.edgeM + 2 * fp + 0.01) expect(f).toBe(1);
      }),
    );
  });

  it('ships the same function to the shader', () => {
    expect(ROOF_EAVES_WGSL).toContain('fn roofEave(');
  });
});
