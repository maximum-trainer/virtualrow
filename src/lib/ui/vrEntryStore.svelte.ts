/**
 * "Start in VR": whether the home screen offers it, and the session a press
 * opens. The store probes the device once at mount; `requestSession` runs
 * inside the tap, because browsers only allow it from a user gesture.
 */
import { readGraphicsFeatures } from '../adapters/graphicsFeatureSource';
import { resolvePerformanceMode } from '../scene/constants';
import { xrCapability } from '../renderer/engine/xrCapability';
import { publishXrState } from '../renderer/engine/xrSession';

export class VrEntryStore {
  /** True once `probe()` found a device that can present an immersive WebGPU session. */
  vrReady = $state(false);
  probed = $state(false);
  /** The `xr` graphics flag for this page: on by default, off with `?gfx=-xr`, the debug panel or the build. */
  readonly flagOn: boolean =
    typeof window === 'undefined' ? false : readGraphicsFeatures(window, resolvePerformanceMode()).flags.xr === true;

  constructor(flagOn?: boolean) {
    // A test (or a caller with the flag already resolved) overrides the page default.
    if (flagOn !== undefined) this.flagOn = flagOn;
  }

  /** The VR buttons are offered: probed and ready, and the `xr` flag on for this page. */
  readonly visible = $derived(this.probed && this.vrReady && this.flagOn);

  /** Once, at mount. No-op without WebXR. */
  probe(nav: { xr?: XRSystem | undefined } | undefined = navigator): void {
    void xrCapability({ navigator: nav }).then((capability) => {
      this.vrReady = capability === 'vr-ready';
      this.probed = true;
    });
  }
}

let started: Promise<XRSession | null> | null = null;
let session: XRSession | null = null;

/** The session is gone (headset exit, refusal): the next VR press asks again. */
const forget = (request: Promise<XRSession | null> | null): void => {
  if (started !== request) return;
  started = null;
  session = null;
};

const openSession = (xr: XRSystem): Promise<XRSession | null> => {
  const request: Promise<XRSession | null> = xr
    .requestSession('immersive-vr', { requiredFeatures: ['webgpu'], optionalFeatures: ['layers'] })
    .then(
      (next) => {
        if (started === request) session = next;
        next.addEventListener('end', () => forget(request));
        return next;
      },
      () => {
        forget(request);
        publishXrState({ state: 'failed' });
        return null;
      },
    );
  return request;
};

/** Inside the Start tap: an immersive session can only be asked for from a gesture. Idempotent until ended. */
export const requestVrSession = (xr: XRSystem | undefined): Promise<XRSession | null> => {
  started ??= xr ? openSession(xr) : Promise.resolve(null);
  return started;
};

/** A start was pressed: the VR buttons open a session, the flat ones close any an earlier press left. */
export const beginStart = (inVr: boolean, xr: XRSystem | undefined): void => {
  if (inVr) void requestVrSession(xr);
  else endVrSession();
};

/** What the row page hands its canvas host; null when no session was asked for. */
export const takeVrSession = (): Promise<XRSession | null> | null => started;

/** The row is left: close what the tap opened, also if it resolves later. */
export const endVrSession = (): void => {
  const opened = started;
  const live = session;
  started = null;
  session = null;
  if (live) void live.end();
  else void opened?.then((next) => next?.end());
};

/** Tests only. */
export const resetVrSessionForTests = (): void => {
  started = null;
  session = null;
};
