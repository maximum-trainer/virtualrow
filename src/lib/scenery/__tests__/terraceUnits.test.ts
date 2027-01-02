import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { KIT_INDUSTRIAL_BIT } from '../buildingMaterials';
import { TERRACE_UNITS_WGSL, TERRACE_UNIT_BIT, packTerraceUnits, terraceUnitIndex, terraceUnitSeed, unpackTerraceUnits } from '../terraceUnits';

// `terrace-units`: a terrace GLB is two or three houses in one mesh, so one
// instance and one seed: every house of a row wore the same shade, window
// style and frames (reports/gfx/sv-14, the red row at 0.55). The material
// code carries the row's houses, and each house gets a seed of its own.
describe('terraceUnits', () => {
  it('packs above the atlas codes and the industrial bit, and unpacks again', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 3 }), fc.integer({ min: 1, max: 2 }), fc.double({ min: 2, max: 25, noNaN: true }), fc.integer({ min: 0, max: 2047 }), (count, rows, unitM, low) => {
        fc.pre(count * rows > 1);
        const packed = packTerraceUnits({ count, rows, unitM });
        expect(packed % TERRACE_UNIT_BIT).toBe(0);
        const code = packed + low;
        // Exact in an f32 (the instance buffer), so the shader reads what was packed.
        expect(Math.fround(code)).toBe(code);
        const back = unpackTerraceUnits(code);
        expect(back.count).toBe(count);
        expect(back.rows).toBe(rows);
        expect(back.unitM).toBeCloseTo(unitM, 1);
      }),
    );
    expect(TERRACE_UNIT_BIT).toBeGreaterThan(KIT_INDUSTRIAL_BIT);
  });

  it('packs nothing for one house', () => {
    expect(packTerraceUnits({ count: 1, rows: 1, unitM: 7 })).toBe(0);
    expect(unpackTerraceUnits(1024 + 37).count).toBe(1);
  });

  it('finds the house a point on a centred row of houses falls in', () => {
    // Three 7 m houses centred on x = 0: -10.5..-3.5, -3.5..3.5, 3.5..10.5.
    expect([-7, 0, 7].map((x) => terraceUnitIndex(x, 0.3, 3, 1, 7))).toEqual([0, 1, 2]);
    expect(terraceUnitIndex(-3.6, 0, 3, 1, 7)).toBe(0);
    expect(terraceUnitIndex(-3.4, 0, 3, 1, 7)).toBe(1);
    // Two houses: the party wall at x = 0. Two rows: the back row its own houses.
    expect(terraceUnitIndex(-0.1, 1, 2, 1, 7)).toBe(0);
    expect(terraceUnitIndex(0.1, 1, 2, 1, 7)).toBe(1);
    expect(terraceUnitIndex(0.1, -1, 2, 2, 7)).not.toBe(terraceUnitIndex(0.1, 1, 2, 2, 7));
    // Past the ends (eaves overhang) still the end house.
    expect(terraceUnitIndex(11, 0, 3, 1, 7)).toBe(2);
  });

  it('gives every house of a row its own seed in the seed range', () => {
    fc.assert(
      fc.property(fc.double({ min: -1, max: 1, noNaN: true }), (seed) => {
        const seeds = [0, 1, 2, 3, 4, 5].map((k) => terraceUnitSeed(seed, k));
        for (const s of seeds) expect(Math.abs(s)).toBeLessThanOrEqual(1);
        expect(new Set(seeds.map((s) => s.toFixed(4))).size).toBe(6);
      }),
    );
  });

  it('keeps a lone house the instance\'s seed in the shader', () => {
    expect(TERRACE_UNITS_WGSL).toContain('fn buildingSeed(');
    expect(TERRACE_UNITS_WGSL).toMatch(/if \(count \* rows <= 1u\) \{\s*return seed;/);
  });
});
