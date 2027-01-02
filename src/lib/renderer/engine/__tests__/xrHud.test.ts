import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMockDevice, type MockDevice } from '../../__tests__/_mockWebGPU';
import { installXrTransformStub, makeFakeSession, type FakeXrSession } from '../../__tests__/_mockWebXR';
import type { RideFrame } from '../rideFrame';
import {
  createXrHud,
  drawHudPanel,
  hudReadout,
  hudValuesFrom,
  XR_HUD_HEIGHT,
  XR_HUD_WIDTH,
  type XrHud,
  type XrHudDeps,
} from '../xrHud';
import type { XrRigAnchor } from '../xrRig';

const rideFrame = (over: Partial<RideFrame> = {}): RideFrame =>
  ({
    paceSPer500: 0,
    distanceMeters: 0,
    cadence: 0,
    isPlaying: true,
    holdBoat: false,
    finished: false,
    intensityFactor: 1,
    elapsedSeconds: 0,
    ghost: null,
    ...over,
  }) as RideFrame;

const recordingCtx = (): { ctx: CanvasRenderingContext2D; calls: { op: string; args: unknown[] }[] } => {
  const calls: { op: string; args: unknown[] }[] = [];
  const ctx = {
    fillStyle: '',
    font: '',
    textAlign: '',
    fillRect: (...args: unknown[]) => calls.push({ op: 'fillRect', args }),
    fillText: (...args: unknown[]) => calls.push({ op: 'fillText', args }),
  } as unknown as CanvasRenderingContext2D;
  return { ctx, calls };
};

const canvasWith = (ctx: CanvasRenderingContext2D | null): HTMLCanvasElement =>
  ({
    width: 0,
    height: 0,
    getContext: (kind: string) => (kind === '2d' ? ctx : null),
  }) as unknown as HTMLCanvasElement;

interface RecordedHud {
  hud: XrHud;
  device: MockDevice;
  session: FakeXrSession;
  quadInits: XRGPUQuadLayerInit[];
  uploads: { count: number };
}

const makeHud = (
  overrides: {
    enabledFeatures?: string[];
    makeCanvas?: XrHudDeps['makeCanvas'];
  } = {},
): RecordedHud => {
  const device = makeMockDevice();
  const uploads = { count: 0 };
  (device.queue as unknown as Record<string, unknown>)['copyExternalImageToTexture'] = vi.fn(() => {
    uploads.count += 1;
  });
  const session = makeFakeSession();
  if (overrides.enabledFeatures) {
    (session as unknown as { enabledFeatures: string[] }).enabledFeatures = overrides.enabledFeatures;
  }
  const quadInits: XRGPUQuadLayerInit[] = [];
  const binding = {
    createQuadLayer(init: XRGPUQuadLayerInit): XRQuadLayer {
      quadInits.push(init);
      return { ...init, textureWidth: 1024, textureHeight: 512, destroy: vi.fn() } as unknown as XRQuadLayer;
    },
    getSubImage: vi.fn(() => ({
      colorTexture: device.createTexture({
        size: { width: 1024, height: 512 },
        format: 'rgba8unorm',
        usage: 0x10,
      }),
      depthStencilTexture: null,
      viewport: { x: 0, y: 0, width: 1024, height: 512 },
      getViewDescriptor: () => ({}),
    })),
  } as unknown as XRGPUBinding;
  const space = {} as XRReferenceSpace;
  const hud = createXrHud({
    device,
    binding,
    session,
    ...(overrides.makeCanvas ? { makeCanvas: overrides.makeCanvas } : {}),
  });
  hud.start(space);
  return { hud, device, session, quadInits, uploads };
};

const anchor: XrRigAnchor = { x: 3, y: 0, z: -40, forwardX: 0, forwardZ: -1 };

describe('hudValuesFrom', () => {
  it('answers NaN for a missing frame and maps a present one', () => {
    const missing = hudValuesFrom(null);
    expect(missing.paceSPer500).toBeNaN();
    expect(missing.cadence).toBeNaN();
    expect(missing.elapsedSeconds).toBeNaN();
    expect(missing.distanceMeters).toBeNaN();
    const present = hudValuesFrom(rideFrame({ paceSPer500: 121.4, cadence: 27, elapsedSeconds: 31, distanceMeters: 210 }));
    expect(present).toEqual({ paceSPer500: 121.4, cadence: 27, elapsedSeconds: 31, distanceMeters: 210 });
  });
});

describe('hudReadout', () => {
  it('formats split, rate, time and distance like the flat HUD', () => {
    expect(hudReadout({ paceSPer500: 125.3, cadence: 23.6, elapsedSeconds: 724, distanceMeters: 1432.4 })).toEqual({
      split: '2:05.3',
      rate: '24',
      time: '12:04',
      distance: '1432 m',
    });
  });

  it('answers dashes for missing values', () => {
    expect(hudReadout({ paceSPer500: NaN, cadence: NaN, elapsedSeconds: NaN, distanceMeters: NaN })).toEqual({
      split: '–:––.–',
      rate: '–',
      time: '–:––',
      distance: '– m',
    });
  });
});

