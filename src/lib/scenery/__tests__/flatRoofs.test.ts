import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FLAT_ROOF, FLAT_ROOFS_WGSL, FLAT_ROOF_MIN_NY, flatRoofDeck, flatRoofKindOf, roofNoise } from '../flatRoofs';

const lum = (c: readonly number[]): number => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;

describe('flatRoofs (flat-roofs)', () => {
  it('covers roofs in all four kinds, about in their shares', () => {
    const counts = [0, 0, 0, 0];
    for (let s = 0; s < 4000; s += 1) counts[flatRoofKindOf(s * 0.37 + 0.11)]! += 1;
    const [a, b, c] = FLAT_ROOF.shares;
    expect(counts[0]! / 4000).toBeCloseTo(a, 1);
    expect(counts[1]! / 4000).toBeCloseTo(b - a, 1);
    expect(counts[2]! / 4000).toBeCloseTo(c - b, 1);
    expect(counts[3]! / 4000).toBeCloseTo(1 - c, 1);
  });

  it('keeps bitumen dark, membrane light, sedum green', () => {
    const seedOf = (kind: number) => {
      for (let s = 0; ; s += 1) if (flatRoofKindOf(s + 0.5) === kind) return s + 0.5;
    };
    const at = (kind: number) => flatRoofDeck(3.3, 7.7, seedOf(kind), 0.5);
    expect(lum(at(0))).toBeLessThan(0.3);
    expect(lum(at(2))).toBeGreaterThan(0.45);
    const sedum = at(3);
    expect(sedum[1]).toBeGreaterThan(sedum[2]);
  });

  it('stays in a sane albedo range anywhere, near or far', () => {
    fc.assert(
      fc.property(fc.double({ min: -500, max: 500, noNaN: true }), fc.double({ min: -500, max: 500, noNaN: true }), fc.double({ min: 0, max: 100, noNaN: true }), fc.double({ min: 0.001, max: 5, noNaN: true }), (x, z, seed, fp) => {
        for (const v of flatRoofDeck(x, z, seed, fp)) {
          expect(v).toBeGreaterThan(0.05);
          expect(v).toBeLessThan(0.8);
        }
        const n = roofNoise(x, z);
        expect(n).toBeGreaterThanOrEqual(0);
        expect(n).toBeLessThan(1);
      }),
    );
  });

  it('defines what the shader calls', () => {
    expect(FLAT_ROOFS_WGSL).toContain('fn flatRoofDeck(');
  });
});

describe('FLAT_ROOF_MIN_NY', () => {
  it('leaves a mansard top (900 mm over 4.5 m) out and a flat deck in', () => {
    const mansardTopNy = Math.cos(Math.atan(0.9 / 4.5));
    expect(mansardTopNy).toBeLessThan(FLAT_ROOF_MIN_NY);
    expect(1).toBeGreaterThan(FLAT_ROOF_MIN_NY);
  });
});
