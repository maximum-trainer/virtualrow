/**
 * `hull-contact` (docs/graphics-roadmap.md) — where the hull meets the water
 * the water is darker: the wet line, and the sky the hull hides from it.
 * Without it the white hull read as pasted onto the surface. The footprint
 * is the scull's waterline in the boat's own frame: `along` its keel (+ to
 * the bow) and `side` across it, metres, tapering to the bow and stern.
 * `HULL_CONTACT_WGSL` is the same function for the water shader.
 */

/**
 * Half the hull's waterline length: a little under `BOAT_FOOTPRINT`'s 4.1 m
 * bow and stern, whose fine ends rise clear of the water (at 4.1 a dark blob
 * showed past the stern, reports/gfx/hull1).
 */
export const HULL_HALF_LENGTH_M = 3.95;
/** Half the waterline's beam at its widest. */
export const HULL_HALF_BEAM_M = 0.16;
/** How far out from the waterline the shade reaches. */
export const HULL_CONTACT_M = 0.35;
/** How much darker the water is right at the hull. */
export const HULL_CONTACT_DARK = 0.45;

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** Metres from the waterline outline, 0 on or inside it. */
export const hullWaterlineDistance = (along: number, side: number): number => {
  const a = Math.min(Math.abs(along), HULL_HALF_LENGTH_M) / HULL_HALF_LENGTH_M;
  const halfBeam = HULL_HALF_BEAM_M * Math.sqrt(Math.max(0, 1 - a * a));
  return Math.hypot(Math.max(Math.abs(along) - HULL_HALF_LENGTH_M, 0), Math.max(Math.abs(side) - halfBeam, 0));
};

/**
 * The beam share under which the shade fades out toward the bow and stern:
 * the fine ends rise clear of the water and hide no sky. At full strength
 * the round cap past the stern read as a dark blob from the chase camera
 * on a phone, where no hull reflection lifts it (reports/gfx/sh5).
 */
export const HULL_CONTACT_END_FADE = 0.4;

/** The water colour's multiplier: 1 - DARK at the hull, 1 from CONTACT_M out, fading to 1 at the ends. */
export const hullContactShade = (along: number, side: number): number => {
  const a = Math.min(Math.abs(along), HULL_HALF_LENGTH_M) / HULL_HALF_LENGTH_M;
  const ends = smoothstep(0, HULL_CONTACT_END_FADE, Math.sqrt(Math.max(0, 1 - a * a)));
  return 1 - HULL_CONTACT_DARK * ends * (1 - smoothstep(0, HULL_CONTACT_M, hullWaterlineDistance(along, side)));
};

/**
 * The shade over a reflection that is partly a mirror hit: the shade is the
 * sky the hull hides, so where the reflection found the hull itself (SSR
 * cover `mirrored`, 0..1) it gives way. At a low side view the white hull's
 * own reflection lies inside the contact band (reports/gfx/hr2).
 */
export const hullContactOverMirror = (shade: number, mirrored: number): number => {
  const m = Math.min(1, Math.max(0, mirrored));
  return shade + (1 - shade) * m;
};

const f = (n: number): string => n.toFixed(4);

export const HULL_CONTACT_WGSL = /* wgsl */ `
const HULL_HALF_LENGTH_M = ${f(HULL_HALF_LENGTH_M)};
const HULL_HALF_BEAM_M = ${f(HULL_HALF_BEAM_M)};
const HULL_CONTACT_M = ${f(HULL_CONTACT_M)};
const HULL_CONTACT_DARK = ${f(HULL_CONTACT_DARK)};
const HULL_CONTACT_END_FADE = ${f(HULL_CONTACT_END_FADE)};

fn hullContactShade(along: f32, side: f32) -> f32 {
  let a = min(abs(along), HULL_HALF_LENGTH_M) / HULL_HALF_LENGTH_M;
  let beam = sqrt(max(0.0, 1.0 - a * a));
  let halfBeam = HULL_HALF_BEAM_M * beam;
  let d = length(vec2<f32>(max(abs(along) - HULL_HALF_LENGTH_M, 0.0), max(abs(side) - halfBeam, 0.0)));
  let ends = smoothstep(0.0, HULL_CONTACT_END_FADE, beam);
  return 1.0 - HULL_CONTACT_DARK * ends * (1.0 - smoothstep(0.0, HULL_CONTACT_M, d));
}

fn hullContactOverMirror(shade: f32, mirrored: f32) -> f32 {
  return mix(shade, 1.0, clamp(mirrored, 0.0, 1.0));
}
`;
