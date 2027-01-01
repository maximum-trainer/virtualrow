/**
 * Device + adapter request, with the fallback rules from #498 (ported, not
 * imported, per D7-c of #550). Software adapters are rejected unless the page
 * opts in for a visual check (#737 FR5); a lost device
 * is re-requested once; a second loss or no WebGPU surfaces as
 * `renderer-unavailable`.
 */

/// <reference types="@webgpu/types" />

import {
  publishAdapter,
  publishDeviceLost,
  publishFallback,
  type WebGPUFallbackReason,
} from './health';
import { DEBUG_TOOLS } from '../../deployEnv';
import { xrCapability } from './xrCapability';

/** Adapter names that mean software rendering; the website's WebGPU check (webgpuCheck.ts) uses the same list. */
export const SOFTWARE_HINTS: readonly string[] = [
  'swiftshader',
  'software',
  'microsoft basic render',
  'llvmpipe',
];

export const isSoftwareAdapter = (adapter: GPUAdapter): boolean => {
  if ((adapter as GPUAdapter & { isFallbackAdapter?: boolean }).isFallbackAdapter) {
    return true;
  }
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  if (!info) return false;
  const haystack = `${info.vendor ?? ''} ${info.architecture ?? ''} ${info.description ?? ''}`.toLowerCase();
  return SOFTWARE_HINTS.some((hint) => haystack.includes(hint));
};

/**
 * #737 VP-19 FR5 — whether this page asked to attach on a software adapter:
 * `?review=1` in the URL, or `window.__VIRTUALROW_ALLOW_SOFTWARE = true`.
 * For visual checks on CI and agents without a GPU; never the default, and
 * never in a production build (#1047).
 */
export const softwareAttachRequested = (win: Window | undefined): boolean => {
  // #1047: a production bundle never attaches on a software adapter.
  if (!DEBUG_TOOLS || !win) return false;
  if ((win as Window & { __VIRTUALROW_ALLOW_SOFTWARE?: unknown }).__VIRTUALROW_ALLOW_SOFTWARE === true) return true;
  try {
    return new URLSearchParams(win.location?.search ?? '').get('review') === '1';
  } catch {
    return false;
  }
};

export const describeAdapter = (adapter: GPUAdapter): string => {
  const info = (adapter as GPUAdapter & { info?: GPUAdapterInfo }).info;
  if (!info) return 'unknown';
  const parts = [info.vendor, info.architecture, info.device].filter(
    (p): p is string => typeof p === 'string' && p.length > 0,
  );
  return parts.length > 0 ? parts.join(' / ') : 'unknown';
};

export type DeviceState =
  | { kind: 'pending' }
  | { kind: 'ready'; device: GPUDevice; adapter: GPUAdapter; software: boolean }
  | { kind: 'unavailable'; reason: WebGPUFallbackReason };

export interface DeviceSession {
  readonly state: DeviceState;
  /** Call to release the current device. Idempotent. */
  dispose(): void;
}

export interface RequestDeviceOptions {
  /**
   * Called when the current device is lost. The engine uses this to re-attach
   * passes to the new device. If the second attempt also fails the session's
   * state transitions to `unavailable` and the engine stops drawing.
   */
  onDeviceLost?(reason: WebGPUFallbackReason | null): void;
  /** True after the device has been re-requested once already. */
  isRetry?: boolean;
  /**
   * #737 FR5 — attach on a software adapter instead of declining it (see
   * `softwareAttachRequested`). Health still reports `isSoftware: true`.
   */
  allowSoftware?: boolean;
}

/**
 * Opt in to BC compressed-texture support when the adapter has it (D4-b of
 * #562, AC8). The KTX2 → BC7 path in `textureLoader` only runs on `high`+
 * tiers, and the loader itself falls through to the uncompressed PNG when the
 * feature is absent; requesting it is cheap and keeps the device capable of
 * sampling the BC7 flora atlas on hardware that supports it.
 *
 * Also opt in to `timestamp-query` when the adapter has it (#584 FR3 / D6-c):
 * the engine's frame-stats shim then writes `gpuMs` into
 * `__ROWER3D_FRAME_STATS`. Without the feature `gpuMs` stays `0` and the
 * engine uses `cpuMs` instead — both match the Rower3DFrameStats shape.
 */
const wantedFeatures = (adapter: GPUAdapter): GPUFeatureName[] => {
  const features: GPUFeatureName[] = [];
  if (adapter.features.has('texture-compression-bc')) features.push('texture-compression-bc');
  if (adapter.features.has('timestamp-query')) features.push('timestamp-query');
  return features;
};

/**
 * `xrCompatible: true` only where an immersive WebGPU session could be asked for. The binding spec has
 * no later `makeXRCompatible()`: an adapter qualifies at request time or never, and the request answers
 * `null`, not a slower adapter, when nothing qualifies — hence the plain retry.
 */
