import { describe, it, expect, expectTypeOf, vi } from 'vitest';
import { createFrameGrab, type GrabbedFrame } from '../frameGrab';
import type { RideSceneHandle } from '../rideSceneTypes';

// #1578 — the next frame's swap-chain texture is copied out once per request.

(globalThis as unknown as { GPUBufferUsage: object }).GPUBufferUsage ??= { COPY_DST: 8, MAP_READ: 1 };
(globalThis as unknown as { GPUMapMode: object }).GPUMapMode ??= { READ: 1 };

function fakeDevice(mapFails = false) {
  const data = new Uint8Array(256 * 2).fill(7);
  const buffer = {
    mapAsync: vi.fn(() => (mapFails ? Promise.reject(new Error('lost')) : Promise.resolve())),
    getMappedRange: vi.fn(() => data.buffer),
    unmap: vi.fn(),
    destroy: vi.fn(),
  };
  const encoder = { copyTextureToBuffer: vi.fn(), finish: vi.fn(() => 'cmd') };
  const device = {
    createBuffer: vi.fn(() => buffer),
    createCommandEncoder: vi.fn(() => encoder),
    queue: { submit: vi.fn() },
  };
  return { device: device as unknown as GPUDevice, buffer, encoder };
}

const texture = { width: 3, height: 2, format: 'bgra8unorm' } as unknown as GPUTexture;

describe('frameGrab', () => {
  it('copies nothing until asked, then the next frame once', async () => {
    const { device, buffer, encoder } = fakeDevice();
    const grab = createFrameGrab(device);
    grab.capture(texture);
    expect(encoder.copyTextureToBuffer).not.toHaveBeenCalled();
    expect(grab.settled()).toBeNull();

    const result = grab.request();
    expect(grab.pending).toBe(true);
    grab.capture(texture);
    expect(grab.pending).toBe(false);
    expect(grab.settled()).not.toBeNull();
    const frame = await result;
    expect(frame).toMatchObject({ width: 3, height: 2, bytesPerRow: 256, bgra: true });
    expect(frame?.bytes.byteLength).toBe(512);
    await new Promise((r) => setTimeout(r, 0));
    expect(grab.settled()).toBeNull();
    expect(buffer.destroy).toHaveBeenCalledOnce();
    grab.capture(texture);
    expect(encoder.copyTextureToBuffer).toHaveBeenCalledOnce();
  });

  it('resolves null when the read-back fails, and a superseded request gets null', async () => {
    const { device } = fakeDevice(true);
    const grab = createFrameGrab(device);
    const first = grab.request();
    const second = grab.request();
    expect(await first).toBeNull();
    grab.capture(texture);
    expect(await second).toBeNull();
  });
});

describe('rideSceneTypes capture contract (#1578)', () => {
  it('the scene hands out a grabbed frame and a settle hook for dispose', () => {
    expectTypeOf<RideSceneHandle['captureFrame']>().returns.toEqualTypeOf<Promise<GrabbedFrame | null>>();
    expectTypeOf<RideSceneHandle['captureSettled']>().returns.toEqualTypeOf<Promise<void> | null>();
  });
});
