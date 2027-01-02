import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// #736 VP-18: a steady-state frame creates no garbage, and the scull's
// per-primitive matrices go up in one buffer write.

const counts = vi.hoisted(() => ({ mat4: 0, vec3: 0 }));

vi.mock('../../math/mat4', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../math/mat4')>();
  return {
    ...real,
    mat4: () => {
      counts.mat4 += 1;
      return real.mat4();
    },
  };
});
vi.mock('../../math/vec3', async (importOriginal) => {
  const real = await importOriginal<typeof import('../../math/vec3')>();
  return {
    ...real,
    vec3: (x?: number, y?: number, z?: number) => {
      counts.vec3 += 1;
      return real.vec3(x, y, z);
    },
  };
});

import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { releaseTelemetry } from '../telemetry';
import { GRAPHICS_FEATURES_STORAGE_KEY } from '../../../scene/graphicsFeatures';

type Harness = {
  _frameOnce: () => void;
  _liveDevice: GPUDevice;
  dispose(): void;
};

/** Every shipped scull, the light ones of the lower tiers included. */
const BOATS = resolve(process.cwd(), 'public/assets/boat');
const sculls = new Map(
  readdirSync(BOATS).filter((f) => /^scull-.*\.glb$/.test(f)).map((f) => [f, readFileSync(resolve(BOATS, f))]),
);
const originalFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url;
    const bytes = sculls.get(url.split('/').pop() ?? '');
    return bytes ? new Response(new Uint8Array(bytes)) : new Response(null, { status: 404 });
  }) as typeof fetch;
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});
beforeEach(() => {
  installGPUStub(makeMockGPU(makeMockAdapter()));
  resetWebGPUHealth();
});
afterEach(() => {
  installGPUStub(undefined);
  releaseTelemetry();
  localStorage.clear();
});

let distance = 40;
const rowing = () => {
  distance += 0.05;
  return {
    paceSPer500: 120,
    distanceMeters: distance,
    cadence: 24,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: distance / 4,
    ghost: { kind: 'pace' as const, paceSPer500: 115 },
  };
};

const published = () => (window as unknown as Record<string, { enabled: string[] }>)['__VIRTUALROW_GFX_FEATURES']!;

const attachRowing = async (tier?: string, features?: string): Promise<Harness> => {
  // `attach` resolves the flags itself: the stored pin is how a test sets one.
  localStorage.setItem(GRAPHICS_FEATURES_STORAGE_KEY, features ?? '');
  const renderer = (await attach(makeMockCanvas(), { testMode: true, getFrame: rowing, ...(tier ? { tier } : {}) })) as unknown as Harness;
  expect(renderer).not.toBeNull();
  return renderer;
};

describe('frame loop allocations (#736)', () => {
  it('a steady-state frame builds no matrices, vectors or sets', async () => {
    const renderer = await attachRowing();
    for (let i = 0; i < 60; i += 1) renderer._frameOnce();

    const arrayFrom = vi.spyOn(Array, 'from');
    const RealSet = globalThis.Set;
    let sets = 0;
    globalThis.Set = class extends RealSet<unknown> {
      constructor(values?: Iterable<unknown> | null) {
        super(values);
        // Only the app's own: the test runner builds sets of its own meanwhile.
        if (/\/src\/lib\/(?!.*__tests__)/.test(new Error().stack?.split('\n').slice(2).join('\n') ?? '')) sets += 1;
      }
    } as SetConstructor;
    counts.mat4 = 0;
    counts.vec3 = 0;
    try {
      for (let i = 0; i < 600; i += 1) renderer._frameOnce();
    } finally {
      globalThis.Set = RealSet;
    }
    const arrays = arrayFrom.mock.calls.length;
    arrayFrom.mockRestore();

    expect({ mat4: counts.mat4, vec3: counts.vec3, sets, arrays }).toEqual({ mat4: 0, vec3: 0, sets: 0, arrays: 0 });
    renderer.dispose();
    // 660 frames plus a stack capture per Set: ~1.5 s alone, past the 5 s
    // default under the full parallel pre-push suite.
  }, 30_000);

  // The tier's graduated flags on (taa from medium): TAA reprojects every frame.
  // The scene's clock is held to 60 fps: on the wall clock a loaded machine
  // rows the boat far enough in 180 frames to bring a fleet scull into view,
  // whose instance is made once, lazily, inside the measured frames.
  it.each([
    ['medium', '-boat-lod'],
    // Boats change model with distance, and cast from a model of their own.
    ['medium', 'boat-lod'],
    ['high', 'boat-lod'],
  ])('a steady-state frame at %s builds no matrices either (%s)', async (tier, features) => {
    let clock = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => clock);
    try {
      const renderer = await attachRowing(tier, features);
      expect(published().enabled.includes('boat-lod')).toBe(features === 'boat-lod');
      const frame = () => {
        clock += 1000 / 60;
        renderer._frameOnce();
      };
      for (let i = 0; i < 60; i += 1) frame();
      counts.mat4 = 0;
      for (let i = 0; i < 120; i += 1) frame();
      expect(counts.mat4).toBe(0);
      renderer.dispose();
    } finally {
      now.mockRestore();
    }
  }, 30_000);

  it('a steady-state frame builds no bind groups (#1149: 13 a frame in post-fx at low)', async () => {
    const renderer = await attachRowing();
    for (let i = 0; i < 30; i += 1) renderer._frameOnce();
    const create = vi.spyOn(renderer._liveDevice, 'createBindGroup');
    for (let i = 0; i < 60; i += 1) renderer._frameOnce();
    const made = create.mock.calls.length;
    create.mockRestore();
    expect(made).toBe(0);
    renderer.dispose();
  }, 30_000);

  it('uploads the scull in at most two writes a frame', async () => {
    const renderer = await attachRowing();
    for (let i = 0; i < 5; i += 1) renderer._frameOnce();
    const write = vi.spyOn(renderer._liveDevice.queue, 'writeBuffer');
    renderer._frameOnce();
    const scullWrites = write.mock.calls.filter(([buffer]) =>
      /^sceneryMesh:boat-scull.*-inst$/.test((buffer as GPUBuffer).label),
    );
    write.mockRestore();

    expect(scullWrites.length).toBeGreaterThan(0);
    expect(scullWrites.length).toBeLessThanOrEqual(2);
    renderer.dispose();
  });
});
