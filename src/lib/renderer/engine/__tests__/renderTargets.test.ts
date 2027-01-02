// #1141 FR1 — the canvas sizing and render targets split out of
// `rideScene.ts`: CSS vs backing size, the MSAA pair, and the rebuild when
// the governor's scale or the CSS box changes.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyGraphicsFeatureSpec, DEFAULT_GRAPHICS_FEATURES, type GraphicsFeatureFlags } from '../../../scene/graphicsFeatures';
import type { FrameContext } from '../frameGraph';
import { makeMockCanvas, makeMockDevice } from '../../__tests__/_mockWebGPU';
import { createRenderTargets } from '../renderTargets';
import type { PerformanceTier } from '../shadowConfig';
import { createTelemetry, releaseTelemetry } from '../telemetry';

const build = (tier: PerformanceTier = 'medium', graphicsFeatures?: GraphicsFeatureFlags) => {
  const device = makeMockDevice();
  const canvas = makeMockCanvas(device);
  const telemetry = createTelemetry(() => undefined);
  const targets = createRenderTargets({
    canvas, device, format: 'rgba16float', outputFormat: 'bgra8unorm', telemetry,
    opts: graphicsFeatures ? { tier, graphicsFeatures } : { tier },
  });
  return { device, canvas, telemetry, targets };
};

describe('upscale-sharp: the tier\'s pixels, upscaled to the screen\'s', () => {
  const upscale = applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'upscale-sharp').flags;
  afterEach(() => {
    vi.unstubAllGlobals();
    releaseTelemetry();
  });

  it('sizes the canvas at the screen\'s pixels and the scene at the tier\'s, and upscales between them', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const { canvas, targets, device, telemetry } = build('medium', upscale);
    expect(canvas.width).toBe(960);
    expect(targets.pixelWidth).toBe(480);
    expect(telemetry.surface.outputWidth).toBe(960);
    await targets.createResolvePass();
    const pass = targets.upscalePass;
    expect(pass?.name).toBe('upscale');
    const screen = {} as GPUTextureView;
    const view = targets.presentView(screen);
    expect(view).not.toBe(screen);
    pass?.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
    expect(device.__log.encoderPasses).toContain('upscale');
    targets.dispose();
  });

  it('changes nothing without the flag', async () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const { canvas, targets } = build('medium');
    expect(canvas.width).toBe(targets.pixelWidth);
    await targets.createResolvePass();
    expect(targets.upscalePass).toBeNull();
    const screen = {} as GPUTextureView;
    expect(targets.presentView(screen)).toBe(screen);
    targets.dispose();
  });

  it('keeps the canvas at the screen\'s size when the governor lowers the render scale', () => {
    vi.stubGlobal('devicePixelRatio', 3);
    const { canvas, targets } = build('medium', upscale);
    targets.resize(0.5, () => undefined);
    expect(canvas.width).toBe(960);
    expect(targets.pixelWidth).toBe(240);
    targets.dispose();
  });
});

describe('createRenderTargets', () => {
  it('takes the canvas’s CSS size, and sizes its backing store from it', () => {
    const { canvas, targets } = build();
    expect([targets.width, targets.height]).toEqual([320, 240]);
    expect([canvas.width, canvas.height]).toEqual([targets.pixelWidth, targets.pixelHeight]);
    targets.dispose();
    releaseTelemetry();
  });

  it('draws into a 4x MSAA pair at medium, and straight into the HDR target at basic', () => {
    const medium = build('medium');
    expect(medium.targets.multisampled).toBe(true);
    expect(medium.device.__log.createdTextures.some((t) => t.label === 'scene-hdr-msaa' && t.sampleCount === 4)).toBe(true);
    medium.targets.dispose();
    const basic = build('basic');
    expect(basic.targets.multisampled).toBe(false);
    basic.targets.dispose();
    releaseTelemetry();
  });

  it('rebuilds the targets at the governor’s scale and hands them to post-fx', async () => {
    const { targets, telemetry } = build();
    const setInputs = vi.fn();
    await targets.createResolvePass();
    targets.connect({ setInputs });
    expect(setInputs).toHaveBeenCalledTimes(1);
    const full = targets.pixelWidth;
    targets.resize(0.5, () => undefined);
    expect(targets.pixelWidth).toBe(Math.max(1, Math.round(full * 0.5)));
    expect(telemetry.surface.width).toBe(targets.pixelWidth);
    expect(setInputs).toHaveBeenCalledTimes(2);
    // Same size again: nothing is rebuilt.
    targets.resize(0.5, () => undefined);
    expect(setInputs).toHaveBeenCalledTimes(2);
    targets.dispose();
    releaseTelemetry();
  });

  it('asks the governor to re-read the cost when the CSS box changes, not on the first frame', () => {
    const { canvas, targets } = build();
    const onCssResize = vi.fn();
    targets.resize(1, onCssResize);
    expect(onCssResize).not.toHaveBeenCalled();
    (canvas as unknown as { clientWidth: number }).clientWidth = 640;
    targets.resize(1, onCssResize);
    expect(onCssResize).toHaveBeenCalledTimes(1);
    expect(targets.width).toBe(640);
    targets.dispose();
    releaseTelemetry();
  });
});

