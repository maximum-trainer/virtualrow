import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import {
  SSR_EDGE_FADE,
  SSR_SIDE_EDGE_FADE,
  ssrEdgeWeight,
  SSR_FIRST_STEP_M,
  SSR_STEPS,
  SSR_THICKNESS_M,
  WATER_SSR_WGSL,
  calmReflect,
  linearDepth,
  ssrFade,
  ssrFirstStep,
  ssrMarch,
  ssrMarchTight,
  ssrProbe,
  SSR_PROBE_FRACTIONS,
  SSR_TIGHT_MIN_M,
  ssrStepDistance,
  ssrTightThickness,
} from '../waterSsr';
import { PANORAMA_NORMAL_SHARE } from '../horizonPanorama';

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
      const tight = ssrMarchTight(p, r, viewProj, proj, oar);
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
      expect(ssrMarchTight(p, r, viewProj, proj, wall)).not.toBeNull();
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
      expect(ssrMarchTight(p, r, viewProj, proj, bridge)).toBeNull();
      expect(ssrMarchTight(p, r, viewProj, proj, bridge, ssrFirstStep(150))).not.toBeNull();
    });

    it('declares the tight shader twin beside the loose one', () => {
      expect(WATER_SSR_WGSL).toContain('fn ssrHit(p: vec3<f32>, r: vec3<f32>) -> vec4<f32>');
      expect(WATER_SSR_WGSL).toContain('fn ssrHitTight(p: vec3<f32>, r: vec3<f32>, firstStep: f32) -> vec4<f32>');
      expect(WATER_SSR_WGSL).toContain('fn ssrFirstStep(camDist: f32) -> f32');
      expect(WATER_SSR_WGSL).toContain('max(step * SSR_TIGHT_PER_STEP, SSR_TIGHT_MIN_M)');
    });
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

describe('#1615 — the near-boat reflection moves smoothly with the waves', () => {
  type V3 = [number, number, number];
  const eye: V3 = [0, 1.5, 0];
  const p: V3 = [0, 0, -12];
  const toEye = (): V3 => {
    const d: V3 = [eye[0] - p[0], eye[1] - p[1], eye[2] - p[2]];
    const l = Math.hypot(...d);
    return [d[0] / l, d[1] / l, d[2] / l];
  };
  /** A wave normal tilted `a` radians toward the camera. */
  const tilted = (a: number): V3 => [0, Math.cos(a), Math.sin(a)];

  it('FR1/D1: calms the reflected ray by the panorama share, so the SSR and the far water agree', () => {
    const v = toEye();
    const calm = calmReflect(v, tilted(0.3));
    const full = calmReflect(v, tilted(0.3), 1);
    const flat = calmReflect(v, [0, 1, 0]);
    // The calm ray leans PANORAMA_NORMAL_SHARE of the way toward the full one, roughly.
    const swing = (a: V3) => Math.atan2(a[1], -a[2]) - Math.atan2(flat[1], -flat[2]);
    expect(swing(calm)).toBeGreaterThan(0);
    expect(Math.abs(swing(calm))).toBeLessThan(Math.abs(swing(full)) * (PANORAMA_NORMAL_SHARE + 0.15));
    expect(Math.hypot(...calm)).toBeCloseTo(1, 6);
  });

  it('AC1: a small change of normal moves the hit point continuously, with no step', () => {
    const { proj, viewProj } = camera();
    // A bank 30 m ahead fills the upper screen and rises away from the
    // water (a hillside), so different rays cross it at different steps.
    const bank = (_u: number, v: number) => (v < 0.55 ? ndcAt(proj, 30 + 150 * (0.55 - v)) : 1);
    const v = toEye();
    let last: { u: number; v: number; weight: number } | null = null;
    let hits = 0;
    for (let a = -0.25; a <= 0.25; a += 0.0005) {
      const hit = ssrMarch(p, calmReflect(v, tilted(a)), viewProj, proj, bank);
      if (hit && last) {
        expect(Math.abs(hit.v - last.v)).toBeLessThan(0.004);
        expect(Math.abs(hit.u - last.u)).toBeLessThan(0.004);
        expect(Math.abs(hit.weight - last.weight)).toBeLessThan(0.02);
      }
      if (hit) hits += 1;
      last = hit;
    }
    expect(hits).toBeGreaterThan(100);
  });

  it('FR2: a hit fades to nothing at the thickness limit and at the end of the march, not a hard cut', () => {
    const end = ssrStepDistance(SSR_STEPS - 1);
    expect(ssrFade(0.1, 5)).toBeCloseTo(1, 6);
    expect(ssrFade(SSR_THICKNESS_M * 0.999, 5)).toBeLessThan(0.01);
    expect(ssrFade(0.1, end * 0.999)).toBeLessThan(0.01);
    // Monotone in between: no plateau that then drops off.
    let prev = 2;
    for (let b = 0; b < SSR_THICKNESS_M; b += 0.25) {
      const f = ssrFade(b, 5);
      expect(f).toBeLessThanOrEqual(prev + 1e-9);
      prev = f;
    }
  });

  it('the shader twin refines the hit between steps, samples it bilinearly and fades it', () => {
    expect(WATER_SSR_WGSL).toContain('fn ssrFade(');
    expect(WATER_SSR_WGSL).toMatch(/prevBehind/);
    expect(WATER_SSR_WGSL).toContain('fn ssrColourAt(');
  });

  it('costs no depth read before the march: the water point is taken to lie just in front (laptop gpuMs, 12-21)', () => {
    expect(WATER_SSR_WGSL).not.toContain('ssrBehind(p, size)');
  });

  it('water.wgsl marches the calm ray, not the full wave reflection', async () => {
    const { readFileSync } = await import('node:fs');
    const { fileURLToPath } = await import('node:url');
    const { dirname, join } = await import('node:path');
    const here = dirname(fileURLToPath(import.meta.url));
    const wgsl = readFileSync(join(here, '..', '..', 'passes', 'water.wgsl'), 'utf8');
    expect(wgsl).toMatch(/ssrHit\(in\.worldPos,[^)]*rPano/);
  });
});

