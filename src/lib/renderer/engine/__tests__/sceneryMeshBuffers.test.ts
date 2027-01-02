import { describe, expect, it } from 'vitest';
import {
  markWallEaves, WALL_EAVE_MARK, markRoofEaves, ROOF_EAVE_MARK,
  markWindowPanes,
  paneIdOf,
  paneVOf,
  mergeSceneryPrimitives,
  scaleMeshColors,
  VEGETATION_ALBEDO_GAIN,
} from '../sceneryMeshBuffers';
import type { GlbPrimitive } from '../../../scenery/glbLoader';

const prim = (over: Partial<GlbPrimitive>): GlbPrimitive => {
  const base: GlbPrimitive = {
    positions: over.positions ?? new Float32Array([0, 0, 0]),
    normals: over.normals ?? new Float32Array([0, 1, 0]),
    indices: over.indices ?? new Uint16Array([0]),
    baseColor: over.baseColor ?? [1, 1, 1, 1],
  };
  if (over.ao) base.ao = over.ao;
  if (over.uvs) base.uvs = over.uvs;
  if (over.baseColorTexture) base.baseColorTexture = over.baseColorTexture;
  if (over.leafRole) base.leafRole = over.leafRole;
  if (over.leafCard) base.leafCard = over.leafCard;
  return base;
};

describe('mergeSceneryPrimitives', () => {
  it('keeps each primitive its own colour (per-vertex), not primitive-0 for all', () => {
    // Two triangles: primitive 0 is "trunk brown", primitive 1 is "leaves green".
    const trunk = prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), // 3 verts
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      baseColor: [0.4, 0.26, 0.13, 1],
    });
    const leaves = prim({
      positions: new Float32Array([0, 2, 0, 1, 2, 0, 0, 3, 0]), // 3 verts
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      baseColor: [0.1, 0.6, 0.15, 1],
    });

    const merged = mergeSceneryPrimitives([trunk, leaves]);

    // 6 vertices total → 24 colour floats (vec4 each).
    expect(merged.colors.length).toBe(24);
    // Expected values round-tripped through Float32 so the comparison is exact.
    const trunkRgba = Array.from(new Float32Array([0.4, 0.26, 0.13, 1]));
    const leavesRgba = Array.from(new Float32Array([0.1, 0.6, 0.15, 1]));
    // First 3 verts carry the trunk colour …
    expect(Array.from(merged.colors.slice(0, 4))).toEqual(trunkRgba);
    expect(Array.from(merged.colors.slice(4, 8))).toEqual(trunkRgba);
    expect(Array.from(merged.colors.slice(8, 12))).toEqual(trunkRgba);
    // … the next 3 carry the leaves colour (regression: the old code painted
    // all 6 with primitive-0's trunk colour).
    expect(Array.from(merged.colors.slice(12, 16))).toEqual(leavesRgba);
    expect(Array.from(merged.colors.slice(20, 24))).toEqual(leavesRgba);
  });

  it('concatenates positions/normals and offsets indices by each primitive vertex base', () => {
    const a = prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
    });
    const b = prim({
      positions: new Float32Array([5, 0, 0, 6, 0, 0, 5, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
    });
    const merged = mergeSceneryPrimitives([a, b]);
    expect(merged.positions.length).toBe(18);
    // Second primitive's indices are offset by the 3 vertices of the first.
    expect(Array.from(merged.indices)).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('widens to Uint32 indices when a primitive already uses them', () => {
    const a = prim({ indices: new Uint16Array([0]) });
    const b = prim({ indices: new Uint32Array([0]) });
    const merged = mergeSceneryPrimitives([a, b]);
    expect(merged.indices).toBeInstanceOf(Uint32Array);
  });

  it('#1040 FR1: fills a 1.0 default AO scalar per vertex for an unbaked kit rung', () => {
    const p = prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), // 3 verts
      indices: new Uint16Array([0, 1, 2]),
    });
    const merged = mergeSceneryPrimitives([p]);
    expect(merged.ao).toBeInstanceOf(Float32Array);
    expect(merged.ao.length).toBe(3);
    expect(Array.from(merged.ao)).toEqual([1, 1, 1]);
  });

  it('#1040 FR1: carries a primitive\'s baked AO across the merge and defaults the rest', () => {
    const baked = prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      ao: new Float32Array([0.25, 0.5, 1.0]),
    });
    const unbaked = prim({
      positions: new Float32Array([5, 0, 0, 6, 0, 0, 5, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
    });
    const merged = mergeSceneryPrimitives([baked, unbaked]);
    expect(merged.ao.length).toBe(6);
    expect(Array.from(merged.ao.slice(0, 3))).toEqual([0.25, 0.5, 1.0]);
    // Unbaked primitive inherits the 1.0 no-occlusion default so lighting
    // stays unchanged where the GLB carries no `_AO` attribute.
    expect(Array.from(merged.ao.slice(3, 6))).toEqual([1, 1, 1]);
  });

  it('#1040 FR1: ignores a baked AO whose length does not match the primitive\'s vertex count', () => {
    // Guards against a corrupt accessor count not silently painting a
    // neighbouring primitive's slice; the default 1.0 holds instead.
    const p = prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), // 3 verts
      indices: new Uint16Array([0, 1, 2]),
      ao: new Float32Array([0.1, 0.2]), // mismatch
    });
    const merged = mergeSceneryPrimitives([p]);
    expect(Array.from(merged.ao)).toEqual([1, 1, 1]);
  });

  it('scaleMeshColors lifts RGB by the gain and leaves alpha untouched', () => {
    // A GLB oak leaf (physically-dark linear green) and its trunk.
    const colors = new Float32Array([
      0.048, 0.147, 0.032, 1, // leaf
      0.102, 0.068, 0.042, 1, // trunk
    ]);
    const lifted = scaleMeshColors(colors, VEGETATION_ALBEDO_GAIN);
    // RGB scaled by the gain …
    expect(lifted[0]).toBeCloseTo(0.048 * VEGETATION_ALBEDO_GAIN, 6);
    expect(lifted[1]).toBeCloseTo(0.147 * VEGETATION_ALBEDO_GAIN, 6);
    expect(lifted[2]).toBeCloseTo(0.032 * VEGETATION_ALBEDO_GAIN, 6);
    expect(lifted[4]).toBeCloseTo(0.102 * VEGETATION_ALBEDO_GAIN, 6);
    // … alpha preserved exactly.
    expect(lifted[3]).toBe(1);
    expect(lifted[7]).toBe(1);
    // Leaf stays greenest channel; trunk stays reddest — hue is preserved.
    expect(lifted[1]).toBeGreaterThan(lifted[0]!);
    expect(lifted[1]).toBeGreaterThan(lifted[2]!);
    expect(lifted[4]).toBeGreaterThan(lifted[5]!);
    // The gain actually brightens (so trees aren't crushed to near-black).
    expect(VEGETATION_ALBEDO_GAIN).toBeGreaterThan(1);
    // Original buffer is untouched (pure).
    expect(colors[0]).toBeCloseTo(0.048, 6);
  });

  it('handles a single primitive', () => {
    const merged = mergeSceneryPrimitives([prim({
      positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 1, 2]),
      baseColor: [0.2, 0.2, 0.9, 1],
    })]);
    expect(merged.colors.length).toBe(12);
    expect(Array.from(merged.colors.slice(0, 4))).toEqual(Array.from(new Float32Array([0.2, 0.2, 0.9, 1])));
  });
});

