import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LETTERS, SHOPS, GROUND_SHOPS_WGSL, groundShops, shopBayOf, shopGlassMask, shopLetters, shopStyleOf } from '../groundShops';

// `ground-shops`: a town block's ground storey is often shops — pilasters
// between the bays, shopfront glass over a stall riser, a door, a painted
// fascia sign above. The kit's ground floors were the same wall as above.
describe('groundShops', () => {
  const seeds = Array.from({ length: 200 }, (_, i) => -1 + i / 100);
  const shops = seeds.filter((s) => shopStyleOf(s) > 0);
  const WALL: [number, number, number] = [0.6, 0.55, 0.5];
  const apply = (a: readonly [number, number, number, number]): number[] => [WALL[0] * a[3] + a[0], WALL[1] * a[3] + a[1], WALL[2] * a[3] + a[2]];
  const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const bayMid = (seed: number, k: number) => (k + 0.5) * (SHOPS.bayM[0] + (SHOPS.bayM[1] - SHOPS.bayM[0]) * shopBayOf(seed));

  it('opens shops in about half the eligible buildings', () => {
    expect(shops.length).toBeGreaterThan(70);
    expect(shops.length).toBeLessThan(140);
  });

  it('leaves the wall above the shop storey, and a building with no shops, as it was', () => {
    expect(groundShops(3, 5, 0.01, shops[0]!)).toEqual([0, 0, 0, 1]);
    const none = seeds.find((s) => shopStyleOf(s) === 0)!;
    expect(groundShops(3, 1.5, 0.01, none)).toEqual([0, 0, 0, 1]);
  });

  it('paints a fascia sign above the shopfront, and dark glass in it', () => {
    let glassDark = 0;
    for (const seed of shops.slice(0, 30)) {
      const sign = groundShops(bayMid(seed, 2), (SHOPS.fasciaM[0] + SHOPS.fasciaM[1]) / 2 + 0.2, 0.005, seed);
      expect(sign[3]).toBeCloseTo(0, 3);
      const glass = apply(groundShops(bayMid(seed, 2) + 0.4, 1.6, 0.005, seed));
      if (lum(glass) < 0.18) glassDark += 1;
    }
    expect(glassDark).toBeGreaterThan(24);
  });

  it('keeps the wall as pilasters between the bays and a darker stall riser under the glass', () => {
    const seed = shops[3]!;
    const bay = SHOPS.bayM[0] + (SHOPS.bayM[1] - SHOPS.bayM[0]) * shopBayOf(seed);
    const pilaster = groundShops(bay * 3, 1.6, 0.005, seed);
    expect(pilaster[3]).toBeGreaterThan(0.7);
    const riser = groundShops(bayMid(seed, 3) + 0.4, SHOPS.riserM / 2, 0.005, seed);
    expect(riser[3]).toBeGreaterThan(0.4);
    expect(riser[3]).toBeLessThan(0.95);
  });

  it('gives neighbouring shops different fascias', () => {
    const seed = shops[5]!;
    const y = (SHOPS.fasciaM[0] + SHOPS.fasciaM[1]) / 2 + 0.2;
    const colours = new Set([0, 1, 2, 3, 4, 5].map((k) => groundShops(bayMid(seed, k), y, 0.005, seed).slice(0, 3).map((c) => c.toFixed(2)).join()));
    expect(colours.size).toBeGreaterThan(2);
  });

  it('stays sane for any point, near or far', () => {
    fc.assert(
      fc.property(fc.double({ min: -300, max: 300, noNaN: true }), fc.double({ min: -1, max: 20, noNaN: true }), fc.double({ min: 0.001, max: 10, noNaN: true }), fc.double({ min: -1, max: 1, noNaN: true }), (u, y, fp, seed) => {
        const a = groundShops(u, y, fp, seed);
        expect(a[3]).toBeGreaterThanOrEqual(0);
        expect(a[3]).toBeLessThanOrEqual(1);
        for (const c of apply(a)) {
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThanOrEqual(1.2);
        }
      }),
    );
  });

  it('defines what the scenery shader calls', () => {
    expect(GROUND_SHOPS_WGSL).toContain('fn groundShops(');
  });
});

