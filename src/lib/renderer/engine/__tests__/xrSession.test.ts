import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeMockDevice, type MockDevice } from '../../__tests__/_mockWebGPU';
import {
  installXrStub,
  makeFakeFrame,
  makeFakeSession,
  makeFakeView,
  type FakeXrSession,
} from '../../__tests__/_mockWebXR';
import type { RideFrame } from '../rideFrame';
import {
  createXrPresentation,
  publishXrState,
  XR_PROJECTION_SCALE_FACTOR,
  type SceneEye,
  type XrPresentationDeps,
  type XrState,
} from '../xrSession';
import type { XrRigAnchor } from '../xrRig';

const anchor: XrRigAnchor = { x: 3, y: 0, z: -40, forwardX: 0, forwardZ: -1 };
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

const fake2dCanvas = (): HTMLCanvasElement =>
  ({
    width: 0,
    height: 0,
    getContext: (kind: string) =>
      kind === '2d'
        ? { fillRect: () => undefined, fillText: () => undefined, fillStyle: '', font: '', textAlign: '' }
        : null,
  }) as unknown as HTMLCanvasElement;

const readPublished = (): XrState | undefined =>
  (globalThis as unknown as { __ROWER3D_XR_STATE?: XrState }).__ROWER3D_XR_STATE;

interface Harness {
  device: MockDevice;
  session: FakeXrSession;
  onEnd: ReturnType<typeof vi.fn>;
  restore: () => void;
  make(deps?: Partial<XrPresentationDeps>): ReturnType<typeof createXrPresentation>;
}

const harness = (): Harness => {
  const device = makeMockDevice();
  const session = makeFakeSession();
  const onEnd = vi.fn();
  const stub = installXrStub();
  const make = (overrides: Partial<XrPresentationDeps> = {}): ReturnType<typeof createXrPresentation> =>
    createXrPresentation({
      device,
      session,
      colorFormat: 'bgra8unorm',
      onEnd,
      makeCanvas: fake2dCanvas,
      ...overrides,
    });
  return {
    device,
    session,
    onEnd,
    restore: stub.restore,
    make,
  };
};

const settle = async (): Promise<void> => {
  await vi.waitFor(() => expect(readPublished()?.state).toBe('presenting'));
};

