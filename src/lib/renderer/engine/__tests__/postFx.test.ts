import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createPostFx, postFxBytes, DEFAULT_POSTFX_CAPS, BLOOM_MIP_LEVELS } from '../postFx';
import { SCENE_EXPOSURE } from '../postFxMath';
import { installGPUStub, makeMockAdapter, makeMockGPU, makeMockDevice } from '../../__tests__/_mockWebGPU';

beforeEach(() => {
  installGPUStub(makeMockGPU(makeMockAdapter()));
});

afterEach(() => {
  installGPUStub(undefined);
});

const makeViewRef = () => ({} as GPUTextureView);
const makeTextureRef = () => ({ destroy: () => undefined } as unknown as GPUTexture);

describe('createPostFx', () => {
  it('builds the bloom pipelines once per caps', async () => {
    const device = makeMockDevice();
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: { ...DEFAULT_POSTFX_CAPS, ssao: true, dof: true },
    });
    handle.setInputs({
      sceneView: makeViewRef(),
      sceneTexture: makeTextureRef(),
      depthView: makeViewRef(),
      width: 320,
      height: 240,
    });
    const pipelines = device.__log.createdPipelines;
    // bloom-down, bloom-up, composite, ssao, dof.
    expect(pipelines).toContain('bloom-down');
    expect(pipelines).toContain('bloom-up');
    expect(pipelines).toContain('composite');
    expect(pipelines).toContain('ssao');
    expect(pipelines).toContain('dof');
    handle.dispose();
  });

  it('skips SSAO + DOF pipelines when caps say off', async () => {
    const device = makeMockDevice();
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: DEFAULT_POSTFX_CAPS, // ssao: false, dof: false
    });
    handle.setInputs({
      sceneView: makeViewRef(),
      sceneTexture: makeTextureRef(),
      depthView: makeViewRef(),
      width: 320,
      height: 240,
    });
    const pipelines = device.__log.createdPipelines;
    expect(pipelines).not.toContain('ssao');
    expect(pipelines).not.toContain('dof');
    handle.dispose();
  });

  // NFR7 — "GPU memory added by post ≤ 1.3× the current scene texture
  // budget on tier high". The scene texture budget is the HDR scene colour
  // (8 bytes/px); the post additions are the bloom pyramid + LUT + SSAO +
  // DOF intermediates. For 1920×1080 those additions come to ~0.46× scene,
  // comfortably inside the 1.3× bound.
  it('post memory budget stays within NFR7 (<= 1.3x scene colour on tier high)', async () => {
    const w = 1920;
    const h = 1080;
    const sceneBytes = w * h * 8;
    const caps = { bloom: true, tone: true, vignette: true, lut: true, ssao: true, dof: false, autoExposure: true, chromaticAberration: true };
    const total = postFxBytes(w, h, caps);
    const addedOverScene = (total - sceneBytes) / sceneBytes;
    expect(addedOverScene).toBeLessThanOrEqual(1.3);
  });

  it('creates the luminance pipeline when autoExposure is on, skips it when off (#574)', async () => {
    const makeHandle = async (
      device: ReturnType<typeof makeMockDevice>,
      autoExposure: boolean,
    ): ReturnType<typeof createPostFx> => {
      const handle = await createPostFx({
        device,
        sceneFormat: 'rgba16float',
        outputFormat: 'bgra8unorm',
        caps: { ...DEFAULT_POSTFX_CAPS, autoExposure },
      });
      handle.setInputs({
        sceneView: makeViewRef(),
        sceneTexture: makeTextureRef(),
        depthView: makeViewRef(),
        width: 320,
        height: 240,
      });
      return handle;
    };
    const device1 = makeMockDevice();
    const h1 = await createPostFx({
      device: device1,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: { ...DEFAULT_POSTFX_CAPS, autoExposure: true },
    });
    h1.setInputs({
      sceneView: makeViewRef(),
      sceneTexture: makeTextureRef(),
      depthView: makeViewRef(),
      width: 320,
      height: 240,
    });
    expect(device1.__log.createdPipelines).toContain('luminance');
    h1.dispose();

    const device2 = makeMockDevice();
    const h2 = await makeHandle(device2, false);
    expect(device2.__log.createdPipelines).not.toContain('luminance');
    h2.dispose();
  });

  it('chromatic aberration is shader-only — no extra GPU-side textures (#574)', () => {
    // Turning CA on or off must not change postFxBytes; the shader costs
    // three samples per fragment but zero new intermediates.
    const w = 1280;
    const h = 720;
    const base = { bloom: true, tone: true, vignette: true, lut: true, ssao: true, dof: true, autoExposure: false };
    expect(postFxBytes(w, h, { ...base, chromaticAberration: false })).toBe(
      postFxBytes(w, h, { ...base, chromaticAberration: true }),
    );
  });

  it('still creates the composite pipeline when chromaticAberration is on (#574)', async () => {
    const device = makeMockDevice();
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: { ...DEFAULT_POSTFX_CAPS, chromaticAberration: true },
    });
    handle.setInputs({
      sceneView: makeViewRef(),
      sceneTexture: makeTextureRef(),
      depthView: makeViewRef(),
      width: 320,
      height: 240,
    });
    expect(device.__log.createdPipelines).toContain('composite');
    handle.dispose();
  });

  it('bloom pyramid is BLOOM_MIP_LEVELS mips', () => {
    expect(BLOOM_MIP_LEVELS).toBeGreaterThanOrEqual(4);
    expect(BLOOM_MIP_LEVELS).toBeLessThanOrEqual(8);
  });
});

