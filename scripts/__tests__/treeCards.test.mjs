// `foliage-cards` — the leaf-card tree generator and its atlas
// (scripts/tree-cards/, scripts/build-tree-cards.mjs).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ATLAS_GRID,
  DEFAULT_SHAPE,
  barkAo,
  barkMesh,
  BARK_GROUND_AO,
  CROWN_AO_FLOOR,
  CROWN_AO_FOOT,
  cardMesh,
  crownAo,
  crownEnvelope,
  envelopeDepth,
  growSkeleton,
  growSkirt,
  lobePull,
  gatherLooseCards,
  shapeWood,
  growTree,
  placeCards,
  rng,
} from '../tree-cards/treeGen.mjs';
import { ATLAS_COLUMNS, ATLAS_ROWS, BARK_TILES, LEAF_TILES, REED_PLUME_SHARE, REED_TILE, paintLeafAtlas, tileCoverage } from '../tree-cards/leafAtlas.mjs';
import { quadMesh, reedClump } from '../tree-cards/reedGen.mjs';
import { MIXED_REED_IDS } from '../../src/lib/scenery/mixedReedIds';
import { paintMeadowGrass, paintReedStand } from '../tree-cards/standCards.mjs';
import { FAR_CARDS_RUNG, FULL_CROWNS, MIXED_REEDS, REEDS, RUNGS, SPECIES, isColumnar } from '../build-tree-cards.mjs';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVERGREEN_KIT_IDS } from '../../src/lib/scenery/vegetationPalette';

