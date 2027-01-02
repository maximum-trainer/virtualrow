import { mat4Invert, type Mat4 } from '../math/mat4';
import { DEBUG_TOOLS } from '../../deployEnv';
import type { RideFrame } from './rideFrame';
import { createXrHud, hudValuesFrom, type XrHud } from './xrHud';
import { scratchXrEyePose, xrEyePose, xrRigMatrix, type XrRigAnchor } from './xrRig';

export const XR_PROJECTION_SCALE_FACTOR = 0.7;
/** What the eyes show while the scene builds: the flat page's loading surface. */
export const XR_LOADING_COLOUR = { r: 0.04, g: 0.08, b: 0.12, a: 1 } as const;

export type XrPresentationState = 'entering' | 'presenting' | 'ended' | 'failed';

export interface XrState {
  readonly state: XrPresentationState;
  readonly frames: number;
  readonly eyes: number;
  readonly eyeWidth: number;
  readonly eyeHeight: number;
  readonly hud: 'quad-layer' | 'unavailable';
}

const XR_STATE_GLOBAL = '__ROWER3D_XR_STATE';

let xrState: XrState = {
  state: 'entering',
  frames: 0,
  eyes: 0,
  eyeWidth: 0,
  eyeHeight: 0,
  hud: 'unavailable',
};

/** The presentation's state, published on `globalThis.__ROWER3D_XR_STATE` outside production. */
export const publishXrState = (patch: Partial<XrState>): void => {
  xrState = { ...xrState, ...patch };
  if (DEBUG_TOOLS) Reflect.set(globalThis, XR_STATE_GLOBAL, xrState);
};

/** One eye's camera and where its image goes. */
export interface SceneEye {
  readonly view: Mat4;
  readonly proj: Mat4;
  readonly position: Float32Array;
  readonly lookAt: Float32Array;
  readonly fovY: number;
  readonly width: number;
  readonly height: number;
  readonly output: GPUTextureView;
}

export interface XrFrameInputs {
  readonly anchor: XrRigAnchor;
  readonly rideFrame: RideFrame | null;
}

/** What the scene is given while presenting. */
export interface SceneXr {
  /** Null until the session presents, or when the frame has no viewer pose. */
  eyesFor(xrFrame: XRFrame, inputs: XrFrameInputs): ReadonlyArray<SceneEye> | null;
  /** The per-eye pixel size while presenting; null sends the scene back to its canvas. */
  outputSize(): { readonly width: number; readonly height: number } | null;
}

export interface XrPresentationDeps {
  readonly device: GPUDevice;
  readonly session: XRSession;
  readonly colorFormat: GPUTextureFormat;
  /** The session ended (headset exit, a newer presentation taking over) or failed. */
  readonly onEnd: () => void;
  /** Tests inject a canvas for the HUD's 2D context. */
  readonly makeCanvas?: () => HTMLCanvasElement | null;
}

export interface XrPresentation {
  readonly scene: SceneXr;
  /** Fill both eyes with `XR_LOADING_COLOUR`; a no-op before the session presents. */
  clear(xrFrame: XRFrame): void;
  dispose(): void;
}

// One presenter per page: a newer presentation retires the previous one.
let activeFinish: ((state: 'ended' | 'failed') => void) | null = null;

interface ProjectionTarget {
  readonly binding: XRGPUBinding;
  readonly layer: XRProjectionLayer;
}

/** What one presentation keeps between frames. */
interface Presenter extends ProjectionTarget {
  readonly device: GPUDevice;
  readonly hud: XrHud;
  readonly rig: Float32Array;
  readonly rigInverse: Float32Array;
  readonly slots: readonly [ReturnType<typeof scratchXrEyePose>, ReturnType<typeof scratchXrEyePose>];
  /** Set once the session presents; null before, and after it ends. */
  space: XRReferenceSpace | null;
  frames: number;
}

const createProjection = (deps: XrPresentationDeps): ProjectionTarget | null => {
  try {
    const binding = new XRGPUBinding(deps.session, deps.device);
    // The scene's own canvas format, so no pass needs a second pipeline; the
    // scene draws into its own depth32float targets, so no depth format here.
    const layer = binding.createProjectionLayer({
      colorFormat: deps.colorFormat,
      scaleFactor: XR_PROJECTION_SCALE_FACTOR,
    });
    return { binding, layer };
  } catch {
    return null;
  }
};

const createPresenter = (deps: XrPresentationDeps, target: ProjectionTarget): Presenter => ({
  ...target,
  device: deps.device,
  hud: createXrHud({
    device: deps.device,
    binding: target.binding,
    session: deps.session,
    ...(deps.makeCanvas ? { makeCanvas: deps.makeCanvas } : {}),
  }),
  rig: new Float32Array(16),
  rigInverse: new Float32Array(16),
  slots: [scratchXrEyePose(), scratchXrEyePose()],
  space: null,
  frames: 0,
});

