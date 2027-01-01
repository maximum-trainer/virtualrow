import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createPostFx, DEFAULT_POSTFX_CAPS } from '../postFx';
import type { FrameContext } from '../frameGraph';
import { installGPUStub, makeMockAdapter, makeMockDevice, makeMockGPU } from '../../__tests__/_mockWebGPU';
import { mat4, mat4Perspective } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { CAMERA_FAR_M, CAMERA_NEAR_M, CAMERA_NEAR_PRECISE_M } from '../cameraRange';

// `depth-near` — SSAO, its bilateral blur and DOF read raw depth tuned at the
// 0.1 m near plane; post-FX follows the near plane each frame is drawn with.

beforeEach(() => installGPUStub(makeMockGPU(makeMockAdapter())));
afterEach(() => installGPUStub(undefined));

const view = () => ({}) as GPUTextureView;
const tex = () => ({ destroy: () => undefined }) as unknown as GPUTexture;

const ctxWithNear = (device: GPUDevice, near: number): FrameContext => ({
  device,
  encoder: device.createCommandEncoder(),
  swapView: view(),
  outputView: view(),
  depthView: view(),
  width: 320,
  height: 240,
  frame: {
    view: mat4(),
    proj: mat4Perspective(mat4(), 1, 320 / 240, near, CAMERA_FAR_M),
    viewProj: mat4(),
    camPos: vec3(),
    sunDir: vec3(0, 1, 0),
    fog: new Float32Array(4),
    time: 0,
  },
  colorCleared: true,
  depthCleared: true,
});

describe('post-FX follows the near plane (depth-near)', () => {
  const setup = async (aoReach = false) => {
    const device = makeMockDevice();
    const writes = new Map<string, number[][]>();
    vi.spyOn(device.queue, 'writeBuffer').mockImplementation((buffer, _o, data) => {
      const label = (buffer as GPUBuffer).label;
      writes.set(label, [...(writes.get(label) ?? []), [...(data as Float32Array)]]);
    });
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: { ...DEFAULT_POSTFX_CAPS, ssao: true, dof: true },
      aoReach,
    });
    handle.setInputs({ sceneView: view(), sceneTexture: tex(), depthView: view(), width: 320, height: 240 });
    return { device, handle, writes, last: (label: string) => writes.get(label)?.at(-1) };
  };

  it('starts with the tuning made at 0.1 m and keeps it on 0.1 m frames', async () => {
    const { device, handle, writes, last } = await setup();
    expect(last('ssao-u')?.[1]).toBe(4);
    expect(last('ssao-blur-u')?.[0]).toBeCloseTo(CAMERA_NEAR_M, 6);
    expect(last('dof-u')?.[0]).toBeCloseTo(0.995, 6);
    const before = writes.get('ssao-u')?.length;
    handle.pass.encode(ctxWithNear(device, CAMERA_NEAR_M));
    expect(writes.get('ssao-u')?.length).toBe(before);
    handle.dispose();
  });

  it('ao-reach: SSAO is told the planes it needs to measure depth in metres, and only then', async () => {
    const off = await setup();
    expect(off.last('ssao-u')?.[2]).toBe(0);
    off.handle.dispose();
    const { device, handle, last } = await setup(true);
    expect(last('ssao-u')?.[2]).toBeCloseTo(CAMERA_NEAR_M, 6);
    handle.pass.encode(ctxWithNear(device, CAMERA_NEAR_PRECISE_M));
    expect(last('ssao-u')?.[2]).toBeCloseTo(CAMERA_NEAR_PRECISE_M, 5);
    expect(last('ssao-u')?.[3]).toBe(CAMERA_FAR_M);
    handle.dispose();
  });

  it('rewrites SSAO, its blur and DOF for a 0.5 m frame, and back for the cockpit', async () => {
    const { device, handle, writes, last } = await setup();
    handle.pass.encode(ctxWithNear(device, CAMERA_NEAR_PRECISE_M));
    expect(last('ssao-u')?.[1]).toBeCloseTo(0.8, 5);
    expect(last('ssao-blur-u')?.[0]).toBeCloseTo(CAMERA_NEAR_PRECISE_M, 5);
    expect(last('dof-u')?.[0]).toBeCloseTo(0.975, 5);
    expect(last('dof-u')?.[1]).toBeCloseTo(0.02, 5);
    // A steady near plane writes nothing more.
    const count = writes.get('ssao-u')?.length;
    handle.pass.encode(ctxWithNear(device, CAMERA_NEAR_PRECISE_M));
    expect(writes.get('ssao-u')?.length).toBe(count);
    handle.pass.encode(ctxWithNear(device, CAMERA_NEAR_M));
    expect(last('ssao-u')?.[1]).toBeCloseTo(4, 5);
    expect(last('ssao-blur-u')?.[0]).toBeCloseTo(CAMERA_NEAR_M, 5);
    handle.dispose();
  });
});
