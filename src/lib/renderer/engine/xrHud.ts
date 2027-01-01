import type { RideFrame } from './rideFrame';
import type { XrRigAnchor } from './xrRig';

export const XR_HUD_WIDTH = 1024;
export const XR_HUD_HEIGHT = 512;
export const XR_HUD_DISTANCE_M = 0.9;
export const XR_HUD_DROP_M = 0.25;
export const XR_HUD_TILT_RAD = (20 * Math.PI) / 180;
export const XR_HUD_WIDTH_M = 0.42;
export const XR_HUD_HEIGHT_M = 0.21;
/** A seated rower's eyes over the floor the reference space puts at the waterline. */
export const XR_EYE_HEIGHT_M = 1.2;

export interface XrHudValues {
  readonly paceSPer500: number;
  readonly cadence: number;
  readonly elapsedSeconds: number;
  readonly distanceMeters: number;
}

/** `NaN` for whatever the monitor has not produced. */
export const hudValuesFrom = (rideFrame: RideFrame | null): XrHudValues => ({
  paceSPer500: rideFrame?.paceSPer500 ?? Number.NaN,
  cadence: rideFrame?.cadence ?? Number.NaN,
  elapsedSeconds: rideFrame?.elapsedSeconds ?? Number.NaN,
  distanceMeters: rideFrame?.distanceMeters ?? Number.NaN,
});

export interface HudReadout {
  readonly split: string;
  readonly rate: string;
  readonly time: string;
  readonly distance: string;
}

/** Same shapes as the flat HUD (`formatTenths`, m:ss); an en dash stands in for a missing value. */
export const hudReadout = (values: XrHudValues): HudReadout => ({
  split: Number.isFinite(values.paceSPer500) ? hudTenths(values.paceSPer500) : '–:––.–',
  rate: Number.isFinite(values.cadence) ? String(Math.round(values.cadence)) : '–',
  time: Number.isFinite(values.elapsedSeconds)
    ? `${Math.floor(values.elapsedSeconds / 60)}:${String(Math.floor(values.elapsedSeconds % 60)).padStart(2, '0')}`
    : '–:––',
  distance: Number.isFinite(values.distanceMeters) ? `${Math.round(values.distanceMeters)} m` : '– m',
});

const hudTenths = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  return `${Math.floor(tenths / 600)}:${String(Math.floor((tenths % 600) / 10)).padStart(2, '0')}.${tenths % 10}`;
};

/** An opaque dark card, four centred tiles, labels over values. */
export const drawHudPanel = (ctx: CanvasRenderingContext2D, readout: HudReadout): void => {
  ctx.fillStyle = '#0b1620';
  ctx.fillRect(0, 0, XR_HUD_WIDTH, XR_HUD_HEIGHT);
  ctx.textAlign = 'center';
  const tiles: ReadonlyArray<readonly [string, string]> = [
    ['Split', readout.split],
    ['Rate', readout.rate],
    ['Time', readout.time],
    ['Distance', readout.distance],
  ];
  tiles.forEach(([label], i) => {
    ctx.fillStyle = 'rgba(214, 226, 236, 0.85)';
    ctx.font = '600 44px system-ui, sans-serif';
    ctx.fillText(label, XR_HUD_WIDTH * (i / 4 + 1 / 8), 150);
  });
  tiles.forEach(([, value], i) => {
    ctx.fillStyle = '#f4f8fb';
    ctx.font = '700 132px system-ui, sans-serif';
    ctx.fillText(value, XR_HUD_WIDTH * (i / 4 + 1 / 8), 330);
  });
};

export interface XrHudDeps {
  readonly device: GPUDevice;
  readonly binding: XRGPUBinding;
  readonly session: XRSession;
  /** Tests inject a canvas with a recording 2D context. */
  readonly makeCanvas?: () => HTMLCanvasElement | null;
}

export interface XrHud {
  readonly status: 'quad-layer' | 'unavailable';
  /** Called once the reference space exists: builds the quad when the session has the `layers` feature. */
  start(space: XRReferenceSpace): void;
  layers(): readonly XRQuadLayer[];
  update(xrFrame: XRFrame, values: XrHudValues, anchor: XrRigAnchor): void;
  dispose(): void;
}

interface HudPanel {
  readonly quad: XRQuadLayer;
  readonly texture: GPUTexture;
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
}

const PANEL_SIZE = { width: XR_HUD_WIDTH, height: XR_HUD_HEIGHT } as const;

const defaultCanvas = (): HTMLCanvasElement | null => {
  try {
    const el = document.createElement('canvas');
    el.width = XR_HUD_WIDTH;
    el.height = XR_HUD_HEIGHT;
    return el;
  } catch {
    return null;
  }
};