const sceneEye = (p: Presenter, view: XRView, slot: Presenter['slots'][number]): SceneEye => {
  const sub = p.binding.getViewSubImage(p.layer, view);
  xrEyePose(slot, p.rig, p.rigInverse, view.transform, view.projectionMatrix);
  return {
    view: slot.view,
    proj: view.projectionMatrix,
    position: slot.position,
    lookAt: slot.lookAt,
    fovY: slot.fovY,
    width: sub.viewport.width,
    height: sub.viewport.height,
    output: sub.colorTexture.createView(sub.getViewDescriptor()),
  };
};

const eyesFor = (p: Presenter, xrFrame: XRFrame, inputs: XrFrameInputs): ReadonlyArray<SceneEye> | null => {
  const pose = p.space && xrFrame.getViewerPose(p.space);
  if (!pose) return null;
  xrRigMatrix(p.rig, inputs.anchor);
  if (!mat4Invert(p.rigInverse, p.rig)) return null;
  const eyes = pose.views.slice(0, 2).map((view, i) => sceneEye(p, view, p.slots[i]!));
  p.hud.update(xrFrame, hudValuesFrom(inputs.rideFrame), inputs.anchor);
  p.frames += 1;
  if (p.frames === 1 || p.frames % 60 === 0) publishXrState({ frames: p.frames, eyes: eyes.length });
  return eyes;
};

const clearEye = (p: Presenter, view: XRView, encoder: GPUCommandEncoder): void => {
  const sub = p.binding.getViewSubImage(p.layer, view);
  const pass = encoder.beginRenderPass({
    label: 'xr-loading',
    colorAttachments: [
      {
        view: sub.colorTexture.createView(sub.getViewDescriptor()),
        loadOp: 'clear',
        clearValue: XR_LOADING_COLOUR,
        storeOp: 'store',
      },
    ],
  });
  pass.end();
};

const clearEyes = (p: Presenter, xrFrame: XRFrame): void => {
  if (!p.space) return;
  const views = xrFrame.getViewerPose(p.space)?.views ?? [];
  const encoder = p.device.createCommandEncoder({ label: 'xr-loading' });
  for (const view of views) clearEye(p, view, encoder);
  p.device.queue.submit([encoder.finish()]);
};

const publishEntering = (layer: XRProjectionLayer): void =>
  publishXrState({
    state: 'entering',
    frames: 0,
    eyes: 0,
    eyeWidth: layer.textureWidth,
    eyeHeight: layer.textureHeight,
    hud: 'unavailable',
  });

/** Hand the session its layers; resolves to the space the frames are posed in. */
const startLayers = (session: XRSession, p: Presenter): Promise<XRReferenceSpace> =>
  session.requestReferenceSpace('local-floor').then((space) => {
    p.hud.start(space);
    return session.updateRenderState({ layers: [p.layer, ...p.hud.layers()] }).then(() => space);
  });

export const createXrPresentation = (deps: XrPresentationDeps): XrPresentation | null => {
  // Retire the previous presenter before this one publishes.
  activeFinish?.('ended');
  activeFinish = null;
  const target = createProjection(deps);
  if (!target) {
    publishXrState({ state: 'failed' });
    return null;
  }
  const p = createPresenter(deps, target);
  let finished = false;
  const finish = (state: 'ended' | 'failed'): void => {
    if (finished) return;
    finished = true;
    p.space = null;
    if (activeFinish === finish) activeFinish = null;
    publishXrState({ state });
    deps.onEnd();
  };
  const onSessionEnd = (): void => finish('ended');
  deps.session.addEventListener('end', onSessionEnd);
  publishEntering(p.layer);
  startLayers(deps.session, p).then(
    (space) => {
      if (finished) return;
      p.space = space;
      publishXrState({ state: 'presenting', hud: p.hud.status });
    },
    () => finish('failed'),
  );
  activeFinish = finish;
  return {
    scene: {
      eyesFor: (xrFrame, inputs) => eyesFor(p, xrFrame, inputs),
      outputSize: () => (p.space ? { width: p.layer.textureWidth, height: p.layer.textureHeight } : null),
    },
    clear: (xrFrame) => clearEyes(p, xrFrame),
    dispose: () => {
      deps.session.removeEventListener('end', onSessionEnd);
      p.hud.dispose();
      p.layer.destroy();
      if (activeFinish === finish) activeFinish = null;
    },
  };
};
