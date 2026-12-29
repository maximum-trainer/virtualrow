/**
 * Oar blade motion through the water (#1129, RV-10 / V-11).
 *
 * The oar used to swing only about its vertical pin (`scullInstances.ts`
 * sweep), with a fixed 10° droop, so the blade never left the water and
 * never squared or feathered. This module adds the two rotations a real
 * oar does on every stroke:
 *
 * - **Blade height** (rotation about the pin's fore-aft axis). The spoon
 *   is fully buried on the drive, extracts over the first 8% of the
 *   recovery, clears the water by ~0.12 m through mid-recovery, and drops
 *   in over the last 5% before the next catch.
 * - **Feather** (rotation about the oar's shaft). The blade is square
 *   (0°) through the drive, rotates to 90° right after extraction, and
 *   rolls back to square over the last 20% of the recovery.
 *
 * All functions are pure. They read the warped phase from #1128
 * (`warpPhase(rawPhase, driveFraction)`), so the sub-phase boundaries
 * ("8% of the recovery", "last 20%") are naturally expressed in the
 * warped `[0.5, 1)` recovery window.
 */

/** Pin-to-spoon-centre distance on the kit oar (metres). */
export const BLADE_LEVER_ARM_M = 2.6;
/** Blade sinks ~0.15 m below the water surface on the drive. */
export const BLADE_DRIVE_DEPTH_M = 0.15;
/** Blade clears ~0.12 m above the surface on the recovery. */
export const BLADE_RECOVERY_CLEARANCE_M = 0.12;
/** Feather-axis angle of the blade in radians (90° = fully feathered). */
export const BLADE_FEATHER_MAX_RAD = Math.PI / 2;

/** Recovery sub-windows, as fractions of the recovery segment. */
export const EXTRACTION_FRAC = 0.08;
/** Blade rolls back to square over the last 20% before the catch. */
export const SQUARE_UP_FRAC = 0.20;
/** Blade drops in over the last 5% before the catch (quick knock-down). */
export const DROP_IN_FRAC = 0.05;

const clamp = (v: number, lo: number, hi: number): number =>
  Math.min(hi, Math.max(lo, v));

const easeInOutQuad = (x: number): number =>
  x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2;

/**
 * Where the stroke clock lands within the current drive/recovery segment.
 * Takes the WARPED phase (so `[0, 0.5)` is the drive and `[0.5, 1)` the
 * recovery, regardless of the actual drive fraction) and returns the
 * `[0, 1)` position along that segment plus a segment tag.
 */
export const strokeSegment = (warpedPhase: number): { segment: 'drive' | 'recovery'; localPhase: number } => {
  const p = warpedPhase - Math.floor(warpedPhase);
  if (p < 0.5) return { segment: 'drive', localPhase: p / 0.5 };
  return { segment: 'recovery', localPhase: (p - 0.5) / 0.5 };
};

/**
 * Blade centre height above the water, in metres. Negative values mean
 * submerged (drive depth). The curve:
 *
 *   drive               → -BLADE_DRIVE_DEPTH_M
 *   recovery [0, 0.08)  → ramps from -depth to +clearance (extraction)
 *   recovery [0.08, 0.95) → +clearance
 *   recovery [0.95, 1)  → ramps back to -depth (drop-in before catch)
 */
export const bladeHeightMeters = (warpedPhase: number): number => {
  const { segment, localPhase } = strokeSegment(warpedPhase);
  if (segment === 'drive') return -BLADE_DRIVE_DEPTH_M;
  if (localPhase < EXTRACTION_FRAC) {
    const t = localPhase / EXTRACTION_FRAC;
    return -BLADE_DRIVE_DEPTH_M + (BLADE_DRIVE_DEPTH_M + BLADE_RECOVERY_CLEARANCE_M) * easeInOutQuad(t);
  }
  const dropStart = 1 - DROP_IN_FRAC;
  if (localPhase < dropStart) return BLADE_RECOVERY_CLEARANCE_M;
  const t = (localPhase - dropStart) / DROP_IN_FRAC;
  return BLADE_RECOVERY_CLEARANCE_M - (BLADE_DRIVE_DEPTH_M + BLADE_RECOVERY_CLEARANCE_M) * easeInOutQuad(t);
};

/**
 * The height rotation about the pin's fore-aft axis (radians). Derived
 * from `bladeHeightMeters` divided by the blade's lever arm, so the two
 * calls stay physically consistent. Small-angle approximation is fine;
 * the maximum angle is ~arcsin(0.15 / 2.6) ≈ 3.3°.
 */
