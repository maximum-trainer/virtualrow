import { describe, it, expect } from 'vitest';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { SSR_STEPS, WATER_SSR_WGSL, linearDepth, ssrMarch, ssrStepDistance } from '../waterSsr';

const camera = () => {
  const proj = mat4Perspective(mat4(), (60 * Math.PI) / 180, 16 / 9, 0.1, 1000);
  const view = mat4LookAt(mat4(), vec3(0, 1.5, 0), vec3(0, 1.0, -20), vec3(0, 1, 0));
  const viewProj = mat4Multiply(mat4(), proj, view);
  return { proj, viewProj };
};
/** NDC depth of a point `d` metres in front of the camera. */
const ndcAt = (proj: Float32Array, d: number) => -proj[10]! + proj[14]! / d;

describe('waterSsr (#894 FR4)', () => {
  it('reads back the distance an NDC depth stands for', () => {
    const { proj } = camera();
    for (const d of [1, 12.5, 80, 400]) expect(linearDepth(proj, ndcAt(proj, d))).toBeCloseTo(d, 3);
  });

  it('steps out further each time, reaching well past the bank', () => {
    expect(ssrStepDistance(0)).toBeGreaterThan(0.5);
    expect(ssrStepDistance(1)).toBeGreaterThan(ssrStepDistance(0));
    expect(ssrStepDistance(SSR_STEPS - 1)).toBeGreaterThan(80);
  });

  it('finds the building across the water in the reflected ray (AC5: a bank reflection)', () => {
    const { proj, viewProj } = camera();
    // A wall standing 30 m ahead fills the upper screen; the water below it.
    const wall = (_u: number, v: number) => (v < 0.55 ? ndcAt(proj, 30) : 1);
    const p: [number, number, number] = [0, 0, -12];
    const toP = [p[0] - 0, p[1] - 1.5, p[2] - 0];
    const l = Math.hypot(...toP);
    const r: [number, number, number] = [toP[0]! / l, -toP[1]! / l, toP[2]! / l]; // mirrored in the water
    const hit = ssrMarch(p, r, viewProj, proj, wall);
    expect(hit).not.toBeNull();
    expect(hit!.weight).toBeGreaterThan(0);
    expect(hit!.v).toBeLessThan(0.55);
  });

  it('finds nothing when only sky is behind the water (disabling SSR changes nothing there)', () => {
    const { proj, viewProj } = camera();
    const p: [number, number, number] = [0, 0, -12];
    const l = Math.hypot(0, 1.5, 12);
    expect(ssrMarch(p, [0, 1.5 / l, -12 / l], viewProj, proj, () => 1)).toBeNull();
  });

  it('declares the shader twin', () => {
    expect(WATER_SSR_WGSL).toContain('fn ssrHit(p: vec3<f32>, r: vec3<f32>) -> vec4<f32>');
  });
});

describe('#1600 FR6 — the SSR docs say which tiers draw it', () => {
  it('names medium and up, as tierCaps.drawWaterSsr does, not "extra-high only"', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');
    for (const src of [read('../waterSsr.ts'), read('../../engine/tierCaps.ts')]) expect(src).not.toMatch(/reflections[^\n]*extra-high only|\(extra-high\)\. \*\//);
    expect(read('../waterSsr.ts')).toMatch(/medium and up/);
  });
});
