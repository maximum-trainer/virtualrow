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
