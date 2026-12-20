// `foliage-cards` — the leaf-card tree generator and its atlas
// (scripts/tree-cards/, scripts/build-tree-cards.mjs).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ATLAS_GRID,
  DEFAULT_SHAPE,
  barkMesh,
  cardMesh,
  crownEnvelope,
  envelopeDepth,
  growSkeleton,
  growTree,
  placeCards,
  rng,
} from '../tree-cards/treeGen.mjs';
import { ATLAS_COLUMNS, ATLAS_ROWS, BARK_TILES, LEAF_TILES, paintLeafAtlas, tileCoverage } from '../tree-cards/leafAtlas.mjs';
import { RUNGS, SPECIES } from '../build-tree-cards.mjs';

const oak = { height: 18, crownRadius: 8, trunkShare: 0.25, limbs: 6, spread: 0.8 };

describe('treeGen', () => {
  it('is deterministic: the same seed grows the same tree', () => {
    const a = growTree(oak, 42, 500);
    const b = growTree(oak, 42, 500);
    expect(a.cards).toEqual(b.cards);
    expect(a.segments).toEqual(b.segments);
    expect(growTree(oak, 43, 500).cards).not.toEqual(a.cards);
  });

  it('grows every rung of a tree on the same branches', () => {
    const light = growTree(oak, 7, 300);
    const heavy = growTree(oak, 7, 2000);
    expect(light.segments).toEqual(heavy.segments);
    expect(heavy.cards.length).toBeGreaterThan(light.cards.length * 4);
  });

  it('keeps the cards to about the budget asked for', () => {
    for (const budget of [150, 340, 1100, 2600]) {
      const n = growTree(oak, 3, budget).cards.length;
      expect(n).toBeGreaterThan(budget * 0.6);
      expect(n).toBeLessThanOrEqual(Math.ceil(budget * 1.05) + 1);
    }
  });

  it('keeps the crown inside the CAD tree it replaces: the cards stay near the envelope', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1e6 }), fc.constantFrom(...Object.values(SPECIES)), (seed, habit) => {
        const shape = { ...habit, height: 18, crownRadius: 6 };
        const skeleton = growSkeleton(shape, seed);
        const cards = placeCards(skeleton, { ...DEFAULT_SHAPE, ...shape }, seed, 400);
        const env = crownEnvelope({ ...DEFAULT_SHAPE, ...shape });
        // A twig may poke a little past the skin; nothing reaches far out.
        for (const card of cards) expect(envelopeDepth(env, card.centre)).toBeLessThan(1.6);
        for (const card of cards) expect(card.centre[1]).toBeGreaterThan(0);
      }),
      { numRuns: 25 },
    );
  });

  it('points every card normal out of the crown, so it shades as one volume', () => {
    const skeleton = growSkeleton(oak, 11);
    const cards = placeCards(skeleton, { ...DEFAULT_SHAPE, ...oak }, 11, 600);
    const env = skeleton.envelope;
    let outward = 0;
    for (const c of cards) {
      const rel = c.centre.map((v, i) => v - env.centre[i]);
      if (rel[0] * c.normal[0] + rel[1] * c.normal[1] + rel[2] * c.normal[2] > 0) outward += 1;
      expect(Math.hypot(...c.normal)).toBeCloseTo(1, 5);
    }
    expect(outward / cards.length).toBeGreaterThan(0.9);
  });

  it('builds a double-sided quad per card, its UVs inside the card tile', () => {
    const cards = placeCards(growSkeleton(oak, 5), { ...DEFAULT_SHAPE, ...oak, tiles: [5] }, 5, 50);
    const mesh = cardMesh(cards);
    expect(mesh.positions.length).toBe(cards.length * 8 * 3);
    expect(mesh.indices.length).toBe(cards.length * 12);
    const u0 = (5 % ATLAS_GRID.columns) / ATLAS_GRID.columns;
    const v0 = Math.floor(5 / ATLAS_GRID.columns) / ATLAS_GRID.rows;
    for (let i = 0; i < mesh.uvs.length; i += 2) {
      expect(mesh.uvs[i]).toBeGreaterThanOrEqual(u0 - 1e-6);
      expect(mesh.uvs[i]).toBeLessThanOrEqual(u0 + 1 / ATLAS_GRID.columns + 1e-6);
      expect(mesh.uvs[i + 1]).toBeGreaterThanOrEqual(v0 - 1e-6);
      expect(mesh.uvs[i + 1]).toBeLessThanOrEqual(v0 + 1 / ATLAS_GRID.rows + 1e-6);
    }
    // The back face winds the other way round the same four corners.
    expect(Array.from(mesh.indices.slice(0, 12))).toEqual([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
  });

  it('wraps the bark once round its tile, with a seam column so it never folds back', () => {
    const tile = BARK_TILES.deciduous;
    const bark = barkMesh(growSkeleton(oak, 2), { tile });
    const tw = 1 / ATLAS_GRID.columns;
    const th = 1 / ATLAS_GRID.rows;
    const u0 = (tile % ATLAS_GRID.columns) * tw;
    const v0 = Math.floor(tile / ATLAS_GRID.columns) * th;
    for (let i = 0; i < bark.uvs.length; i += 2) {
      expect(bark.uvs[i]).toBeGreaterThan(u0);
      expect(bark.uvs[i]).toBeLessThan(u0 + tw);
      expect(bark.uvs[i + 1]).toBeGreaterThan(v0);
      expect(bark.uvs[i + 1]).toBeLessThan(v0 + th);
    }
    // No UVs without a tile (a flat-colour trunk).
    expect(barkMesh(growSkeleton(oak, 2)).uvs).toBeUndefined();
  });

  it('sheds the thin twigs from a lighter rung', () => {
    const skeleton = growSkeleton(oak, 9);
    const fine = barkMesh(skeleton, { minRadius: RUNGS['.lod0_hq'].minRadius });
    const coarse = barkMesh(skeleton, { minRadius: RUNGS['.lod1'].minRadius });
    expect(coarse.indices.length).toBeLessThan(fine.indices.length / 2);
  });

  it('rng is uniform enough in [0, 1)', () => {
    const r = rng(1);
    let sum = 0;
    for (let i = 0; i < 10_000; i += 1) {
      const x = r();
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x).toBeLessThan(1);
      sum += x;
    }
    expect(sum / 10_000).toBeCloseTo(0.5, 1);
  });
});

