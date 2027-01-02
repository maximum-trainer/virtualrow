import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CLADDING, INDUSTRIAL_CLADDING_WGSL, claddingBayOf, industrialCladding } from '../industrialCladding';

// `industrial-cladding`: a mapped works was one huge blank tan box from the
// water (reports/gfx/ind0). A real one shows its structure: columns at each
// bay, ribbed sheet cladding, a concrete base, a band of clerestory windows
// and roller doors. The shader draws those on an industrial block's walls.
describe('industrialCladding', () => {
  const WALL: [number, number, number] = [0.5, 0.45, 0.38];
  const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

  it('marks the columns between bays', () => {
    let darker = 0;
    for (let i = 0; i < 40; i += 1) {
      const seed = -1 + i / 20;
      const bay = CLADDING.bayM[0] + (CLADDING.bayM[1] - CLADDING.bayM[0]) * claddingBayOf(seed);
      const onColumn = industrialCladding(bay * 3, 2.6, 0.01, seed, WALL);
      const midBay = industrialCladding(bay * 3.5, 2.6, 0.01, seed, WALL);
      if (Math.abs(lum(onColumn) - lum(midBay)) > 0.03) darker += 1;
    }
    expect(darker).toBeGreaterThan(30);
  });

  it('draws a clerestory of dark glass high on most works, and nothing at that height on the others', () => {
    let glazed = 0;
    for (let i = 0; i < 100; i += 1) {
      const seed = -1 + i / 50;
      const bay = CLADDING.bayM[0] + (CLADDING.bayM[1] - CLADDING.bayM[0]) * claddingBayOf(seed);
      const at = (y: number) => lum(industrialCladding(bay * 7.5 + 0.6, y, 0.01, seed, WALL));
      if (at(CLADDING.clerestoryM[0] + 0.45) < 0.5 * at(3.0)) glazed += 1;
    }
    expect(glazed).toBeGreaterThan(35);
    expect(glazed).toBeLessThan(90);
  });

  it('puts roller doors in some bays at the foot of the wall', () => {
    let doors = 0;
    for (let i = 0; i < 200; i += 1) {
      const seed = 0.37;
      const bay = CLADDING.bayM[0] + (CLADDING.bayM[1] - CLADDING.bayM[0]) * claddingBayOf(seed);
      const u = (i + 0.5) * bay;
      const low = industrialCladding(u, 2.0, 0.01, seed, WALL);
      const high = industrialCladding(u, 3.4, 0.01, seed, WALL);
      if (Math.abs(lum(low) - lum(high)) > 0.04) doors += 1;
    }
    expect(doors).toBeGreaterThan(15);
    expect(doors).toBeLessThan(90);
  });

  it('stays a sane colour for any point, near or far', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -400, max: 400, noNaN: true }),
        fc.double({ min: 0, max: 30, noNaN: true }),
        fc.double({ min: 0.001, max: 10, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        (u, y, fp, seed) => industrialCladding(u, y, fp, seed, WALL).every((c) => c >= 0 && c <= 1.2),
      ),
    );
  });

  // The ribs are 25 cm apart: far off they must average out, not shimmer.
  it('averages the cladding ribs out once a pixel spans them', () => {
    const seed = 0.81;
    const bay = CLADDING.bayM[0] + (CLADDING.bayM[1] - CLADDING.bayM[0]) * claddingBayOf(seed);
    const across = [0, 0.05, 0.1, 0.15, 0.2].map((d) => lum(industrialCladding(bay * 10.5 + d, 3.2, 0.5, seed, WALL)));
    expect(Math.max(...across) - Math.min(...across)).toBeLessThan(0.005);
  });
});

describe('INDUSTRIAL_CLADDING_WGSL', () => {
  it('defines the function the scenery shader calls', () => {
    expect(INDUSTRIAL_CLADDING_WGSL).toContain('fn industrialCladding(');
  });
});
