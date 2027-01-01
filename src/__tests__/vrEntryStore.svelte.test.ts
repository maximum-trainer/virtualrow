import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installXrStub, type XrStub } from '../lib/renderer/__tests__/_mockWebXR';
import { resetXrCapabilityForTests } from '../lib/renderer/engine/xrCapability';
import {
  VrEntryStore,
  beginStart,
  endVrSession,
  requestVrSession,
  resetVrSessionForTests,
  takeVrSession,
} from '../lib/ui/vrEntryStore.svelte';

const readState = (): Record<string, unknown> | undefined =>
  (globalThis as unknown as { __ROWER3D_XR_STATE?: Record<string, unknown> }).__ROWER3D_XR_STATE;

describe('VrEntryStore', () => {
  let stub: XrStub | null = null;

  beforeEach(() => {
    resetVrSessionForTests();
    resetXrCapabilityForTests();
    delete (globalThis as unknown as { __ROWER3D_XR_STATE?: unknown }).__ROWER3D_XR_STATE;
  });

  afterEach(() => {
    stub?.restore();
    stub = null;
    resetXrCapabilityForTests();
  });

  // `visible` gates the VR buttons; the constructor may take the flag explicitly
  // (the default reads the page's resolved graphics features).
  it('shows the VR buttons only once a VR-ready probe ran under the flag', async () => {
    stub = installXrStub({ supported: true, binding: true });
    const store = new VrEntryStore(true);
    expect(store.visible).toBe(false);
    store.probe();
    await vi.waitFor(() => expect(store.probed).toBe(true));
    expect(store.vrReady).toBe(true);
    expect(store.visible).toBe(true);

    // No VR: probed but not ready, so the buttons stay hidden.
    stub.restore();
    stub = installXrStub({ supported: false, binding: true });
    resetXrCapabilityForTests();
    const absent = new VrEntryStore(true);
    absent.probe();
    await vi.waitFor(() => expect(absent.probed).toBe(true));
    expect(absent.vrReady).toBe(false);
    expect(absent.visible).toBe(false);

    // The flag off hides it even on a ready device.
    resetXrCapabilityForTests();
    const flaggedOff = new VrEntryStore(false);
    flaggedOff.probe();
    await vi.waitFor(() => expect(flaggedOff.probed).toBe(true));
    expect(flaggedOff.visible).toBe(false);
  });

  it('has the flag on by default, so a headset is all it takes', () => {
    expect(new VrEntryStore().flagOn).toBe(true);
  });

  it('probing without WebXR keeps the buttons hidden', async () => {
    const store = new VrEntryStore(true);
    store.probe(undefined);
    await vi.waitFor(() => expect(store.probed).toBe(true));
    expect(store.vrReady).toBe(false);
    expect(store.visible).toBe(false);
  });
});

describe('requestVrSession', () => {
  let stub: XrStub | null = null;

  beforeEach(() => {
    resetVrSessionForTests();
    resetXrCapabilityForTests();
    delete (globalThis as unknown as { __ROWER3D_XR_STATE?: unknown }).__ROWER3D_XR_STATE;
  });

  afterEach(() => {
    stub?.restore();
    stub = null;
    resetXrCapabilityForTests();
  });

  it('asks once, from inside the tap, for an immersive session with the WebGPU layers', async () => {
    stub = installXrStub();
    const first = requestVrSession((navigator as unknown as { xr?: XRSystem }).xr);
    const second = requestVrSession((navigator as unknown as { xr?: XRSystem }).xr);
    expect(second).toBe(first);
    const session = await first;
    expect(session).not.toBeNull();
    expect(stub.requestSession).toHaveBeenCalledOnce();
    expect(stub.requestSession).toHaveBeenCalledWith('immersive-vr', {
      requiredFeatures: ['webgpu'],
      optionalFeatures: ['layers'],
    });
    expect(takeVrSession()).toBe(first);
    endVrSession();
    await Promise.resolve();
  });

  it('answers null and publishes failed when the runtime refuses', async () => {
    stub = installXrStub();
    stub.requestSession.mockRejectedValueOnce(new Error('NotAllowedError'));
    const session = await requestVrSession((navigator as unknown as { xr?: XRSystem }).xr);
    expect(session).toBeNull();
    expect(readState()?.['state']).toBe('failed');
  });

  it('answers null without WebXR', async () => {
    const session = await requestVrSession(undefined);
    expect(session).toBeNull();
  });
});

describe('endVrSession', () => {
  let stub: XrStub | null = null;

  beforeEach(() => {
    resetVrSessionForTests();
    resetXrCapabilityForTests();
  });

  afterEach(() => {
    stub?.restore();
    stub = null;
    resetXrCapabilityForTests();
  });

  it('ends a session that already resolved', async () => {
    stub = installXrStub();
    const session = await requestVrSession((navigator as unknown as { xr?: XRSystem }).xr);
    endVrSession();
    expect(session?.ended).toBe(true);
    expect(takeVrSession()).toBeNull();
  });

  it('also ends one that resolves later', async () => {
    stub = installXrStub();
    // The project's TS lib predates Promise.withResolvers; executor form here.
    let resolveSession: (s: XRSession) => void = () => undefined;
    stub.requestSession.mockImplementationOnce(
      () =>
        new Promise<XRSession>((resolve) => {
          resolveSession = resolve;
        }),
    );
    const pending = requestVrSession((navigator as unknown as { xr?: XRSystem }).xr);
    endVrSession();
    expect(takeVrSession()).toBeNull();
    resolveSession(stub.session);
    const session = await pending;
    await vi.waitFor(() => expect(session?.ended).toBe(true));
  });
});

describe('beginStart', () => {
  let stub: XrStub | null = null;
  const xr = () => (navigator as unknown as { xr?: XRSystem }).xr;

  beforeEach(() => {
    resetVrSessionForTests();
    resetXrCapabilityForTests();
    stub = installXrStub();
  });

  afterEach(() => {
    stub?.restore();
    stub = null;
    resetXrCapabilityForTests();
  });

  it('asks for a session only when the VR button was pressed', () => {
    beginStart(false, xr());
    expect(stub!.requestSession).not.toHaveBeenCalled();
    expect(takeVrSession()).toBeNull();
    beginStart(true, xr());
    expect(stub!.requestSession).toHaveBeenCalledOnce();
  });

  it('a flat start closes a session an earlier VR press left open', async () => {
    beginStart(true, xr());
    const session = await takeVrSession();
    beginStart(false, xr());
    expect(session?.ended).toBe(true);
    expect(takeVrSession()).toBeNull();
  });

  it('asks again after the rower left VR, and after a refusal', async () => {
    beginStart(true, xr());
    const session = await takeVrSession();
    await session?.end();
    expect(takeVrSession()).toBeNull();

    stub!.requestSession.mockRejectedValueOnce(new Error('NotAllowedError'));
    beginStart(true, xr());
    await takeVrSession();
    expect(takeVrSession()).toBeNull();
    beginStart(true, xr());
    expect(stub!.requestSession).toHaveBeenCalledTimes(3);
  });
});
