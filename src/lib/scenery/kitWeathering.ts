/**
 * `kit-weathering` (docs/graphics-roadmap.md) — the metre-scale wear on a kit
 * building's walls and a masonry or concrete bridge.
 *
 * The material atlas (#1194 FR5) gives those surfaces brick, render and
 * concrete grain, but a brick is below a pixel past about 50 m, where a rower
 * sees nearly every building: there the atlas averages out to the flat kit
 * colour (reports/gfx/mat-dbg shows it on, and the walls plain). What a wall
 * shows at that range is larger: rain streaks run down it, the render is
 * patchy, and a concrete deck shows the joints of the formwork it was cast in.
 *
 * `kitWeathering` is the albedo factor at a point on the surface: `u` along
 * the wall and `y` up it (metres), `footprint` the metres one pixel covers
 * there, `joints` on a bridge deck. Each feature fades out as it shrinks
 * below a pixel, so none of them shimmers. The WGSL below is the same
 * function; this twin is for the tests. Pure.
 */

export const WEATHERING = {
  /** Rain streaks: width and length (m) and the most they darken or lighten. */
  streakM: [0.9, 6] as const,
  streakAmp: 0.06,
  /** Patches in the render: size (m) and amplitude. */
  blotchM: 3,
  blotchAmp: 0.05,
  /** Formwork joints on a deck: pitch along and up (m), half-width (m), darkening. */
  jointPitchM: [2.4, 1.2] as const,
  jointHalfM: 0.025,
  jointAmp: 0.18,
  /** The factor's bounds. */
  maxDarken: 0.3,
  maxLighten: 0.12,
} as const;

const fract = (x: number): number => x - Math.floor(x);
const hash = (x: number, y: number): number => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const smooth = (t: number): number => t * t * (3 - 2 * t);
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));

/** Value noise in [0, 1]. */
const noise = (x: number, y: number): number => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smooth(x - ix);
  const fy = smooth(y - iy);
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), fx), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy);
};

/** Distance from `x` to the nearest multiple of `pitch`. */
const toLine = (x: number, pitch: number): number => {
  const f = fract(x / pitch);
  return Math.min(f, 1 - f) * pitch;
};

export const kitWeathering = (u: number, y: number, footprint: number, joints: boolean): number => {
  const w = WEATHERING;
  const streakFade = 1 - smoothstep(0.15, 0.45, footprint);
  const blotchFade = 1 - smoothstep(0.5, 1.5, footprint);
  const streak = (noise(u / w.streakM[0], y / w.streakM[1]) - 0.5) * 2 * w.streakAmp * streakFade;
  const blotch = (noise(u / w.blotchM + 17.3, y / w.blotchM - 4.1) - 0.5) * 2 * w.blotchAmp * blotchFade;
  let joint = 0;
  if (joints) {
    const d = Math.min(toLine(u, w.jointPitchM[0]), toLine(y, w.jointPitchM[1]));
    const line = 1 - smoothstep(w.jointHalfM, w.jointHalfM + footprint, d);
    joint = w.jointAmp * line * (1 - smoothstep(0.02, 0.06, footprint));
  }
  return clamp(1 + streak + blotch - joint, 1 - w.maxDarken, 1 + w.maxLighten);
};

const f = (x: number): string => x.toFixed(3);

export const KIT_WEATHERING_WGSL = /* wgsl */ `
fn kwHash(x: f32, y: f32) -> f32 {
  return fract(sin(x * 127.1 + y * 311.7) * 43758.5453);
}
fn kwNoise(x: f32, y: f32) -> f32 {
  let ix = floor(x);
  let iy = floor(y);
  let fx = smoothstep(0.0, 1.0, x - ix);
  let fy = smoothstep(0.0, 1.0, y - iy);
  return mix(mix(kwHash(ix, iy), kwHash(ix + 1.0, iy), fx), mix(kwHash(ix, iy + 1.0), kwHash(ix + 1.0, iy + 1.0), fx), fy);
}
fn kwToLine(x: f32, pitch: f32) -> f32 {
  let t = fract(x / pitch);
  return min(t, 1.0 - t) * pitch;
}
// \`kit-weathering\` — see \`scenery/kitWeathering.ts\`.
fn kitWeathering(u: f32, y: f32, footprint: f32, joints: bool) -> f32 {
  let streakFade = 1.0 - smoothstep(0.15, 0.45, footprint);
  let blotchFade = 1.0 - smoothstep(0.5, 1.5, footprint);
  let streak = (kwNoise(u / ${f(WEATHERING.streakM[0])}, y / ${f(WEATHERING.streakM[1])}) - 0.5) * 2.0 * ${f(WEATHERING.streakAmp)} * streakFade;
  let blotch = (kwNoise(u / ${f(WEATHERING.blotchM)} + 17.3, y / ${f(WEATHERING.blotchM)} - 4.1) - 0.5) * 2.0 * ${f(WEATHERING.blotchAmp)} * blotchFade;
  var joint = 0.0;
  if (joints) {
    let d = min(kwToLine(u, ${f(WEATHERING.jointPitchM[0])}), kwToLine(y, ${f(WEATHERING.jointPitchM[1])}));
    let line = 1.0 - smoothstep(${f(WEATHERING.jointHalfM)}, ${f(WEATHERING.jointHalfM)} + footprint, d);
    joint = ${f(WEATHERING.jointAmp)} * line * (1.0 - smoothstep(0.02, 0.06, footprint));
  }
  return clamp(1.0 + streak + blotch - joint, ${f(1 - WEATHERING.maxDarken)}, ${f(1 + WEATHERING.maxLighten)});
}
`;