describe('mergeSceneryPrimitives textures (#846 FR5, D4-a)', () => {
  it('keeps TEXCOORD_0 for the textured primitive, flags it, and names the model albedo', async () => {
    const { loadGlb } = await import('../../../scenery/glbLoader');
    const { texturedWallGlb } = await import('../../../scenery/__tests__/_texturedGlb');
    const merged = mergeSceneryPrimitives((await loadGlb(texturedWallGlb())).primitives);
    expect(merged.uvs).toHaveLength(8 * 3);
    // The wall's four vertices sample the texture...
    expect(Array.from(merged.uvs.slice(0, 12))).toEqual([0, 1, 1, 1, 1, 1, 1, 0, 1, 0, 0, 1]);
    // ...the flat-colour roof keeps its colour.
    expect(Array.from(merged.uvs.slice(12))).toEqual(new Array(12).fill(0));
    expect(merged.albedo?.uri).toBe('wall_brick.ktx2');
  });

  it('leaves a flat-colour model untextured (the kit fallback)', () => {
    const merged = mergeSceneryPrimitives([
      { positions: new Float32Array(9), normals: new Float32Array(9), indices: new Uint16Array([0, 1, 2]), baseColor: [1, 0, 0, 1] },
    ]);
    expect(Array.from(merged.uvs)).toEqual(new Array(9).fill(0));
    expect(merged.albedo).toBeUndefined();
  });
});

describe('vegetationLook (#847 FR3, FR5)', () => {
  it('brings leaf vertices to the species crown and flags them, and lifts the trunk by the old gain', async () => {
    const { vegetationLook } = await import('../sceneryMeshBuffers');
    const { crownColour, LEAF_CODE_DECIDUOUS, LEAF_CODE_EVERGREEN } = await import('../../../scenery/vegetationPalette');
    const colors = new Float32Array([0.102, 0.068, 0.042, 1, 0.048, 0.147, 0.032, 1]); // trunk, oak leaf
    const uvs = new Float32Array(6);
    const look = vegetationLook(colors, uvs, false);
    expect(Array.from(look.colors.slice(0, 3))).toEqual([0.102, 0.068, 0.042].map((c) => Math.fround(c) * VEGETATION_ALBEDO_GAIN).map(Math.fround));
    const crown = crownColour([colors[4]!, colors[5]!, colors[6]!]);
    for (let c = 0; c < 3; c += 1) expect(look.colors[4 + c]).toBeCloseTo(crown[c]!, 5);
    expect(look.uvs[2]).toBe(0);
    expect(look.uvs[5]).toBe(LEAF_CODE_DECIDUOUS);
    expect(vegetationLook(colors, uvs, true).uvs[5]).toBe(LEAF_CODE_EVERGREEN);
  });
});

