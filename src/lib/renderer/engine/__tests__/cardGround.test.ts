import { describe, expect, it } from 'vitest';
import { isCardGroundMaterial, type GlbPrimitive } from '../../../scenery/glbLoader';
import { LEAF_CODE_EVERGREEN } from '../../../scenery/vegetationPalette';
import { CARD_CORE_SHADE, LEAF_ROLE_CARD_CORE, LEAF_ROLE_CARD_GROUND, mergeSceneryPrimitives, TIER_F_ROCK_GAIN, tierFLook } from '../sceneryMeshBuffers';
import { sceneryLookFor } from '../sceneryFolder';

// `card-ground` — the reed fringe's kept sedge mat (a `ground-<n>` material)
// is ground: not lifted to crown brightness and coded a leaf (a lime strip).
const mat = (colour: [number, number, number]): GlbPrimitive => ({
  positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 0, 1]),
  normals: new Float32Array([0, 1, 0, 0, 1, 0, 0, 1, 0]),
  indices: new Uint32Array([0, 1, 2]),
  baseColor: [...colour, 1],
  cardGround: true,
});

describe('card-ground', () => {
  it('knows a card model\'s kept ground by its material name', () => {
    expect(isCardGroundMaterial('ground-0')).toBe(true);
    expect(isCardGroundMaterial('ground-12')).toBe(true);
    expect(isCardGroundMaterial('leaf:reed')).toBe(false);
    expect(isCardGroundMaterial('groundcover')).toBe(false);
    expect(isCardGroundMaterial(undefined)).toBe(false);
  });

  it('tags the mat\'s vertices, and lights them as ground only under the flag', () => {
    const sedge: [number, number, number] = [0.048, 0.147, 0.032];
    const merged = mergeSceneryPrimitives([mat(sedge)]);
    expect([...merged.leafRoles]).toEqual([LEAF_ROLE_CARD_GROUND, LEAF_ROLE_CARD_GROUND, LEAF_ROLE_CARD_GROUND]);
    const off = tierFLook(merged.colors, merged.uvs, merged.leafRoles, true);
    expect(off.uvs[2]).toBe(LEAF_CODE_EVERGREEN);
    const on = tierFLook(merged.colors, merged.uvs, merged.leafRoles, true, true);
    expect(on.uvs[2]).toBe(0);
    expect(on.colors[1]).toBeCloseTo(sedge[1] * TIER_F_ROCK_GAIN, 5);
  });

  it('picks the ground look for tier-f models under the flag only', () => {
    expect(sceneryLookFor('tier-f', false, 'f03-bank-reed-margin', false, true)).toBe('tier-f-ground');
    expect(sceneryLookFor('tier-f', false, 'f03-bank-reed-margin', false, false)).toBe('tier-f');
    expect(sceneryLookFor('tier-e', false, 'e01-london-plane', false, true)).toBe('vegetation');
  });
});

// `card-core-shade` — a card strip's solid core (`leaf:core`) stays the dark
// inside of its canopy, not lifted to the cards' brightness.
describe('card-core-shade', () => {
  const core: GlbPrimitive = {
    positions: new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]),
    normals: new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1]),
    indices: new Uint32Array([0, 1, 2]),
    baseColor: [0.019, 0.051, 0.023, 1],
    leafRole: 'leaf',
    cardCore: true,
  };

  it('tags the core, shades it under the flag only, and keeps it a leaf', () => {
    const merged = mergeSceneryPrimitives([core]);
    expect([...merged.leafRoles]).toEqual([LEAF_ROLE_CARD_CORE, LEAF_ROLE_CARD_CORE, LEAF_ROLE_CARD_CORE]);
    const off = tierFLook(merged.colors, merged.uvs, merged.leafRoles, false, false, false);
    const on = tierFLook(merged.colors, merged.uvs, merged.leafRoles, false, false, true);
    expect(on.colors[1]).toBeCloseTo(off.colors[1]! * CARD_CORE_SHADE, 6);
    expect(on.uvs[2]).toBe(off.uvs[2]);
    expect(CARD_CORE_SHADE).toBeGreaterThan(0.25);
    expect(CARD_CORE_SHADE).toBeLessThan(0.7);
  });

  it('picks the core look with the flag, beside card-ground', () => {
    expect(sceneryLookFor('tier-f', false, 'f45-treeline-strip', false, false, true)).toBe('tier-f-core');
    expect(sceneryLookFor('tier-f', false, 'f45-treeline-strip', false, true, true)).toBe('tier-f-ground-core');
    expect(sceneryLookFor('tier-f', false, 'f45-treeline-strip', false, true, false)).toBe('tier-f-ground');
  });
});
