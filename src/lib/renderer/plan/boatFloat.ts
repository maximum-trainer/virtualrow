/**
 * How a scull lies and moves in the water with somebody sliding in it
 * (`boat-float`).
 *
 * The sculler weighs six times the boat. At the catch they sit at the stern
 * end of the slide, so the stern sinks and the bow comes up; at the finish the
 * bow goes down. The blades carry some of the weight while they work, so the
 * hull rides a little higher on the drive and settles on the recovery, when
 * only the hands keep it level and it rocks. At rest it never lies quite still.
 *
 * Amounts are sized for the hull they move: 4.1 m from the middle to an end
 * with 12 cm of freeboard, and blades 2.5 m out that must stay buried by 5 cm
 * on the drive and clear by 10 cm on the way forward. Pure.
 */

/** Pitch each way, radians: 4 cm at the bow ball. */
export const FLOAT_PITCH_RAD = (0.55 * Math.PI) / 180;
export const FLOAT_HEAVE_M = 0.014;
/** Roll while the blades are out, and at rest with them flat on the water. */
export const FLOAT_ROLL_RAD = (0.55 * Math.PI) / 180;
export const FLOAT_REST_ROLL_RAD = (0.5 * Math.PI) / 180;
export const FLOAT_REST_HEAVE_M = 0.006;
/** The hands hold the boat level through a bend; this much of the lean is left. */
export const FLOAT_LEAN_SHARE = 0.35;

const TAU = 2 * Math.PI;

export interface BoatFloatMotion {
  heaveMetres: number;
  pitchRad: number;
  trimRad: number;
  balanceRollRad: number;
  leanShare: number;
}

export const boatFloatMotion = (warpedPhase: number, amplitude: number, timeSeconds: number): BoatFloatMotion => {
  const p = Number.isFinite(warpedPhase) ? warpedPhase - Math.floor(warpedPhase) : 0;
  const amp = Number.isFinite(amplitude) ? Math.min(1, Math.max(0, amplitude)) : 0;
  const t = Number.isFinite(timeSeconds) ? timeSeconds : 0;
  const still = 1 - amp;
  // The hull answers the slide a little late: it has to push water aside.
  const slide = Math.cos(TAU * (p - 0.04));
  // Zero through the drive, when the blades hold the boat; free on the recovery.
  const free = p > 0.5 ? Math.sin(TAU * (p - 0.5)) ** 2 + 0.6 * Math.sin(Math.PI * (p - 0.5) * 2) : 0;
  // Which way it falls changes from stroke to stroke, with no memory needed.
  const side = Math.sin(t * 0.83) * 0.7 + Math.sin(t * 0.37 + 1.3) * 0.3;
  const rest = Math.sin(t * 1.15) * 0.65 + Math.sin(t * 1.91 + 0.7) * 0.35;
  return {
    heaveMetres: amp * FLOAT_HEAVE_M * Math.sin(TAU * (p - 0.04)) + still * FLOAT_REST_HEAVE_M * Math.sin(t * 1.4),
    // Bow up is a negative turn about the boat's own x axis.
    pitchRad: -amp * FLOAT_PITCH_RAD * slide,
    trimRad: 0,
    balanceRollRad: amp * FLOAT_ROLL_RAD * 0.7 * Math.min(1, free) * side + still * FLOAT_REST_ROLL_RAD * rest,
    leanShare: FLOAT_LEAN_SHARE,
  };
};