const len3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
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

  // `far-cards` — at a far rung's budget the cards outgrew a narrow crown
  // and a Lombardy poplar's column read as a round tree (reports/gfx/fc1).
  it('caps a card at a share of the crown\'s narrower radius when the shape asks', () => {
    const poplar = { ...oak, height: 20, crownRadius: 1.6, spread: 0.2, tropism: 0.4 };
    const skeleton = growSkeleton(poplar, 3);
    const env = skeleton.envelope;
    const narrow = Math.min(env.radii[0], env.radii[2]);
    const free = placeCards(skeleton, { ...DEFAULT_SHAPE, ...poplar }, 3, 17);
    const capped = placeCards(skeleton, { ...DEFAULT_SHAPE, ...poplar, maxCardOfRadius: 0.8 }, 3, 17);
    expect(Math.max(...free.map((c) => c.size))).toBeGreaterThan(narrow * 0.8 * 1.25);
    for (const c of capped) expect(c.size).toBeLessThanOrEqual(narrow * 0.8 * 1.25 + 1e-9);
    // Smaller cards, more of them, so the column stays filled (up to 4× the budget).
    expect(capped.length).toBeGreaterThan(free.length * 1.5);
    expect(capped.length).toBeLessThanOrEqual(Math.ceil(17 * 4 * 1.05));
    // Without the option nothing changes: the other rungs' builds stay as they are.
    expect(placeCards(skeleton, { ...DEFAULT_SHAPE, ...poplar }, 3, 17)).toEqual(free);
  });

  it('keeps the CAD far rung for a column, cards for a spreading crown', () => {
    expect(isColumnar({ height: 25.5, crownRadius: 3.2 })).toBe(true);
    expect(isColumnar({ height: 22.1, crownRadius: 8.1 })).toBe(false);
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

  // `far-cards` + `scrub-far` — at 200 m and out a stem's 9 sides read as
  // 4: the alder scrub's many stems were 540 of its 800 triangles.
  it('caps a far rung\'s stems at maxSides: same stems, four sides each', () => {
    expect(FAR_CARDS_RUNG.maxSides).toBe(4);
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 60 }), (seed) => {
        const skeleton = growSkeleton(oak, seed);
        const opts = { minRadius: FAR_CARDS_RUNG.minRadius, trunkMinRadius: FAR_CARDS_RUNG.trunkMinRadius };
        const full = barkMesh(skeleton, opts);
        const capped = barkMesh(skeleton, { ...opts, maxSides: FAR_CARDS_RUNG.maxSides });
        // Two rings of five vertices and eight triangles per stem.
        const stems = capped.positions.length / 3 / 10;
        expect(capped.indices.length / 3).toBe(stems * 8);
        expect(capped.indices.length).toBeLessThan(full.indices.length);
      }),
      { numRuns: 40 },
    );
  });

  it('sheds the thin twigs from a lighter rung', () => {
    const skeleton = growSkeleton(oak, 9);
    const fine = barkMesh(skeleton, { minRadius: RUNGS['.lod0_hq'].minRadius });
    const coarse = barkMesh(skeleton, { minRadius: RUNGS['.lod1'].minRadius });
    expect(coarse.indices.length).toBeLessThan(fine.indices.length / 2);
  });

  // `far-cards` — its rung sheds bark under 0.3 m, and a 0.35 m trunk
  // tapers to 0.25: the crown floated with no trunk under it (sp1).
  it('keeps the whole trunk on every rung, however coarse', () => {
    const skeleton = growSkeleton({ ...oak, stems: 3, stemSpread: 0.35 }, 4);
    const trunk = skeleton.segments.filter((seg) => seg.generation === 0);
    const onlyTrunk = barkMesh({ ...skeleton, segments: trunk }, { minRadius: 0.03 });
    const far = barkMesh(skeleton, { minRadius: 0.3 });
    expect(trunk.some((seg) => seg.ra < 0.3)).toBe(true);
    expect(far.indices.length).toBeGreaterThanOrEqual(onlyTrunk.indices.length);
  });

  it('thickens the far rung trunk to a visible stem, and only the trunk', () => {
    const skeleton = growSkeleton(oak, 4);
    const width = (mesh) => {
      let max = 0;
      for (let i = 0; i < mesh.positions.length; i += 3) max = Math.max(max, Math.hypot(mesh.positions[i], mesh.positions[i + 2]));
      return max;
    };
    const trunk = { ...skeleton, segments: skeleton.segments.filter((seg) => seg.generation === 0 && seg.a[1] < 1) };
    expect(width(barkMesh(trunk, { trunkMinRadius: 0.9 }))).toBeGreaterThan(0.85);
    const twigs = { ...skeleton, segments: skeleton.segments.filter((seg) => seg.generation > 1) };
    expect(barkMesh(twigs, { trunkMinRadius: 5 }).positions).toEqual(barkMesh(twigs).positions);
  });

  it('keeps the limbs on the far rung, so the trunk reaches the crown', () => {
    const skeleton = growSkeleton(oak, 4);
    const top = (mesh) => {
      let y = -Infinity;
      for (let i = 1; i < mesh.positions.length; i += 3) y = Math.max(y, mesh.positions[i]);
      return y;
    };
    const far = barkMesh(skeleton, { minRadius: FAR_CARDS_RUNG.minRadius, trunkMinRadius: FAR_CARDS_RUNG.trunkMinRadius });
    const crownBottom = skeleton.envelope.centre[1] - skeleton.envelope.radii[1];
    expect(top(far)).toBeGreaterThan(crownBottom + 1);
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

  // `leaf-photo` — photographed leaves (ambientCG, CC0) stamped where the
  // painter draws its pointed ellipses: same sprays, real blades.
  describe('with leaf photos', () => {
    // A 40 × 16 sprite: an oval leaf, darker veins every 5 px.
    const sprite = (() => {
      const w = 40, h = 16, data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
        const inside = ((x - 20) / 20) ** 2 + ((y - 8) / 8) ** 2 < 1;
        const i = (y * w + x) * 4;
        const v = x % 5 === 0 ? 120 : 220;
        data[i] = v; data[i + 1] = v; data[i + 2] = v; data[i + 3] = inside ? 255 : 0;
      }
      return { width: w, height: h, data };
    })();
    const photo = paintLeafAtlas(64, 7, {}, { broadleaf: [sprite], small: [sprite] });

    it('changes nothing without photos', () => {
      expect(paintLeafAtlas(64, 7, {}, {}).data).toEqual(atlas.data);
    });

    it('stamps the photos on the broadleaf and small-leaf tiles, and leaves needles and reeds painted', () => {
      const same = (tile) => {
        const ox = (tile % ATLAS_COLUMNS) * 64, oy = Math.floor(tile / ATLAS_COLUMNS) * 64;
        for (let y = oy; y < oy + 64; y += 1) for (let x = ox; x < ox + 64; x += 1) {
          for (let c = 0; c < 4; c += 1) if (photo.data[(y * photo.width + x) * 4 + c] !== atlas.data[(y * atlas.width + x) * 4 + c]) return false;
        }
        return true;
      };
      for (const tile of [...LEAF_TILES.broadleaf, ...LEAF_TILES.small]) expect(same(tile)).toBe(false);
      for (const tile of [...LEAF_TILES.needle, REED_TILE]) expect(same(tile)).toBe(true);
    });

    // Stamped with brightness alone the photo sprays spread their tone less
    // than the painted ones (std 20 against 32: a flatter crown). Each leaf
    // now takes its own tone too, and one half of the blade catches the light.
    it('shades the photo leaves leaf by leaf and half by half, as the painted ones are', () => {
      const flat = { width: 40, height: 16, data: new Uint8Array(40 * 16 * 4).map((_, i) => (i % 4 === 3 ? 255 : 200)) };
      const sprayed = paintLeafAtlas(256, 7, {}, { broadleaf: [flat] });
      const g = [];
      for (let y = 0; y < 256; y += 1) for (let x = 0; x < 256; x += 1) {
        const i = (y * sprayed.width + x) * 4;
        if (sprayed.data[i + 3] === 255) g.push(sprayed.data[i]);
      }
      const mean = g.reduce((a, v) => a + v, 0) / g.length;
      const sd = Math.sqrt(g.reduce((a, v) => a + (v - mean) ** 2, 0) / g.length);
      expect(sd).toBeGreaterThan(26);
    });

    it('still covers a leaf tile about as densely as the painted leaves', () => {
      for (const tile of LEAF_TILES.broadleaf) {
        expect(tileCoverage(photo, tile)).toBeGreaterThan(0.6 * tileCoverage(atlas, tile));
      }
    });
  });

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

describe('reed and grass cards (e11, f03, f18, f20)', () => {
  const atlas = paintLeafAtlas(64);
  const tile = 64;
  const ox = (REED_TILE % ATLAS_COLUMNS) * tile;
  const oy = Math.floor(REED_TILE / ATLAS_COLUMNS) * tile;
  const alphaAt = (x, y) => atlas.data[(y * atlas.width + x) * 4 + 3];
  const coverage = (y0, y1) => {
    let n = 0;
    let c = 0;
    for (let y = oy + y0; y < oy + y1; y += 1) for (let x = ox; x < ox + tile; x += 1, n += 1) if (alphaAt(x, y) >= 128) c += 1;
    return c / n;
  };
  const plumeRows = Math.round(tile * REED_PLUME_SHARE);

  it('takes the free slot of the bark row, cut out like a leaf tile, grey, with a clear border', () => {
    expect(Object.values(BARK_TILES)).not.toContain(REED_TILE);
    expect(Math.floor(REED_TILE / ATLAS_COLUMNS)).toBe(2);
    expect(tileCoverage(atlas, REED_TILE)).toBeGreaterThan(0.12);
    for (let k = 0; k < tile; k += 1) {
      for (const [x, y] of [[ox + k, oy], [ox, oy + k], [ox + k, oy + tile - 1], [ox + tile - 1, oy + k]]) expect(alphaAt(x, y)).toBe(0);
    }
    for (let y = oy; y < oy + tile; y += 1) {
      for (let x = ox; x < ox + tile; x += 1) {
        const i = (y * atlas.width + x) * 4;
        expect(atlas.data[i]).toBe(atlas.data[i + 1]);
        expect(atlas.data[i + 1]).toBe(atlas.data[i + 2]);
      }
    }
  });

  it('paints plumes above the plume line and blades below it', () => {
    expect(coverage(0, plumeRows)).toBeGreaterThan(0.08);
    expect(coverage(plumeRows, tile)).toBeGreaterThan(0.12);
    // Nothing straddles the line, so neither card shows the other's colour.
    for (let x = ox; x < ox + tile; x += 1) expect(alphaAt(x, oy + plumeRows)).toBeLessThan(128);
  });

  it('builds a deterministic clump of two-sided cards within the CAD footprint and height', () => {
    const shape = { height: 2.6, radius: 0.55, count: 8 };
    const a = reedClump(shape, 11);
    expect(reedClump(shape, 11)).toEqual(a);
    expect(a.blades).toHaveLength(8);
    expect(a.plumes).toHaveLength(4);
    for (const q of [...a.blades, ...a.plumes]) {
      expect(Math.hypot(q.base[0], q.base[2])).toBeLessThanOrEqual(shape.radius + 0.2);
      expect(q.top).toBeLessThanOrEqual(shape.height + 1e-9);
      expect(q.bottom).toBeGreaterThanOrEqual(0);
      expect(q.top).toBeGreaterThan(q.bottom);
    }
    const geom = quadMesh(a.blades);
    expect(geom.indices.length).toBe(a.blades.length * 12);
    // The second winding faces the other way.
    expect(Array.from(geom.indices.slice(0, 12))).toEqual([0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6]);
  });

  it('grows a grass tuft as blades alone, when asked for no plumes', () => {
    const tuft = reedClump({ height: 0.6, radius: 0.25, count: 6, plumes: false }, 5);
    expect(tuft.blades).toHaveLength(6);
    expect(tuft.plumes).toHaveLength(0);
    for (const q of tuft.blades) expect(q.top).toBeLessThanOrEqual(0.6 + 1e-9);
  });

  it('maps blades to the blade part of the reed tile and plumes to the plume part', () => {
    const { blades, plumes } = reedClump({ height: 2.6, radius: 0.55, count: 6 }, 3);
    const u0 = (REED_TILE % ATLAS_COLUMNS) / ATLAS_COLUMNS;
    const v0 = Math.floor(REED_TILE / ATLAS_COLUMNS) / ATLAS_ROWS;
    const th = 1 / ATLAS_ROWS;
    const line = v0 + th * REED_PLUME_SHARE;
    const vs = (quads) => {
      const uv = quadMesh(quads).uvs;
      const out = [];
      for (let i = 0; i < uv.length; i += 2) {
        expect(uv[i]).toBeGreaterThanOrEqual(u0 - 1e-6);
        expect(uv[i]).toBeLessThanOrEqual(u0 + 1 / ATLAS_COLUMNS + 1e-6);
        out.push(uv[i + 1]);
      }
      return out;
    };
    for (const v of vs(blades)) expect(v).toBeGreaterThanOrEqual(line - 1e-6);
    for (const v of vs(plumes)) expect(v).toBeLessThanOrEqual(line + 1e-6);
  });

  it('replaces only kit reed and grass clumps the engine treats as evergreen, with their rungs built', () => {
    for (const id of Object.keys(REEDS)) {
      expect(EVERGREEN_KIT_IDS).toContain(id);
      const assets = join(dirname(fileURLToPath(import.meta.url)), '../../public/assets');
      expect(existsSync(join(assets, `flora/tree-cards/${id}.glb`))).toBe(true);
      expect(existsSync(join(assets, `scenery/tier-${id[0]}/${id}.glb`))).toBe(true);
    }
  });
});

// The kit's CAD trees carry a baked `_AO`; the card trees had none, so with
// `foliage-cards` a crown lost its depth and read as one flat green. The
// envelope gives it for free: a card deep in the crown, or low in it, sits
// in the shade of the leaves around and above it.
describe('crown AO', () => {
  const env = crownEnvelope({ height: 18, crownRadius: 8, trunkShare: 0.25 });
  const [cx, cy, cz] = env.centre;
  const [rx, ry] = env.radii;

  it('is open on the upper skin and darkest at the core', () => {
    expect(crownAo(env, [cx, cy + ry, cz])).toBeCloseTo(1, 6);
    expect(crownAo(env, [cx, cy, cz])).toBeCloseTo(CROWN_AO_FLOOR * (CROWN_AO_FOOT + (1 - CROWN_AO_FOOT) / 2), 6);
  });

  it('shades the underside more than the top at the same depth', () => {
    expect(crownAo(env, [cx, cy - ry * 0.9, cz])).toBeLessThan(crownAo(env, [cx, cy + ry * 0.9, cz]));
    expect(crownAo(env, [cx + rx * 0.9, cy - 2, cz])).toBeLessThan(crownAo(env, [cx + rx * 0.9, cy + 2, cz]));
  });

  it('stays in [floor × foot, 1] anywhere, inside the crown or out', () => {
    const c = fc.double({ min: -30, max: 30, noNaN: true });
    fc.assert(fc.property(c, c, c, (x, y, z) => {
      const ao = crownAo(env, [x, y, z]);
      expect(ao).toBeGreaterThanOrEqual(CROWN_AO_FLOOR * CROWN_AO_FOOT - 1e-9);
      expect(ao).toBeLessThanOrEqual(1);
    }));
  });

  it('growTree gives the envelope of the whole crown, one stem or a clump', () => {
    for (const shape of [oak, { ...oak, stems: 3, stemSpread: 0.35 }]) {
      const tree = growTree(shape, 9, 400);
      expect(tree.envelope.radii.every((r) => r > 0)).toBe(true);
      const inside = tree.cards.filter((c) => envelopeDepth(tree.envelope, c.centre) <= 1.15).length;
      expect(inside / tree.cards.length).toBeGreaterThan(0.95);
    }
  });

  it('cardMesh writes one AO byte per vertex, the same over each card, when given the envelope', () => {
    const skeleton = growSkeleton(oak, 3);
    const cards = placeCards(skeleton, { ...DEFAULT_SHAPE, ...oak }, 3, 80);
    const mesh = cardMesh(cards, skeleton.envelope);
    expect(mesh.ao).toBeInstanceOf(Uint8Array);
    expect(mesh.ao.length).toBe(mesh.positions.length / 3);
    cards.forEach((card, i) => {
      const expected = Math.round(crownAo(skeleton.envelope, card.centre) * 255);
      for (let k = 0; k < 8; k += 1) expect(mesh.ao[i * 8 + k]).toBe(expected);
    });
    expect(cardMesh(cards).ao).toBeUndefined();
  });
  describe('bark under the crown', () => {
    const bottom = cy - ry;

    it('takes the crown AO from the crown base up, so a branch inside the crown is shaded like the leaves round it', () => {
      for (const p of [[cx, cy, cz], [cx + rx * 0.5, cy - ry * 0.5, cz], [cx, cy + ry * 0.8, cz], [cx + rx * 1.2, cy, cz]]) {
        expect(barkAo(env, p)).toBeCloseTo(crownAo(env, p), 9);
      }
    });

    it('opens down the trunk from the crown\'s foot to BARK_GROUND_AO at the ground', () => {
      expect(barkAo(env, [0, bottom, 0])).toBeCloseTo(crownAo(env, [0, bottom, 0]), 9);
      expect(barkAo(env, [0, 0, 0])).toBeCloseTo(BARK_GROUND_AO, 9);
      expect(BARK_GROUND_AO).toBeGreaterThan(CROWN_AO_FOOT);
      expect(BARK_GROUND_AO).toBeLessThan(1);
      const y = fc.double({ min: 0, max: bottom, noNaN: true });
      fc.assert(fc.property(y, y, (a, b) => {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        // Darker, never lighter, the higher up the trunk, under the crown.
        expect(barkAo(env, [0, hi, 0])).toBeLessThanOrEqual(barkAo(env, [0, lo, 0]) + 1e-9);
      }));
    });

    it('stays in [floor × foot, 1] anywhere', () => {
      const c = fc.double({ min: -30, max: 30, noNaN: true });
      fc.assert(fc.property(c, c, c, (x, y, z) => {
        const ao = barkAo(env, [x, y, z]);
        expect(ao).toBeGreaterThanOrEqual(CROWN_AO_FLOOR * CROWN_AO_FOOT - 1e-9);
        expect(ao).toBeLessThanOrEqual(1);
      }));
    });

    it('barkMesh writes one AO byte per vertex from the envelope, and none without it', () => {
      const skeleton = growSkeleton(oak, 3);
      const mesh = barkMesh(skeleton, { envelope: skeleton.envelope });
      expect(mesh.ao).toBeInstanceOf(Uint8Array);
      expect(mesh.ao.length).toBe(mesh.positions.length / 3);
      for (let i = 0; i < mesh.ao.length; i += 1) {
        const p = [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]];
        expect(mesh.ao[i]).toBe(Math.round(barkAo(skeleton.envelope, p) * 255));
      }
      expect(barkMesh(skeleton).ao).toBeUndefined();
    });
  });
});