const createPanelTexture = (device: GPUDevice): GPUTexture =>
  device.createTexture({
    label: 'xr-hud',
    size: PANEL_SIZE,
    format: 'rgba8unorm',
    // COPY_DST: the canvas upload (copyExternalImageToTexture) demands it;
    // COPY_SRC: the per-frame copy into the quad layer's sub image.
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC | GPUTextureUsage.COPY_DST,
  });

const createPanelQuad = (binding: XRGPUBinding, space: XRReferenceSpace): XRQuadLayer =>
  binding.createQuadLayer({
    space,
    viewPixelWidth: XR_HUD_WIDTH,
    viewPixelHeight: XR_HUD_HEIGHT,
    layout: 'mono',
    transform: new XRRigidTransform(),
    width: XR_HUD_WIDTH_M,
    height: XR_HUD_HEIGHT_M,
    colorFormat: 'rgba8unorm',
    textureUsage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_DST,
  });

/** Null without the `layers` feature, a 2D canvas, or a working quad layer. */
const createPanel = (deps: XrHudDeps, space: XRReferenceSpace): HudPanel | null => {
  if (!deps.session.enabledFeatures?.includes('layers')) return null;
  const canvas = (deps.makeCanvas ?? defaultCanvas)();
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return null;
  let texture: GPUTexture | null = null;
  try {
    texture = createPanelTexture(deps.device);
    return { quad: createPanelQuad(deps.binding, space), texture, canvas, ctx };
  } catch {
    texture?.destroy();
    return null;
  }
};

const sameReadout = (a: HudReadout | null, b: HudReadout): boolean =>
  a !== null && a.split === b.split && a.rate === b.rate && a.time === b.time && a.distance === b.distance;

const hudTransform = (anchor: XrRigAnchor): XRRigidTransform => {
  const length = Math.hypot(anchor.forwardX, anchor.forwardZ) || 1;
  const fx = anchor.forwardX / length;
  const fz = anchor.forwardZ / length;
  // The quad shows its +Z face; yaw turns that face back at the seat,
  // and the tilt about the quad's own X leans its top away from the rower.
  const yaw = Math.atan2(-fx, -fz);
  const tilt = -XR_HUD_TILT_RAD;
  const sinY = Math.sin(yaw / 2);
  const cosY = Math.cos(yaw / 2);
  const sinP = Math.sin(tilt / 2);
  const cosP = Math.cos(tilt / 2);
  const orientation = { x: cosY * sinP, y: sinY * cosP, z: -sinY * sinP, w: cosY * cosP };
  const position = {
    x: anchor.x + fx * XR_HUD_DISTANCE_M,
    y: anchor.y + XR_EYE_HEIGHT_M - XR_HUD_DROP_M,
    z: anchor.z + fz * XR_HUD_DISTANCE_M,
    w: 1,
  };
  return new XRRigidTransform(position, orientation);
};

const uploadReadout = (device: GPUDevice, panel: HudPanel, readout: HudReadout): void => {
  drawHudPanel(panel.ctx, readout);
  device.queue.copyExternalImageToTexture(
    { source: panel.canvas, flipY: true },
    { texture: panel.texture },
    PANEL_SIZE,
  );
};

const copyPanel = (deps: XrHudDeps, panel: HudPanel, xrFrame: XRFrame): void => {
  const sub = deps.binding.getSubImage(panel.quad, xrFrame);
  const encoder = deps.device.createCommandEncoder({ label: 'xr-hud' });
  encoder.copyTextureToTexture({ texture: panel.texture }, { texture: sub.colorTexture }, PANEL_SIZE);
  deps.device.queue.submit([encoder.finish()]);
};

/**
 * The panel in front of the seat: a quad composition layer fed from a 2D
 * canvas. Values redraw the canvas only when one of the four readouts
 * changes; every update re-poses the quad and copies the panel into the
 * layer's sub image for this frame.
 */
export const createXrHud = (deps: XrHudDeps): XrHud => {
  let panel: HudPanel | null = null;
  let status: XrHud['status'] = 'unavailable';
  let last: HudReadout | null = null;
  return {
    get status() {
      return status;
    },
    start: (space) => {
      panel = createPanel(deps, space);
      if (panel) status = 'quad-layer';
    },
    layers: () => (panel ? [panel.quad] : []),
    update: (xrFrame, values, anchor) => {
      if (!panel) return;
      const readout = hudReadout(values);
      if (!sameReadout(last, readout)) {
        uploadReadout(deps.device, panel, readout);
        last = readout;
      }
      panel.quad.transform = hudTransform(anchor);
      copyPanel(deps, panel, xrFrame);
    },
    dispose: () => {
      panel?.quad.destroy();
      panel?.texture.destroy();
      panel = null;
    },
  };
};
