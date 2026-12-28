/**
 * Water-state presets (#1146 RV-27 FR5) and the on-water headwind speed
 * factor.
 *
 * A preset is what the rower picks in Route config: the water is flat, has a
 * light chop, or has a headwind chop. It drives everything cosmetic about
 * wind and water in the scene:
 *
 * - `windStrength` (0..1) scales the sway of tree crowns, reeds and flags
 *   (FR1). Flat still carries a light breeze, so the world never freezes.
 * - `waveSlopeScale` multiplies the slope of every wave train on the water
 *   surface; `chopScale` multiplies the short trains and the near detail
 *   octave on top of it, so chop reads as short, steep water rather than a
 *   bigger swell.
 * - `sprayScale` multiplies the oar-splash and bow-spray particle emission.
 *
 * Flat is the identity for the water (`waveSlopeScale` and `chopScale` are
 * exactly 1, spray 1), so a row in Flat draws the water every shipped visual
 * baseline was recorded from (maintainer, 2026-12-11: Flat is the default).
 *
 * In Erg mode none of this touches the boat's speed: the erg measures the
 * rower's work and the scene only shows it. In On-water mode (#1145 RV-26),
 * `headwindMps` is the wind component against the boat, and
 * {@link onWaterSpeedFactor} turns it into a multiplier on the still-air
 * boat speed. #1145 applies it; this module only states it (maintainer's choice on
 * #1146, 2026-12-11).
 */

export type WaterState = 'flat' | 'light-chop' | 'headwind-chop';

export const WATER_STATES: readonly WaterState[] = ['flat', 'light-chop', 'headwind-chop'];

/** The default: today's water, with a light breeze in the trees. */
export const DEFAULT_WATER_STATE: WaterState = 'flat';

export interface WaterStateParams {
  /** 0..1, the sway of crowns, reeds and flags. */
  readonly windStrength: number;
  /** Multiplier on every wave train's slope. 1 is today's surface. */
  readonly waveSlopeScale: number;
  /** Extra multiplier on the short trains and the detail octave. */
  readonly chopScale: number;
  /** Multiplier on oar-splash and bow-spray emission. */
  readonly sprayScale: number;
  /** Wind speed against the boat, m/s (0 when the wind is across or calm). */
  readonly headwindMps: number;
}

export const WATER_STATE_PARAMS: Readonly<Record<WaterState, WaterStateParams>> = {
  // A light breeze (Beaufort 2, ~2 m/s): leaves move, water flat.
  flat: { windStrength: 0.25, waveSlopeScale: 1, chopScale: 1, sprayScale: 1, headwindMps: 0 },
  // A gentle crosswind (Beaufort 3, ~4 m/s): small wavelets, cosmetic only.
  'light-chop': { windStrength: 0.55, waveSlopeScale: 1.35, chopScale: 1.8, sprayScale: 1.5, headwindMps: 0 },
  // A moderate breeze on the bow (Beaufort 4, ~6 m/s): short steep chop.
  'headwind-chop': { windStrength: 1, waveSlopeScale: 1.7, chopScale: 2.6, sprayScale: 2.2, headwindMps: 6 },
};

export const isWaterState = (value: unknown): value is WaterState =>
  typeof value === 'string' && (WATER_STATES as readonly string[]).includes(value);

export const waterStateParams = (state: WaterState): WaterStateParams => WATER_STATE_PARAMS[state];

export const waterStateLabel = (state: WaterState): string =>
  state === 'flat' ? 'Flat' : state === 'light-chop' ? 'Light chop' : 'Headwind chop';

/**
 * Share of a single scull's total resistance that is air drag at racing pace
 * in still air. Rowing literature puts aerodynamic drag on crew and boat at
 * about 10 % of the total for a single (the rest is skin friction and wave
 * drag on the hull).
 */
export const AIR_DRAG_SHARE = 0.1;

/**
 * The on-water speed factor for a wind against the boat (#1146 FR5).
 *
 * Model: the rower holds the same power. Power goes into water drag, which
 * grows with the cube of boat speed, and air drag, which grows with the
 * square of the *apparent* air speed (`v + headwind`) times the boat speed:
 *
 *     P = a·v³ + b·(v + w)²·v
 *
 * With `b / (a + b) = AIR_DRAG_SHARE` at the still-air speed `v0`, the
 * factor is `v / v0` where `v` solves the equation for the same `P`. It is
 * 1 with no wind, below 1 into a headwind and above 1 with a tailwind (a
 * negative `headwindMps`), and it never reverses the boat.
 *
 * `stillAirSpeedMps` is the boat's speed for the rower's power in still air.
 * A stationary boat (speed 0) stays stationary: the factor is 1.
 */
export const onWaterSpeedFactor = (stillAirSpeedMps: number, headwindMps: number): number => {
  if (!(stillAirSpeedMps > 0) || !Number.isFinite(stillAirSpeedMps)) return 1;
  if (!Number.isFinite(headwindMps) || headwindMps === 0) return 1;
  const v0 = stillAirSpeedMps;
  const a = 1 - AIR_DRAG_SHARE;
  const b = AIR_DRAG_SHARE;
  // Normalised so P(v0, w = 0) = (a + b)·v0³ = v0³.
  const power = v0 ** 3;
  const p = (v: number): number => {
    const apparent = v + headwindMps;
    // Air drag acts against the apparent air speed; with a tailwind faster
    // than the boat the air pushes (sign follows the apparent speed).
    return a * v ** 3 + b * apparent * Math.abs(apparent) * v;
  };
  // p is increasing in v on [0, ∞) for the wind range a boat meets, so
  // bisect between 0 and a generous upper bound.
  let lo = 0;
  let hi = v0 * 4 + Math.abs(headwindMps);
  for (let i = 0; i < 80; i += 1) {
    const mid = (lo + hi) / 2;
    if (p(mid) < power) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2 / v0;
};