describe('full crowns', () => {
  const lime = { height: 18, crownRadius: 7, trunkShare: 0.2, limbs: 6, spread: 0.6, tropism: 0.18 };
  const lowShare = (tree) => {
    const foot = tree.envelope.centre[1] - tree.envelope.radii[1];
    const cut = foot + 2 * tree.envelope.radii[1] * 0.4;
    const area = (cards) => cards.reduce((n, c) => n + c.size ** 2, 0);
    return area(tree.cards.filter((c) => c.centre[1] < cut)) / area(tree.cards);
  };

  it('leafs the lower two fifths of the crown on every rung, for about the same cards', () => {
    for (const budget of [56, 340, 1100, 2600]) {
      const plain = growTree(lime, 7, budget);
      const full = growTree({ ...lime, skirt: 0.48 }, 7, budget);
      expect(lowShare(plain)).toBeLessThan(0.1);
      expect(lowShare(full)).toBeGreaterThan(0.18);
      expect(full.cards.length).toBeLessThanOrEqual(budget * 1.1 + 1);
    }
  });

  it('hangs every skirt twig on a branch and keeps it in the crown', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 1e6 }), (seed) => {
      const skeleton = growSkeleton(lime, seed);
      const ends = skeleton.segments.flatMap((s) => [s.a, s.b]);
      for (const twig of growSkirt(skeleton, seed).segments) {
        expect(ends).toContain(twig.a);
        expect(envelopeDepth(skeleton.envelope, twig.b)).toBeLessThanOrEqual(1);
      }
    }), { numRuns: 20 });
  });

  it('every limb gets its leaves, the last one too, however small the budget', () => {
    const poplar = { height: 24, crownRadius: 3, limbs: 14, spread: 0.3, tropism: 0.5, trunkShare: 0.08, excurrent: true, depth: 3 };
    for (const budget of [120, 300, 700]) {
      const tree = growTree(poplar, 3, budget);
      const top = Math.max(...tree.segments.map((g) => g.b[1]));
      const highest = Math.max(...tree.cards.map((c) => c.centre[1] + c.size / 2));
      expect(highest).toBeGreaterThan(top - 1);
      expect(tree.cards.length).toBeLessThanOrEqual(Math.ceil(budget * 1.05));
    }
  });

  it('every branch starts on another, down to the ground', () => {
    for (const lobes of [0, 0.4]) {
      for (let seed = 1; seed <= 12; seed += 1) {
        const { segments } = growTree({ ...lime, skirt: 0.48, lobes }, seed, 1100);
        for (const g of segments) {
          if (g.a.every((v) => v === 0)) continue;
          expect(segments.some((o) => o !== g && (len3(o.b, g.a) < 1e-6 || len3(o.a, g.a) < 1e-6) && (o.b !== g.b))).toBe(true);
        }
        const limbs = segments.filter((g) => g.generation === 1);
        for (const l of limbs) expect(segments.some((o) => o.generation === 0 && len3(o.b, l.a) < 1e-6)).toBe(true);
      }
    }
  });

  it('lobes pull cards in, never out, unevenly, and repeat for a seed', () => {
    const smooth = growTree({ ...lime, skirt: 0.48 }, 7, 1100);
    const lobed = growTree({ ...lime, skirt: 0.48, lobes: 0.4 }, 7, 1100);
    expect(growTree({ ...lime, skirt: 0.48, lobes: 0.4 }, 7, 1100)).toEqual(lobed);
    expect(lobed.cards.length).toBe(smooth.cards.length);
    const pull = lobePull(smooth.envelope, 0.4, 7);
    const shares = smooth.cards.map((c) => envelopeDepth(smooth.envelope, pull(c.centre)) / envelopeDepth(smooth.envelope, c.centre));
    for (const share of shares) {
      expect(share).toBeLessThanOrEqual(1 + 1e-9);
      expect(share).toBeGreaterThanOrEqual(0.6 - 1e-9);
    }
    expect(Math.max(...shares) - Math.min(...shares)).toBeGreaterThan(0.15);
    // The wood goes with the leaves; the trunk's foot stays where it stands.
    expect(lobed.segments).not.toEqual(smooth.segments);
    expect(lobed.segments[0]).toEqual(smooth.segments[0]);
  });

  it('leaves the umbrella trees as they are', () => {
    for (const id of ['e08-scots-pine', 'e28-mediterranean-stone-pine', 'e32-rain-tree', 'e36-umbrella-thorn']) expect(FULL_CROWNS).not.toHaveProperty(id);
  });
});