describe('createXrPresentation', () => {
  let restore: () => void;
  beforeEach(() => {
    restore = installXrStub().restore;
  });
  afterEach(() => {
    restore();
  });

  it('answers null and publishes failed when the binding cannot be made', () => {
    const device = makeMockDevice();
    const session = makeFakeSession();
    const onEnd = vi.fn();
    const g = globalThis as unknown as Record<string, unknown>;
    const had = g['XRGPUBinding'];
    g['XRGPUBinding'] = class {
      constructor() {
        throw new Error('no binding');
      }
    };
    try {
      const made = createXrPresentation({ device, session, colorFormat: 'bgra8unorm', onEnd });
      expect(made).toBeNull();
      expect(readPublished()?.state).toBe('failed');
      expect(onEnd).not.toHaveBeenCalled();
    } finally {
      if (had === undefined) delete g['XRGPUBinding'];
      else g['XRGPUBinding'] = had;
    }
  });

  it('presents after the reference space and render state are set', async () => {
    const made = harness();
    const presentation = made.make();
    expect(presentation).not.toBeNull();
    await settle();
    const state = readPublished()!;
    expect(state.state).toBe('presenting');
    expect(state.eyeWidth).toBe(640);
    expect(state.eyeHeight).toBe(640);
    expect(state.hud).toBe('quad-layer');
    expect(made.session.renderStates[0]?.layers).toHaveLength(2);
    presentation?.dispose();
    made.restore();
  });

  it('asks the projection layer for the canvas format and the reduced scale', async () => {
    const device = makeMockDevice();
    const session = makeFakeSession();
    const stub = installXrStub();
    const inits: XRGPUProjectionLayerInit[] = [];
    const Binding = (globalThis as unknown as { XRGPUBinding: new (s: XRSession, d: GPUDevice) => XRGPUBinding })
      .XRGPUBinding;
    const original = Binding.prototype.createProjectionLayer;
    Binding.prototype.createProjectionLayer = function (init?: XRGPUProjectionLayerInit) {
      inits.push((init ?? {}) as XRGPUProjectionLayerInit);
      return original.call(this, init);
    };
    try {
      const made = createXrPresentation({
        device,
        session,
        colorFormat: 'rgba16float',
        onEnd: vi.fn(),
        makeCanvas: fake2dCanvas,
      });
      expect(made).not.toBeNull();
      await settle();
      expect(inits[0]).toMatchObject({ colorFormat: 'rgba16float', scaleFactor: XR_PROJECTION_SCALE_FACTOR });
    } finally {
      Binding.prototype.createProjectionLayer = original;
      stub.restore();
    }
  });

  it('answers null eyes before the session presents', async () => {
    const made = harness();
    const presentation = made.make()!;
    const frame = makeFakeFrame([makeFakeView('left', -0.032), makeFakeView('right', 0.032)]);
    expect(presentation.scene.eyesFor(frame, { anchor, rideFrame: null })).toBeNull();
    expect(presentation.scene.outputSize()).toBeNull();
    await settle();
    presentation.dispose();
    made.restore();
  });

  it('fills one slot per eye from the viewer pose', async () => {
    const made = harness();
    const presentation = made.make()!;
    await settle();
    const frame = makeFakeFrame([makeFakeView('left', -0.032), makeFakeView('right', 0.032)]);
    const eyes = presentation.scene.eyesFor(frame, { anchor, rideFrame: rideFrame() });
    expect(eyes).not.toBeNull();
    expect(eyes).toHaveLength(2);
    const [left, right] = eyes as ReadonlyArray<SceneEye>;
    expect(left!.width).toBe(640);
    expect(left!.height).toBe(640);
    expect(left!.output).not.toBe(right!.output);
    expect(left!.position[0]).toBeCloseTo(3 - 0.032, 6);
    expect(left!.position[1]).toBeCloseTo(1.2, 6);
    expect(left!.position[2]).toBeCloseTo(-40, 6);
    expect(readPublished()?.eyes).toBe(2);
    expect(readPublished()?.frames).toBe(1);
    // A frame without a viewer pose answers null and does not advance the count.
    expect(presentation.scene.eyesFor({ getViewerPose: () => null } as unknown as XRFrame, { anchor, rideFrame: null })).toBeNull();
    expect(readPublished()?.frames).toBe(1);
    presentation.dispose();
    made.restore();
  });

  it('clears both eyes with the loading colour once presenting', async () => {
    const made = harness();
    const presentation = made.make()!;
    const frame = makeFakeFrame([makeFakeView('left', -0.032), makeFakeView('right', 0.032)]);
    const submitsBefore = made.device.__log.submits;
    const passesBefore = made.device.__log.encoderPasses.length;
    presentation.clear(frame);
    expect(made.device.__log.submits).toBe(submitsBefore);
    await settle();
    presentation.clear(frame);
    expect(made.device.__log.submits).toBe(submitsBefore + 1);
    expect(made.device.__log.encoderPasses.length).toBe(passesBefore + 2);
    presentation.dispose();
    made.restore();
  });

  it('finishes ended when the session ends', async () => {
    const made = harness();
    const presentation = made.make()!;
    await settle();
    await made.session.end();
    expect(made.onEnd).toHaveBeenCalledTimes(1);
    expect(readPublished()?.state).toBe('ended');
    expect(presentation.scene.outputSize()).toBeNull();
    presentation.dispose();
    made.restore();
  });

  it('ends the previous presentation when a second one starts', async () => {
    const first = harness();
    const firstPresentation = first.make()!;
    await settle();
    const second = harness();
    const secondPresentation = second.make();
    expect(secondPresentation).not.toBeNull();
    expect(first.onEnd).toHaveBeenCalledTimes(1);
    await settle();
    expect(readPublished()?.state).toBe('presenting');
    firstPresentation.dispose();
    secondPresentation?.dispose();
    first.restore();
    second.restore();
  });

  it('finishes failed when the reference space is refused', async () => {
    const made = harness();
    (made.session as unknown as { requestReferenceSpace: () => Promise<XRReferenceSpace> }).requestReferenceSpace =
      async () => {
        throw new Error('NotSupportedError');
      };
    const presentation = made.make()!;
    await vi.waitFor(() => expect(readPublished()?.state).toBe('failed'));
    expect(made.onEnd).toHaveBeenCalledTimes(1);
    expect(presentation.scene.outputSize()).toBeNull();
    presentation.dispose();
    made.restore();
  });

  it('publishes its state outside production builds', () => {
    publishXrState({ frames: 7 });
    expect(readPublished()?.frames).toBe(7);
    publishXrState({ frames: 0 });
  });
});
