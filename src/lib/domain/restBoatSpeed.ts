/**
 * #1139 FR3 — on a rest segment the rower stops pulling and the boat drifts
 * to a stop. A step change from racing speed to zero looks jarring and
 * doesn't match the physics; this module models the drift as exponential
 * decay toward zero.
 *
 * The acceptance scenario asks that "the boat speed is 0 within 5 s of a
 * rest starting". Mathematically no exponential ever reaches zero, so the
 * constant is chosen so the speed is below 1 % of the starting speed by
 * 5 s — the engine's `metres per frame` resolution rounds the rest to zero
 * below that fraction.
 *
 * Pure throughout, so the UI, the ghost scheduler, and any simulator can
 * share one answer.
 */

/**
 * Exponential time constant τ such that `exp(-REST_TARGET_SECONDS / τ)` ≈ 0.01.
 * `-5 / ln(0.01) ≈ 1.085` so a five-second rest cuts speed to 1 %.
 */
export const REST_DECAY_TIME_CONSTANT_SEC = 5 / Math.log(100);

/** How long after a rest starts the boat is considered at rest for the AC. */
export const REST_TARGET_SECONDS = 5;

/**
 * The boat's speed `t` seconds into a rest, given the speed it was holding
 * when the rest began. Negative `t` is treated as `0`.
 *
 * @param startSpeed non-negative m/s at the rest's start
 * @param secondsSinceRestStart seconds since the boundary into the rest
 */
export function restBoatSpeed(startSpeed: number, secondsSinceRestStart: number): number {
  if (!Number.isFinite(startSpeed) || startSpeed <= 0) return 0;
  const t = Math.max(0, secondsSinceRestStart);
  return startSpeed * Math.exp(-t / REST_DECAY_TIME_CONSTANT_SEC);
}

/**
 * Metres the boat drifts in the first `t` seconds of a rest: the integral of
 * {@link restBoatSpeed}, `v0·τ·(1 − e^(−t/τ))`. Tends to `v0·τ` (about 5.4 m
 * from 5 m/s), so the boat glides a boat-length and stops.
 */
export function restDriftDistance(startSpeed: number, secondsSinceRestStart: number): number {
  if (!Number.isFinite(startSpeed) || startSpeed <= 0) return 0;
  const t = Math.max(0, secondsSinceRestStart);
  const tau = REST_DECAY_TIME_CONSTANT_SEC;
  return startSpeed * tau * (1 - Math.exp(-t / tau));
}

/** #1139 FR3 — how far the hull swings off the course line while it rests (~6°). */
export const REST_YAW_MAX_RAD = 0.1;
/** Time constant of the swing into a rest: most of it within ~10 s. */
export const REST_YAW_TIME_CONSTANT_SEC = 3;
/** Time constant of straightening up once work resumes: the first strokes. */
export const REST_YAW_RECOVERY_TIME_CONSTANT_SEC = 1;

/** Yaw in radians `t` seconds into a rest: eases from 0 to {@link REST_YAW_MAX_RAD}. */
export function restYawRad(secondsIntoRest: number): number {
  const t = Number.isFinite(secondsIntoRest) ? Math.max(0, secondsIntoRest) : 0;
  return REST_YAW_MAX_RAD * (1 - Math.exp(-t / REST_YAW_TIME_CONSTANT_SEC));
}

/** Yaw `t` seconds after a rest ended at `yawAtEnd`: the boat straightens. */
export function restYawRecoveryRad(yawAtEnd: number, secondsSinceRestEnd: number): number {
  if (!Number.isFinite(yawAtEnd) || yawAtEnd <= 0) return 0;
  const t = Number.isFinite(secondsSinceRestEnd) ? Math.max(0, secondsSinceRestEnd) : 0;
  return yawAtEnd * Math.exp(-t / REST_YAW_RECOVERY_TIME_CONSTANT_SEC);
}
