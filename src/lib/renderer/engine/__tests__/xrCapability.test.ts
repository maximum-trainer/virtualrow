import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectXrCapability, resetXrCapabilityForTests, xrCapability } from '../xrCapability';
import { installXrBindingStub } from '../../__tests__/_mockWebXR';

describe('xrCapability', () => {
  afterEach(() => {
    resetXrCapabilityForTests();
    installXrBindingStub(false)();
  });

  it('answers no-vr without navigator.xr, and never asks the runtime', async () => {
    // A spy on the global navigator proves the probe reads the host it was
    // given, not `window.navigator`, when the host has no `xr`.
    const isSessionSupported = vi.fn(async () => true);
    const win = globalThis as unknown as { navigator: Navigator & { xr?: XRSystem | undefined } };
    Object.defineProperty(win.navigator, 'xr', {
      configurable: true,
      get: () => ({ isSessionSupported }) as unknown as XRSystem,
    });
    try {
      expect(await detectXrCapability({ navigator: {} })).toBe('no-vr');
      expect(await detectXrCapability(undefined)).toBe('no-vr');
      expect(await detectXrCapability({})).toBe('no-vr');
      expect(isSessionSupported).not.toHaveBeenCalled();
    } finally {
      delete win.navigator.xr;
    }
  });

  it('answers vr-ready when immersive-vr is supported and the binding class exists', async () => {
    const restore = installXrBindingStub(true);
    const capability = await detectXrCapability({
      navigator: { xr: { isSessionSupported: async () => true } as unknown as XRSystem },
    });
    expect(capability).toBe('vr-ready');
    restore();
  });

  it('answers vr-without-webgpu when the runtime supports VR but the binding class is absent', async () => {
    const restore = installXrBindingStub(false);
    const capability = await detectXrCapability({
      navigator: { xr: { isSessionSupported: async () => true } as unknown as XRSystem },
    });
    expect(capability).toBe('vr-without-webgpu');
    restore();
  });

  it('answers no-vr when immersive-vr is unsupported or the question fails', async () => {
    const restore = installXrBindingStub(true);
    const unsupported = await detectXrCapability({
      navigator: { xr: { isSessionSupported: async () => false } as unknown as XRSystem },
    });
    const refusing = await detectXrCapability({
      navigator: {
        xr: {
          isSessionSupported: async () => {
            throw new Error('SecurityError');
          },
        } as unknown as XRSystem,
      },
    });
    expect(unsupported).toBe('no-vr');
    expect(refusing).toBe('no-vr');
    restore();
  });

  it('probes once per page, whatever asks', async () => {
    const restore = installXrBindingStub(true);
    const isSessionSupported = vi.fn(async () => true);
    const host = { navigator: { xr: { isSessionSupported } as unknown as XRSystem } };
    const first = await xrCapability(host as unknown as typeof globalThis);
    const second = await xrCapability(host as unknown as typeof globalThis);
    expect(first).toBe('vr-ready');
    expect(second).toBe('vr-ready');
    expect(isSessionSupported).toHaveBeenCalledTimes(1);
    restore();
  });
});
