/**
 * The immersive half of `attach`: adopts the session the Start tap asked for,
 * and pumps the scene from the session's own animation frames while it
 * presents. A refusal, a headset exit or a lost device returns the row to the
 * flat canvas loop.
 */
import { preferredOutputFormat } from './device';
import { createXrPresentation, publishXrState, type SceneXr, type XrPresentation } from './xrSession';

interface PumpScene {
  readonly device: GPUDevice;
  frameOnce(xrFrame?: XRFrame): void;
  setXr(xr: SceneXr | null): void;
}

export interface XrPumpDeps {
  /** The session the Start tap asked for; null for a flat row. */
  readonly pending: Promise<XRSession | null> | null;
  readonly nav: { readonly gpu?: GPU } | undefined;
  /** Tests draw by hand: no animation frames are requested. */
  readonly testMode: boolean;
  scene(): PumpScene | null;
  disposed(): boolean;
  startCanvasLoop(): void;
  stopCanvasLoop(): void;
}

export interface XrPump {
  /** While true the canvas loop stays stopped; the session's frames draw. */
  presenting(): boolean;
  /** Two eyes would share one TAA history, so a build for VR drops it. */
  flagsFor<F extends { readonly taa: boolean }>(flags: F): F;
  /** Start waiting for the session. Call once, when the first scene is up. */
  connect(): void;
  /** Present on this device, if the session is here and not presenting yet. */
  adopt(device: GPUDevice): void;
  /** Hand a newly built scene the running presentation. */
  bind(scene: PumpScene): void;
  /** The device died or the row ended: stop presenting. The caller owns the session. */
  drop(): void;
}

interface PumpState {
  wanted: boolean;
  session: XRSession | null;
  xr: XrPresentation | null;
  rafId: number | null;
}

const stopFrames = (state: PumpState): void => {
  if (state.rafId === null) return;
  state.session?.cancelAnimationFrame(state.rafId);
  state.rafId = null;
};

const requestFrame = (deps: XrPumpDeps, state: PumpState): void => {
  if (!state.session) return;
  state.rafId = state.session.requestAnimationFrame((_time, xrFrame) => {
    state.rafId = null;
    if (deps.disposed() || !state.xr) return;
    const scene = deps.scene();
    if (scene) scene.frameOnce(xrFrame);
    else state.xr.clear(xrFrame);
    requestFrame(deps, state);
  });
};

const endPresentation = (deps: XrPumpDeps, state: PumpState): void => {
  stopFrames(state);
  state.xr = null;
  state.session = null;
  state.wanted = false;
  deps.scene()?.setXr(null);
  if (!deps.disposed()) deps.startCanvasLoop();
};

const adoptSession = (deps: XrPumpDeps, state: PumpState, device: GPUDevice): void => {
  if (!state.session || state.xr || deps.disposed()) return;
  const next = createXrPresentation({
    device,
    session: state.session,
    colorFormat: preferredOutputFormat(deps.nav),
    onEnd: () => endPresentation(deps, state),
  });
  if (!next) {
    state.session = null; // stays flat
    state.wanted = false;
    return;
  }
  deps.stopCanvasLoop();
  state.xr = next;
  deps.scene()?.setXr(next.scene);
  if (!deps.testMode && state.rafId === null) requestFrame(deps, state);
};

const connectSession = (deps: XrPumpDeps, state: PumpState): void => {
  void deps.pending?.then(
    (session) => {
      state.wanted = session !== null;
      if (!session || deps.disposed()) return;
      state.session = session;
      const scene = deps.scene();
      if (scene) adoptSession(deps, state, scene.device);
    },
    () => {
      state.wanted = false;
      publishXrState({ state: 'failed' });
    },
  );
};

export const createXrPump = (deps: XrPumpDeps): XrPump => {
  const state: PumpState = { wanted: deps.pending !== null, session: null, xr: null, rafId: null };
  return {
    presenting: () => state.xr !== null,
    flagsFor: (flags) => (state.wanted ? { ...flags, taa: false } : flags),
    connect: () => connectSession(deps, state),
    adopt: (device) => adoptSession(deps, state, device),
    bind: (scene) => {
      if (state.xr) scene.setXr(state.xr.scene);
    },
    drop: () => {
      stopFrames(state);
      state.xr?.dispose();
      state.xr = null;
    },
  };
};
