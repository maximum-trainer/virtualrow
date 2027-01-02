// ============================================================================
// cameraAim — the gfx lab's aimed shot (`GFX_AIM`, test seams only).
//
// `GFX_FOCUS` parks the boat where it passes closest to a kit model, but the
// rig still looks along the course: a landmark 400 m inland (a chimney, a
// radio mast) stays a few pixels at the frame's edge. A spec sets
//
//   window.__ROWER3D_CAMERA_AIM = { at: [x, y, z], distanceM: 150, eyeY: 2 }
//
// and the camera stands `distanceM` from `at`, on the boat's side of it, at
// height `eyeY`, looking at `at`; a negative `distanceM` stands as far on
// the other side (a building's street front). An optional `turnDeg` walks the
// eye round the model by that angle, from +x toward +z, keeping its distance:
// a front that faces neither the boat nor away from it. An optional `from`,
// a unit direction in x-z (a focus spot's `front`), names the side to stand
// on in place of the boat's: the model's own street front. Never read without
// `testSeamsEnabled`.
//
// `{ boat: { eye: [port, up, ahead], look: [port, up, ahead], fov } }` frames
// the player's own boat instead, in metres from its middle: the crew, the
// hull and the blades are a few pixels in the rig's views.
// ============================================================================

import { testSeamsEnabled } from '../../deployEnv';
import type { Vec3 } from '../math/vec3';

export interface CameraAim {
  at: [number, number, number];
  distanceM: number;
  eyeY: number;
  /** Degrees to walk the eye round the model from the boat's side (+x toward +z); 0 when unset. */
  turnDeg?: number;
  /** The x-z direction from `at` to stand along in place of the boat's side. */
  from?: [number, number];
}

/** A close-up of the player's boat: offsets [port, up, toward the bow], metres. */
export interface BoatAim {
  eye: [number, number, number];
  look: [number, number, number];
  /** Vertical field of view, degrees. */
  fov: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

const rawAim = (host: unknown): object | null => {
  if (!testSeamsEnabled(host) || typeof host !== 'object' || host === null || !('__ROWER3D_CAMERA_AIM' in host)) return null;
  const raw: unknown = host.__ROWER3D_CAMERA_AIM;
  return typeof raw === 'object' ? raw : null;
};

const triple = (v: unknown): [number, number, number] | null => {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const [x, y, z]: unknown[] = v;
  return finite(x) && finite(y) && finite(z) ? [x, y, z] : null;
};

/** The boat close-up a lab spec asked for, or `null`. */
export const readBoatAim = (host: unknown): BoatAim | null => {
  const raw = rawAim(host);
  if (raw === null || !('boat' in raw)) return null;
  const boat = raw.boat;
  if (typeof boat !== 'object' || boat === null || !('eye' in boat) || !('look' in boat) || !('fov' in boat)) return null;
  const eye = triple(boat.eye);
  const look = triple(boat.look);
  if (!eye || !look || !finite(boat.fov) || !(boat.fov > 1 && boat.fov < 120)) return null;
  return { eye, look, fov: boat.fov };
};

/** The aim a lab spec asked for, or `null`. */
export const readCameraAim = (host: unknown): CameraAim | null => {
  const raw = rawAim(host);
  if (raw === null || !('at' in raw) || !('distanceM' in raw) || !('eyeY' in raw)) return null;
  const { at, distanceM, eyeY } = raw;
  const turnDeg: unknown = 'turnDeg' in raw ? raw.turnDeg : undefined;
  const from: unknown = 'from' in raw ? raw.from : undefined;
  const point = triple(at);
  if (!point || !finite(distanceM) || distanceM === 0 || !finite(eyeY)) return null;
  if (turnDeg !== undefined && !finite(turnDeg)) return null;
  let side: [number, number] | undefined;
  if (from !== undefined) {
    if (!Array.isArray(from) || from.length !== 2) return null;
    const [fx, fz]: unknown[] = from;
    if (!finite(fx) || !finite(fz) || Math.hypot(fx, fz) < 1e-6) return null;
    side = [fx, fz];
  }
  return {
    at: point,
    distanceM,
    eyeY,
    ...(turnDeg === undefined ? {} : { turnDeg }),
    ...(side === undefined ? {} : { from: side }),
  };
};

/**
 * Re-aim the applied camera at the lab's target, when one is set. True for a
 * close-up, which fills the whole canvas: the HUD's insets do not apply.
 */
export const aimCamera = (
  applied: { position: Vec3; lookAt: Vec3; fov?: number },
  boat: Vec3,
  /** The boat's direction of travel, for a close-up of it. */
  travel: ArrayLike<number> = [0, 0, 1],
  host: unknown = globalThis,
): boolean => {
  const close = readBoatAim(host);
  if (close !== null) {
    const l = Math.hypot(travel[0]!, travel[2]!) || 1;
    const fx = travel[0]! / l;
    const fz = travel[2]! / l;
    const place = (out: Vec3, [side, up, ahead]: BoatAim['eye']): void => {
      out[0] = boat[0]! + fz * side + fx * ahead;
      out[1] = boat[1]! + up;
      out[2] = boat[2]! - fx * side + fz * ahead;
    };
    place(applied.position, close.eye);
    place(applied.lookAt, close.look);
    applied.fov = close.fov;
    return true;
  }
  const aim = readCameraAim(host);
  if (aim === null) return false;
  const [x, y, z] = aim.at;
  let dx = aim.from ? aim.from[0] : boat[0]! - x;
  let dz = aim.from ? aim.from[1] : boat[2]! - z;
  const d = Math.hypot(dx, dz);
  if (d > 1e-6) {
    dx /= d;
    dz /= d;
  } else {
    dx = 1;
    dz = 0;
  }
  if (aim.turnDeg !== undefined && aim.turnDeg !== 0) {
    const t = (aim.turnDeg * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    [dx, dz] = [dx * c - dz * s, dx * s + dz * c];
  }
  applied.position[0] = x + dx * aim.distanceM;
  applied.position[1] = aim.eyeY;
  applied.position[2] = z + dz * aim.distanceM;
  applied.lookAt[0] = x;
  applied.lookAt[1] = y;
  applied.lookAt[2] = z;
  return false;
};
