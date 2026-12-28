// #1691 FR2 / FR4 — what the browser says about the GPU, read once before the device check.
import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { ESTIMATE_PIXEL_RATIO, GPU_PROFILE_TIMEOUT_MS, readGpuProfile, type GpuProfileHost } from '../lib/adapters/gpuProfile';
import { tierCapsFor } from '../lib/renderer/engine/tierCaps';

const host = (over: Partial<GpuProfileHost> = {}): GpuProfileHost => ({
  gpu: {
    requestAdapter: () =>
      Promise.resolve({
        info: { vendor: 'intel', architecture: 'gen-9', device: '', description: '' },
        limits: { maxTextureDimension2D: 16384 },
      }),
  },
  innerWidth: 1280,
  innerHeight: 720,
  devicePixelRatio: 1.5,
  coarsePointer: false,
  ...over,
});

describe('readGpuProfile', () => {
  it('reads the adapter family, its texture limit and the screen the scene draws to', async () => {
    const p = await Effect.runPromise(readGpuProfile(host()));
    expect(p).toEqual({
      vendor: 'intel',
      architecture: 'gen-9',
      device: '',
      description: '',
      maxTextureDimension2D: 16384,
      backingPixels: 1280 * 720 * 1.5 * 1.5,
      handheld: false,
    });
  });

  it("counts pixels at medium's pixel ratio cap (1.5), where an unknown device starts", async () => {
    const p = await Effect.runPromise(readGpuProfile(host({ devicePixelRatio: 3 })));
    expect(p?.backingPixels).toBe(1280 * 720 * 1.5 * 1.5);
  });

  it('a touch-first device is handheld', async () => {
    const p = await Effect.runPromise(readGpuProfile(host({ coarsePointer: true })));
    expect(p?.handheld).toBe(true);
  });

  it('no WebGPU, no adapter, or a failed request: null, never an error', async () => {
    expect(await Effect.runPromise(readGpuProfile(host({ gpu: undefined })))).toBeNull();
    expect(await Effect.runPromise(readGpuProfile(host({ gpu: { requestAdapter: () => Promise.resolve(null) } })))).toBeNull();
    expect(await Effect.runPromise(readGpuProfile(host({ gpu: { requestAdapter: () => Promise.reject(new Error('x')) } })))).toBeNull();
  });

  it('an adapter without info (older browsers) reads as empty strings', async () => {
    const p = await Effect.runPromise(
      readGpuProfile(host({ gpu: { requestAdapter: () => Promise.resolve({ limits: { maxTextureDimension2D: 8192 } }) } })),
    );
    expect(p?.vendor).toBe('');
    expect(p?.architecture).toBe('');
  });

  it(`gives up after ${GPU_PROFILE_TIMEOUT_MS} ms so the loading screen never waits on it`, async () => {
    const never = host({ gpu: { requestAdapter: () => new Promise(() => undefined) } });
    const p = await Effect.runPromise(readGpuProfile(never, 20));
    expect(p).toBeNull();
  });

  it("the estimate's pixel ratio is medium's cap", () => {
    expect(ESTIMATE_PIXEL_RATIO).toBe(tierCapsFor('medium').maxPixelRatio);
  });
});
