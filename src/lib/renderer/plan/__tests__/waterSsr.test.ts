import { describe, it, expect } from 'vitest';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import {
  SSR_FIRST_STEP_M,
  SSR_STEPS,
  SSR_THICKNESS_M,
  WATER_SSR_WGSL,
  linearDepth,
  ssrFirstStep,
  ssrMarch,
  ssrStepDistance,
  ssrTightThickness,
} from '../waterSsr';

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

  describe('tight thickness (water-reflections)', () => {
    it('grows with the step, from a quarter metre', () => {
      expect(ssrTightThickness(0.1)).toBe(0.25);
      expect(ssrTightThickness(4)).toBe(8);
      // Never thinner than the old fixed slab past a long step.
      expect(ssrTightThickness(ssrStepDistance(SSR_STEPS - 1) - ssrStepDistance(SSR_STEPS - 2))).toBeGreaterThan(SSR_THICKNESS_M);
    });

    it('does not report a thin oar the ray passes well behind (the speckle)', () => {
      const { proj, viewProj } = camera();
      // An oar 2 m ahead covers the lower screen; the ray from the water
      // 4 m ahead starts and stays metres behind it, never touching it.
      const oar = (_u: number, v: number) => (v > 0.45 ? ndcAt(proj, 2) : 1);
      const p: [number, number, number] = [0, 0, -4];
      const toP = [0, -1.5, -4];
      const l = Math.hypot(...toP);
      const r: [number, number, number] = [toP[0]! / l, -toP[1]! / l, toP[2]! / l];
      const loose = ssrMarch(p, r, viewProj, proj, oar);
      const tight = ssrMarch(p, r, viewProj, proj, oar, ssrTightThickness);
      expect(loose).not.toBeNull();
      expect(tight).toBeNull();
    });

    it('still finds the building across the water', () => {
      const { proj, viewProj } = camera();
      const wall = (_u: number, v: number) => (v < 0.55 ? ndcAt(proj, 30) : 1);
      const p: [number, number, number] = [0, 0, -12];
      const toP = [0, -1.5, -12];
      const l = Math.hypot(...toP);
      const r: [number, number, number] = [toP[0]! / l, -toP[1]! / l, toP[2]! / l];
      expect(ssrMarch(p, r, viewProj, proj, wall, ssrTightThickness)).not.toBeNull();
    });

    it('steps out in proportion to the distance of the water, from the near first step', () => {
      expect(ssrFirstStep(0)).toBe(SSR_FIRST_STEP_M);
      expect(ssrFirstStep(100)).toBeCloseTo(SSR_FIRST_STEP_M + 2, 6);
      expect(ssrStepDistance(SSR_STEPS - 1, ssrFirstStep(150))).toBeGreaterThan(5 * ssrStepDistance(SSR_STEPS - 1));
    });

    it('reaches a bridge 300 m off from water 150 m out, which the fixed steps fell short of', () => {
      const { proj, viewProj } = camera();
      const bridge = (_u: number, v: number) => (v < 0.5 ? ndcAt(proj, 300) : 1);
      const p: [number, number, number] = [0, 0, -150];
      const toP = [0, -1.5, -150];
      const l = Math.hypot(...toP);
      const r: [number, number, number] = [toP[0]! / l, -toP[1]! / l, toP[2]! / l];
      expect(ssrMarch(p, r, viewProj, proj, bridge, ssrTightThickness)).toBeNull();
      expect(ssrMarch(p, r, viewProj, proj, bridge, ssrTightThickness, ssrFirstStep(150))).not.toBeNull();
    });

    it('declares the tight shader twin beside the loose one', () => {
      expect(WATER_SSR_WGSL).toContain('fn ssrHit(p: vec3<f32>, r: vec3<f32>) -> vec4<f32>');
      expect(WATER_SSR_WGSL).toContain('fn ssrHitTight(p: vec3<f32>, r: vec3<f32>, firstStep: f32) -> vec4<f32>');
      expect(WATER_SSR_WGSL).toContain('fn ssrFirstStep(camDist: f32) -> f32');
      expect(WATER_SSR_WGSL).toContain('max(step * SSR_TIGHT_PER_STEP, SSR_TIGHT_MIN_M)');
    });
  });
});
