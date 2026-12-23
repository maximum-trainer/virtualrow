import { describe, expect, it } from 'vitest';
import {
  markWindowPanes,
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
    const id = (v: number) => merged.uvs[v * 3]!;
    expect(new Set([id(0), id(1), id(2), id(3)]).size).toBe(1);
    expect(new Set([id(4), id(5), id(6), id(7)]).size).toBe(1);
    expect(id(0)).not.toBe(id(4));
    for (let v = 0; v < 8; v += 1) {
      expect(id(v)).toBeGreaterThan(0);
      expect(id(v)).toBeLessThan(1);
      expect(merged.uvs[v * 3 + 2]).toBe(0);
    }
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
    expect(a.uvs[0]).toBe(b.uvs[12]);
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
