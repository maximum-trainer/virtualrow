// #917 FR1 — the sprite flora fragment shader picks one of
// FOLIAGE_VARIANT_COUNT variants per species. Instead of a per-variant
// atlas layer (the #686 D1c layout), each species now occupies one
// layer and the four variants sit as a 2×2 grid of tiles inside it.
// The pick is driven by the per-instance `tintSeed`. This test pins the
// shader-side math so a future rewrite that collapses the atlas back
// trips here before the engine starts sampling garbage.

import { describe, expect, it } from 'vitest';
import sceneryWgsl from '../scenery.wgsl?raw';
import { FOLIAGE_VARIANT_COUNT, FOLIAGE_SHAPES } from '../../../scenery/foliageTexture';

describe('scenery.wgsl variant tile pick (#917 FR1)', () => {
  it('picks the variant index from in.tintSeed * FOLIAGE_VARIANT_COUNT', () => {
    const m = sceneryWgsl.match(/u32\(floor\(in\.tintSeed \* (\d+(?:\.\d+)?)\)\)/);
    expect(m, 'scenery.wgsl: variantIdx formula not found').not.toBeNull();
    expect(Number(m![1])).toBe(FOLIAGE_VARIANT_COUNT);
  });

  it('expands the variant index to a 2×2 quadrant offset', () => {
    // quadX = f32(v & 1u); quadY = f32((v >> 1u) & 1u)
    expect(sceneryWgsl).toMatch(/quadX\s*=\s*f32\(v\s*&\s*1u\)/);
    expect(sceneryWgsl).toMatch(/quadY\s*=\s*f32\(\(v\s*>>\s*1u\)\s*&\s*1u\)/);
  });

  it('maps tile-local uv [0, 1] into the quadrant via (uv * 0.5 + quad * 0.5)', () => {
    expect(sceneryWgsl).toMatch(/vec2<f32>\(quadX,\s*quadY\)\s*\*\s*0\.5\s*\+\s*in\.uv\s*\*\s*0\.5/);
  });

  it('samples the atlas with the computed layer per species, not a per-variant layer', () => {
    // The layer formula is now `min(in.species, 7u)` — one layer per
    // species — not `species * count + variantIdx`.
    expect(sceneryWgsl).toMatch(/let\s+layer\s*=\s*i32\(min\(in\.species,\s*7u\)\)/);
    expect(sceneryWgsl).not.toMatch(/in\.species\s*\*\s*\d+u\s*\+\s*min\(variantIdx/);
    expect(sceneryWgsl).toMatch(/textureSample\(foliageAtlas, foliageSampler, tileUv, layer\)/);
  });

  it('BASE_PAL / CROWN_PAL have one entry per sprite species', () => {
    // #917 FR3 — the sprite palettes grow with the shape list.
    const base = sceneryWgsl.match(/const BASE_PAL = array<vec3<f32>,\s*(\d+)>/);
    const crown = sceneryWgsl.match(/const CROWN_PAL = array<vec3<f32>,\s*(\d+)>/);
    expect(base, 'BASE_PAL declaration').not.toBeNull();
    expect(crown, 'CROWN_PAL declaration').not.toBeNull();
    expect(Number(base![1])).toBe(FOLIAGE_SHAPES.length);
    expect(Number(crown![1])).toBe(FOLIAGE_SHAPES.length);
  });
});
