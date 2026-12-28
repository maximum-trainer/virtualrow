/**
 * How the race ghost is drawn (#728 VP-10 FR2).
 *
 * The ghost was a pale translucent cyan hull over teal water: nearly
 * invisible. It now draws the player's own scull GLB (FR1) as a further
 * instance of each primitive, in one dark green, flat-lit and out of the
 * distance haze so it reads the same in every light, with a lime fresnel
 * rim. A pale ghost can't do it: tone-mapping caps a light colour near
 * sRGB 202 grey, about 2.3:1 on midday water and 1:1 at golden hour
 * (maintainer's laptop, 2026-11-22). The dark hull is solid, since 5% of the
 * water showing through cost dusk its 3:1, and sits 3:1 or more under
 * every preset's water. It is unlike every fleet hull colour.
 *
 * Past 30 m the boat is small on screen, so a marker with the gap floats
 * over it; `ghostMarker` places it.
 */

import type { Mat4 } from '../math/mat4';

export interface GhostScullStyle {
  /** Linear rgb, and the tint share. */
  readonly tint: readonly [number, number, number, number];
  readonly alpha: number;
  readonly rim: number;
  readonly flat: number;
  /** Share of the distance haze it takes. */
  readonly haze: number;
}

export const GHOST_SCULL_STYLE: GhostScullStyle = {
  tint: [0.004, 0.014, 0.006, 1],
  alpha: 1,
  rim: 0.35,
  flat: 1,
  haze: 0,
};

/** FR2: the marker shows once the ghost is more than this far away. */
export const GHOST_MARKER_MIN_GAP_M = 30;
/** Height above the ghost's waterline the marker points at, metres. */
const MARKER_HEIGHT_M = 2.5;

/**
 * #1191 FR6 — a name label floats above a ghost that is near enough to
 * read from the chase camera. Past this radius the gap marker takes
 * over; below it the player can see which boat is which.
 */
export const GHOST_LABEL_MAX_GAP_M = 150;
/** Height above the waterline the label floats at, metres. */
const LABEL_HEIGHT_M = 3.0;

/**
 * #1191 FR6 — a floating ghost label, in CSS px. Returned null when the
 * ghost is further than `GHOST_LABEL_MAX_GAP_M`, behind the camera, or
 * off the canvas. `color` is the slot hue (#1135) as a CSS colour so
 * the Svelte host can tint the chip without reaching into style tables.
 */
export interface GhostLabel {
  readonly slot: number;
  readonly x: number;
  readonly y: number;
  readonly text: string;
  readonly color: string;
}

/**
 * #1191 FR6 — where to draw a ghost's label, or null when it should not
 * show. `gapMeters` is rower − ghost; |gapMeters| ≤ 150 m is near
 * enough to label.
 */
export const ghostLabel = (input: {
  slot: number;
  text: string;
  color: string;
  ghostWorld: readonly [number, number, number];
  gapMeters: number;
  viewProj: Mat4;
  width: number;
  height: number;
}): GhostLabel | null => {
  const { slot, text, color, ghostWorld, gapMeters, viewProj: m, width, height } = input;
  if (!(Math.abs(gapMeters) <= GHOST_LABEL_MAX_GAP_M)) return null;
  if (!text) return null;
  const x = ghostWorld[0];
  const y = ghostWorld[1] + LABEL_HEIGHT_M;
  const z = ghostWorld[2];
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (!(w > 1e-6)) return null;
  const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
  const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  return {
    slot,
    x: ((nx + 1) / 2) * width,
    y: ((1 - ny) / 2) * height,
    text,
    color,
  };
};

export interface GhostMarker {
  /** CSS px from the canvas' top-left. */
  readonly x: number;
  readonly y: number;
  /** Whole metres between the boats. */
  readonly meters: number;
  /** The ghost leads. */
  readonly ahead: boolean;
}

/**
 * Where to draw the ghost's marker, or null when it should not show: the
 * ghost is within 30 m, behind the camera, or off the canvas.
 * `gapMeters` is rower minus ghost, so negative means the ghost leads.
 */
export const ghostMarker = (input: {
  ghostWorld: readonly [number, number, number];
  gapMeters: number;
  viewProj: Mat4;
  width: number;
  height: number;
}): GhostMarker | null => {
  const { ghostWorld, gapMeters, viewProj: m, width, height } = input;
  if (!(Math.abs(gapMeters) > GHOST_MARKER_MIN_GAP_M)) return null;
  const x = ghostWorld[0];
  const y = ghostWorld[1] + MARKER_HEIGHT_M;
  const z = ghostWorld[2];
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (!(w > 1e-6)) return null;
  const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
  const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  return {
    x: ((nx + 1) / 2) * width,
    y: ((1 - ny) / 2) * height,
    meters: Math.round(Math.abs(gapMeters)),
    ahead: gapMeters < 0,
  };
};