describe('vegetationLook with bark-natural', () => {
  it('gives wood-tagged vertices barkColour and leaves untagged ones on the old gain', async () => {
    const { vegetationLook, LEAF_ROLE_WOOD, LEAF_ROLE_UNKNOWN } = await import('../sceneryMeshBuffers');
    const { barkColour } = await import('../../../scenery/vegetationPalette');
    const colors = new Float32Array([0.353, 0.29, 0.227, 1, 0.353, 0.29, 0.227, 1]);
    const roles = new Uint8Array([LEAF_ROLE_WOOD, LEAF_ROLE_UNKNOWN]);
    const look = vegetationLook(colors, new Float32Array(6), false, roles, true);
    const bark = barkColour([colors[0]!, colors[1]!, colors[2]!]);
    for (let c = 0; c < 3; c += 1) expect(look.colors[c]).toBeCloseTo(bark[c]!, 5);
    expect(look.colors[4]).toBeCloseTo(Math.fround(0.353) * VEGETATION_ALBEDO_GAIN, 4);
  });

  it('divides a textured trunk by its texture mean, so texel x colour averages the bark', async () => {
    const { vegetationLook, LEAF_ROLE_WOOD, BARK_TEXTURED_MARK } = await import('../sceneryMeshBuffers');
    const { barkColour } = await import('../../../scenery/vegetationPalette');
    const mean = [0.2, 0.13, 0.07] as const;
    const colors = new Float32Array([0.6, 0.55, 0.44, 1, 0.6, 0.55, 0.44, 1]);
    const uvs = new Float32Array([0, 0, BARK_TEXTURED_MARK, 0, 0, 0]);
    const look = vegetationLook(colors, uvs, false, new Uint8Array([LEAF_ROLE_WOOD, LEAF_ROLE_WOOD]), true, mean);
    const bark = barkColour([colors[0]!, colors[1]!, colors[2]!]);
    for (let c = 0; c < 3; c += 1) {
      expect(look.colors[c]! * mean[c]!).toBeCloseTo(bark[c]!, 5);
      expect(look.colors[4 + c]).toBeCloseTo(bark[c]!, 5);
    }
  });

  it('changes nothing with the flag off', async () => {
    const { vegetationLook, LEAF_ROLE_WOOD } = await import('../sceneryMeshBuffers');
    const colors = new Float32Array([0.353, 0.29, 0.227, 1]);
    const roles = new Uint8Array([LEAF_ROLE_WOOD]);
    expect(Array.from(vegetationLook(colors, new Float32Array(3), false, roles).colors)).toEqual(
      Array.from(vegetationLook(colors, new Float32Array(3), false, roles, false).colors),
    );
    expect(vegetationLook(colors, new Float32Array(3), false, roles).colors[0]).toBeCloseTo(Math.fround(0.353) * VEGETATION_ALBEDO_GAIN, 4);
  });
});

describe('leaf-card crowns (foliage-cards, docs/graphics-roadmap.md)', () => {
  const atlas = { uri: '../../flora/leaf-cards.png' };
  const quad = (over: Partial<GlbPrimitive>): GlbPrimitive =>
    prim({
      positions: new Float32Array(12),
      normals: new Float32Array(12),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      uvs: new Float32Array([0, 1, 0.5, 1, 0.5, 0.5, 0, 0.5]),
      baseColorTexture: atlas,
      ...over,
    });

  it('keeps a card atlas UVs and marks it, apart from the textured bark', async () => {
    const { LEAF_CARD_MARK } = await import('../../../scenery/vegetationPalette');
    const merged = mergeSceneryPrimitives([quad({ leafRole: 'wood' }), quad({ leafRole: 'leaf', leafCard: true })]);
    expect(Array.from(merged.uvs.slice(0, 3))).toEqual([0, 1, 1]);
    expect(Array.from(merged.uvs.slice(12, 15))).toEqual([0, 1, LEAF_CARD_MARK]);
    expect(merged.albedo).toBe(atlas);
  });

  it('codes a card leaf apart from a solid one, deciduous and evergreen', async () => {
    const { vegetationLook } = await import('../sceneryMeshBuffers');
    const { LEAF_CARD_MARK, LEAF_CODE_DECIDUOUS, LEAF_CODE_EVERGREEN, LEAF_CARD_CODE_OFFSET } = await import('../../../scenery/vegetationPalette');
    const colors = new Float32Array([0.05, 0.15, 0.03, 1, 0.05, 0.15, 0.03, 1]);
    const uvs = new Float32Array([0.2, 0.3, LEAF_CARD_MARK, 0, 0, 0]);
    const roles = new Uint8Array([1, 1]);
    const deciduous = vegetationLook(colors, uvs, false, roles);
    expect(deciduous.uvs[2]).toBe(LEAF_CODE_DECIDUOUS + LEAF_CARD_CODE_OFFSET);
    expect(deciduous.uvs[5]).toBe(LEAF_CODE_DECIDUOUS);
    // The card keeps its atlas UV.
    expect(Array.from(deciduous.uvs.slice(0, 2))).toEqual([Math.fround(0.2), Math.fround(0.3)]);
    expect(vegetationLook(colors, uvs, true, roles).uvs[2]).toBe(LEAF_CODE_EVERGREEN + LEAF_CARD_CODE_OFFSET);
  });

  it('reads the card flag off the material extras', async () => {
    const { materialLeafCard } = await import('../../../scenery/vegetationPalette');
    expect(materialLeafCard({ leaf: true, card: true })).toBe(true);
    expect(materialLeafCard({ leaf: true })).toBe(false);
    expect(materialLeafCard(undefined)).toBe(false);
  });
});

