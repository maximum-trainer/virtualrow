/**
 * #1185 phase 2 — FR2 material tags, FR6 seasonal ground, FR7 soft ground
 * shadow. The CPU twins are the reference; the WGSL strings must carry the
 * same constants (test case 5, parity within 1e-4).
 */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  materialLeafRole,
  seasonalGround,
  SEASONAL_GROUND_WGSL,
  VEGETATION_WGSL,
  GROUND_SPRING,
  GROUND_AUTUMN,
  GROUND_WINTER_DESATURATE,
  GROUND_WINTER_VALUE,
  JITTER_VALUE,
  JITTER_LUMA_MIN,
  JITTER_LUMA_MAX,
  LEAF_CODE_DECIDUOUS,
} from '../lib/scenery/vegetationPalette';
import {
  vegetationLook,
  tierFLook,
  mergeSceneryPrimitives,
  LEAF_ROLE_LEAF,
  LEAF_ROLE_WOOD,
} from '../lib/renderer/engine/sceneryMeshBuffers';
import { GROUND_SHADOW_STRENGTH, SAMPLE_SHADOW_WGSL } from '../lib/renderer/engine/shaderSnippets';
import type { GlbPrimitive } from '../lib/scenery/glbLoader';

type Rgb = [number, number, number];

const lum = (c: Rgb): number => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const sat = (c: Rgb): number => Math.max(...c) - Math.min(...c);

describe('materialLeafRole (#1185 FR2)', () => {
  it('reads the leaf extra first, then the name prefix', () => {
    expect(materialLeafRole('bark:x', { leaf: true })).toBe('leaf');
    expect(materialLeafRole('leaf:x', { leaf: false })).toBe('wood');
    expect(materialLeafRole('leaf:#3A5E34', undefined)).toBe('leaf');
    expect(materialLeafRole('bark:#4E3F30', undefined)).toBe('wood');
    expect(materialLeafRole('trunk:#5A4A3A', {})).toBe('wood');
  });

  it('leaves an untagged material to the colour fallback', () => {
    expect(materialLeafRole(undefined, undefined)).toBeUndefined();
    expect(materialLeafRole('flat:#3A5E34', undefined)).toBeUndefined();
    expect(materialLeafRole('leaf-ish', { leaf: 'yes' })).toBeUndefined();
  });
});

describe('leaf tags override the colour heuristic (#1185 FR2)', () => {
  // A green-leaning bark colour that isLeafColour would call foliage.
  const colors = new Float32Array([0.06, 0.09, 0.05, 1, 0.06, 0.09, 0.05, 1]);
  const uvs = new Float32Array(6);

  it('vegetationLook honours a wood tag on a green vertex', () => {
    const untagged = vegetationLook(colors, uvs, false);
    expect(untagged.uvs[2]).toBe(LEAF_CODE_DECIDUOUS);
    const tagged = vegetationLook(colors, uvs, false, new Uint8Array([LEAF_ROLE_WOOD, LEAF_ROLE_LEAF]));
    expect(tagged.uvs[2]).toBe(0);
    expect(tagged.uvs[5]).toBe(LEAF_CODE_DECIDUOUS);
  });

  it('tierFLook honours a leaf tag on a brown vertex', () => {
    const brown = new Float32Array([0.165, 0.09, 0.05, 1]);
    expect(tierFLook(brown, new Float32Array(3)).uvs[2]).toBe(0);
    expect(tierFLook(brown, new Float32Array(3), new Uint8Array([LEAF_ROLE_LEAF])).uvs[2]).toBe(LEAF_CODE_DECIDUOUS);
  });

  it('mergeSceneryPrimitives carries each primitive role onto its vertices', () => {
    const prim = (role: 'leaf' | 'wood' | undefined): GlbPrimitive => ({
      positions: new Float32Array(9),
      normals: new Float32Array(9),
      indices: new Uint32Array([0, 1, 2]),
      baseColor: [0.1, 0.2, 0.1, 1],
      ...(role ? { leafRole: role } : {}),
    }) as GlbPrimitive;
    const merged = mergeSceneryPrimitives([prim('wood'), prim('leaf'), prim(undefined)]);
    expect(Array.from(merged.leafRoles)).toEqual([2, 2, 2, 1, 1, 1, 0, 0, 0]);
  });
});

