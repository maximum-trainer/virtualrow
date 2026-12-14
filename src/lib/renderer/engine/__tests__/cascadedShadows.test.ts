/**
 * CSM math tests (#559 FR2). Pins the practical-split formula and the
 * texel-snapped light view-projection shape so later tweaks can't quietly
 * drift the cascades.
 */

import { describe, expect, it } from 'vitest';
import {
  STATIC_CACHE_MARGIN,
  computeCascades,
  createComputedCascades,
  createStaticCascadeCache,
  practicalSplits,
  refitStaticCascadeCache,
  staticCacheHolds,
  staticCacheCovers,
} from '../cascadedShadows';
import fc from 'fast-check';
import type { Vec3 } from '../../math/vec3';

const vec = (x: number, y: number, z: number): Vec3 =>
  new Float32Array([x, y, z]) as unknown as Vec3;

describe('practicalSplits', () => {
  it('is monotonically increasing and ends at far', () => {
    const splits = practicalSplits(0.5, 500, 3, 0.5);
    expect(splits.length).toBe(3);
    expect(splits[0]).toBeLessThan(splits[1]!);
    expect(splits[1]).toBeLessThan(splits[2]!);
    expect(splits[2]).toBeCloseTo(500, 2);
  });

  it('lambda=0 gives uniform splits', () => {
    const splits = practicalSplits(1, 401, 4, 0);
    expect(splits[0]).toBeCloseTo(101);
    expect(splits[1]).toBeCloseTo(201);
    expect(splits[2]).toBeCloseTo(301);
    expect(splits[3]).toBeCloseTo(401);
  });

  it('lambda=1 gives logarithmic splits for positive near', () => {
    const splits = practicalSplits(1, 1000, 3, 1);
    expect(splits[0]).toBeCloseTo(10);
    expect(splits[1]).toBeCloseTo(100);
    expect(splits[2]).toBeCloseTo(1000);
  });
});

describe('computeCascades', () => {
  const cfg = {
    cascades: 3,
    near: 0.5,
    far: 500,
    fovY: Math.PI / 3,
    aspect: 16 / 9,
    camPos: vec(0, 2, 0),
    camForward: vec(0, 0, -1),
    camUp: vec(0, 1, 0),
    lightDirection: vec(-0.3, -1, -0.3),
    tileTexels: 1024,
  };

  it('fills requested cascades and zero-pads unused slots', () => {
    const result = computeCascades(cfg);
    expect(result.cascades.length).toBe(4);
    expect(result.splits.length).toBe(3);
    expect(result.cascades[0]!.radius).toBeGreaterThan(0);
    expect(result.cascades[2]!.radius).toBeGreaterThan(0);
    expect(result.cascades[3]!.radius).toBe(0);
  });

  // #736 — the frame loop fills one result in place; it must match a fresh one.
  it('fills a reused target with the same result, frame after frame, without new matrices', () => {
    const target = createComputedCascades();
    const first = computeCascades(cfg, target);
    expect(first).toBe(target);
    const mats = target.cascades.map((c) => c.viewProj);
    for (const config of [cfg, { ...cfg, cascades: 2, camPos: vec(5, 3, -40) }, { ...cfg, cascades: 4 }]) {
      const fresh = computeCascades(config);
      const reused = computeCascades(config, target);
      reused.cascades.forEach((c, i) => expect(c.viewProj).toBe(mats[i]));
      expect(Array.from(reused.splits)).toEqual(Array.from(fresh.splits));
      for (let i = 0; i < 4; i += 1) {
        expect(Array.from(reused.cascades[i]!.viewProj)).toEqual(Array.from(fresh.cascades[i]!.viewProj));
        expect(reused.cascades[i]!.radius).toBe(fresh.cascades[i]!.radius);
      }
    }
  });

  it('splits are monotonically increasing', () => {
    const result = computeCascades(cfg);
    for (let i = 1; i < result.splits.length; i++) {
      expect(result.splits[i]).toBeGreaterThan(result.splits[i - 1]!);
    }
  });

  it('clamps cascade count to [1, 4]', () => {
    const over = computeCascades({ ...cfg, cascades: 10 });
    expect(over.splits.length).toBe(4);
    const under = computeCascades({ ...cfg, cascades: 0 });
    expect(under.splits.length).toBe(1);
  });

  it('handles light near vertical without producing NaNs', () => {
    const result = computeCascades({
      ...cfg,
      lightDirection: vec(0, -1, 0.001),
    });
    for (const c of result.cascades) {
      for (const v of c.viewProj) {
        expect(Number.isFinite(v)).toBe(true);
      }
    }
  });

  it('texel-snapping stabilises origin under tiny camera shifts', () => {
    const a = computeCascades(cfg);
    const b = computeCascades({
      ...cfg,
      camPos: vec(0.001, 2, 0),
    });
    // Within one texel, the first cascade should be stable or nearly so.
    const dx = Math.abs(a.cascades[0]!.viewProj[12]! - b.cascades[0]!.viewProj[12]!);
    expect(dx).toBeLessThan(0.5);
  });

  // WebGPU clip space has z in [0, 1]; anything outside is clipped. A
  // GL-style [-1, 1] light projection silently drops the near half of the
  // light volume from the shadow map, and every caster in the far half then
  // shadows itself. Found when the ground plane (not a caster) came out twice
  // as bright as the bank strip (a caster) at the same height.
  it('maps the whole light volume, casters above the camera included, into WebGPU depth range [0, 1]', () => {
    const result = computeCascades(cfg);
    const project = (m: Float32Array, x: number, y: number, z: number) =>
      m[2]! * x + m[6]! * y + m[10]! * z + m[14]!;
    for (let i = 0; i < 3; i++) {
      const m = result.cascades[i]!.viewProj as unknown as Float32Array;
      const mid = i === 0 ? 5 : result.splits[i - 1]! + 1;
      // Ground, eye height, and half a cascade radius up toward the light:
      // a tall tree in a far cascade.
      for (const y of [0, 2, result.cascades[i]!.radius * 0.5]) {
        const depth = project(m, 0, y, -mid);
        expect(depth).toBeGreaterThanOrEqual(0);
        expect(depth).toBeLessThanOrEqual(1);
      }
      // The ground at the far end of the slice, on the side away from the
      // light: the GL form put this past z = 1 and clipped it.
      const farGround = project(m, 0, 0, -result.splits[i]!);
      expect(farGround).toBeGreaterThanOrEqual(0);
      expect(farGround).toBeLessThanOrEqual(1);
    }
  });

  it('puts things nearer the light at a smaller depth', () => {
    const result = computeCascades(cfg);
    const m = result.cascades[0]!.viewProj as unknown as Float32Array;
    const depth = (y: number) => m[6]! * y + m[10]! * -5 + m[14]!;
    expect(depth(10)).toBeLessThan(depth(0));
  });
});