// WebXR step 6 — an immersive scene draws at the eye's pixel size and must
// leave the flat page's canvas alone.
describe('createRenderTargets fixedSize', () => {
  afterEach(() => {
    releaseTelemetry();
  });

  const buildFixed = () => {
    let fixed: { readonly width: number; readonly height: number } | null = { width: 640, height: 640 };
    const device = makeMockDevice();
    const canvas = makeMockCanvas(device);
    const telemetry = createTelemetry(() => undefined);
    const targets = createRenderTargets({
      canvas,
      device,
      format: 'rgba16float',
      outputFormat: 'bgra8unorm',
      telemetry,
      opts: { tier: 'basic' },
      fixedSize: () => fixed,
    });
    return {
      canvas,
      targets,
      toCanvasSize: () => {
        fixed = null;
      },
    };
  };

  it('sizes the targets from the fixed size and leaves the canvas alone', () => {
    const { canvas, targets } = buildFixed();
    expect([targets.width, targets.height]).toEqual([640, 640]);
    expect([targets.pixelWidth, targets.pixelHeight]).toEqual([640, 640]);
    expect([canvas.width, canvas.height]).toEqual([320, 240]);
    targets.resize(1, () => undefined);
    expect([targets.pixelWidth, targets.pixelHeight]).toEqual([640, 640]);
    expect([canvas.width, canvas.height]).toEqual([320, 240]);
    targets.dispose();
  });

  it('returns to the canvas-derived size when the fixed size ends', () => {
    const { canvas, targets, toCanvasSize } = buildFixed();
    toCanvasSize();
    targets.resize(1, () => undefined);
    expect([targets.width, targets.height]).toEqual([320, 240]);
    expect([targets.pixelWidth, targets.pixelHeight]).toEqual([320, 240]);
    expect([canvas.width, canvas.height]).toEqual([320, 240]);
    targets.dispose();
  });
});

/** The passes one resolve draws at `tier`, or null where the tier has no resolve pass. */
const resolvePassesAt = async (tier: PerformanceTier): Promise<readonly string[] | null> => {
  const { device, targets } = build(tier);
  const pass = await targets.createResolvePass();
  pass?.encode({ encoder: device.createCommandEncoder() } as unknown as FrameContext);
  targets.dispose();
  releaseTelemetry();
  return pass ? device.__log.encoderPasses : null;
};

describe('what the MSAA resolve copies', () => {
  it('high and extra-high resolve colour and the depth that SSAO and DOF read', async () => {
    for (const tier of ['high', 'extra-high'] as const) {
      expect(await resolvePassesAt(tier), tier).toEqual(['msaa-colour-resolve', 'msaa-depth-resolve']);
    }
  });

  it('medium resolves colour only: nothing there reads the depth', async () => {
    expect(await resolvePassesAt('medium')).toEqual(['msaa-colour-resolve']);
  });

  it('basic and low draw single-sample, so there is nothing to resolve', async () => {
    for (const tier of ['basic', 'low'] as const) expect(await resolvePassesAt(tier), tier).toBeNull();
  });
});