// `water-ssr-contact` — with `boat-waterline` the hull's side stands only
// 0-16 cm on the water. Seen from the side (side-bank-overcast: 12 m off,
// 2.4 m up) the reflected ray passes the hull within the tight march's
// first step (0.84 m there) and its first sample is already above the
// hull: the hull had no reflection (reports/gfx/hr4). A few short probes
// before the march find it.
describe('ssrProbe (water-ssr-contact)', () => {
  const side = () => {
    const proj = mat4Perspective(mat4(), (36 * Math.PI) / 180, 16 / 9, 0.1, 1000);
    const view = mat4LookAt(mat4(), vec3(0, 2.4, 0), vec3(0, 1.0, -12), vec3(0, 1, 0));
    const viewProj = mat4Multiply(mat4(), proj, view);
    return { proj, viewProj };
  };
  const project = (m: Float32Array, q: [number, number, number]) => {
    const y = m[1]! * q[0] + m[5]! * q[1] + m[9]! * q[2] + m[13]!;
    const z = m[2]! * q[0] + m[6]! * q[1] + m[10]! * q[2] + m[14]!;
    const w = m[3]! * q[0] + m[7]! * q[1] + m[11]! * q[2] + m[15]!;
    return { v: 0.5 - (y / w) * 0.5, depth: z / w };
  };
  // A hull 12.3 m off, its side facing the camera from the water to 16 cm
  // up, and its 0.3 m deck behind that side.
  const HULL_Z = -12.3;
  const hullScene = (viewProj: Float32Array) => {
    const top = project(viewProj, [0, 0.16, HULL_Z]);
    const bottom = project(viewProj, [0, 0, HULL_Z]);
    const mid = project(viewProj, [0, 0.08, HULL_Z]);
    const deckBack = project(viewProj, [0, 0.16, HULL_Z - 0.3]);
    const deck = project(viewProj, [0, 0.16, HULL_Z - 0.15]);
    return (_u: number, v: number) =>
      v >= top.v && v <= bottom.v ? mid.depth : v >= deckBack.v && v < top.v ? deck.depth : 1;
  };
  // The water 20 cm in front of the hull, and the ray the eye sees mirrored there.
  const water: [number, number, number] = [0, 0, -12.1];
  const mirrored = (): [number, number, number] => {
    const l = Math.hypot(2.4, 12.1);
    return [0, 2.4 / l, -12.1 / l];
  };

  it('the tight march from its first step misses a hull that low', () => {
    const { proj, viewProj } = side();
    expect(ssrMarchTight(water, mirrored(), viewProj, proj, hullScene(viewProj), ssrFirstStep(12))).toBeNull();
  });

  it('a probe finds it', () => {
    const { proj, viewProj } = side();
    const hit = ssrProbe(water, mirrored(), viewProj, proj, hullScene(viewProj), ssrFirstStep(12));
    expect(hit).not.toBeNull();
    expect(hit!.weight).toBeGreaterThan(0.9);
  });

  // The hull's mirror image covers the water out to about one first step
  // in front of it (~10 px there), not only the first few centimetres.
  it('finds it from all the water within the first step, not only the nearest', () => {
    const { proj, viewProj } = side();
    for (const out of [0.1, 0.3, 0.5, 0.65]) {
      const z = HULL_Z + out;
      const l = Math.hypot(2.4, z);
      const hit = ssrProbe([0, 0, z], [0, 2.4 / l, z / l], viewProj, proj, hullScene(viewProj), ssrFirstStep(12));
      expect(hit, `water ${out} m out`).not.toBeNull();
    }
  });

  it('finds nothing over open water with only sky behind', () => {
    const { proj, viewProj } = side();
    expect(ssrProbe(water, mirrored(), viewProj, proj, () => 1, ssrFirstStep(12))).toBeNull();
  });

  it('probes within the first step, a few samples', () => {
    expect(SSR_PROBE_FRACTIONS.length).toBeLessThanOrEqual(4);
    for (const f of SSR_PROBE_FRACTIONS) {
      expect(f).toBeGreaterThan(0);
      expect(f).toBeLessThan(1);
    }
    expect(SSR_TIGHT_MIN_M).toBe(0.25);
  });

  it('declares the shader twin', () => {
    expect(WATER_SSR_WGSL).toContain('fn ssrProbe(p: vec3<f32>, r: vec3<f32>, firstStep: f32) -> vec4<f32>');
  });
});

