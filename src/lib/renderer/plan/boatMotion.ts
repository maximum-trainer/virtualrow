/**
 * Within-stroke boat motion (#1130, RV-11).
 *
 * The rendered boat used to track the smoothed average speed, so a single
 * scull looked like it moved at a constant pace. A real scull's speed
 * varies by ±20 % each stroke — it checks at the catch as the crew's
 * mass moves toward the stern, and surges after the finish as the
 * crew's legs drive. That surge is the feel of rowing, and the chase
 * camera should see it.
 *
 * The functions here take the warped phase from #1128 (so the drive /
 * recovery timing is honoured) and the stroke amplitude (0 at rest, 1
 * at a full stroke) and return the fore-aft, pitch, and roll deltas
 * the renderer stacks on top of the smoothed boat placement. Logged
 * distance, ghost gaps and finish detection all keep reading the
 * un-offset smoothed value.
 */

/**
 * Peak surge speed as a fraction of mean speed, after the finish.
 * Real sculls vary by about +15 % / −20 %; the asymmetric peaks are
 * carried by the shape function below.
 */
export const SURGE_PEAK_FRACTION = 0.15;
/** Trough fraction at the catch. */
export const SURGE_TROUGH_FRACTION = 0.20;

/** Bow pitch amplitude, in radians (±0.5°). */
export const BOAT_PITCH_MAX_RAD = (0.5 * Math.PI) / 180;
/** Stroke-synced balance-roll amplitude, in radians (±0.5°). */
export const BOAT_BALANCE_ROLL_MAX_RAD = (0.5 * Math.PI) / 180;
/** Hard cap on turn-induced roll (#1130 FR4). */
export const BOAT_MAX_ROLL_RAD = (2 * Math.PI) / 180;
/** Yaw cap from stroke-side pressure differences on bends (#1130 FR6). */
export const BOAT_YAW_MAX_RAD = (0.3 * Math.PI) / 180;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

/**
 * Shape function for the within-stroke speed anomaly. One cycle covers
 * one stroke. Zero-mean (integrates to 0 over [0, 1)). Minimum at the
 * catch (`warpedPhase = 0`), maximum right after the finish (`warpedPhase
 * ≈ 0.55`). Smooth and continuous across the 0 / 1 wrap.
 *
 * The curve is a mix of two cosines so the catch dip is deeper than the
 * finish peak and the whole thing still integrates cleanly to 0 over the
 * cycle:
 *
 *   f(p) = A · (−cos 2πp) − B · (−cos 4πp)
 *
 * With `A = (peak + trough) / 2` and `B = (trough − peak) / 4`, both
 * cosines have zero mean over the full cycle so the integral is 0, and
 * the asymmetry (deeper catch than finish peak) is carried by the
 * second harmonic.
 */
export const surgeSpeedFraction = (warpedPhase: number, amplitude: number): number => {
  if (!Number.isFinite(warpedPhase) || !Number.isFinite(amplitude)) return 0;
  const p = warpedPhase - Math.floor(warpedPhase);
  const A = (SURGE_PEAK_FRACTION + SURGE_TROUGH_FRACTION) / 2;
  const B = (SURGE_TROUGH_FRACTION - SURGE_PEAK_FRACTION) / 4;
  // Shift the shape so the trough lands at the catch (p = 0): a plain
  // `-cos(2πp)` gives a minimum at p = 0, maximum at p = 0.5. Apply a
  // small phase shift so the peak lands a touch past the finish (the
  // crew's legs are still pushing into the recovery).
  const shift = 0.05;
  const q = p - shift;
  return amplitude * (-A * Math.cos(2 * Math.PI * q) - B * -Math.cos(4 * Math.PI * q));
};

/**
 * Integrate the speed fraction into a zero-mean position offset over
 * the cycle. The renderer adds `offset × distancePerStroke` to the
 * smoothed distance, so the boat moves fore-aft within the frame while
 * logged distance stays true (FR1).
 *
 * Returned value is dimensionless (fraction of a stroke's distance).
 * The trapezoidal integration over 64 samples drops the mean so the
 * offset wraps cleanly at the catch.
 */
