import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WORKS_COLOURS_WGSL, WORKS_KIT_LUMA, WORKS_SHEETS, repaintWorksWall, worksSheetFor } from '../worksColours';

describe('worksColours (works-colours)', () => {
  it('uses every sheet colour across a town of works', () => {
    const seen = new Set(Array.from({ length: 2000 }, (_, i) => worksSheetFor(i / 2000)));
    expect(seen.size).toBe(WORKS_SHEETS.length);
  });

  it('law: a wall at the kit luminance lands on its sheet colour, and darker walls stay darker', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0.1, max: 1, noNaN: true }), (seed, shade) => {
        const kit = [WORKS_KIT_LUMA, WORKS_KIT_LUMA, WORKS_KIT_LUMA] as const;
        expect(repaintWorksWall(kit, seed)).toEqual(worksSheetFor(seed).map((v) => expect.closeTo(v, 6)));
        const dark = repaintWorksWall([kit[0] * shade, kit[1] * shade, kit[2] * shade], seed);
        expect(dark[0]).toBeCloseTo(worksSheetFor(seed)[0] * shade, 6);
      }),
    );
  });

  it('writes the table into the shader', () => {
    expect(WORKS_COLOURS_WGSL).toContain(`array<vec3<f32>, ${WORKS_SHEETS.length}>`);
    expect(WORKS_COLOURS_WGSL).toContain('fn repaintWorksWall');
  });
});
