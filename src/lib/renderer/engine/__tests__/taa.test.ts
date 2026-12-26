import { describe, it, expect } from 'vitest';
import fc from 'fast-check';

import { makeMockDevice } from '../../__tests__/_mockWebGPU';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { TAA_JITTER_PHASES, TAA_RESET_JUMP_M, createTaa, haltonJitter, jitterProjection, reprojectionMatrix } from '../taa';
import type { PostFxHandle } from '../postFx';

/**
 * `taa` — temporal anti-aliasing (docs/graphics-roadmap.md, phase 1). The
 * projection is nudged by a sub-pixel Halton offset each frame; a resolve
 * pass blends the frame into a history reprojected through the depth (the
 * camera's motion), clamped to the frame's own 3×3 neighbourhood so a
 * moved object cannot leave a ghost, then copies the result back into the
 * scene target for post-FX.
 */
const clip = (m: Float32Array, p: [number, number, number]): [number, number, number, number] => {
  const [x, y, z] = p;
  return [0, 1, 2, 3].map((r) => m[r]! * x + m[4 + r]! * y + m[8 + r]! * z + m[12 + r]!) as [number, number, number, number];
};
const camera = (eye: [number, number, number], look: [number, number, number]) => {
  const view = mat4LookAt(mat4(), vec3(...eye), vec3(...look), vec3(0, 1, 0));
  const proj = mat4Perspective(mat4(), 0.9, 16 / 9, 0.1, 4000);
  return { view, proj, viewProj: mat4Multiply(mat4(), proj, view) };
};

describe('taa jitter', () => {
  it('stays inside the pixel and averages to its centre over a cycle', () => {
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < TAA_JITTER_PHASES; i++) {
      const [x, y] = haltonJitter(i);
      expect(Math.abs(x)).toBeLessThan(0.5);
      expect(Math.abs(y)).toBeLessThan(0.5);
      sx += x;
      sy += y;
    }
    expect(Math.abs(sx / TAA_JITTER_PHASES)).toBeLessThan(0.07);
    expect(Math.abs(sy / TAA_JITTER_PHASES)).toBeLessThan(0.07);
    expect(haltonJitter(TAA_JITTER_PHASES)).toEqual(haltonJitter(0));
  });

  it('moves every projected point by exactly the jitter, in pixels (property)', () => {
    const { proj, view } = camera([0, 2, 0], [0, 1, -10]);
    fc.assert(
      fc.property(fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -0.5, max: 0.5, noNaN: true }), fc.double({ min: -30, max: 30, noNaN: true }), fc.double({ min: -60, max: -2, noNaN: true }), (jx, jy, px, pz) => {
        const width = 1280;
        const height = 720;
        const jittered = jitterProjection(new Float32Array(proj), jx, jy, width, height);
        const a = clip(mat4Multiply(mat4(), proj, view), [px, 1, pz]);
        const b = clip(mat4Multiply(mat4(), jittered, view), [px, 1, pz]);
        expect(((b[0] / b[3] - a[0] / a[3]) * width) / 2).toBeCloseTo(jx, 3);
        expect(((b[1] / b[3] - a[1] / a[3]) * height) / 2).toBeCloseTo(jy, 3);
      }),
      { numRuns: 50 },
    );
  });
});

describe('taa reprojection', () => {
  it('carries a world point from this frame to where it was last frame', () => {
    const prev = camera([0, 2, 0], [0, 1, -10]);
    const curr = camera([0.4, 2, -1.2], [0.5, 1, -11]);
    const r = reprojectionMatrix(mat4(), prev.viewProj, curr.viewProj)!;
    const world: [number, number, number] = [3, 0.5, -20];
    const c = clip(curr.viewProj, world);
    const ndc: [number, number, number] = [c[0] / c[3], c[1] / c[3], c[2] / c[3]];
    const back = clip(r, ndc);
    const expected = clip(prev.viewProj, world);
    expect(back[0] / back[3]).toBeCloseTo(expected[0] / expected[3], 4);
    expect(back[1] / back[3]).toBeCloseTo(expected[1] / expected[3], 4);
  });
});

