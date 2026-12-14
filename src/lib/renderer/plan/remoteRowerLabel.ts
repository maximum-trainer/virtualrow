/**
 * #438 FR5 / AC4 — a remote rower's name chip, in CSS px.
 *
 * Dan (12-13): drawn like the #1191 ghost labels, a chip the host floats over
 * the canvas, not an engine text pass. The chip sits above the hull,
 * full-strength within `REMOTE_LABEL_FADE_FROM_M`, fading to nothing at
 * `REMOTE_LABEL_MAX_GAP_M` (~200 m), and follows the hull's own stale fade.
 * Null when the boat is behind the camera or off the canvas, so a chip never
 * sits in the rower's forward view for a boat they cannot see.
 */
import type { Mat4 } from '../math/mat4';

export const REMOTE_LABEL_MAX_GAP_M = 200;
export const REMOTE_LABEL_FADE_FROM_M = 120;
/** Height above the waterline the chip floats at, metres (as the ghost label). */
const LABEL_HEIGHT_M = 3.0;
const MIN_OPACITY = 0.02;

export interface RemoteRowerLabel {
  /** The rower's opaque player id: a stable key for the host. */
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
  /** 0..1. */
  readonly opacity: number;
  /** #1409 (RR-12) FR4 — the crew's race colour, the chip's border. */
  readonly colour?: string;
}

export const remoteRowerLabel = (input: {
  playerId: string;
  displayName: string;
  world: readonly [number, number, number];
  /** Local − remote metres along the route. */
  gapMeters: number;
  /** The hull's stale-fade alpha, 0..1. */
  alpha: number;
  /** #1409 FR4 — the crew's race colour (`#RRGGBB`), if racing. */
  colour?: string;
  viewProj: Mat4;
  width: number;
  height: number;
}): RemoteRowerLabel | null => {
  const { playerId, displayName, world, gapMeters, alpha, viewProj: m, width, height } = input;
  const gap = Math.abs(gapMeters);
  if (!(gap <= REMOTE_LABEL_MAX_GAP_M)) return null;
  const fade = gap <= REMOTE_LABEL_FADE_FROM_M ? 1 : 1 - (gap - REMOTE_LABEL_FADE_FROM_M) / (REMOTE_LABEL_MAX_GAP_M - REMOTE_LABEL_FADE_FROM_M);
  const opacity = Math.max(0, Math.min(1, fade)) * Math.max(0, Math.min(1, Number.isFinite(alpha) ? alpha : 0));
  if (opacity < MIN_OPACITY) return null;
  const x = world[0];
  const y = world[1] + LABEL_HEIGHT_M;
  const z = world[2];
  const w = m[3]! * x + m[7]! * y + m[11]! * z + m[15]!;
  if (!(w > 1e-6)) return null;
  const nx = (m[0]! * x + m[4]! * y + m[8]! * z + m[12]!) / w;
  const ny = (m[1]! * x + m[5]! * y + m[9]! * z + m[13]!) / w;
  if (Math.abs(nx) > 1 || Math.abs(ny) > 1) return null;
  const name = displayName.trim();
  return {
    id: playerId,
    x: ((nx + 1) / 2) * width,
    y: ((1 - ny) / 2) * height,
    text: name.length > 0 ? name : 'Guest',
    opacity,
    ...(input.colour !== undefined && /^#[0-9a-fA-F]{6}$/.test(input.colour) ? { colour: input.colour } : {}),
  };
};
