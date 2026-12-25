/**
 * #731 VP-13 FR1/FR2/FR4 — the canvas backing store follows the display's
 * device pixel ratio, within the tier's cap and pixel ceiling.
 */

import type { BuildingTierCaps } from './tierCaps';
import type { AntialiasMode } from './msaa';

export type SurfaceCaps = Pick<BuildingTierCaps, 'maxPixelRatio' | 'maxBackingPixels'>;

export interface BackingSize {
  /** Backing pixels per CSS pixel actually used. */
  scale: number;
  width: number;
  height: number;
}

/**
 * The backing size for a `cssWidth` x `cssHeight` canvas on a display of
 * `dpr`: CSS size x min(dpr, cap). Over the tier's pixel ceiling the scale
 * is lowered to fit (never cropped), but not below 1 (or the dpr, if that
 * is lower): a big monitor keeps the resolution it had before #731.
 */
export const backingSizeFor = (
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  caps: SurfaceCaps,
): BackingSize => {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const floor = Math.min(1, ratio);
  let scale = Math.min(ratio, caps.maxPixelRatio);
  // Over the ceiling, round down so the backing area stays inside it; the
  // scale never drops below min(1, dpr), so the size stays at the CSS size.
  let round = Math.round;
  if (w * h * scale * scale > caps.maxBackingPixels) {
    scale = Math.max(floor, Math.sqrt(caps.maxBackingPixels / (w * h)));
    round = Math.floor;
  }
  return {
    scale,
    width: Math.max(1, round(w * scale)),
    height: Math.max(1, round(h * scale)),
  };
};

/**
 * `upscale-sharp` — the most a presented canvas takes from the device pixel
 * ratio, and its pixel ceiling (a 1440p phone is held near 1080p).
 */
export const UPSCALE_MAX_DPR = 3;
export const UPSCALE_MAX_PIXELS = 4_200_000;

/**
 * `upscale-sharp` — the size the canvas presents at, the scene drawn at
 * `internal` and upscaled to it by the engine's own filter instead of the
 * browser's bilinear stretch: CSS × min(dpr, 3), under the pixel ceiling,
 * never smaller than what was drawn.
 */
export const outputSizeFor = (
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  internal: { width: number; height: number },
): { width: number; height: number } => {
  const w = Math.max(1, cssWidth);
  const h = Math.max(1, cssHeight);
  const ratio = Math.min(Number.isFinite(dpr) && dpr > 0 ? dpr : 1, UPSCALE_MAX_DPR);
  let width = Math.round(w * ratio);
  let height = Math.round(h * ratio);
  if (width * height > UPSCALE_MAX_PIXELS) {
    const fit = Math.sqrt(UPSCALE_MAX_PIXELS / (w * h));
    width = Math.floor(w * fit);
    height = Math.floor(h * fit);
  }
  if (width <= internal.width || height <= internal.height) return { width: internal.width, height: internal.height };
  return { width, height };
};

/**
 * #731 FR8 — a test's `__VIRTUALROW_DPR_CAP` in place of the tier's ratio
 * cap. Anything but a positive finite number leaves the caps as they are.
 */
export const withDprCap = <C extends SurfaceCaps>(caps: C, override: unknown): C =>
  typeof override === 'number' && Number.isFinite(override) && override > 0 ? { ...caps, maxPixelRatio: override } : caps;

/** What `__ROWER3D_SURFACE` publishes (FR4). */
export interface Rower3DSurface {
  cssWidth: number;
  cssHeight: number;
  devicePixelRatio: number;
  scale: number;
  width: number;
  height: number;
  antialias: AntialiasMode;
  /** `upscale-sharp` — the canvas's own size, where the scene is upscaled to it. */
  outputWidth?: number;
  outputHeight?: number;
  /** #1187 FR5 — the render scale drawn now (the governor's, mid-ramp included). */
  renderScale: number;
  /** #1187 FR5 — the governor's steps this row, cascades shed, and whether the next row drops a tier. */
  governorSteps: number;
  cascadesShed: number;
  tierDropDue: boolean;
  /** `governor-detail` — the share of its draw distance ground detail is drawn to now (1: all of it). */
  detailScale: number;
}

/**
 * FR2 — the latest size a ResizeObserver reported for the canvas, read once
 * a frame. `devicePixels` is the exact device-pixel box where the browser
 * reports `devicePixelContentBoxSize`; with a scale equal to the dpr the
 * backing store takes it as-is, so a fractional dpr lands on whole pixels.
 */
export interface ObservedCanvasSize {
  cssWidth: number;
  cssHeight: number;
  devicePixels: { width: number; height: number } | null;
}

export const observeCanvasSize = (
  canvas: HTMLCanvasElement,
  onChange: (size: ObservedCanvasSize) => void,
): (() => void) => {
  const RO = (globalThis as { ResizeObserver?: typeof ResizeObserver }).ResizeObserver;
  if (!RO) return () => undefined;
  const observer = new RO((entries) => {
    const entry = entries[entries.length - 1];
    if (!entry) return;
    const box = entry.contentBoxSize?.[0];
    const dev = entry.devicePixelContentBoxSize?.[0];
    onChange({
      cssWidth: box ? box.inlineSize : entry.contentRect.width,
      cssHeight: box ? box.blockSize : entry.contentRect.height,
      devicePixels: dev ? { width: dev.inlineSize, height: dev.blockSize } : null,
    });
  });
  try {
    observer.observe(canvas, { box: 'device-pixel-content-box' });
  } catch {
    observer.observe(canvas);
  }
  return () => observer.disconnect();
};

/** FR1 + FR2: the backing size for an observed canvas. */
export const backingSizeForObserved = (
  observed: ObservedCanvasSize,
  dpr: number,
  caps: SurfaceCaps,
): BackingSize => {
  const size = backingSizeFor(observed.cssWidth, observed.cssHeight, dpr, caps);
  // The device-pixel box is only taken where it agrees with the CSS box times
  // the dpr: under device emulation Chrome reports the CSS size there, and a
  // backing store at 1x would claim a scale it does not have.
  const dev = observed.devicePixels;
  const agrees =
    !!dev &&
    Math.abs(dev.width - size.width) <= Math.ceil(dpr) &&
    Math.abs(dev.height - size.height) <= Math.ceil(dpr);
  if (dev && agrees && Math.abs(size.scale - dpr) < 1e-6) {
    return { scale: size.scale, width: Math.max(1, dev.width), height: Math.max(1, dev.height) };
  }
  return size;
};