describe('taa pass', () => {
  const post = (): PostFxHandle & { calls: string[] } => {
    const calls: string[] = [];
    return {
      calls,
      pass: { name: 'postFx', encode: () => calls.push('post'), dispose: () => calls.push('post-dispose') },
      setInputs: () => calls.push('post-inputs'),
      setSceneSource: (v: GPUTextureView | null, slot: number) => calls.push(v ? `post-scene-${slot}` : 'post-scene-inputs'),
      setExposureBias: () => undefined,
      dispose: () => calls.push('post-dispose'),
      stats: { encoded: 0, mipsEncoded: 0 },
    };
  };
  const frameOf = (eye: [number, number, number]) => {
    const c = camera(eye, [eye[0], 1, eye[2] - 10]);
    return { ...c, camPos: vec3(...eye) };
  };

  it('resolves into a history, hands it to post-FX as the scene with no copy, then runs post-FX', async () => {
    const device = makeMockDevice();
    const inner = post();
    const handle = await createTaa(device, 'rgba16float', inner);
    handle.setInputs({ sceneView: {} as GPUTextureView, sceneTexture: {} as GPUTexture, depthView: {} as GPUTextureView, width: 64, height: 32 });
    expect(inner.calls).toContain('post-inputs');
    expect(device.__log.createdTextures.filter((t) => t.label.startsWith('taa-history'))).toHaveLength(2);
    handle.prepareFrame(frameOf([0, 2, 0]), 64, 32);
    handle.pass.encode({ encoder: device.createCommandEncoder() } as never);
    expect(device.__log.textureCopies).toBe(0);
    expect(inner.calls.slice(-2)).toEqual(['post-scene-0', 'post']);
    // The next frame reads the other history.
    handle.prepareFrame(frameOf([0, 2, -0.1]), 64, 32);
    handle.pass.encode({ encoder: device.createCommandEncoder() } as never);
    expect(inner.calls.slice(-2)).toEqual(['post-scene-1', 'post']);
    expect(device.__log.createdPipelines).toContain('taa');
  });

  it('jitters the frame projection, and starts over on the first frame and after a jump', async () => {
    const handle = await createTaa(makeMockDevice(), 'rgba16float', post());
    handle.setInputs({ sceneView: {} as GPUTextureView, sceneTexture: {} as GPUTexture, depthView: {} as GPUTextureView, width: 64, height: 32 });
    const a = frameOf([0, 2, 0]);
    const clean = new Float32Array(a.proj);
    expect(handle.prepareFrame(a, 64, 32).reset).toBe(true);
    expect(Array.from(a.proj)).not.toEqual(Array.from(clean));
    expect(handle.prepareFrame(frameOf([0, 2, -0.2]), 64, 32).reset).toBe(false);
    expect(handle.prepareFrame(frameOf([0, 2, -0.2 - TAA_RESET_JUMP_M - 1]), 64, 32).reset).toBe(true);
  });
});

describe('taa targets (renderTargets)', () => {
  it('lets the resolve copy into the scene target: every scene-hdr texture takes COPY_DST', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'renderTargets.ts'), 'utf8');
    const scenes = src.split("label: 'scene-hdr',").slice(1).map((rest) => rest.slice(0, rest.indexOf('});')));
    expect(scenes).toHaveLength(2);
    for (const s of scenes) expect(s).toContain('GPUTextureUsage.COPY_DST');
  });
});

describe('taa resolve (taa.wgsl)', () => {
  it('drops the history where last frame showed another surface: an oar over water', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'passes', 'taa.wgsl'), 'utf8');
    // The history carries each frame's depth in alpha…
    expect(wgsl.match(/return vec4<f32>\([^;]*, depthHere\);/g)?.length).toBe(4);
    // …and a mismatch against the reprojected depth keeps this frame only.
    expect(wgsl).toContain('let depthHere = 1.0 - textureLoad(depthTex, px, 0);');
    // Only when this surface is nearer than anything one pixel around its
    // spot last frame: a jittering silhouette keeps its history.
    expect(wgsl).toContain('histNearest = max(histNearest, textureLoad(historyTex, q, 0).a);');
    expect(wgsl).toContain('if (expected > histNearest * (1.0 + TAA_DEPTH_TOLERANCE) + 1e-5) {');
    expect(wgsl.indexOf('var histNearest')).toBeLessThan(wgsl.indexOf('let clipped'));
  });

  it('reads a five-tap cross, not a 3×3 block, for each neighbourhood: a phone pays per texel', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const wgsl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'passes', 'taa.wgsl'), 'utf8');
    expect(wgsl).toContain('const TAA_CROSS = array<vec2<i32>, 5>(');
    expect(wgsl).not.toMatch(/for \(var dy = -1;/);
    expect(wgsl).not.toMatch(/for \(var hy = -1;/);
    expect(wgsl).toContain('let mean = m1 / 5.0;');
    // The centre is read once and reused for the statistics.
    expect(wgsl.match(/textureLoad\(sceneTex, px, 0\)/g)?.length).toBe(1);
  });
});

describe('taa replaces MSAA and FXAA', () => {
  it('turns the tier anti-aliasing off where TAA runs, and leaves it alone otherwise', async () => {
    const { antialiasWithTaa } = await import('../msaa');
    for (const mode of ['msaa', 'fxaa', 'msaa+fxaa', 'none'] as const) {
      expect(antialiasWithTaa(mode, true)).toBe('none');
      expect(antialiasWithTaa(mode, false)).toBe(mode);
    }
  });

  it('applies it to the render targets and to the post-FX FXAA alike', async () => {
    const { readFileSync } = await import('node:fs');
    const { dirname, join } = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const here = dirname(fileURLToPath(import.meta.url));
    expect(readFileSync(join(here, '..', 'renderTargets.ts'), 'utf8')).toContain('antialias: antialiasWithTaa(tierCaps.antialias, taaOn(opts.graphicsFeatures))');
    expect(readFileSync(join(here, '..', 'rideScene.ts'), 'utf8')).toContain('fxaa: postFxaaFor(antialiasWithTaa(tierCaps.antialias, taaOn(opts.graphicsFeatures))),');
  });
});