describe('shopGlassMask', () => {
  const shopSeed = Array.from({ length: 200 }, (_, i) => i * 0.37).find((s) => shopStyleOf(s) === 1)!;
  it('is glass at a shopfront pane and nowhere above the glass top or below the riser', () => {
    const bay = SHOPS.bayM[0] + (SHOPS.bayM[1] - SHOPS.bayM[0]) * shopBayOf(shopSeed);
    // A quarter of the way across a bay, at chest height: glass unless that bay's door stands there.
    const hits = Array.from({ length: 20 }, (_, k) => shopGlassMask((k + 0.25) * bay, 1.5, 0.001, shopSeed)[0]);
    expect(hits.some((g) => g > 0.99)).toBe(true);
    for (const y of [0.2, 3.0, 3.4]) expect(shopGlassMask(0.25 * bay, y, 0.001, shopSeed)[0]).toBe(0);
  });

  it('is never glass on a building without shops, and stays in [0, 1]', () => {
    const plain = Array.from({ length: 200 }, (_, i) => i * 0.37).find((s) => shopStyleOf(s) === 0)!;
    fc.assert(
      fc.property(fc.double({ min: -50, max: 50, noNaN: true }), fc.double({ min: -1, max: 5, noNaN: true }), fc.double({ min: 0.001, max: 2, noNaN: true }), (u, y, fp) => {
        const [g] = shopGlassMask(u, y, fp, shopSeed);
        return g >= 0 && g <= 1 && shopGlassMask(u, y, fp, plain)[0] === 0;
      }),
    );
  });
});

// `shop-fit` — lettering as glyph strokes, not a row of blocks.
describe('shopLetters', () => {
  const yMid = (SHOPS.fasciaM[0] + SHOPS.fasciaM[1]) / 2;

  it('inks strokes with gaps between them close up, never a solid run', () => {
    let ink = 0;
    let n = 0;
    let gaps = 0;
    for (let x = 0; x < 6; x += 0.01) {
      const v = shopLetters(x, yMid, 6, 0.37, 0.002);
      if (v > 0) ink += 1;
      if (v === 0 && x > 1.5 && x < 4.5) gaps += 1;
      n += 1;
    }
    expect(ink).toBeGreaterThan(0);
    expect(gaps).toBeGreaterThan(20);
    expect(ink / n).toBeLessThan(0.6);
  });

  it('keeps off the fascia above and below the letter band, and past the bay', () => {
    expect(shopLetters(3, SHOPS.fasciaM[0] + 0.01, 6, 0.5, 0.002)).toBe(0);
    expect(shopLetters(3, SHOPS.fasciaM[1] - 0.01, 6, 0.5, 0.002)).toBe(0);
    expect(shopLetters(0.1, yMid, 6, 0.5, 0.002)).toBe(0);
  });

  it('fades to its mean coverage, then out, far off', () => {
    const mid = shopLetters(3, yMid, 6, 0.5, 0.05);
    expect(mid).toBeCloseTo(LETTERS.mean, 1);
    expect(shopLetters(3, yMid, 6, 0.5, 0.3)).toBe(0);
  });

  it('stays in [0, 1] anywhere', () => {
    fc.assert(
      fc.property(fc.double({ min: -2, max: 8, noNaN: true }), fc.double({ min: 0, max: 5, noNaN: true }), fc.double({ min: 4.5, max: 6.5, noNaN: true }), fc.double({ min: 0, max: 0.999, noNaN: true }), fc.double({ min: 0.001, max: 1, noNaN: true }), (x, y, bay, hb, fp) => {
        const v = shopLetters(x, y, bay, hb, fp);
        expect(v).toBeGreaterThanOrEqual(0);
        expect(v).toBeLessThanOrEqual(1);
      }),
    );
  });

  it('is what the shader draws under the flag', () => {
    expect(GROUND_SHOPS_WGSL).toContain('fn gsLetters(');
    expect(GROUND_SHOPS_WGSL).toContain('letters = gsLetters(x, y, bay, hb, fp);');
  });
});
