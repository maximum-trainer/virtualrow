/// <reference types="@webgpu/types" />
// The WebXR Device API and WebXR/WebGPU binding members this app calls.
// Shapes follow immersive-web.github.io/webxr and .../webxr-webgpu-binding.
declare global {
  type XRSessionMode = 'inline' | 'immersive-vr' | 'immersive-ar';
  type XREye = 'none' | 'left' | 'right';
  type XRLayerLayout = 'default' | 'mono' | 'stereo' | 'stereo-left-right' | 'stereo-top-bottom';
  type XRFrameRequestCallback = (time: number, frame: XRFrame) => void;

  interface Navigator {
    readonly xr?: XRSystem | undefined;
  }
  interface XRSystem {
    isSessionSupported(mode: XRSessionMode): Promise<boolean>;
    requestSession(mode: XRSessionMode, options?: XRSessionInit): Promise<XRSession>;
  }
  interface XRSessionInit {
    requiredFeatures?: string[];
    optionalFeatures?: string[];
  }
  interface XRSession extends EventTarget {
    readonly ended: boolean;
    readonly enabledFeatures?: string[] | undefined;
    requestAnimationFrame(callback: XRFrameRequestCallback): number;
    cancelAnimationFrame(handle: number): void;
    requestReferenceSpace(type: string): Promise<XRReferenceSpace>;
    updateRenderState(state?: XRRenderStateInit): Promise<void>;
    end(): Promise<void>;
  }
  interface XRRenderStateInit {
    layers?: XRCompositionLayer[];
  }
  type XRSpace = EventTarget;
  type XRReferenceSpace = XRSpace;
  type XRLayer = EventTarget;
  interface XRCompositionLayer extends XRLayer {
    readonly textureWidth: number;
    readonly textureHeight: number;
    destroy(): void;
  }
  type XRProjectionLayer = XRCompositionLayer;
  interface XRQuadLayer extends XRCompositionLayer {
    space: XRSpace;
    transform: XRRigidTransform;
    width: number;
    height: number;
  }
  interface XRFrame {
    getViewerPose(referenceSpace: XRReferenceSpace): XRViewerPose | null;
  }
  interface XRViewerPose {
    readonly views: readonly XRView[];
  }
  interface XRView {
    readonly eye: XREye;
    readonly projectionMatrix: Float32Array;
    readonly transform: XRRigidTransform;
  }
  interface XRViewport {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  }
  class XRRigidTransform {
    readonly position: DOMPointReadOnly;
    readonly orientation: DOMPointReadOnly;
    readonly matrix: Float32Array;
    readonly inverse: XRRigidTransform;
    constructor(position?: DOMPointInit, direction?: DOMPointInit);
  }
  interface XRGPUSubImage {
    readonly colorTexture: GPUTexture;
    readonly depthStencilTexture: GPUTexture | null;
    readonly viewport: XRViewport;
    getViewDescriptor(): GPUTextureViewDescriptor;
  }
  interface XRGPUProjectionLayerInit {
    colorFormat: GPUTextureFormat;
    depthStencilFormat?: GPUTextureFormat;
    textureUsage?: GPUTextureUsageFlags;
    scaleFactor?: number;
  }
  interface XRGPUQuadLayerInit {
    transform?: XRRigidTransform;
    width?: number;
    height?: number;
    colorFormat: GPUTextureFormat;
    depthStencilFormat?: GPUTextureFormat;
    textureUsage?: GPUTextureUsageFlags;
    space: XRSpace;
    mipLevels?: number;
    viewPixelWidth: number;
    viewPixelHeight: number;
    layout?: XRLayerLayout;
    isStatic?: boolean;
  }
  class XRGPUBinding {
    constructor(session: XRSession, device: GPUDevice);
    readonly usesDepthValues: boolean;
    readonly nativeProjectionScaleFactor: number;
    createProjectionLayer(init?: XRGPUProjectionLayerInit): XRProjectionLayer;
    createQuadLayer(init: XRGPUQuadLayerInit): XRQuadLayer;
    getViewSubImage(layer: XRProjectionLayer, view: XRView): XRGPUSubImage;
    getSubImage(layer: XRQuadLayer, frame: XRFrame, eye?: XREye): XRGPUSubImage;
    getPreferredColorFormat(): GPUTextureFormat;
  }
}

export {};