describe('tierFLook (#1132)', () => {
  it('lifts a rock vertex by TIER_F_ROCK_GAIN and brings a treeline vertex to the species crown', async () => {
    const { tierFLook, TIER_F_ROCK_GAIN } = await import('../sceneryMeshBuffers');
    const { crownColour, LEAF_CODE_DECIDUOUS } = await import('../../../scenery/vegetationPalette');
    // vertex 0 = scree (red-brown, isLeafColour === false); vertex 1 = treeline leaf
    const colors = new Float32Array([0.165, 0.09, 0.05, 1, 0.09, 0.22, 0.05, 1]);
    const uvs = new Float32Array(6);
    const look = tierFLook(colors, uvs);
    expect(Array.from(look.colors.slice(0, 3))).toEqual(
      [0.165, 0.09, 0.05].map((c) => Math.fround(c) * TIER_F_ROCK_GAIN).map(Math.fround),
    );
    const crown = crownColour([colors[4]!, colors[5]!, colors[6]!]);
    for (let c = 0; c < 3; c += 1) expect(look.colors[4 + c]).toBeCloseTo(crown[c]!, 5);
    expect(look.uvs[2]).toBe(0);
    expect(look.uvs[5]).toBe(LEAF_CODE_DECIDUOUS);
  });

  it('keeps a leaf card a card, and an evergreen card (the reed margin) evergreen', async () => {
    const { tierFLook } = await import('../sceneryMeshBuffers');
    const { LEAF_CARD_CODE_OFFSET, LEAF_CARD_MARK, LEAF_CODE_DECIDUOUS, LEAF_CODE_EVERGREEN } = await import(
      '../../../scenery/vegetationPalette'
    );
    // vertex 0 = card leaf, vertex 1 = solid leaf (the sedge mat)
    const colors = new Float32Array([0.09, 0.22, 0.05, 1, 0.09, 0.22, 0.05, 1]);
    const uvs = new Float32Array([0, 0, LEAF_CARD_MARK, 0, 0, 1]);
    const decid = tierFLook(colors, uvs);
    expect([decid.uvs[2], decid.uvs[5]]).toEqual([LEAF_CODE_DECIDUOUS + LEAF_CARD_CODE_OFFSET, LEAF_CODE_DECIDUOUS]);
    const ever = tierFLook(colors, uvs, undefined, true);
    expect([ever.uvs[2], ever.uvs[5]]).toEqual([LEAF_CODE_EVERGREEN + LEAF_CARD_CODE_OFFSET, LEAF_CODE_EVERGREEN]);
  });

  it('preserves alpha and is pure (new buffer, inputs unchanged)', async () => {
    const { tierFLook } = await import('../sceneryMeshBuffers');
    const colors = new Float32Array([0.1, 0.1, 0.1, 0.5]);
    const uvs = new Float32Array(3);
    const inputCopy = new Float32Array(colors);
    const look = tierFLook(colors, uvs);
    expect(Array.from(colors)).toEqual(Array.from(inputCopy));
    expect(look.colors).not.toBe(colors);
    expect(look.colors[3]).toBe(0.5);
  });
});

describe('scaleMeshChannels', () => {
  it('scales each channel by its own gain and keeps alpha', async () => {
    const { scaleMeshChannels } = await import('../sceneryMeshBuffers');
    const out = scaleMeshChannels(new Float32Array([0.1, 0.2, 0.3, 0.5, 1, 1, 1, 1]), [2, 3, 0.5]);
    expect(Array.from(out)).toEqual(Array.from(new Float32Array([0.2, 0.6, 0.15, 0.5, 2, 3, 0.5, 1])));
  });
});

