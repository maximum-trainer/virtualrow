/// <reference types="@webgpu/types" />
/**
 * Minimal in-memory WebXR mocks for Vitest, beside `_mockWebGPU.ts`. The fake
 * session/binding shapes follow only what the engine calls — nothing is
 * validated against the WebXR spec. Tests may cast freely here.
 */

import { vi, type Mock } from 'vitest';

type FrameCallback = (time: number, frame: XRFrame) => void;
type MockRequestSession = Mock<(mode: XRSessionMode, options?: XRSessionInit) => Promise<XRSession>>;

/** Defines `globalThis.XRGPUBinding` (an empty class) or deletes it; returns the restore function. */
export const installXrBindingStub = (present = true): (() => void) => {
  const g = globalThis as unknown as Record<string, unknown>;
  const had = 'XRGPUBinding' in g;
  const previous = g['XRGPUBinding'];
  if (present) {
    g['XRGPUBinding'] = class XrGpuBindingStub {};
  } else {
    delete g['XRGPUBinding'];
  }
  return () => {
    if (had) g['XRGPUBinding'] = previous;
    else delete g['XRGPUBinding'];
  };
};

interface FakePoint {
  x: number;
  y: number;
  z: number;
  w: number;
}

const point = (init?: DOMPointInit | null): FakePoint => ({
  x: init?.x ?? 0,
  y: init?.y ?? 0,
  z: init?.z ?? 0,
  w: init?.w ?? 1,
});

/** Column-major 4×4 from a quaternion and a translation. */
const quatMatrix = (q: FakePoint, t: FakePoint): Float32Array => {
  const { x, y, z, w } = q;
  const m = new Float32Array(16);
  m[0] = 1 - 2 * (y * y + z * z);
  m[1] = 2 * (x * y + w * z);
  m[2] = 2 * (x * z - w * y);
  m[4] = 2 * (x * y - w * z);
  m[5] = 1 - 2 * (x * x + z * z);
  m[6] = 2 * (y * z + w * x);
  m[8] = 2 * (x * z + w * y);
  m[9] = 2 * (y * z - w * x);
  m[10] = 1 - 2 * (x * x + y * y);
  m[12] = t.x;
  m[13] = t.y;
  m[14] = t.z;
  m[15] = 1;
  return m;
};

/**
 * jsdom has no `XRRigidTransform`; the HUD and presentation build one. The
 * stub keeps quaternion → matrix honest so transform assertions mean
 * something. Tests install it through `installXrStub`, or on its own.
 */
export const installXrTransformStub = (present = true): (() => void) => {
  const g = globalThis as unknown as Record<string, unknown>;
  const had = 'XRRigidTransform' in g;
  const previous = g['XRRigidTransform'];
  if (present) {
    class FakeXRRigidTransform {
      readonly position: DOMPointReadOnly;
      readonly orientation: DOMPointReadOnly;
      readonly matrix: Float32Array;
      get inverse(): XRRigidTransform {
        const o = this.orientation;
        const p = this.position;
        // DOMPointInit takes the same four fields; the quaternion conjugate
        // plus the negated translation is the inverse transform.
        return new FakeXRRigidTransform(
          { x: -p.x, y: -p.y, z: -p.z, w: p.w },
          { x: -o.x, y: -o.y, z: -o.z, w: o.w },
        ) as unknown as XRRigidTransform;
      }
      constructor(position?: DOMPointInit, orientation?: DOMPointInit) {
        const p = point(position);
        const o = point(orientation);
        // jsdom has no DOMPoint classes; the stub's plain points stand in.
        this.position = p as unknown as DOMPointReadOnly;
        this.orientation = o as unknown as DOMPointReadOnly;
        this.matrix = quatMatrix(o, p);
      }
    }
    g['XRRigidTransform'] = FakeXRRigidTransform;
  } else {
    delete g['XRRigidTransform'];
  }
  return () => {
    if (had) g['XRRigidTransform'] = previous;
    else delete g['XRRigidTransform'];
  };
};

export interface FakeXrViewOpts {
  readonly eye: 'left' | 'right';
  readonly offsetX: number;
}

/**
 * An eye at `(offsetX, 1.2, 0)` looking down −Z: identity rotation,
 * `projectionMatrix` a 90° vertical FOV, near 0.05, far 2 000, WebGPU depth
 * range. `inverse.matrix` is the reference-from-eye translation.
 */
export const makeFakeView = (eye: 'left' | 'right', offsetX: number): XRView => {
  const f = 1; // 1 / tan(45°)
  const near = 0.05;
  const far = 2000;
  const proj = new Float32Array([
    f, 0, 0, 0,
    0, f, 0, 0,
    0, 0, far / (near - far), -1,
    0, 0, (far * near) / (near - far), 0,
  ]);
  const transform = {
    position: { x: offsetX, y: 1.2, z: 0, w: 1 },
    orientation: { x: 0, y: 0, z: 0, w: 1 },
    matrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, offsetX, 1.2, 0, 1]),
    inverse: {
      matrix: new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -offsetX, -1.2, 0, 1]),
    },
  };
  return { eye, projectionMatrix: proj, transform } as unknown as XRView;
};

/** A frame whose viewer pose is exactly the given views. */
export const makeFakeFrame = (views: readonly XRView[]): XRFrame =>
  ({ getViewerPose: () => ({ views }) }) as unknown as XRFrame;