describe('`water-ssr-sides` — the side fade narrows; the top keeps its own', () => {
  const unit = fc.double({ min: 0, max: 1, noNaN: true });

  it('is the old four-edge fade with the flag off, exactly', () => {
    fc.assert(
      fc.property(unit, unit, (u, v) => {
        const old = Math.max(0, Math.min(1, Math.min(u, 1 - u, v, 1 - v) / SSR_EDGE_FADE));
        expect(ssrEdgeWeight(u, v, false)).toBeCloseTo(old, 12);
      }),
    );
  });

  it('never weighs a hit less with the flag on, and only the sides change', () => {
    expect(SSR_SIDE_EDGE_FADE).toBeLessThan(SSR_EDGE_FADE);
    fc.assert(
      fc.property(unit, unit, (u, v) => {
        expect(ssrEdgeWeight(u, v, true)).toBeGreaterThanOrEqual(ssrEdgeWeight(u, v, false) - 1e-12);
        // Mid-screen across: the top and bottom fade as before.
        expect(ssrEdgeWeight(0.5, v, true)).toBeCloseTo(ssrEdgeWeight(0.5, v, false), 12);
      }),
    );
    // 3 % in from the side: faded before, full now.
    expect(ssrEdgeWeight(0.03, 0.5, false)).toBeLessThan(0.5);
    expect(ssrEdgeWeight(0.03, 0.5, true)).toBe(1);
  });

  it('every hit in the shader goes through the one edge function', () => {
    expect(WATER_SSR_WGSL).toContain('fn ssrEdge(uv: vec2<f32>) -> f32');
    expect(WATER_SSR_WGSL).not.toContain('min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y))');
    expect(WATER_SSR_WGSL.match(/ssrEdge\(\w+(\.xy)?\)/g)?.length).toBe(3);
  });
});
