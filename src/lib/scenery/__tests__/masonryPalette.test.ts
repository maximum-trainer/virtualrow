import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MASONRY, MASONRY_PALETTE_WGSL, isBrickColour, isTileColour, masonryRecolour, roofRecolour } from '../masonryPalette';

// `masonry-palette`: a row of one kit model all wore the model's own brick.
// A share of buildings take another colour of their material: brick another
// brick (brown, orange, buff, brownstone), render another render.
describe('masonryPalette', () => {
  const seeds = Array.from({ length: 300 }, (_, i) => -1 + i / 150);
  const BRICK: [number, number, number] = [0.42, 0.13, 0.1];
  const RENDER: [number, number, number] = [0.78, 0.72, 0.6];
  const lum = (c: readonly number[]) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  const key = (c: readonly number[]) => c.map((x) => x.toFixed(3)).join();

  it('tells brick from render', () => {
    expect(isBrickColour(BRICK)).toBe(true);
    expect(isBrickColour(RENDER)).toBe(false);
    expect(isBrickColour([0.5, 0.5, 0.5])).toBe(false);
  });

  it('recolours about the set share of buildings and leaves the rest as they were', () => {
    const changed = seeds.filter((s) => key(masonryRecolour(BRICK, s)) !== key(BRICK)).length;
    expect(changed / seeds.length).toBeGreaterThan(MASONRY.share - 0.12);
    expect(changed / seeds.length).toBeLessThan(MASONRY.share + 0.12);
  });

  it('gives one model several colours across a street', () => {
    const bricks = new Set(seeds.map((s) => key(masonryRecolour(BRICK, s))));
    const renders = new Set(seeds.map((s) => key(masonryRecolour(RENDER, s))));
    expect(bricks.size).toBeGreaterThanOrEqual(MASONRY.bricks.length);
    expect(renders.size).toBeGreaterThanOrEqual(MASONRY.renders.length);
  });

  it('spans dark clinker to pale brick, so neighbouring brick blocks read apart', () => {
    const l = seeds.map((s) => lum(masonryRecolour(BRICK, s)));
    expect(Math.max(...l) / Math.min(...l)).toBeGreaterThan(2);
    expect(MASONRY.bricks.length).toBe(MASONRY.renders.length);
  });

  it('keeps brick a brick and render a render', () => {
    for (const s of seeds) {
      const b = masonryRecolour(BRICK, s);
      expect(lum(b)).toBeLessThan(0.45);
      const r = masonryRecolour(RENDER, s);
      expect(lum(r)).toBeGreaterThan(0.4);
    }
  });

  it('keeps the grain: a darker texel stays darker', () => {
    const dark: [number, number, number] = [BRICK[0] * 0.7, BRICK[1] * 0.7, BRICK[2] * 0.7];
    for (const s of seeds.slice(0, 50)) expect(lum(masonryRecolour(dark, s))).toBeLessThanOrEqual(lum(masonryRecolour(BRICK, s)) + 1e-9);
  });

  it('stays in range for any colour', () => {
    fc.assert(
      fc.property(fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })), fc.double({ min: -1, max: 1, noNaN: true }), (c, s) => {
        for (const x of masonryRecolour(c, s)) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
        }
      }),
    );
  });

  it('defines what the scenery shader calls', () => {
    expect(MASONRY_PALETTE_WGSL).toContain('fn masonryRecolour(');
  });
});

// `roof-palette`: a district of one roof colour. A share of roofs take
// another of their own material: tile another tile, slate another slate.
describe('masonryPalette bricks', () => {
  it('holds every brick at luminance 0.12 or more: a darker one read black in shade', () => {
    for (const c of MASONRY.bricks) expect(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]).toBeGreaterThanOrEqual(0.12);
  });
});

describe('roofRecolour', () => {
  const seeds = Array.from({ length: 300 }, (_, i) => -1 + i / 150);
  const TILE: [number, number, number] = [0.5, 0.18, 0.1];
  const SLATE: [number, number, number] = [0.16, 0.17, 0.19];
  const key = (c: readonly number[]) => c.map((x) => x.toFixed(3)).join();
  const reddish = (c: readonly number[]) => c[0]! > c[2]! * 1.3;

  it('recolours about the set share and leaves the rest', () => {
    const changed = seeds.filter((s) => key(roofRecolour(TILE, s, true)) !== key(TILE)).length;
    expect(changed / seeds.length).toBeGreaterThan(MASONRY.roofShare - 0.12);
    expect(changed / seeds.length).toBeLessThan(MASONRY.roofShare + 0.12);
  });

  it('keeps tile a tile and slate a slate, in several colours each', () => {
    const tiles = new Set<string>();
    const slates = new Set<string>();
    for (const s of seeds) {
      const t = roofRecolour(TILE, s, true);
      expect(reddish(t)).toBe(true);
      tiles.add(key(t));
      const sl = roofRecolour(SLATE, s, false);
      expect(reddish(sl)).toBe(false);
      slates.add(key(sl));
    }
    expect(tiles.size).toBeGreaterThanOrEqual(MASONRY.tiles.length);
    expect(slates.size).toBeGreaterThanOrEqual(MASONRY.slates.length);
  });

  // A mansard's slate under a red brick region's wall multiplier comes out
  // reddish; its authored grey still says slate.
  it('keeps a reddened slate a slate, told by its authored colour', () => {
    const authored: [number, number, number] = [0.15, 0.15, 0.16];
    const reddened: [number, number, number] = [0.2, 0.1, 0.09];
    expect(isTileColour(authored)).toBe(false);
    for (const s of seeds) expect(reddish(roofRecolour(reddened, s, isTileColour(authored))) && key(roofRecolour(reddened, s, false)) !== key(reddened)).toBe(false);
  });

  it('stays in range for any colour', () => {
    fc.assert(
      fc.property(fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })), fc.double({ min: -1, max: 1, noNaN: true }), (c, s) => {
        for (const x of roofRecolour(c, s, isTileColour(c))) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(1);
        }
      }),
    );
  });

  it('defines what the scenery shader calls', () => {
    expect(MASONRY_PALETTE_WGSL).toContain('fn roofRecolour(');
  });

  it('gives every brick wall a red of its own with brick-tones, leaving renders alone where unpicked', () => {
    const BRICK: [number, number, number] = [0.42, 0.13, 0.1];
    const seeds = Array.from({ length: 400 }, (_, i) => i * 0.731 + 0.17);
    const key = (c: readonly number[]): string => c.map((n) => n.toFixed(3)).join(',');
    const untouched = seeds.filter((s) => key(masonryRecolour(BRICK, s, true)) === key(BRICK)).length;
    expect(untouched).toBeLessThan(seeds.length * 0.05);
    const tones = new Set(seeds.map((s) => key(masonryRecolour(BRICK, s, true))));
    expect(tones.size).toBeGreaterThanOrEqual(MASONRY.bricks.length + MASONRY.reds.length - 1);
    // Without the flag, the same walls as before.
    for (const s of seeds) expect(masonryRecolour(BRICK, s)).toEqual(masonryRecolour(BRICK, s, false));
    for (const s of seeds) {
      const c = masonryRecolour(BRICK, s, true);
      expect(c[0]).toBeGreaterThan(c[2]);
    }
  });

  it('carries the reds into the shader behind BRICK_TONES', () => {
    expect(MASONRY_PALETTE_WGSL).toContain('BRICK_TONES && brick');
  });
});