describe('mixed reeds (standCards)', () => {
  const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const covered = (img) => Array.from({ length: img.width * img.height }, (_, i) => img.data.slice(i * 4, i * 4 + 4)).filter((p) => p[3] >= 128);

  it.each([['reed stand', paintReedStand], ['meadow grass', paintMeadowGrass]])('%s: deterministic, clear at both sides, about as bright as the leaves, more than one hue', (_name, paint) => {
    const img = paint(128);
    expect(paint(128).data).toEqual(img.data);
    for (let y = 0; y < 64; y += 1) {
      expect(img.data[(y * 128) * 4 + 3]).toBe(0);
      expect(img.data[(y * 128 + 127) * 4 + 3]).toBe(0);
    }
    const px = covered(img);
    const mean = px.reduce((n, p) => n + 0.2126 * linear(p[0] / 255) + 0.7152 * linear(p[1] / 255) + 0.0722 * linear(p[2] / 255), 0) / px.length;
    expect(mean).toBeGreaterThan(0.42);
    expect(mean).toBeLessThan(0.75);
    const redder = px.filter((p) => p[0] > p[1]).length / px.length;
    expect(redder).toBeGreaterThan(0.2);
    expect(redder).toBeLessThan(0.8);
  });

  it('keeps the tips and the UVs off the texture edge, where the repeat brings in the dark foot', () => {
    for (const paint of [paintReedStand, paintMeadowGrass]) {
      const img = paint(128);
      for (let i = 0; i < 128 * 7; i += 1) expect(img.data[i * 4 + 3]).toBe(0);
    }
    for (const reed of Object.values(MIXED_REEDS)) {
      const { blades } = reedClump({ ...reed.shape, height: 1, count: 6 }, 1);
      for (const b of blades) {
        expect(b.vTop).toBeGreaterThan(0.04);
        expect(b.vBottom).toBeLessThan(0.96);
      }
    }
  });

  it('has every model and its texture built', () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), '../../public/assets/flora/mixed-reeds');
    expect(Object.keys(MIXED_REEDS).sort()).toEqual([...MIXED_REED_IDS].sort());
    for (const [id, reed] of Object.entries(MIXED_REEDS)) {
      expect(existsSync(join(dir, `${id}.glb`))).toBe(true);
      expect(existsSync(join(dir, reed.texture))).toBe(true);
    }
  });
});

