import { describe, expect, it } from 'vitest';
import { RUNGS, woodhillGround, woodhillShapes, WOODHILL } from '../build-woodhill-cards.mjs';
import { coreTriangles, CARD_TRIANGLES } from '../build-treeline-cards.mjs';

// `woodhill-cards` — the kit's woodhill (`_f11_natural`) is 55 smooth
// ellipsoid crowns over a hill mass, which on a phone reads as a pile of
// green balls (svp237). Rebuilt as the treeline was (`treeline-cards`):
// the same layout, each crown a low-poly core wrapped in leaf cards.
describe('woodhill cards', () => {
  const { mass, crowns } = woodhillShapes();

  it('keeps the kit layout: one mass, 55 crowns, inside the 89 x 53 x 17 m envelope', () => {
    expect(crowns).toHaveLength(WOODHILL.crowns);
    expect(mass.radii[0]).toBeCloseTo(WOODHILL.half[0], 6);
    expect(mass.radii[2]).toBeCloseTo(WOODHILL.half[1], 6);
    for (const c of crowns) {
      expect(Math.abs(c.centre[0]) + c.radii[0]).toBeLessThanOrEqual(44.5 + 1e-6);
      expect(Math.abs(c.centre[2]) + c.radii[2]).toBeLessThanOrEqual(26.5 + 1e-6);
      expect(c.centre[1] + c.radii[1]).toBeLessThanOrEqual(WOODHILL.topMax + 1e-6);
    }
  });

  it('sits each crown on the hill, a little sunk into it', () => {
    for (const c of crowns) {
      const ground = woodhillGround(c.centre[0], c.centre[2]);
      expect(c.centre[1] - c.radii[1]).toBeLessThan(ground);
      expect(c.centre[1]).toBeGreaterThan(ground - c.radii[1]);
    }
  });

  it('is the same every build', () => {
    expect(woodhillShapes()).toEqual(woodhillShapes());
  });

  it('leaves room for cards in every rung, and serves the kit rungs', () => {
    expect(Object.keys(RUNGS).sort()).toEqual(['', '.lod0_hq', '.lod1']);
    for (const rung of Object.values(RUNGS)) {
      const cards = (rung.triangles - coreTriangles([mass, ...crowns], rung.coreSegments, rung.coreRings)) / CARD_TRIANGLES;
      expect(cards).toBeGreaterThan(500);
    }
  });
});