export const bladeHeightAngleRad = (warpedPhase: number): number => {
  const h = bladeHeightMeters(warpedPhase);
  return Math.asin(clamp(h / BLADE_LEVER_ARM_M, -1, 1));
};

/**
 * Feather angle (radians) about the oar shaft. 0 = square, π/2 = fully
 * feathered (blade face horizontal). Drive is always square; the blade
 * rotates to full feather right after extraction, holds through mid-
 * recovery, and rolls back to square over the final `SQUARE_UP_FRAC`.
 */
export const featherAngleRad = (warpedPhase: number): number => {
  const { segment, localPhase } = strokeSegment(warpedPhase);
  if (segment === 'drive') return 0;
  if (localPhase < EXTRACTION_FRAC) {
    const t = localPhase / EXTRACTION_FRAC;
    return BLADE_FEATHER_MAX_RAD * easeInOutQuad(t);
  }
  const squareStart = 1 - SQUARE_UP_FRAC;
  if (localPhase < squareStart) return BLADE_FEATHER_MAX_RAD;
  const t = (localPhase - squareStart) / SQUARE_UP_FRAC;
  return BLADE_FEATHER_MAX_RAD * (1 - easeInOutQuad(t));
};

// --- `puppet-rower`: the blade a jointed crew carries ------------------------
//
// Heights are of the shaft line at the middle of the spoon over still water.
// The spoon hangs mostly below the shaft (6 cm above it, 17 cm below), so at
// -3 cm it is covered but for a sliver of its top edge at the catch, and goes
// under as the drive loads it; feathered, it is a flat plate and clears at +9 cm.

export const PUPPET_BLADE_DEPTH_M = 0.03;
export const PUPPET_BLADE_CLEARANCE_M = 0.1;
/** Of the recovery: the blade is lifted out square, and only then feathered. */
const LIFT_END = 0.1;
const FEATHER_START = 0.05;
const FEATHER_END = 0.2;
/** It is squared on the way forward, then dropped in. */
const SQUARE_START = 0.66;
const SQUARE_END = 0.9;
const DROP_START = 0.92;

const smooth01 = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

/** The spoon over the water, metres: under it for the drive, clear of it for the recovery. */
export const puppetBladeHeightM = (warpedPhase: number): number => {
  const { segment, localPhase: t } = strokeSegment(warpedPhase);
  const depth = -PUPPET_BLADE_DEPTH_M;
  // On the drive the handle rises a little through the middle, so the blade runs deepest there.
  if (segment === 'drive') return depth - 0.02 * Math.sin(Math.PI * t);
  const up = smooth01(0, LIFT_END, t) * (1 - smooth01(DROP_START, 1, t));
  return depth + (PUPPET_BLADE_CLEARANCE_M - depth) * up;
};

/** The feather about the shaft, radians: 0 square, pi/2 flat. */
export const puppetFeatherRad = (warpedPhase: number): number => {
  const { segment, localPhase: t } = strokeSegment(warpedPhase);
  if (segment === 'drive') return 0;
  return BLADE_FEATHER_MAX_RAD * smooth01(FEATHER_START, FEATHER_END, t) * (1 - smooth01(SQUARE_START, SQUARE_END, t));
};

/**
 * #1129 FR4 — puddle spacing along the course, in metres. A pair of
 * puddles is laid down at each extraction, so consecutive pairs are
 * separated by the boat's run per stroke:
 *
 *   speed (m/s) × stroke period (s) = speed × 60 / spm
 *
 * At 2:00 pace (500 m / 120 s = 4.1667 m/s) and 20 spm this is 12.5 m,
 * matching the AC.
 */
export const puddleSpacingMeters = (speedMps: number, cadenceSpm: number): number => {
  if (!Number.isFinite(speedMps) || speedMps <= 0) return 0;
  if (!Number.isFinite(cadenceSpm) || cadenceSpm <= 0) return 0;
  return (speedMps * 60) / cadenceSpm;
};

/** Reference speed at which the bow wave reaches full emission (2:00 pace, m/s). */
export const BOW_WAVE_FULL_SPEED_MPS = 500 / 120;

/**
 * #1129 FR7 — bow-wave emission intensity in `[0, 1]`, scaling with boat
 * speed. 0 at rest, 1 at ≥ 2:00 pace (≈ 4.17 m/s), linear in between.
 * Zero when the boat is stopped (`isMoving = false`), so a boat on hold
 * at the countdown shows no wake.
 */
export const bowWaveIntensity = (speedMps: number): number => {
  if (!Number.isFinite(speedMps) || speedMps <= 0) return 0;
  return clamp(speedMps / BOW_WAVE_FULL_SPEED_MPS, 0, 1);
};