describe('leafAtlas', () => {
  const atlas = paintLeafAtlas(64);

  it('is a 4 × 3 grid of square tiles', () => {
    expect(atlas.width).toBe(64 * ATLAS_COLUMNS);
    expect(atlas.height).toBe(64 * ATLAS_ROWS);
    expect([ATLAS_COLUMNS, ATLAS_ROWS]).toEqual([ATLAS_GRID.columns, ATLAS_GRID.rows]);
  });

  it('fills every leaf tile well enough to read as foliage', () => {
    for (const tile of [...LEAF_TILES.broadleaf, ...LEAF_TILES.needle, ...LEAF_TILES.small]) {
      expect(tileCoverage(atlas, tile)).toBeGreaterThan(0.15);
    }
  });

  it('keeps a transparent border round every leaf tile, so mips never bleed', () => {
    const tile = 64;
    for (let t = 0; t < ATLAS_COLUMNS * 2; t += 1) {
      const ox = (t % ATLAS_COLUMNS) * tile;
      const oy = Math.floor(t / ATLAS_COLUMNS) * tile;
      for (let k = 0; k < tile; k += 1) {
        for (const [x, y] of [
          [ox + k, oy],
          [ox, oy + k],
          [ox + k, oy + tile - 1],
          [ox + tile - 1, oy + k],
        ]) {
          expect(atlas.data[(y * atlas.width + x) * 4 + 3]).toBe(0);
        }
      }
    }
  });

  it('carries shading only: leaf texels are grey, so the species colour tints them', () => {
    for (let i = 0; i < atlas.width * 2 * 64; i += 1) {
      const [r, g, b] = [atlas.data[i * 4], atlas.data[i * 4 + 1], atlas.data[i * 4 + 2]];
      expect(r).toBe(g);
      expect(g).toBe(b);
    }
  });

  it('pastes the bark row opaque', () => {
    const red = new Uint8Array(64 * 64 * 4).fill(200);
    const withBark = paintLeafAtlas(64, 7, { [BARK_TILES.coniferous]: red });
    const x = (BARK_TILES.coniferous % ATLAS_COLUMNS) * 64 + 10;
    const y = 2 * 64 + 10;
    const i = (y * withBark.width + x) * 4;
    expect(Array.from(withBark.data.slice(i, i + 4))).toEqual([200, 200, 200, 255]);
  });
});
