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
    expect(wgsl).toMatch(/mix\(1\.0, sampleShadowSoft\(in\.worldPos, in\.viewZ\), GROUND_SHADOW_STRENGTH\)/);
  });
});