describe('seasonalGround (#1185 FR6)', () => {
  const grass = fc.tuple(
    fc.double({ min: 0.05, max: 0.6, noNaN: true }),
    fc.double({ min: 0.1, max: 0.8, noNaN: true }),
    fc.double({ min: 0.02, max: 0.5, noNaN: true }),
  ) as fc.Arbitrary<Rgb>;

  it('leaves summer untouched', () => {
    fc.assert(fc.property(grass, (c) => {
      expect(seasonalGround(c, 1)).toEqual(c);
    }));
  });

  it('greens spring, warms autumn, and greys and darkens winter', () => {
    const c: Rgb = [0.3, 0.5, 0.2];
    const spring = seasonalGround(c, 0);
    const autumn = seasonalGround(c, 2);
    const winter = seasonalGround(c, 3);
    expect(spring[1] / spring[0]).toBeGreaterThan(c[1] / c[0]);
    expect(autumn[0] / autumn[1]).toBeGreaterThan(c[0] / c[1]);
    expect(sat(winter)).toBeLessThan(sat(c) * 0.5);
    expect(lum(winter)).toBeLessThan(lum(c));
  });
});

/** Pull `name: f32 = <num>` or `vec3<f32>(a, b, c)` literals out of WGSL. */
const wgslScalar = (src: string, name: string): number => {
  const m = new RegExp(`const ${name}: f32 = ([-0-9.e]+);`).exec(src);
  if (!m?.[1]) throw new Error(`no ${name} in WGSL`);
  return Number(m[1]);
};
const wgslVecs = (src: string): number[][] =>
  [...src.matchAll(/vec3<f32>\(([-0-9.e]+), ([-0-9.e]+), ([-0-9.e]+)\)/g)].map((m) => [Number(m[1]), Number(m[2]), Number(m[3])]);

describe('CPU/WGSL parity (#1185 test case 5)', () => {
  it('the vegetation twin carries the jitter constants', () => {
    expect(Math.abs(wgslScalar(VEGETATION_WGSL, 'JITTER_VALUE') - JITTER_VALUE)).toBeLessThan(1e-4);
    expect(Math.abs(wgslScalar(VEGETATION_WGSL, 'JITTER_LUMA_MIN') - JITTER_LUMA_MIN)).toBeLessThan(1e-4);
    expect(Math.abs(wgslScalar(VEGETATION_WGSL, 'JITTER_LUMA_MAX') - JITTER_LUMA_MAX)).toBeLessThan(1e-4);
  });

  it('the ground twin carries the seasonal tints', () => {
    const vecs = wgslVecs(SEASONAL_GROUND_WGSL);
    for (const want of [GROUND_SPRING, GROUND_AUTUMN]) {
      expect(vecs.some((v) => v.every((x, i) => Math.abs(x - want[i]!) < 1e-4))).toBe(true);
    }
    const winter = /\), ([0-9.]+)\) \* ([0-9.]+);/.exec(SEASONAL_GROUND_WGSL);
    expect(Math.abs(Number(winter?.[1]) - GROUND_WINTER_DESATURATE)).toBeLessThan(1e-4);
    expect(Math.abs(Number(winter?.[2]) - GROUND_WINTER_VALUE)).toBeLessThan(1e-4);
  });

  it('a WGSL-literal evaluation of seasonalGround matches the CPU twin', () => {
    const [spring, autumn] = wgslVecs(SEASONAL_GROUND_WGSL) as [number[], number[]];
    const winter = /\), ([0-9.]+)\) \* ([0-9.]+);/.exec(SEASONAL_GROUND_WGSL)!;
    const k = Number(winter[1]);
    const g = Number(winter[2]);
    const gpu = (c: Rgb, s: number): number[] => {
      if (s === 0) return c.map((x, i) => x * spring[i]!);
      if (s === 2) return c.map((x, i) => x * autumn[i]!);
      if (s === 3) {
        const l = lum(c);
        return c.map((x) => (x + (l - x) * k) * g);
      }
      return [...c];
    };
    fc.assert(fc.property(
      fc.tuple(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true })),
      fc.integer({ min: 0, max: 3 }),
      (c, s) => {
        const cpu = seasonalGround(c as Rgb, s);
        gpu(c as Rgb, s).forEach((x, i) => expect(Math.abs(x - cpu[i]!)).toBeLessThan(1e-4));
      },
    ));
  });
});