describe('a mounded reed stand', () => {
  const extent = { x: [-4, 4], z: [-1.8, 2.2] };
  const stand = (mound) => reedClump({ height: 2.4, extent, count: 60, minShare: 0.9, plumes: false, fullTexture: true, even: true, mound }, 9).blades;
  const mean = (list) => list.reduce((t, b) => t + b.top, 0) / list.length;

  it('stands lower at its edges than in its middle, and never taller than a flat one', () => {
    const blades = stand(0.45);
    const edge = blades.filter((b) => Math.min(b.base[2] + 1.8, 2.2 - b.base[2]) < 0.6);
    const middle = blades.filter((b) => Math.abs(b.base[2] - 0.2) < 0.7);
    expect(mean(edge)).toBeLessThan(mean(middle) * 0.85);
    stand(0).forEach((flat, i) => expect(blades[i].top).toBeLessThanOrEqual(flat.top + 1e-9));
  });

  it('is dark at the foot and light at the tips; a flat stand carries no shade', () => {
    const { ao, positions } = quadMesh(stand(0.45), { u0: 0, tw: 1 });
    for (let v = 0; v < ao.length; v += 1) {
      if (positions[v * 3 + 1] < 1e-6) expect(ao[v]).toBeLessThan(140);
      else expect(ao[v]).toBeGreaterThan(200);
    }
    expect(quadMesh(stand(0), { u0: 0, tw: 1 }).ao).toBeUndefined();
  });
});