// `glass-variety`: every pane of a riverside block reflected the same sky, a
// grid of identical stickers. A 3 m world cell split panes in two. Each pane
// gets an id from its own geometry instead: the shader hashes it with the
// instance's seed, so every window, on every copy of a building, is its own.
describe('markWindowPanes', () => {
  const GLASS: [number, number, number, number] = [0.014, 0.065, 0.392, 1];
  const quad = (x: number, colour: [number, number, number, number]) =>
    prim({
      positions: new Float32Array([x, 0, 0, x + 1, 0, 0, x + 1, 1, 0, x, 1, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: colour,
    });

  it('gives every vertex of one pane the same id, and two panes different ones', () => {
    const merged = mergeSceneryPrimitives([quad(0, GLASS), quad(3, GLASS)]);
    markWindowPanes(merged);
    const id = (v: number) => paneIdOf(merged.uvs[v * 3 + 1]!);
    expect(new Set([id(0), id(1), id(2), id(3)]).size).toBe(1);
    expect(new Set([id(4), id(5), id(6), id(7)]).size).toBe(1);
    expect(id(0)).not.toBe(id(4));
    for (let v = 0; v < 8; v += 1) {
      expect(id(v)).toBeGreaterThan(0);
      expect(id(v)).toBeLessThan(1);
      expect(merged.uvs[v * 3 + 2]).toBe(0);
    }
  });

  // `window-detail`: the shader draws frames, glazing bars and the room
  // behind a pane from where in the pane a fragment is. Each pane's corners
  // carry (u, v) across its own face: u along the wall, v up it.
  it('spans each pane 0..1 along the wall (u) and up it (v)', () => {
    const merged = mergeSceneryPrimitives([quad(3, GLASS)]);
    markWindowPanes(merged);
    const uv = (v: number) => [merged.uvs[v * 3]!, paneVOf(merged.uvs[v * 3 + 1]!)];
    const corners = [0, 1, 2, 3].map(uv);
    for (const [u, v] of corners) {
      expect(Math.min(Math.abs(u!), Math.abs(u! - 1))).toBeLessThan(1e-6);
      expect(Math.min(Math.abs(v!), Math.abs(v! - 1))).toBeLessThan(1e-5);
    }
    // Bottom corners (y 0) at v 0, top (y 1) at v 1; the two x ends differ in u.
    expect(corners[0]![1]).toBeCloseTo(0, 5);
    expect(corners[2]![1]).toBeCloseTo(1, 5);
    expect(corners[0]![0]).not.toBeCloseTo(corners[1]![0]!, 3);
  });

  it('keeps the id in the integer part of v, so v interpolates across the pane without touching it', () => {
    const merged = mergeSceneryPrimitives([quad(3, GLASS)]);
    markWindowPanes(merged);
    const ys = [0, 1, 2, 3].map((v) => merged.uvs[v * 3 + 1]!);
    expect(new Set(ys.map(Math.floor)).size).toBe(1);
    for (const y of ys) {
      const f = y - Math.floor(y);
      expect(f).toBeGreaterThan(0);
      expect(f).toBeLessThan(1);
    }
  });

  it('gives a flat pane (a skylight) no span, so the shader draws it plain', () => {
    const flat = prim({
      positions: new Float32Array([0, 1, 0, 1, 1, 0, 1, 1, 1, 0, 1, 1]),
      normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
      indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
      baseColor: GLASS,
    });
    const merged = mergeSceneryPrimitives([flat]);
    markWindowPanes(merged);
    const us = [0, 1, 2, 3].map((v) => merged.uvs[v * 3]!);
    expect(new Set(us).size).toBe(1);
  });

  it('leaves walls, and textured vertices, as they were', () => {
    const merged = mergeSceneryPrimitives([quad(0, [0.5, 0.2, 0.1, 1]), quad(3, GLASS)]);
    merged.uvs[0] = 0.25;
    merged.uvs[2] = 1;
    const before = Array.from(merged.uvs.slice(0, 12));
    markWindowPanes(merged);
    expect(Array.from(merged.uvs.slice(0, 12))).toEqual(before);
  });

  it('keys a pane on where it is, so a rung that repeats the window repeats its id', () => {
    const a = mergeSceneryPrimitives([quad(3, GLASS)]);
    const b = mergeSceneryPrimitives([quad(0, [0.5, 0.2, 0.1, 1]), quad(3, GLASS)]);
    markWindowPanes(a);
    markWindowPanes(b);
    expect(paneIdOf(a.uvs[1]!)).toBe(paneIdOf(b.uvs[13]!));
  });
});

// `town-furniture` — the lamp post's lantern glass, coded for the dusk glow.
describe('markLampGlass', () => {
  it('codes the lantern-glass vertices -1 and leaves the iron and any textured vertex alone', async () => {
    const { markLampGlass, LAMP_GLASS_CODE } = await import('../sceneryMeshBuffers');
    const lin = (c: number): number => ((c / 255 + 0.055) / 1.055) ** 2.4;
    const glass = [0xd8, 0xd4, 0xcc].map(lin);
    const iron = [0x3e, 0x43, 0x48].map(lin);
    const colors = new Float32Array([...glass, 1, ...iron, 1, ...glass, 1]);
    const uvs = new Float32Array([0, 0, 0, 0, 0, 0, 0.5, 0.5, 1]);
    markLampGlass(colors, uvs);
    expect(LAMP_GLASS_CODE).toBe(-1);
    expect([uvs[2], uvs[5], uvs[8]]).toEqual([-1, 0, 1]);
  });
});

describe('species-tone', () => {
  const luma = (c: ArrayLike<number>) => 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  // The kit's own leaf colours.
  const spruce = [0.149, 0.29, 0.188];
  const oak = [0.278, 0.42, 0.161];
  const birch = [0.71, 0.769, 0.29];

  it('orders the crowns as the kit does, inside the jitter range, and makes them one without the flag', async () => {
    const { vegetationLook, LEAF_ROLE_LEAF } = await import('../sceneryMeshBuffers');
    const crown = (leaf: readonly number[], tone: boolean) =>
      vegetationLook(new Float32Array([...leaf, 1]), new Float32Array(3), false, new Uint8Array([LEAF_ROLE_LEAF]), false, undefined, tone).colors;
    const [s, o, b] = [spruce, oak, birch].map((c) => luma(crown(c, true)));
    expect(s!).toBeLessThan(o!);
    expect(o!).toBeLessThan(b!);
    expect(s!).toBeGreaterThanOrEqual(0.14);
    expect(b!).toBeLessThanOrEqual(0.26);
    for (const c of [spruce, oak, birch]) expect(luma(crown(c, false))).toBeCloseTo(0.2, 5);
  });
});

// `eave-cornices`: the shader draws a cornice under a wall's eave, so the
// decoder marks each wall vertex with how far below its face's eave it is.
describe('markWallEaves', () => {
  const GLASS: [number, number, number, number] = [0.014, 0.065, 0.392, 1];
  const WALL: [number, number, number, number] = [0.6, 0.5, 0.4, 1];
  const ROOF: [number, number, number, number] = [0.5, 0.2, 0.15, 1];
  // A 6 m long side wall, 5 m to its eave, facing +z.
  const side = prim({
    positions: new Float32Array([0, 0, 0, 6, 0, 0, 6, 5, 0, 0, 5, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: WALL,
  });
  // A gable end facing +x: 4 m wide, eaves at 5 m, ridge at 7 m.
  const gable = prim({
    positions: new Float32Array([6, 0, 0, 6, 0, -4, 6, 5, -4, 6, 7, -2, 6, 5, 0]),
    normals: new Float32Array([1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 4, 4, 2, 3]),
    baseColor: WALL,
  });
  const roof = prim({
    positions: new Float32Array([0, 5, 0, 6, 5, 0, 6, 7, -2, 0, 7, -2]),
    normals: new Float32Array([0, 0.7, 0.7, 0, 0.7, 0.7, 0, 0.7, 0.7, 0, 0.7, 0.7]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: ROOF,
  });
  const pane = prim({
    positions: new Float32Array([1, 1, 0.01, 2, 1, 0.01, 2, 2, 0.01, 1, 2, 0.01]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: GLASS,
  });

  it('marks a side wall with its depth below the eave, and a gable below its eaves, not its ridge', () => {
    const merged = mergeSceneryPrimitives([side, gable, roof, pane]);
    markWindowPanes(merged);
    markWallEaves(merged);
    const uv = (v: number) => [merged.uvs[v * 3]!, merged.uvs[v * 3 + 1]!];
    // Side wall: vertices 0-3 (y 0, 0, 5, 5).
    expect(uv(0)).toEqual([WALL_EAVE_MARK, 5]);
    expect(uv(2)).toEqual([WALL_EAVE_MARK, 0]);
    // Gable: vertices 4-8; its corners at the eaves read 0, the apex -2.
    expect(uv(6)).toEqual([WALL_EAVE_MARK, 0]);
    expect(uv(7)).toEqual([WALL_EAVE_MARK, -2]);
    expect(uv(4)).toEqual([WALL_EAVE_MARK, 5]);
    // The roof (9-12) is not marked; the glass keeps its pane marks.
    expect(uv(9)).toEqual([0, 0]);
    expect(merged.uvs[13 * 3 + 1]!).toBeGreaterThan(0.5);
  });

  // An office facade built from strips between its window rows: every strip
  // is its own face, but the facade has one eave, at its top.
  it('gives every strip of one facade the facade\'s eave, not the strip\'s own top', () => {
    const strip = (y0: number, y1: number) =>
      prim({
        positions: new Float32Array([0, y0, 0, 6, y0, 0, 6, y1, 0, 0, y1, 0]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
        baseColor: WALL,
      });
    const merged = mergeSceneryPrimitives([strip(0, 1), strip(2, 3), strip(4, 5), pane]);
    markWallEaves(merged);
    // The lowest strip's top (y 1) is 4 below the facade's eave (y 5).
    expect(merged.uvs[2 * 3 + 1]).toBeCloseTo(4, 6);
    expect(merged.uvs[6 * 3 + 1]).toBeCloseTo(2, 6);
    expect(merged.uvs[10 * 3 + 1]).toBeCloseTo(0, 6);
  });

  // A plain wall can keep its GLB texcoords; the mark must not look like one.
  it('marks with a value no texture coordinate takes', () => {
    expect(WALL_EAVE_MARK).toBeLessThan(-2);
  });

  // A mansard: the wall runs up to 10 m behind the roof, whose steep slope
  // starts at its curb, 7.5 m up and a little out from the wall. The cornice
  // belongs at the curb, where the wall is seen to end.
  it('puts a mansard wall\'s eave at the roof\'s curb, not the hidden wall top', () => {
    const tall = prim({
      positions: new Float32Array([0, 0, 0, 6, 0, 0, 6, 10, 0, 0, 10, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const slope = prim({
      positions: new Float32Array([0, 7.5, 0.2, 6, 7.5, 0.2, 6, 10, -1, 0, 10, -1]),
      normals: new Float32Array([0, 0.45, 0.9, 0, 0.45, 0.9, 0, 0.45, 0.9, 0, 0.45, 0.9]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: ROOF,
    });
    const merged = mergeSceneryPrimitives([tall, slope, pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3 + 1]).toBeCloseTo(7.5, 6);
    expect(merged.uvs[2 * 3 + 1]).toBeCloseTo(-2.5, 6);
  });

  // A window hood high on the wall: its flat underside touches the wall in
  // its upper third, but it is no roof, and the eave stays at the top.
  it('takes no window hood\'s flat underside for a mansard\'s curb', () => {
    const hood = prim({
      positions: new Float32Array([1, 4, 0, 2, 4, 0, 2, 4, 0.2, 1, 4, 0.2]),
      normals: new Float32Array([0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0]),
      indices: new Uint16Array([0, 2, 1, 0, 3, 2]),
      baseColor: WALL,
    });
    const merged = mergeSceneryPrimitives([side, hood, pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3 + 1]).toBeCloseTo(5, 6);
  });

  // A porch roof against the wall halfway up is not the eave.
  it('keeps the eave at the top when a low roof leans on the wall', () => {
    const porch = prim({
      positions: new Float32Array([1, 3, 1.5, 5, 3, 1.5, 5, 3.6, 0, 1, 3.6, 0]),
      normals: new Float32Array([0, 0.9, 0.4, 0, 0.9, 0.4, 0, 0.9, 0.4, 0, 0.9, 0.4]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: ROOF,
    });
    const merged = mergeSceneryPrimitives([side, porch, pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3 + 1]).toBeCloseTo(5, 6);
  });

  // A shutter, a porch post or a door is a small board standing proud of the
  // wall: string courses and a cornice belong on the wall, not across it.
  it('leaves a small board in front of the wall (a shutter, a post) unmarked', () => {
    const shutter = prim({
      positions: new Float32Array([1, 1.4, 0.05, 1.42, 1.4, 0.05, 1.42, 2.65, 0.05, 1, 2.65, 0.05]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    // A bay's side: as narrow, but storeys tall, it is wall.
    const baySide = prim({
      positions: new Float32Array([4, 0, 0.9, 4.9, 0, 0.9, 4.9, 5, 0.9, 4, 5, 0.9]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const merged = mergeSceneryPrimitives([side, shutter, baySide, pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3]).toBe(WALL_EAVE_MARK);
    expect(merged.uvs[4 * 3]).not.toBe(WALL_EAVE_MARK);
    expect(merged.uvs[8 * 3]).toBe(WALL_EAVE_MARK);
  });

  // The kit's GLBs are in millimetres: the board is told apart there too.
  it('leaves a shutter unmarked on a model in millimetres', () => {
    const mm = (q: ReturnType<typeof prim>) => prim({ ...q, positions: q.positions.map((c) => c * 1000) });
    const shutter = prim({
      positions: new Float32Array([1000, 1400, 70, 1420, 1400, 70, 1420, 2650, 70, 1000, 2650, 70]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const merged = mergeSceneryPrimitives([mm(side), shutter, mm(pane)]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3]).toBe(WALL_EAVE_MARK);
    expect(merged.uvs[4 * 3]).not.toBe(WALL_EAVE_MARK);
  });

  // A wall built as a wide ground floor and a narrower upper part in the
  // same plane: the plane's ends are the ground floor's, but its eave is
  // the upper part's top.
  it('takes a facade\'s eave from its highest piece, not from whatever stands at its ends', () => {
    const ground = prim({
      positions: new Float32Array([0, 0, 0, 8, 0, 0, 8, 3, 0, 0, 3, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const upper = prim({
      positions: new Float32Array([1, 3, 0, 7, 3, 0, 7, 9, 0, 1, 9, 0]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const merged = mergeSceneryPrimitives([ground, upper, pane]);
    markWallEaves(merged);
    // The ground floor's top (y 3) is 6 below the eave (y 9).
    expect(merged.uvs[2 * 3 + 1]).toBeCloseTo(6, 6);
    expect(merged.uvs[6 * 3 + 1]).toBeCloseTo(0, 6);
  });

  // A string course, a sign band or a canopy's fascia: wide, but a hand's
  // height. It is no wall, so it takes no eave of its own (its top is not the
  // building's eave) and keeps its colour.
  it('leaves a low band across the facade unmarked, however wide', () => {
    const band = prim({
      positions: new Float32Array([0, 2.4, 0.05, 6, 2.4, 0.05, 6, 2.6, 0.05, 0, 2.6, 0.05]),
      normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
      indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
      baseColor: WALL,
    });
    const merged = mergeSceneryPrimitives([side, band, pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3]).toBe(WALL_EAVE_MARK);
    expect(merged.uvs[4 * 3]).not.toBe(WALL_EAVE_MARK);
  });

  // Shutters, frames and a door all stand the same few centimetres proud:
  // one plane spanning the facade, but each board is its own small piece.
  it('tells a board by its own piece, not by the plane it shares with others across the facade', () => {
    const board = (x: number) =>
      prim({
        positions: new Float32Array([x, 1.4, 0.07, x + 0.42, 1.4, 0.07, x + 0.42, 2.65, 0.07, x, 2.65, 0.07]),
        normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
        indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
        baseColor: WALL,
      });
    const merged = mergeSceneryPrimitives([side, board(0.2), board(5.3), pane]);
    markWallEaves(merged);
    expect(merged.uvs[0 * 3]).toBe(WALL_EAVE_MARK);
    expect(merged.uvs[4 * 3]).not.toBe(WALL_EAVE_MARK);
    expect(merged.uvs[8 * 3]).not.toBe(WALL_EAVE_MARK);
  });

  it('marks nothing on a model with no glass (a bridge, a bench)', () => {
    const merged = mergeSceneryPrimitives([side, roof]);
    markWallEaves(merged);
    expect(Array.from(merged.uvs.filter((_, i) => i % 3 !== 2)).every((x) => x === 0)).toBe(true);
  });
});

describe('markRoofEaves (roof-eaves)', () => {
  const GLASS: [number, number, number, number] = [0.014, 0.065, 0.392, 1];
  const WALL: [number, number, number, number] = [0.6, 0.5, 0.4, 1];
  const ROOF: [number, number, number, number] = [0.5, 0.2, 0.15, 1];
  const side = prim({
    positions: new Float32Array([0, 0, 0, 6, 0, 0, 6, 5, 0, 0, 5, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: WALL,
  });
  // Two slopes of a gable roof, eaves at 5 m, ridge at 7 m.
  const front = prim({
    positions: new Float32Array([0, 5, 0, 6, 5, 0, 6, 7, -2, 0, 7, -2]),
    normals: new Float32Array([0, 0.7, 0.7, 0, 0.7, 0.7, 0, 0.7, 0.7, 0, 0.7, 0.7]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: ROOF,
  });
  const back = prim({
    positions: new Float32Array([0, 7, -2, 6, 7, -2, 6, 5, -4, 0, 5, -4]),
    normals: new Float32Array([0, 0.7, -0.7, 0, 0.7, -0.7, 0, 0.7, -0.7, 0, 0.7, -0.7]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: ROOF,
  });
  // A flat deck: no slope, no eave line.
  const deck = prim({
    positions: new Float32Array([10, 4, 0, 12, 4, 0, 12, 4, -2, 10, 4, -2]),
    normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: ROOF,
  });
  const pane = prim({
    positions: new Float32Array([1, 1, 0.01, 2, 1, 0.01, 2, 2, 0.01, 1, 2, 0.01]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint16Array([0, 1, 2, 0, 2, 3]),
    baseColor: GLASS,
  });

  it('marks each roof slope with its height above its own eave line, and nothing else', () => {
    const merged = mergeSceneryPrimitives([side, front, back, deck, pane]);
    markWindowPanes(merged);
    markWallEaves(merged);
    markRoofEaves(merged);
    const uv = (v: number) => [merged.uvs[v * 3]!, merged.uvs[v * 3 + 1]!];
    // front 4-7: eave vertices 0, ridge 2; back 8-11: ridge 2, eave 0.
    expect(uv(4)).toEqual([ROOF_EAVE_MARK, 0]);
    expect(uv(6)).toEqual([ROOF_EAVE_MARK, 2]);
    expect(uv(8)).toEqual([ROOF_EAVE_MARK, 2]);
    expect(uv(10)).toEqual([ROOF_EAVE_MARK, 0]);
    // The wall keeps its wall mark, the deck and the glass are not roof slopes.
    expect(uv(0)[0]).toBe(WALL_EAVE_MARK);
    expect(uv(12)[0]).not.toBe(ROOF_EAVE_MARK);
    expect(uv(16)[0]).not.toBe(ROOF_EAVE_MARK);
  });

  it('leaves a model without glass (no building) alone', () => {
    const merged = mergeSceneryPrimitives([front, back]);
    markRoofEaves(merged);
    expect(merged.uvs[0]).toBe(0);
  });
});