describe('exposure bias (#730 VP-12)', () => {
  it('writes the conditions exposure bias into the composite uniform slot 6', async () => {
    const device = makeMockDevice();
    const writes: Float32Array[] = [];
    (device.queue as unknown as { writeBuffer: (b: unknown, o: number, d: Float32Array) => void }).writeBuffer = (
      _b,
      _o,
      d,
    ) => {
      writes.push(new Float32Array(d));
    };
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: DEFAULT_POSTFX_CAPS,
    });
    const composite = () => writes.filter((w) => w.length === 8).at(-1);
    expect(composite()?.[6]).toBe(0);
    handle.setExposureBias(0.25);
    expect(composite()?.[6]).toBeCloseTo(0.25, 6);
    // The other composite fields survive the update.
    expect(composite()?.[2]).toBe(32);
    handle.dispose();
  });
});

describe('scene exposure (#1040 FR3)', () => {
  const writesFrom = (device: ReturnType<typeof makeMockDevice>): Float32Array[] => {
    const writes: Float32Array[] = [];
    (device.queue as unknown as { writeBuffer: (b: unknown, o: number, d: Float32Array) => void }).writeBuffer = (
      _b,
      _o,
      d,
    ) => {
      writes.push(new Float32Array(d));
    };
    return writes;
  };
  const composite = (writes: Float32Array[]) => writes.filter((w) => w.length === 8).at(-1);

  it('defaults composite uniform slot 7 to SCENE_EXPOSURE', async () => {
    const device = makeMockDevice();
    const writes = writesFrom(device);
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: DEFAULT_POSTFX_CAPS,
    });
    expect(composite(writes)?.[7]).toBeCloseTo(SCENE_EXPOSURE, 6);
    handle.dispose();
  });

  it('setSceneExposure writes slot 7 and leaves the other fields intact', async () => {
    const device = makeMockDevice();
    const writes = writesFrom(device);
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: DEFAULT_POSTFX_CAPS,
    });
    handle.setSceneExposure(2);
    expect(composite(writes)?.[7]).toBeCloseTo(2, 6);
    expect(composite(writes)?.[2]).toBe(32); // LUT size survives
    handle.dispose();
  });

  it('clamps a non-positive or non-finite exposure to the 1.0 no-op', async () => {
    const device = makeMockDevice();
    const writes = writesFrom(device);
    const handle = await createPostFx({
      device,
      sceneFormat: 'rgba16float',
      outputFormat: 'bgra8unorm',
      caps: DEFAULT_POSTFX_CAPS,
    });
    handle.setSceneExposure(0);
    expect(composite(writes)?.[7]).toBe(1);
    handle.setSceneExposure(Number.NaN);
    expect(composite(writes)?.[7]).toBe(1);
    handle.setSceneExposure(-4);
    expect(composite(writes)?.[7]).toBe(1);
    handle.dispose();
  });
});
