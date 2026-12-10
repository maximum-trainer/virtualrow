/**
 * Shadow caster distance clamp and grazing-angle fade (#1135 RV-16 FR3).
 *
 * `screenshot-rower-3d-shadows.png` shows dark streaks on the water on
 * the left: shadows from distant casters stretched by grazing-angle
 * projection. Two levers close the AC "no shadow on water extends more
 * than 60 m from its caster":
 *
 * - A per-cascade distance clamp on the caster list. Beyond the
 *   cascade's far distance the caster drops out, so its shadow doesn't
 *   stretch across the far plane. `shadowCasterDistanceLimit` is the
 *   predicate the shadow stage uses to filter per cascade.
 * - A grazing-angle fade in the water pass: when `N · L < 0.15`, the
 *   shadow contribution is smoothstepped to zero before 0 so a shadow
 *   at a shallow angle melts into the water rather than drawing as a
 *   near-black streak.
 *
 * Both are pure functions. The WGSL water pass applies the fade via
 * the same formula; the unit tests pin the law.
 */

/** FR3: a shadow longer than 60 m from its caster is forbidden by the AC. */
export const MAX_SHADOW_ON_WATER_METERS = 60;
/** FR3 grazing threshold: when N·L drops below this, fade out. */
export const SHADOW_GRAZING_N_DOT_L_MIN = 0.15;
/** Above this N·L the shadow draws at full strength. */
export const SHADOW_GRAZING_N_DOT_L_FULL = 0.3;

const smoothstep = (edge0: number, edge1: number, x: number): number => {
  if (edge0 === edge1) return x < edge0 ? 0 : 1;
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

/**
 * The shadow-on-water strength at a given grazing cosine. `nDotL = 1`
 * is sun overhead; `nDotL ≤ 0` means the surface faces away from the
 * sun and gets no shadow stretch. Below `SHADOW_GRAZING_N_DOT_L_MIN`
 * the shadow fades to zero over a small band.
 */
export const shadowOnWaterStrength = (nDotL: number): number => {
  if (nDotL <= 0) return 0;
  return smoothstep(SHADOW_GRAZING_N_DOT_L_MIN, SHADOW_GRAZING_N_DOT_L_FULL, nDotL);
};

/**
 * Per-cascade caster filter. A caster at horizontal distance
 * `distanceFromCameraMeters` beyond the cascade's far plane is dropped.
 */
export const shadowCasterInCascade = (
  distanceFromCameraMeters: number,
  cascadeFarMeters: number,
): boolean => distanceFromCameraMeters <= cascadeFarMeters;

/**
 * The maximum caster-to-contact distance the AC allows on water. Any
 * caster whose own distance from the camera plus its projected shadow
 * length exceeds this is contributing to the streak bug.
 */
export const shadowFitsOnWater = (
  casterHeightMeters: number,
  nDotL: number,
): boolean => {
  if (nDotL <= 0) return true;
  // Projected length = height / tan(elevation); for grazing angles that
  // explodes, which is exactly the bug. The AC caps it at 60 m.
  const elevationRad = Math.asin(Math.min(1, Math.max(-1, nDotL)));
  const tanE = Math.tan(elevationRad);
  if (tanE <= 1e-6) return false;
  const projected = casterHeightMeters / tanE;
  return projected <= MAX_SHADOW_ON_WATER_METERS;
};