describe('soft ground shadow (#1185 FR7)', () => {
  it('holds the ground shadow to at most 0.65', () => {
    expect(GROUND_SHADOW_STRENGTH).toBeLessThanOrEqual(0.65);
    expect(GROUND_SHADOW_STRENGTH).toBeGreaterThan(0);
  });

  it('offers a 3x3 PCF sampler beside the single-tap one', () => {
    expect(SAMPLE_SHADOW_WGSL).toMatch(/fn sampleShadowSoft\(/);
    expect(SAMPLE_SHADOW_WGSL).toMatch(/fn sampleShadow\(/);
    expect(SAMPLE_SHADOW_WGSL).toMatch(/for \(var dy = -1; dy <= 1;/);
    expect(SAMPLE_SHADOW_WGSL).toMatch(/for \(var dx = -1; dx <= 1;/);
  });

  it('bank.wgsl seasons the grass and mixes the soft shadow at GROUND_SHADOW_STRENGTH', () => {
    const wgsl = readFileSync(resolve(__dirname, '../lib/renderer/passes/bank.wgsl'), 'utf8');
    expect(wgsl).toMatch(/seasonalGround\(col, /);
    expect(wgsl).toMatch(/mix\(1\.0, sampleShadowSoft\(shadowAt, in\.viewZ\), GROUND_SHADOW_STRENGTH\)/);
    // Read where the ground is, but for the terrain's steep walls.
    expect(wgsl).toMatch(/var shadowAt = in\.worldPos;\s*if \(TERRAIN\) \{/);
  });
});

/**
 * #1185 laptop GPU check (11 Dec, RTX 2070): spring read as summer, grass only
 * changed in winter, near crowns sat at luma ~35/255 and winter crowns drew
 * dotted. These pin each fix through the composite's ACES + sRGB encode, so
 * a tint too small to survive the tone-map fails here, not on the laptop.
 */
const aces = (x: number): number => Math.min(1, Math.max(0, (x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14)));
const srgb = (x: number): number => 255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * Math.pow(x, 1 / 2.4) - 0.055);
const screen = (c: readonly number[], shade: number): number[] => c.map((x) => srgb(aces(x * shade)));
const maxStep = (a: number[], b: number[]): number => Math.max(...a.map((x, i) => Math.abs(x - b[i]!)));

describe('#1185 GPU check fixes', () => {
  // Summer bank grass albedo that lands near the laptop's 52,110,49 under a lit shade of ~1.
  const grass: Rgb = [0.045, 0.16, 0.04];

  it('moves the tone-mapped grass by more than 10/255 in every season', () => {
    const summer = screen(seasonalGround(grass, 1), 1);
    for (const s of [0, 2, 3]) expect(maxStep(screen(seasonalGround(grass, s), 1), summer)).toBeGreaterThan(10);
  });

  it('autumn grass is yellower and spring grass greener than summer', () => {
    const [sr, sg] = seasonalGround(grass, 1);
    const [ar, ag] = seasonalGround(grass, 2);
    const [, pg, pb] = seasonalGround(grass, 0);
    expect(ar / ag).toBeGreaterThan((sr / sg) * 1.25);
    expect(pg).toBeGreaterThan(sg * 1.15);
    expect(pb / pg).toBeLessThan(grass[2] / grass[1]);
  });

  it('spring crowns are visibly lighter and yellower than summer after the tone-map', async () => {
    const { seasonalCrown, crownColour } = await import('../lib/scenery/vegetationPalette');
    for (const authored of [[0.243, 0.42, 0.196], [0.306, 0.478, 0.243], [0.212, 0.42, 0.227]] as Rgb[]) {
      const crown = crownColour(authored);
      const summer = seasonalCrown(crown, 1, 0, false);
      const spring = seasonalCrown(crown, 0, 0, false);
      expect(maxStep(screen(spring, 0.8), screen(summer, 0.8))).toBeGreaterThan(12);
      expect(lum(spring)).toBeGreaterThan(lum(summer) * 1.1);
      expect(spring[0] / spring[1]).toBeGreaterThan((summer[0] / summer[1]) * 1.1);
    }
  });

  it('a crown in full shadow on its ground-facing side stays above ~70/255', async () => {
    const { foliageShade, JITTER_LUMA_MIN, FOLIAGE_MIN_SHADE } = await import('../lib/scenery/vegetationPalette');
    fc.assert(fc.property(
      fc.double({ min: -1, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      fc.double({ min: 0, max: 1, noNaN: true }),
      (nY, hl, sunLit) => {
        const s = foliageShade(nY, hl, sunLit);
        for (const c of s) expect(c).toBeGreaterThanOrEqual(FOLIAGE_MIN_SHADE - 1e-9);
      },
    ));
    // The darkest legal crown (jitter floor) in the darkest legal light.
    const worst = srgb(aces(JITTER_LUMA_MIN * lum(foliageShade(-1, 0, 0))));
    expect(worst).toBeGreaterThan(80);
  });

  it('a winter deciduous crown is a light warm twig grey-brown, not charcoal (laptop re-check: 32 luma)', async () => {
    const { seasonalCrown, crownColour } = await import('../lib/scenery/vegetationPalette');
    for (const authored of [[0.243, 0.42, 0.196], [0.306, 0.478, 0.243]] as Rgb[]) {
      const w = seasonalCrown(crownColour(authored), 3, 0, false);
      expect(lum(w)).toBeGreaterThanOrEqual(0.2);
      // Laptop re-check 2: clumps measured blue-grey (62,67,75); twigs are warm.
      expect(w[0] / w[2]).toBeGreaterThan(1.5);
    }
  });

  it('thins winter crowns at real world coordinates (thousands of metres) and near the camera', async () => {
    // Laptop re-check: a sin() hash of large cell indices kept ~99 % of the
    // crown in f32; the integer hash keeps about WINTER_LEAF_SHARE anywhere.
    const { winterLeafKept, WINTER_CELL_M, WINTER_LEAF_SHARE, WINTER_FILL_NEAR_M } = await import('../lib/scenery/vegetationPalette');
    expect(WINTER_FILL_NEAR_M).toBeGreaterThanOrEqual(150);
    for (const origin of [[0, 0, 0], [4321.7, 12.3, -8765.4], [-25000, 40, 31000]]) {
      let kept = 0;
      const n = 3000;
      for (let t = 0; t < n; t += 1) {
        const p: Rgb = [origin[0]! + (t % 50) * WINTER_CELL_M + 0.1, origin[1]! + Math.floor(t / 50) * WINTER_CELL_M + 0.1, origin[2]! + 0.3];
        if (winterLeafKept(p, 120)) kept += 1;
      }
      expect(Math.abs(kept / n - WINTER_LEAF_SHARE)).toBeLessThan(0.06);
    }
  });

  it('thins a winter crown by world cell, not per pixel, and fills it in with distance', async () => {
    const { winterLeafKept, WINTER_CELL_M, WINTER_FILL_FAR_M, WINTER_LEAF_SHARE } = await import('../lib/scenery/vegetationPalette');
    // One answer across a cell: neighbouring pixels agree.
    fc.assert(fc.property(fc.integer({ min: -500, max: 500 }), fc.integer({ min: 0, max: 30 }), fc.integer({ min: -500, max: 500 }), fc.double({ min: 0.01, max: 0.89, noNaN: true }), (i, j, k, f) => {
      const base: Rgb = [i * WINTER_CELL_M, j * WINTER_CELL_M, k * WINTER_CELL_M];
      const a = winterLeafKept([base[0] + 0.005, base[1] + 0.005, base[2] + 0.005], 10);
      const b = winterLeafKept([base[0] + f * WINTER_CELL_M, base[1] + f * WINTER_CELL_M, base[2] + f * WINTER_CELL_M], 10);
      expect(a).toBe(b);
    }));
    // Near: about WINTER_LEAF_SHARE of cells kept. Far: all.
    let kept = 0;
    let far = 0;
    const n = 4000; // near: inside WINTER_FILL_NEAR_M
    for (let t = 0; t < n; t += 1) {
      const p: Rgb = [(t % 63) * WINTER_CELL_M + 0.1, Math.floor(t / 63) * WINTER_CELL_M + 0.1, 3.3];
      if (winterLeafKept(p, 10)) kept += 1;
      if (winterLeafKept(p, WINTER_FILL_FAR_M + 1)) far += 1;
    }
    expect(Math.abs(kept / n - WINTER_LEAF_SHARE)).toBeLessThan(0.06);
    expect(far).toBe(n);
  });

  it('the shaders use the world-cell thinning and the foliage shade', () => {
    const mesh = readFileSync(resolve(__dirname, '../lib/renderer/passes/sceneryMesh.wgsl'), 'utf8');
    const sprite = readFileSync(resolve(__dirname, '../lib/renderer/passes/scenery.wgsl'), 'utf8');
    // `winter-bare` routes both cuts through winterCrownKept, which is the world-cell test off the flag.
    expect(mesh).toMatch(/winterCrownKept\(in\.worldPos, in\.worldDist\)/);
    expect(mesh).toMatch(/if \(!WINTER_BARE\) \{ return winterLeafKept\(p, dist\); \}/);
    expect(mesh).toMatch(/foliageShade\(n\.y, halfLambert, sunVis\)/);
    expect(mesh).toMatch(/let bare = leaf && season == 3u && !evergreen;/);
    expect(mesh).toMatch(/if \(leaf && !bare\) \{/);
    for (const src of [mesh, sprite]) expect(src).not.toMatch(/0\.06711056[^\n]*WINTER_LEAF_SHARE/);
  });

  it('the WGSL twin carries the new constants', async () => {
    const m = await import('../lib/scenery/vegetationPalette');
    for (const name of ['WINTER_BROWN_MIX', 'WINTER_LEAF_SHARE', 'WINTER_CELL_M', 'WINTER_FILL_NEAR_M', 'WINTER_FILL_FAR_M', 'SPRING_MIX', 'FOLIAGE_SHADOW_STRENGTH', 'FOLIAGE_MIN_SHADE'] as const) {
      expect(Math.abs(wgslScalar(VEGETATION_WGSL, name) - (m[name] as number))).toBeLessThan(1e-4);
    }
  });
});
