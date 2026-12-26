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
// height `eyeY`, looking at `at`. Never read without `testSeamsEnabled`.
// ============================================================================

import { testSeamsEnabled } from '../../deployEnv';
import type { Vec3 } from '../math/vec3';

export interface CameraAim {
  at: [number, number, number];
  distanceM: number;
  eyeY: number;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** The aim a lab spec asked for, or `null`. */
export const readCameraAim = (host: unknown): CameraAim | null => {
  if (!testSeamsEnabled(host) || typeof host !== 'object' || host === null || !('__ROWER3D_CAMERA_AIM' in host)) return null;
  const raw: unknown = host.__ROWER3D_CAMERA_AIM;
  if (typeof raw !== 'object' || raw === null || !('at' in raw) || !('distanceM' in raw) || !('eyeY' in raw)) return null;
  const { at, distanceM, eyeY } = raw;
  if (!Array.isArray(at) || at.length !== 3) return null;
  const [x, y, z]: unknown[] = at;
  if (!finite(x) || !finite(y) || !finite(z) || !finite(distanceM) || !(distanceM > 0) || !finite(eyeY)) return null;
  return { at: [x, y, z], distanceM, eyeY };
};

/** Re-aim the applied camera at the lab's target, when one is set. */
export const aimCamera = (
  applied: { position: Vec3; lookAt: Vec3 },
  boat: Vec3,
  host: unknown = globalThis,
): void => {
  const aim = readCameraAim(host);
  if (aim === null) return;
  const [x, y, z] = aim.at;
  let dx = boat[0]! - x;
  let dz = boat[2]! - z;
  const d = Math.hypot(dx, dz);
  if (d > 1e-6) {
    dx /= d;
    dz /= d;
  } else {
    dx = 1;
    dz = 0;
  }
  applied.position[0] = x + dx * aim.distanceM;
  applied.position[1] = aim.eyeY;
  applied.position[2] = z + dz * aim.distanceM;
  applied.lookAt[0] = x;
  applied.lookAt[1] = y;
  applied.lookAt[2] = z;
};
