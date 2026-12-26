/**
 * The ride camera's clip range, in one place so geometry that has to reach
 * the horizon (`plan/groundPlane.ts`) can be sized against it.
 */
export const CAMERA_NEAR_M = 0.1;
/**
 * #725 FR9 — 5 km, so the distant silhouettes at about 4 km are drawn
 * (it was 2 km). The landscape fetched around the course does not grow
 * with it (`LANDSCAPE_REACH_M`).
 */
export const CAMERA_FAR_M = 5000;

/**
 * `depth-near` (docs/graphics-roadmap.md) — standard-Z depth32float resolves
 * about near × d² / 2²³ m at distance d: with 0.1 m, 20 cm at 600 m, where
 * window panes merge into their walls. 0.5 m is five times finer at every
 * distance. Not in the cockpit: the eye sits in the rower's head, the hands
 * come to within 0.3 m of it.
 */
export const CAMERA_NEAR_PRECISE_M = 0.5;

export const cameraNearFor = (view: string, graphics: { readonly 'depth-near'?: boolean } | undefined): number =>
  graphics?.['depth-near'] === true && view !== 'cockpit' ? CAMERA_NEAR_PRECISE_M : CAMERA_NEAR_M;

/** The near plane a standard-Z perspective (`mat4Perspective`) was built with. */
export const nearFromProjection = (proj: ArrayLike<number>): number => proj[14]! / proj[10]!;

/**
 * SSAO and DOF were tuned in raw depth at {@link CAMERA_NEAR_M}. 1 − depth
 * runs as near / distance, so at another near plane the same look needs the
 * SSAO strength divided by the ratio, and DOF's distance from 1 and its range
 * multiplied by it. Pure.
 */
export const depthTunedUniforms = (near: number): { ssaoStrength: number; dofFocusDepth: number; dofFocusRange: number } => {
  const k = near / CAMERA_NEAR_M;
  return { ssaoStrength: 4 / k, dofFocusDepth: 1 - 0.005 * k, dofFocusRange: 0.004 * k };
};