export const requestXrCapableAdapter = (
  nav: { gpu?: GPU; xr?: XRSystem | undefined } | undefined,
): Promise<GPUAdapter | null> => {
  if (!nav?.gpu) return Promise.resolve(null);
  const gpu = nav.gpu;
  const plain = (): Promise<GPUAdapter | null> =>
    gpu.requestAdapter({ powerPreference: 'high-performance' });
  return xrCapability({ navigator: nav }).then((capability) => {
    if (capability !== 'vr-ready') return plain();
    return gpu
      .requestAdapter({ powerPreference: 'high-performance', xrCompatible: true })
      .then((adapter) => adapter ?? plain(), plain);
  });
};

/** The format the canvas and the immersive projection layer are configured with. */
export const preferredOutputFormat = (nav: { gpu?: GPU } | undefined): GPUTextureFormat =>
  nav?.gpu?.getPreferredCanvasFormat?.() ?? 'bgra8unorm';

interface EarlyDevice {
  adapter: GPUAdapter;
  device: GPUDevice;
  lost: boolean;
}

let prewarm: Promise<EarlyDevice | null> | null = null;

/**
 * #729 (maintainer's choice, 2026-11-23): Chrome runs most of
 * `requestAdapter` / `requestDevice` synchronously on the main thread
 * (275-300 ms on a Windows laptop), which was the last long task between the
 * start click and the first frame. The start buttons call this on hover or
 * focus, so that work happens while the hand is still moving; `requestDevice`
 * then takes the device instead of asking for one. Idempotent until taken.
 * A software adapter, a failure or no WebGPU leave nothing to take, and the
 * attach asks as it always did.
 */
export const prewarmDevice = (nav: { gpu?: GPU; xr?: XRSystem | undefined } | undefined): void => {
  if (prewarm || !nav?.gpu) return;
  prewarm = (async () => {
    try {
      const adapter = await requestXrCapableAdapter(nav);
      if (!adapter || isSoftwareAdapter(adapter)) return null;
      const device = await adapter.requestDevice({ requiredFeatures: wantedFeatures(adapter) });
      const early: EarlyDevice = { adapter, device, lost: false };
      void device.lost.then(() => {
        early.lost = true;
      });
      return early;
    } catch {
      return null;
    }
  })();
};

/** The device `prewarmDevice` made, once; null if there is none or it was lost. */
const takePrewarmedDevice = async (): Promise<EarlyDevice | null> => {
  const pending = prewarm;
  if (!pending) return null;
  prewarm = null;
  const early = await pending;
  // `lost` settles in a microtask; let it run before trusting the device.
  await Promise.resolve();
  if (!early || early.lost) return null;
  return early;
};

/** Tests only: forget any device made ahead of time. */
export const resetPrewarmForTests = (): void => {
  prewarm = null;
};

/**
 * Request a device and manage its lifecycle. The function resolves with
 * either `ready` or `unavailable`; `pending` is only observable from an
 * external poll before the promise settles.
 */
export const requestDevice = async (
  nav: { gpu?: GPU; xr?: XRSystem | undefined } | undefined,
  opts: RequestDeviceOptions = {},
): Promise<DeviceSession> => {
  if (!nav?.gpu) {
    publishFallback('webgpu-unsupported');
    return makeUnavailable('webgpu-unsupported');
  }

  // #729: a device requested ahead of time (start-button hover or focus)
  // is taken once, by the first attach. A retry after a device loss always
  // asks afresh.
  const early = opts.isRetry ? null : await takePrewarmedDevice();

  let adapter: GPUAdapter | null;
  if (early) {
    adapter = early.adapter;
  } else {
    try {
      adapter = await requestXrCapableAdapter(nav);
    } catch {
      publishFallback('adapter-request-failed');
      return makeUnavailable('adapter-request-failed');
    }
  }
  if (!adapter) {
    publishFallback('adapter-request-failed');
    return makeUnavailable('adapter-request-failed');
  }

  const software = isSoftwareAdapter(adapter);
  publishAdapter(describeAdapter(adapter), software);
  if (software && !opts.allowSoftware) {
    publishFallback('software-adapter');
    return makeUnavailable('software-adapter');
  }

  let device: GPUDevice;
  if (early) {
    device = early.device;
  } else {
    try {
      device = await adapter.requestDevice({ requiredFeatures: wantedFeatures(adapter) });
    } catch {
      publishFallback('device-request-failed');
      return makeUnavailable('device-request-failed');
    }
  }

  let disposed = false;
  const session: DeviceSession = {
    state: { kind: 'ready', device, adapter, software },
    dispose() {
      if (disposed) return;
      disposed = true;
      device.destroy();
    },
  };

  void device.lost.then(() => {
    if (disposed) return;
    publishDeviceLost();
    if (opts.isRetry) {
      publishFallback('renderer-unavailable');
      opts.onDeviceLost?.('renderer-unavailable');
      return;
    }
    opts.onDeviceLost?.(null);
  });

  return session;
};

const makeUnavailable = (reason: WebGPUFallbackReason): DeviceSession => ({
  state: { kind: 'unavailable', reason },
  dispose() {
    /* nothing to release */
  },
});