// #727 FR2: far cascades refresh every 2nd/4th frame below extra-high.
describe('cascade refresh cadence (#727 FR2)', () => {
  it('refreshes the nearest every frame, the farthest every 4th and the ones between every 2nd', async () => {
    const { cascadeRefreshInterval } = await import('../cascadedShadows');
    expect([0, 1, 2, 3].map((i) => cascadeRefreshInterval(i, 4, true))).toEqual([1, 1, 2, 4]);
    expect([0, 1, 2].map((i) => cascadeRefreshInterval(i, 3, true))).toEqual([1, 2, 4]);
    expect([0, 1, 2].map((i) => cascadeRefreshInterval(i, 3, true))).toEqual([1, 2, 4]);
    expect([0, 1].map((i) => cascadeRefreshInterval(i, 2, true))).toEqual([1, 2]);
    expect(cascadeRefreshInterval(0, 1, true)).toBe(1);
  });

  it('keeps every cascade fresh every frame at extra-high', async () => {
    const { cascadeRefreshInterval } = await import('../cascadedShadows');
    const { shadowConfigFor } = await import('../shadowConfig');
    expect(shadowConfigFor('extra-high').farCascadeCadence).toBe(false);
    expect(['basic', 'low', 'medium', 'high'].every((t) => shadowConfigFor(t).farCascadeCadence)).toBe(true);
    expect([0, 1, 2, 3].map((i) => cascadeRefreshInterval(i, 4, false))).toEqual([1, 1, 1, 1]);
  });

  it('staggers the far cascades so no frame redraws both', async () => {
    const { cascadeDue } = await import('../cascadedShadows');
    for (let frame = 0; frame < 16; frame += 1) {
      expect(cascadeDue(0, 4, frame, true)).toBe(true);
      expect(cascadeDue(2, 4, frame, true) && cascadeDue(3, 4, frame, true)).toBe(false);
    }
    const third = Array.from({ length: 8 }, (_, f) => cascadeDue(2, 4, f, true)).filter(Boolean);
    const fourth = Array.from({ length: 8 }, (_, f) => cascadeDue(3, 4, f, true)).filter(Boolean);
    expect(third).toHaveLength(4);
    expect(fourth).toHaveLength(2);
    // Three cascades (medium, high): the 2nd and 3rd never on one frame either.
    for (let frame = 0; frame < 16; frame += 1) {
      expect(cascadeDue(1, 3, frame, true) && cascadeDue(2, 3, frame, true)).toBe(false);
    }
  });
});

