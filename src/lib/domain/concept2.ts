/**
 * Concept2 physics helpers (#1140 RV-21).
 *
 * The PM5's displayed power, calories and the cadence a rower picks
 * to hold a given pace all follow published Concept2 relationships.
 * Pure functions with no engine or session state, so the simulator
 * and the fleet planner can share them.
 */

/**
 * Power in watts for a 500 m pace, per Concept2's published formula:
 *
 *   W = 2.80 / (pace_seconds_per_500m / 500) ^ 3
 *
 * Rounded to the nearest watt the way a PM5 displays it. Non-positive
 * or non-finite paces return 0.
 */
export const powerFromPace = (paceSecondsPer500m: number): number => {
  if (!Number.isFinite(paceSecondsPer500m) || paceSecondsPer500m <= 0) return 0;
  const speedMps = 500 / paceSecondsPer500m;
  return Math.round(2.8 * speedMps * speedMps * speedMps);
};

/**
 * Concept2 calorie burn in kilocalories per hour at a given power:
 *
 *   kcal/h = (4 × W) / 1.1639 + 300
 *
 * The 300 kcal/h resting term is what the PM5 adds to the mechanical
 * work. Zero or negative power returns the resting term alone.
 */
export const kcalPerHourFromPower = (watts: number): number => {
  if (!Number.isFinite(watts)) return 0;
  const work = watts > 0 ? (4 * watts) / 1.1639 : 0;
  return work + 300;
};

/**
 * A reasonable stroke rate (in strokes per minute) a rower would pick
 * to hold a given 500 m pace. Piecewise linear across the common band;
 * the endpoints match what you see on a C2 pace boat:
 *
 *   pace 1:30 (90 s) → 36 spm
 *   pace 2:00 (120 s) → 24 spm
 *   pace 3:00 (180 s) → 18 spm
 *   paces > 3:00 → 18 spm (steady state / warm-down)
 *   paces < 1:30 → 36 spm (sprint cap)
 *
 * Rounded to the nearest whole stroke per minute, so the fleet
 * telemetry stays comparable with what a PM5 would report.
 */
export const cadenceForPace = (paceSecondsPer500m: number): number => {
  if (!Number.isFinite(paceSecondsPer500m) || paceSecondsPer500m <= 0) return 0;
  if (paceSecondsPer500m <= 90) return 36;
  if (paceSecondsPer500m <= 120) {
    const t = (paceSecondsPer500m - 90) / 30;
    return Math.round(36 - t * 12);
  }
  if (paceSecondsPer500m <= 180) {
    const t = (paceSecondsPer500m - 120) / 60;
    return Math.round(24 - t * 6);
  }
  return 18;
};