describe('drawHudPanel', () => {
  it('paints an opaque card with four centred tiles', () => {
    const { ctx, calls } = recordingCtx();
    drawHudPanel(ctx, { split: '2:05.3', rate: '24', time: '12:04', distance: '1432 m' });
    const rects = calls.filter((c) => c.op === 'fillRect');
    expect(rects).toHaveLength(1);
    expect(rects[0]!.args).toEqual([0, 0, XR_HUD_WIDTH, XR_HUD_HEIGHT]);
    const texts = calls.filter((c) => c.op === 'fillText');
    expect(texts.map((c) => c.args[0])).toEqual(['Split', 'Rate', 'Time', 'Distance', '2:05.3', '24', '12:04', '1432 m']);
    expect(ctx.textAlign).toBe('center');
  });
});

describe('createXrHud', () => {
  let restoreTransform: () => void;
  beforeEach(() => {
    restoreTransform = installXrTransformStub(true);
  });
  afterEach(() => {
    restoreTransform();
  });

  it('stays unavailable without the layers feature and never builds a quad', () => {
    const made = makeHud({ enabledFeatures: ['webgpu'] });
    expect(made.hud.status).toBe('unavailable');
    expect(made.quadInits).toHaveLength(0);
    expect(made.hud.layers()).toHaveLength(0);
  });

  it('builds a mono quad layer at the panel pixel size when the session has layers', () => {
    const made = makeHud({ makeCanvas: () => canvasWith(recordingCtx().ctx) });
    expect(made.hud.status).toBe('quad-layer');
    expect(made.hud.layers()).toHaveLength(1);
    expect(made.quadInits[0]).toMatchObject({
      layout: 'mono',
      viewPixelWidth: 1024,
      viewPixelHeight: 512,
      width: 0.42,
      height: 0.21,
    });
  });

  it('stays unavailable when no canvas can be made', () => {
    const made = makeHud({ makeCanvas: () => null });
    expect(made.hud.status).toBe('unavailable');
    expect(made.quadInits).toHaveLength(0);
  });

  it('uploads the panel once for unchanged values and copies per update', () => {
    const made = makeHud({ makeCanvas: () => canvasWith(recordingCtx().ctx) });
    const values = hudValuesFrom(rideFrame({ paceSPer500: 125.3, cadence: 23.6, elapsedSeconds: 724, distanceMeters: 1432.4 }));
    const frame = { getViewerPose: () => null } as unknown as XRFrame;
    made.hud.update(frame, values, anchor);
    made.hud.update(frame, values, anchor);
    expect(made.uploads.count).toBe(1);
    expect(made.device.__log.textureCopies).toBe(2);
    expect(made.device.__log.submits).toBe(2);
  });

  it('re-uploads when any value changes', () => {
    const made = makeHud({ makeCanvas: () => canvasWith(recordingCtx().ctx) });
    const frame = { getViewerPose: () => null } as unknown as XRFrame;
    made.hud.update(frame, hudValuesFrom(rideFrame({ elapsedSeconds: 724 })), anchor);
    made.hud.update(frame, hudValuesFrom(rideFrame({ elapsedSeconds: 725 })), anchor);
    expect(made.uploads.count).toBe(2);
  });

  it('does nothing before start built a quad', () => {
    const device = makeMockDevice();
    (device.queue as unknown as Record<string, unknown>)['copyExternalImageToTexture'] = vi.fn();
    const session = makeFakeSession();
    const hud = createXrHud({ device, binding: {} as XRGPUBinding, session, makeCanvas: () => null });
    hud.start({} as XRReferenceSpace);
    hud.update({} as XRFrame, hudValuesFrom(null), anchor);
    expect(device.__log.submits).toBe(0);
  });

  it('destroys the quad and the texture on dispose', () => {
    const made = makeHud({ makeCanvas: () => canvasWith(recordingCtx().ctx) });
    const layer = made.hud.layers()[0] as unknown as { destroy: ReturnType<typeof vi.fn> };
    made.hud.dispose();
    expect(layer.destroy).toHaveBeenCalledTimes(1);
    expect(made.hud.layers()).toHaveLength(0);
  });

  it('makes the panel texture copyable: RENDER_ATTACHMENT, COPY_SRC and COPY_DST', () => {
    // The real device refuses `copyExternalImageToTexture` without COPY_DST.
    const device = makeMockDevice();
    (device.queue as unknown as Record<string, unknown>)['copyExternalImageToTexture'] = vi.fn();
    let usage = 0;
    const original = device.createTexture.bind(device);
    (device as unknown as { createTexture: typeof device.createTexture }).createTexture = (desc) => {
      if (desc?.label === 'xr-hud') usage = desc.usage ?? 0;
      return original(desc);
    };
    const session = makeFakeSession();
    const hud = createXrHud({
      device,
      binding: {
        createQuadLayer: (init: XRGPUQuadLayerInit) => ({ ...init }) as unknown as XRQuadLayer,
      } as XRGPUBinding,
      session,
      makeCanvas: () => canvasWith(recordingCtx().ctx),
    });
    hud.start({} as XRReferenceSpace);
    // GPUTextureUsage per _mockWebGPU's shim: RENDER_ATTACHMENT 0x10, COPY_SRC 0x01, COPY_DST 0x02.
    expect(usage & 0x10).toBeTruthy();
    expect(usage & 0x01).toBeTruthy();
    expect(usage & 0x02).toBeTruthy();
  });
});
