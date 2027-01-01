import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { attach } from '../attach';
import { resetWebGPUHealth } from '../health';
import { installGPUStub, makeMockAdapter, makeMockCanvas, makeMockGPU } from '../../__tests__/_mockWebGPU';
import {
  installXrStub,
  makeFakeFrame,
  makeFakeView,
  type XrStub,
} from '../../__tests__/_mockWebXR';
import { releaseTelemetry } from '../telemetry';

type WithTest = {
  _frameOnce: (xrFrame?: XRFrame) => void;
  _telemetry: { contextState: { kind: string } };
  readonly _liveDevice: { __log: { submits: number } } | undefined;
  dispose(): void;
};

const readXrState = (): Record<string, unknown> | undefined =>
  (globalThis as unknown as { __ROWER3D_XR_STATE?: Record<string, unknown> }).__ROWER3D_XR_STATE;

describe('attach with an immersive session (WebXR step 8)', () => {
  let stub: XrStub | null = null;
  let getContextSpy: MockInstance | null = null;
  let canvas2d: HTMLCanvasElement | null = null;

  beforeEach(() => {
    installGPUStub(makeMockGPU(makeMockAdapter()));
    resetWebGPUHealth();
    // The HUD's 2D canvas: jsdom has no 2D context, so hand the panel a
    // recording-capable fake through the prototype.
    canvas2d = {
      width: 0,
      height: 0,
      getContext: (kind: string) =>
        kind === '2d'
          ? { fillRect: () => undefined, fillText: () => undefined, fillStyle: '', font: '', textAlign: '' }
          : null,
    } as unknown as HTMLCanvasElement;
    getContextSpy = vi
      .spyOn(document, 'createElement')
      .mockImplementation(((tag: string) =>
        tag === 'canvas' ? canvas2d : document.createElement(tag)) as typeof document.createElement);
  });

  afterEach(() => {
    getContextSpy?.mockRestore();
    stub?.restore();
    stub = null;
    installGPUStub(undefined);
    releaseTelemetry();
  });

  const settled = async (): Promise<void> => {
    await vi.waitFor(() => expect(readXrState()?.['state']).toBe('presenting'));
  };

  it('presents into the session the Start tap asked for', async () => {
    stub = installXrStub();
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true, xrSession: Promise.resolve(stub.session) })) as unknown as WithTest;
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    await settled();
    expect(readXrState()).toMatchObject({ state: 'presenting', eyeWidth: 640, eyeHeight: 640, hud: 'quad-layer' });
    expect(stub.session.renderStates[0]?.layers).toHaveLength(2);
    renderer.dispose();
  });

  it('draws three submits per immersive frame (one graph run per eye, one HUD copy)', async () => {
    stub = installXrStub();
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true, xrSession: Promise.resolve(stub.session) })) as unknown as WithTest;
    await settled();
    const submits = () => renderer._liveDevice!.__log.submits;
    const before = submits();
    renderer._frameOnce(makeFakeFrame([makeFakeView('left', -0.032), makeFakeView('right', 0.032)]));
    expect(submits()).toBe(before + 3);
    expect(readXrState()?.['frames']).toBe(1);
    // A flat frame is one submit again and does not touch the frame count.
    renderer._frameOnce();
    expect(submits()).toBe(before + 4);
    expect(readXrState()?.['frames']).toBe(1);
    renderer.dispose();
  });

  it('draws whenever the session hands it a frame, and asks for the next', async () => {
    stub = installXrStub();
    const renderer = (await attach(makeMockCanvas(), { testMode: true, xrSession: Promise.resolve(stub.session) })) as unknown as WithTest;
    await settled();
    expect(stub.session.queued).toHaveLength(1);
    stub.session.queued.shift()!(0, makeFakeFrame([makeFakeView('left', -0.032), makeFakeView('right', 0.032)]));
    expect(readXrState()).toMatchObject({ frames: 1, eyes: 2 });
    expect(stub.session.queued).toHaveLength(1);
    renderer.dispose();
    expect(stub.session.queued).toHaveLength(0);
  });

  it('returns to the canvas when the session ends from the headset', async () => {
    stub = installXrStub();
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true, xrSession: Promise.resolve(stub.session) })) as unknown as WithTest;
    await settled();
    await stub.session.end();
    await vi.waitFor(() => expect(readXrState()?.['state']).toBe('ended'));
    const submits = () => renderer._liveDevice!.__log.submits;
    const before = submits();
    renderer._frameOnce();
    expect(submits()).toBe(before + 1);
    renderer.dispose();
  });

  it('stays flat when the session request is refused', async () => {
    stub = installXrStub();
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, {
      testMode: true,
      xrSession: Promise.reject(new Error('NotAllowedError')),
    })) as unknown as WithTest;
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    await vi.waitFor(() => expect(readXrState()?.['state']).toBe('failed'));
    const submits = () => renderer._liveDevice!.__log.submits;
    const before = submits();
    renderer._frameOnce();
    expect(submits()).toBe(before + 1);
    renderer.dispose();
  });

  it('never publishes XR state without a session', async () => {
    // Earlier cases in this file published; a flat attach must not.
    delete (globalThis as unknown as { __ROWER3D_XR_STATE?: unknown }).__ROWER3D_XR_STATE;
    const canvas = makeMockCanvas();
    const renderer = (await attach(canvas, { testMode: true })) as unknown as WithTest;
    expect(renderer._telemetry.contextState.kind).toBe('ready');
    renderer._frameOnce();
    expect(readXrState()).toBeUndefined();
    renderer.dispose();
  });
});