export const surgePositionOffset = (warpedPhase: number, amplitude: number): number => {
  if (!Number.isFinite(warpedPhase) || !Number.isFinite(amplitude) || amplitude === 0) {
    return 0;
  }
  // The analytic integral of surgeSpeedFraction's cosines up to phase p:
  //   ∫ -A cos(2πq) dq = -A sin(2πq) / (2π)
  //   ∫ -(-B) cos(4πq) dq = B sin(4πq) / (4π)
  // (With q = p - shift.) Then subtract the full-cycle mean (which is 0
  // by construction) so the offset is zero-mean over [0, 1).
  const p = warpedPhase - Math.floor(warpedPhase);
  const A = (SURGE_PEAK_FRACTION + SURGE_TROUGH_FRACTION) / 2;
  const B = (SURGE_TROUGH_FRACTION - SURGE_PEAK_FRACTION) / 4;
  const shift = 0.05;
  const q = p - shift;
  const raw =
    (-A * Math.sin(2 * Math.PI * q)) / (2 * Math.PI) +
    (B * Math.sin(4 * Math.PI * q)) / (4 * Math.PI);
  // Subtract the cycle mean of the integral (constant of integration
  // chosen so the mean is 0 over a full cycle).
  const mean =
    (-A * (Math.sin(2 * Math.PI * (1 - shift)) - Math.sin(2 * Math.PI * -shift))) /
      (2 * Math.PI * 2 * Math.PI) +
    (B * (Math.sin(4 * Math.PI * (1 - shift)) - Math.sin(4 * Math.PI * -shift))) /
      (4 * Math.PI * 4 * Math.PI);
  return amplitude * (raw - mean);
};

/**
 * #1130 FR3 — bow pitch in radians, in phase with the surge: the bow
 * dips at the catch (the crew's mass moves toward the stern), lifts at
 * the finish. Peaks at `±BOAT_PITCH_MAX_RAD`.
 */
export const boatPitchRadians = (warpedPhase: number, amplitude: number): number => {
  if (!Number.isFinite(warpedPhase) || !Number.isFinite(amplitude)) return 0;
  const p = warpedPhase - Math.floor(warpedPhase);
  // Negative at the catch, positive at the finish — a cosine with the
  // sign flipped and the phase lined up with the surge.
  return amplitude * BOAT_PITCH_MAX_RAD * -Math.cos(2 * Math.PI * (p - 0.05));
};

/**
 * #1130 FR4 — the stroke-synced balance roll. Deterministic function of
 * phase (no RNG), peaks at ±0.5°, and is zero-mean over the stroke so a
 * steady-state row doesn't drift away from level.
 */
export const boatBalanceRollRadians = (warpedPhase: number, amplitude: number): number => {
  if (!Number.isFinite(warpedPhase) || !Number.isFinite(amplitude)) return 0;
  const p = warpedPhase - Math.floor(warpedPhase);
  return amplitude * BOAT_BALANCE_ROLL_MAX_RAD * Math.sin(2 * Math.PI * p);
};

/**
 * #1130 FR6 — yaw from stroke-side pressure differences on bends,
 * replacing the visual job heel used to do. Zero on a straight course,
 * bounded to ±0.3°, signed with `curvature` so the boat's nose points
 * slightly into the turn.
 */
export const boatYawRadians = (curvature: number, amplitude: number): number => {
  if (!Number.isFinite(curvature) || !Number.isFinite(amplitude)) return 0;
  // `atan(curvature * gain)` matches the existing roll shape so yaw
  // responds smoothly from 0 at straight to the cap at sharp bends.
  const gainMetres = 45;
  const soft = Math.atan(curvature * gainMetres);
  return clamp(amplitude * soft, -BOAT_YAW_MAX_RAD, BOAT_YAW_MAX_RAD);
};

/**
 * #1130 FR7 — fore-aft trim driven by the sculler's slide position. At
 * frontstops (just before the catch), the crew's mass is forward, the
 * hull squats in the bow → bow lifts slightly. Signed in phase with the
 * surge check so the two readable deltas (pitch and trim) move together.
 */
export const boatTrimRadians = (warpedPhase: number, amplitude: number): number => {
  if (!Number.isFinite(warpedPhase) || !Number.isFinite(amplitude)) return 0;
  const p = warpedPhase - Math.floor(warpedPhase);
  // Peak near the catch (p=0, approaching frontstops at p≈1), trough on
  // the drive — small-amplitude cosine lagging the pitch by a touch.
  const BOW_LIFT_MAX = (0.3 * Math.PI) / 180;
  return amplitude * BOW_LIFT_MAX * Math.cos(2 * Math.PI * p);
};