describe('the static shadow cache (#1187 FR3)', () => {
  const light = vec(-0.4, -0.8, -0.3);
  const cfg = (x: number) => ({
    cascades: 3,
    near: 0.5,
    far: 400,
    fovY: Math.PI / 3,
    aspect: 16 / 9,
    camPos: vec(x, 3, 0),
    camForward: vec(1, -0.1, 0),
    camUp: vec(0, 1, 0),
    lightDirection: light,
    tileTexels: 1024,
  });

  it('holds while the camera has not moved, for every cascade', () => {
    const need = computeCascades(cfg(0));
    for (let i = 0; i < 3; i++) {
      const cascade = need.cascades[i]!;
      const cache = refitStaticCascadeCache(createStaticCascadeCache(), cascade, light, 1, 1024);
      expect(staticCacheHolds(cache, cascade, light, 1)).toBe(true);
      expect(cache.radius).toBeGreaterThanOrEqual(cascade.radius * (1 + STATIC_CACHE_MARGIN) - 1e-6);
    }
  });

  it('holds while the camera moves less than the margin, and lets go past it', () => {
    const start = computeCascades(cfg(0));
    const far = start.cascades[2]!;
    const cache = refitStaticCascadeCache(createStaticCascadeCache(), far, light, 1, 1024);
    const slack = cache.radius - far.radius;
    expect(staticCacheHolds(cache, computeCascades(cfg(slack * 0.5)).cascades[2]!, light, 1)).toBe(true);
    expect(staticCacheHolds(cache, computeCascades(cfg(slack * 1.5)).cascades[2]!, light, 1)).toBe(false);
  });

  it('lets go when the sun moves or the static casters change', () => {
    const need = computeCascades(cfg(0)).cascades[1]!;
    const cache = refitStaticCascadeCache(createStaticCascadeCache(), need, light, 1, 1024);
    expect(staticCacheHolds(cache, need, vec(-0.4, -0.7, -0.3), 1)).toBe(false);
    expect(staticCacheHolds(cache, need, light, 2)).toBe(false);
    expect(staticCacheHolds(createStaticCascadeCache(), need, light, -1)).toBe(false);
  });

  it('lets go when the slice has shrunk well inside it, so texels stay as fine as the margin allows', () => {
    // A first frame fitted on a wider view (loading canvas, another FOV)
    // must not stand in for the real one: its texels are far coarser, and a
    // boat's shadow thins out to nothing (laptop, #1253).
    const wide = computeCascades({ ...cfg(0), aspect: 4, fovY: Math.PI / 2 }).cascades[0]!;
    const cache = refitStaticCascadeCache(createStaticCascadeCache(), wide, light, 1, 1024);
    const need = computeCascades(cfg(0)).cascades[0]!;
    expect(need.radius).toBeLessThan(wide.radius);
    expect(staticCacheHolds(cache, need, light, 1)).toBe(false);
  });

  it('law: a held cache is never more than the margin twice over wider than the slice', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1, max: 3, noNaN: true }),
        fc.double({ min: Math.PI / 6, max: Math.PI / 2, noNaN: true }),
        fc.integer({ min: 0, max: 2 }),
        (aspect, fovY, i) => {
          const cache = refitStaticCascadeCache(
            createStaticCascadeCache(),
            computeCascades({ ...cfg(0), aspect, fovY }).cascades[i]!,
            light,
            1,
            1024,
          );
          const need = computeCascades(cfg(0)).cascades[i]!;
          if (!staticCacheHolds(cache, need, light, 1)) return;
          expect(cache.radius).toBeLessThanOrEqual(need.radius * (1 + 2 * STATIC_CACHE_MARGIN) + 1e-6);
        },
      ),
    );
  });

  it('law: a held cache always covers the slice it is used for', () => {
    fc.assert(
      fc.property(fc.double({ min: -50, max: 50, noNaN: true }), fc.integer({ min: 0, max: 2 }), (dx, i) => {
        const cache = refitStaticCascadeCache(createStaticCascadeCache(), computeCascades(cfg(0)).cascades[i]!, light, 1, 1024);
        const need = computeCascades(cfg(dx)).cascades[i]!;
        if (!staticCacheHolds(cache, need, light, 1)) return;
        const d = Math.hypot(need.centre[0]! - cache.centre[0]!, need.centre[1]! - cache.centre[1]!, need.centre[2]! - cache.centre[2]!);
        expect(d + need.radius).toBeLessThanOrEqual(cache.radius + 1e-6);
      }),
    );
  });
});

describe('staticCacheCovers: whether a caster box can land in a cached cascade (#1149)', () => {
  const light = vec(-0.4, -0.8, -0.3);
  const need = { centre: vec(100, 0, 0), radius: 60 };
  const cache = refitStaticCascadeCache(createStaticCascadeCache(), need, light, 1, 1024);

  it('covers a box at the cascade centre', () => {
    expect(staticCacheCovers(cache, [95, 0, -5, 105, 10, 5])).toBe(true);
  });

  it('does not cover a box half a kilometre beside the cascade', () => {
    expect(staticCacheCovers(cache, [595, 0, -5, 605, 10, 5])).toBe(false);
    expect(staticCacheCovers(cache, [95, 0, 495, 105, 10, 505])).toBe(false);
  });

  it('covers a tall caster outside the sphere whose shadow falls into it', () => {
    // Up-light of the centre: a 300 m-high box straddling the light ray
    // through the centre projects onto it, whatever its footprint.
    const up = 300;
    const cx = 100 + (light[0]! / light[1]!) * up;
    const cz = 0 + (light[2]! / light[1]!) * up;
    expect(staticCacheCovers(cache, [cx - 2, 0, cz - 2, cx + 2, up, cz + 2])).toBe(true);
  });

  it('an invalid cache covers nothing it could keep: everything counts', () => {
    expect(staticCacheCovers(createStaticCascadeCache(), [5000, 0, 5000, 5001, 1, 5001])).toBe(true);
  });
});
