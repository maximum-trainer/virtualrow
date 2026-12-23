import { describe, expect, it, beforeEach, afterEach } from 'vitest';
import { createPostFx, postFxBytes, DEFAULT_POSTFX_CAPS, BLOOM_MIP_LEVELS } from '../postFx';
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
    const composite = () => writes.filter((w) => w.length === 12).at(-1);
    expect(composite()?.[6]).toBe(0);
    handle.setExposureBias(0.25);
    expect(composite()?.[6]).toBeCloseTo(0.25, 6);
    // `low-sun-lift` — the shadow lift rides beside the bias, 0 unless given.
    expect(composite()?.[8]).toBe(0);
    handle.setExposureBias(0.25, 0.35);
    expect(composite()?.[6]).toBeCloseTo(0.25, 6);
    expect(composite()?.[8]).toBeCloseTo(0.35, 6);
    // The other composite fields survive the update.
    expect(composite()?.[2]).toBe(32);
    handle.dispose();
  });
});

describe('TAA sharpen (taa-sharpen)', () => {
  const compositeWrites = async (sharpen?: number) => {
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
      ...(sharpen === undefined ? {} : { sharpen }),
    });
    const last = writes.filter((w) => w.length === 12).at(-1);
    handle.dispose();
    return last;
  };

  it('leaves the composite unsharpened by default (slot 7 is 0)', async () => {
    expect((await compositeWrites())?.[7]).toBe(0);
  });

  it('writes the sharpen strength into composite slot 7', async () => {
    expect((await compositeWrites(0.4))?.[7]).toBeCloseTo(0.4, 6);
  });

  it('treats a strength that is not a finite non-negative number as 0', async () => {
    expect((await compositeWrites(Number.NaN))?.[7]).toBe(0);
    expect((await compositeWrites(-1))?.[7]).toBe(0);
  });
});

describe('composite exposure key (water-body)', () => {
  it('writes the key into the composite shader', async () => {
    const { compositeWgslFor } = await import('../postFx');
    expect(compositeWgslFor(0.3)).toContain('const EXPOSURE_KEY: f32 = 0.3;');
    expect(compositeWgslFor(0.132)).toContain('const EXPOSURE_KEY: f32 = 0.132;');
    expect(compositeWgslFor(0.132)).not.toContain('const EXPOSURE_KEY: f32 = 0.30;');
  });
});

describe('composite shadow lift (low-sun-lift)', () => {
  it('weights the lift by luminance before the tone curve, with the CPU twin\'s knee', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { SHADOW_LIFT_KNEE } = await import('../postFxMath');
    const wgsl = readFileSync(join(__dirname, '..', '..', 'passes', 'composite.wgsl'), 'utf8');
    expect(wgsl).toContain('shadowLift: f32,');
    expect(wgsl).toContain(`const SHADOW_LIFT_KNEE = vec2<f32>(${SHADOW_LIFT_KNEE.from.toFixed(2)}, ${SHADOW_LIFT_KNEE.to.toFixed(2)});`);
    expect(wgsl).toContain('combined = combined * exp2(u.shadowLift * (1.0 - smoothstep(SHADOW_LIFT_KNEE.x, SHADOW_LIFT_KNEE.y, dot(combined, vec3<f32>(0.2126, 0.7152, 0.0722)))));');
  });
});


describe('composite contrast (grade-contrast)', () => {
  const compositeWrites = async (contrast?: number) => {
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
      ...(contrast === undefined ? {} : { contrast }),
    });
    const last = writes.filter((w) => w.length === 12).at(-1);
    handle.dispose();
    return last;
  };

  it('is off by default (slot 9 is 0) and writes the strength when given', async () => {
    expect((await compositeWrites())?.[9]).toBe(0);
    expect((await compositeWrites(0.15))?.[9]).toBeCloseTo(0.15, 6);
    expect((await compositeWrites(Number.NaN))?.[9]).toBe(0);
  });

  it('curves luminance about the CPU twin\'s pivot, before the LUT', async () => {
    const { readFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { GRADE_PIVOT } = await import('../postFxMath');
    const wgsl = readFileSync(join(__dirname, '..', '..', 'passes', 'composite.wgsl'), 'utf8');
    expect(wgsl).toContain('contrast: f32,');
    expect(wgsl).toContain(`const GRADE_PIVOT: f32 = ${GRADE_PIVOT};`);
    expect(wgsl.indexOf('u.contrast')).toBeLessThan(wgsl.indexOf('let graded = sampleLut('));
  });
});
