import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { WALL_VARIETY, WALL_VARIETY_WGSL, wallVariety } from '../wallVariety';

// `wall-variety`: neighbouring kit buildings of one model and palette were
// the same flat colour from foot to eaves. Each now takes its own shade of
// its colour, and some a plinth, string courses at the floors, and the
// grime a wall gathers near the ground; roofs their own shade and lichen.
describe('wallVariety', () => {
  const lum = (k: readonly [number, number, number]) => 0.2126 * k[0] + 0.7152 * k[1] + 0.0722 * k[2];

  it('gives different buildings different shades of their colour', () => {
    const shades = new Set<string>();
    for (let i = 0; i < 40; i += 1) shades.add(wallVariety(5, 3, 0.01, -1 + i / 20, false).map((c) => c.toFixed(3)).join());
    expect(shades.size).toBeGreaterThan(30);
  });

  // Boston's brick blocks (reports/gfx/tu4) were separate buildings in one
  // brick tone: neighbours vary in hue too, orange-red to purple-brown.
  it('spreads buildings across hues, not only lightness', () => {
    const hue = (seed: number) => {
      const k = wallVariety(5, 0.3, 0.5, seed, false);
      return k[0] / k[2];
    };
    const hues = Array.from({ length: 60 }, (_, i) => hue(-1 + i / 30));
    expect(Math.max(...hues) / Math.min(...hues)).toBeGreaterThan(1.4);
  });

  // Prague from above (reports/gfx/rcb1-prague): hundreds of roofs in one
  // red. Tiles weather: fresh terracotta, brown, greyed.
  it('spreads roofs across hues as well', () => {
    const hues = Array.from({ length: 60 }, (_, i) => {
      const k = wallVariety(5, 0.3, 3, -1 + i / 30, true);
      return k[0] / k[2];
    });
    expect(Math.max(...hues) / Math.min(...hues)).toBeGreaterThan(1.2);
  });

  it('keeps every factor within its bounds, wall or roof, near or far', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 40, noNaN: true }),
        fc.double({ min: -500, max: 500, noNaN: true }),
        fc.double({ min: 0.001, max: 10, noNaN: true }),
        fc.double({ min: -1, max: 1, noNaN: true }),
        fc.boolean(),
        (y, u, fp, seed, roof) => {
          const k = wallVariety(y, u, fp, seed, roof);
          return k.every((c) => c >= WALL_VARIETY.minFactor && c <= WALL_VARIETY.maxFactor);
        },
      ),
    );
  });

  it('darkens the foot of a wall (plinth, grime) against its middle', () => {
    let darker = 0;
    for (let i = 0; i < 50; i += 1) {
      const seed = -1 + i / 25;
      if (lum(wallVariety(0.2, 1, 0.005, seed, false)) < lum(wallVariety(5.5, 1, 0.005, seed, false))) darker += 1;
    }
    // A lighter rendered ground storey may outweigh the grime on a few.
    expect(darker).toBeGreaterThan(40);
  });

  it('gives some buildings a ground storey of its own tone, stepping at the first floor', () => {
    const stepped = Array.from({ length: 200 }, (_, i) => -1 + i / 100).filter((seed) => {
      const below = lum(wallVariety(2.5, 1, 0.002, seed, false));
      const above = lum(wallVariety(3.3, 1, 0.002, seed, false));
      return Math.abs(above - below) > 0.08 * above;
    }).length;
    expect(stepped).toBeGreaterThan(20);
    expect(stepped).toBeLessThan(110);
  });

  it('draws a plinth only on some buildings', () => {
    const withPlinth = Array.from({ length: 200 }, (_, i) => -1 + i / 100).filter((seed) => {
      const at = (y: number) => lum(wallVariety(y, 1, 0.002, seed, false));
      // A sharp step between 0.3 m and 1.1 m above the foot, beyond the grime's slope.
      return at(1.1) - at(0.3) > 0.15 * at(1.1);
    }).length;
    expect(withPlinth).toBeGreaterThan(50);
    expect(withPlinth).toBeLessThan(170);
  });

  // String courses are thin: far off they must fade, not shimmer.
  it('fades the string courses once a pixel covers one', () => {
    for (let i = 0; i < 40; i += 1) {
      const seed = -1 + i / 20;
      const across = [2.3, 2.5, 2.7, 2.9, 3.1, 3.3].map((y) => lum(wallVariety(y + 3, 1, 3, seed, false)));
      expect(Math.max(...across) - Math.min(...across)).toBeLessThan(0.02);
    }
  });
});

describe('WALL_VARIETY_WGSL', () => {
  // The grime is zero from grimeM up (TS twin), so the shader may skip its noise there.
  it('skips the grime noise above the foot, where the grime is zero', () => {
    expect(WALL_VARIETY_WGSL).toContain(`if (y < ${WALL_VARIETY.grimeM.toFixed(4)}) {`);
    const above = wallVariety(WALL_VARIETY.grimeM + 0.01, 3.3, 0.01, 0.42, false);
    const elsewhere = wallVariety(WALL_VARIETY.grimeM + 0.01, 7.9, 0.01, 0.42, false);
    expect(above).toEqual(elsewhere);
  });

  it('defines the function the scenery shader calls', () => {
    expect(WALL_VARIETY_WGSL).toContain('fn wallVariety(');
  });
});