describe('shaped wood', () => {
  const tree = growTree({ height: 18, crownRadius: 7, trunkShare: 0.25, limbs: 6, spread: 0.7 }, 5, 400);
  const wood = shapeWood(tree.segments);

  it('bends limbs without breaking the tree: every joint is still a joint', () => {
    expect(wood.length).toBeGreaterThan(tree.segments.length);
    const joints = new Set(wood.map((g) => g.b.join()));
    for (const g of tree.segments) expect(joints.has(g.b.join())).toBe(true);
    for (const g of wood) {
      if (g.a.every((v) => v === 0)) continue;
      expect(wood.some((o) => o !== g && (len3(o.b, g.a) < 1e-6 || len3(o.a, g.a) < 1e-6))).toBe(true);
    }
  });

  it('widens the trunk only at the ground', () => {
    const foot = wood.find((g) => g.a.every((v) => v === 0));
    expect(foot.ra).toBeGreaterThan(tree.segments[0].ra * 1.4);
    const above = wood.filter((g) => g.generation === 0 && g.a[1] > 2);
    for (const g of above) expect(g.ra).toBeLessThanOrEqual(tree.segments[0].ra);
    for (const g of wood) expect(g.b[1]).toBeGreaterThanOrEqual(0);
  });
});

describe('loose leaf clusters', () => {
  const envelope = { centre: [0, 10, 0], radii: [6, 6, 6] };
  const card = (x, y) => ({ centre: [x, y, 0], size: 2 });

  it('brings a cluster hanging alone back to the crown and leaves the rest where they are', () => {
    const crown = [card(0, 12), card(0.8, 12.4), card(-0.8, 12.4), card(0, 13)];
    const out = gatherLooseCards([...crown, card(0, 19)], envelope);
    expect(out.slice(0, 4)).toEqual(crown);
    expect(out[4].centre[1]).toBeLessThan(14.5);
    expect(out[4].centre[1]).toBeGreaterThan(13);
  });

  it('a light rung of a real habit has none left hanging', () => {
    for (let seed = 1; seed <= 8; seed += 1) {
      const { cards } = growTree({ height: 14, crownRadius: 6, limbs: 5, spread: 0.7, trunkShare: 0.2, lobes: 0.3 }, seed, 110);
      for (const c of cards) {
        const [, second] = cards.filter((o) => o !== c).map((o) => len3(o.centre, c.centre)).sort((a, b) => a - b);
        expect(second).toBeLessThan(c.size);
      }
    }
  });
});