export interface FakeXrSession extends XRSession {
  readonly queued: FrameCallback[];
  readonly renderStates: XRRenderStateInit[];
}

/** A session that records rAF callbacks and render states, and ends cleanly. */
export const makeFakeSession = (): FakeXrSession => {
  const listeners = new Map<string, Set<EventListener>>();
  const queued: FrameCallback[] = [];
  const renderStates: XRRenderStateInit[] = [];
  let nextHandle = 1;
  const handles = new Map<number, FrameCallback>();
  const session = {
    ended: false,
    enabledFeatures: ['webgpu', 'layers'],
    queued,
    renderStates,
    addEventListener(type: string, listener: EventListener) {
      let set = listeners.get(type);
      if (!set) listeners.set(type, (set = new Set()));
      set.add(listener);
    },
    removeEventListener(type: string, listener: EventListener) {
      listeners.get(type)?.delete(listener);
    },
    dispatchEvent(event: Event) {
      listeners.get(event.type)?.forEach((listener) => listener(event));
      return true;
    },
    requestAnimationFrame(callback: FrameCallback): number {
      queued.push(callback);
      const handle = nextHandle++;
      handles.set(handle, callback);
      return handle;
    },
    cancelAnimationFrame(handle: number): void {
      const callback = handles.get(handle);
      if (callback === undefined) return;
      handles.delete(handle);
      const at = queued.indexOf(callback);
      if (at >= 0) queued.splice(at, 1);
    },
    requestReferenceSpace: async () => ({}) as XRReferenceSpace,
    updateRenderState: async (state: XRRenderStateInit) => {
      renderStates.push(state ?? {});
    },
    end: async () => {
      session.ended = true;
      session.dispatchEvent(new Event('end'));
    },
  };
  return session as unknown as FakeXrSession;
};

export interface XrStub {
  restore(): void;
  session: FakeXrSession;
  requestSession: MockRequestSession;
}

export interface XrStubOpts {
  readonly supported?: boolean;
  readonly binding?: boolean;
}

/**
 * Installs `navigator.xr` and `globalThis.XRGPUBinding` (plus the
 * `XRRigidTransform` stub the HUD needs). The fake binding hands out mock-GPU
 * textures: 640×640 per projection-layer eye, 1024×512 per quad-layer sub
 * image.
 */
export const installXrStub = (opts: XrStubOpts = {}): XrStub => {
  const supported = opts.supported ?? true;
  const session = makeFakeSession();
  const requestSession: MockRequestSession = vi.fn(async () => session);
  const win = globalThis as unknown as { navigator: Navigator };
  // WebXR types this optional on Navigator; jsdom's copy lacks it.
  const navXr = win.navigator as Navigator & { xr?: XRSystem | undefined };
  const hadXr = 'xr' in navXr;
  const previousXr = navXr.xr;
  Object.defineProperty(win.navigator, 'xr', {
    configurable: true,
    get: () =>
      ({
        isSessionSupported: async () => supported,
        requestSession,
      }) as XRSystem,
  });

  const restoreTransform = installXrTransformStub(opts.binding ?? true);
  const restoreBinding = installXrBindingStub(opts.binding ?? true);
  if (opts.binding ?? true) {
    class FakeXRGPUBinding {
      private readonly device: GPUDevice;
      constructor(_session: XRSession, device: GPUDevice) {
        this.device = device;
      }
      readonly usesDepthValues = false;
      readonly nativeProjectionScaleFactor = 1;
      createProjectionLayer(): XRProjectionLayer {
        return {
          textureWidth: 640,
          textureHeight: 640,
          destroy: () => undefined,
        } as unknown as XRProjectionLayer;
      }
      createQuadLayer(init: XRGPUQuadLayerInit): XRQuadLayer {
        return {
          ...init,
          textureWidth: 1024,
          textureHeight: 512,
          destroy: () => undefined,
        } as unknown as XRQuadLayer;
      }
      private subImage(width: number, height: number): XRGPUSubImage {
        return {
          colorTexture: this.device.createTexture({
            size: { width, height },
            format: 'rgba8unorm',
            usage: 0x10,
          }),
          depthStencilTexture: null,
          viewport: { x: 0, y: 0, width, height },
          getViewDescriptor: () => ({
            dimension: '2d',
            baseMipLevel: 0,
            mipLevelCount: 1,
            baseArrayLayer: 0,
            arrayLayerCount: 1,
          }),
        } as unknown as XRGPUSubImage;
      }
      getViewSubImage(): XRGPUSubImage {
        return this.subImage(640, 640);
      }
      getSubImage(): XRGPUSubImage {
        return this.subImage(1024, 512);
      }
      getPreferredColorFormat(): GPUTextureFormat {
        return 'bgra8unorm';
      }
    }
    (globalThis as unknown as Record<string, unknown>)['XRGPUBinding'] = FakeXRGPUBinding;
  }

  return {
    restore(): void {
      if (hadXr) {
        Object.defineProperty(win.navigator, 'xr', {
          configurable: true,
          get: () => previousXr,
        });
      } else {
        delete navXr.xr;
      }
      restoreBinding();
      restoreTransform();
    },
    session,
    requestSession,
  };
};
