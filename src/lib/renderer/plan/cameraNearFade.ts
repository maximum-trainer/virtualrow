/**
 * Camera-near fade for fleet and ghost hulls (#1135 RV-16 FR2).
 *
 * In `screenshot-rower-3d-live-fleet.png` a yellow fleet hull fills the
 * lower-right quarter of the frame: a neighbour sat inside the chase
 * camera's near cone and blew out foreground. The fix is a geometric
 * fade: any hull whose centre lies within the first N metres of the
 * camera, inside a widening cone, collapses to a near-invisible alpha
 * so it stops dominating the frame. The pure function here is the one
 * the fleet/ghost loops call every frame; the N and the cone angle are
 * constants the AC pins (N = 6 m).
 */

export interface CameraCone {
  /** World position of the camera. */
  readonly camera: readonly [number, number, number];
  /** Unit forward vector, world space. */
  readonly forward: readonly [number, number, number];
  /** Metres: the near cone depth that triggers a fade. FR2 pins 6. */
  readonly nearMeters: number;
  /** Half-angle of the cone, radians. */
  readonly halfAngleRad: number;
}

/** FR2: the first 6 metres along the camera forward. */
export const CAMERA_NEAR_CONE_METERS = 6;
/** Chase camera half-FOV at mid tiers; 55° is a defensible cone for the fade. */
export const CAMERA_NEAR_CONE_HALF_ANGLE_RAD = (55 * Math.PI) / 180;
/** FR2: fade factor for a hull that intersects the near cone. */
export const CAMERA_NEAR_FADE_ALPHA = 0.2;

const dot3 = (
  a: readonly [number, number, number],
  b: readonly [number, number, number],
): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

const magnitude = (v: readonly [number, number, number]): number => Math.hypot(v[0], v[1], v[2]);

/**
 * Multiplier for a hull's alpha: 1 when outside the cone, `CAMERA_NEAR_FADE_ALPHA`
 * when the hull's centre is inside the first `nearMeters` of camera along
 * the forward axis, within the cone half-angle.
 *
 * `hullRadius` extends the trigger: any part of the hull inside the cone
 * fades the whole hull, so the fade kicks in just before the hull edge
 * crosses into the frame.
 */
export const cameraNearFadeAlpha = (
  cone: CameraCone,
  hullCentre: readonly [number, number, number],
  hullRadius: number,
): number => {
  const dx = hullCentre[0] - cone.camera[0];
  const dy = hullCentre[1] - cone.camera[1];
  const dz = hullCentre[2] - cone.camera[2];
  const forwardMag = magnitude(cone.forward);
  if (forwardMag < 1e-9) return 1;
  const fx = cone.forward[0] / forwardMag;
  const fy = cone.forward[1] / forwardMag;
  const fz = cone.forward[2] / forwardMag;
  const forwardDist = dx * fx + dy * fy + dz * fz;
  // Behind the camera or beyond the near cone (with a hullRadius slack)
  // -> no fade.
  if (forwardDist > cone.nearMeters + hullRadius) return 1;
  if (forwardDist < -hullRadius) return 1;
  // Radial distance from the camera axis.
  const radialSq =
    (dx - fx * forwardDist) ** 2 + (dy - fy * forwardDist) ** 2 + (dz - fz * forwardDist) ** 2;
  const radial = Math.sqrt(radialSq);
  const coneRadius = Math.max(0, forwardDist) * Math.tan(cone.halfAngleRad);
  if (radial > coneRadius + hullRadius) return 1;
  return CAMERA_NEAR_FADE_ALPHA;
};

/**
 * FR2 lane rule: within 15 m of the camera boat, lane spacing is at
 * least 8 m. Returns a lane offset (metres) nudged outward when the
 * caller's requested lane would be too close.
 */
export const MIN_NEAR_LANE_SPACING_M = 8;
export const NEAR_LANE_RADIUS_M = 15;

export const expandNearLane = (
  laneOffsetMeters: number,
  forwardDistanceMeters: number,
): number => {
  if (!Number.isFinite(laneOffsetMeters)) return laneOffsetMeters;
  if (Math.abs(forwardDistanceMeters) > NEAR_LANE_RADIUS_M) return laneOffsetMeters;
  const sign = laneOffsetMeters >= 0 ? 1 : -1;
  const min = MIN_NEAR_LANE_SPACING_M * sign;
  if (sign > 0) return Math.max(laneOffsetMeters, min);
  return Math.min(laneOffsetMeters, min);
};

export const _internal = { dot3 };
