import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { TILE_FROM, TILE_MAX, TILE_REACH_MAX, terraceTiles, terraceTilesReach } from '../terraceTiling';

describe('terraceTiling (terrace-tiling)', () => {
  it('keeps a row that fits, or nearly, as one model', () => {
    expect(terraceTiles(1)).toBe(1);
    expect(terraceTiles(TILE_FROM)).toBe(1);
    expect(terraceTiles(0.6)).toBe(1);
  });

  it('tiles a stretched row two or three times', () => {
    expect(terraceTiles(1.6)).toBe(2);
    expect(terraceTiles(2.07)).toBe(2);
    expect(terraceTiles(4)).toBe(3);
  });

  it('never leaves a tiled copy stretched further than the cap allows, nor squeezed below two thirds', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.25, max: 4, noNaN: true }), (scale) => {
        const n = terraceTiles(scale);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(TILE_MAX);
        if (n > 1) expect(scale / n).toBeGreaterThan(0.74);
        if (scale <= TILE_MAX * 1.5) expect(scale / n).toBeLessThanOrEqual(1.5);
      }),
    );
  });

  it('law (tiling-reach): agrees with terrace-tiling up to three, then reaches on to eight', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.25, max: 20, noNaN: true }), (scale) => {
        const t = terraceTilesReach(scale);
        if (terraceTiles(scale) < TILE_MAX) expect(t).toBe(terraceTiles(scale));
        expect(t).toBeGreaterThanOrEqual(terraceTiles(scale));
        expect(t).toBeLessThanOrEqual(TILE_REACH_MAX);
      }),
    );
    expect(terraceTilesReach(6.6)).toBe(7);
  });
});
