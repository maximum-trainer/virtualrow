/**
 * `wall-variety` (docs/graphics-roadmap.md) — the colour a kit building's
 * wall and roof take past their palette entry.
 *
 * `regional-buildings` gives a home its region's wall and roof by a hash, but
 * shops, works, churches and most flats keep the kit's one colour, and two
 * houses of the same entry match to the last value. A real street is not
 * like that: each house is a shade lighter or darker, warmer or cooler, many
 * stand on a darker plinth, some carry a string course at each floor, every
 * wall is dirtier at its foot, and roofs weather in patches.
 *
 * `wallVariety` is the albedo factor (rgb) for a point of a kit building:
 * `y` metres above the building's foot and `u` metres along the wall, `fp`
 * the metres one pixel covers there, `seed` the building's (−1..1). On a
 * roof (`roof`), `u` and `y` are the world x and z instead, for the lichen.
 * Each band fades to its average as it shrinks below a pixel. The WGSL below
 * is the same function; this twin is for the tests. Pure.
 */

export const WALL_VARIETY = {
  /** A building's own lightness, and its warm/cool shift (± on red, ∓ on blue). */
  lightness: [0.86, 1.12] as const,
  warmth: 0.05,
  /**
   * A building's own tone, at a strength of its own (`toneStrength`): brick
   * from orange-red to purple-brown, render from cream to grey. Neighbours
   * in one kit colour read as one building repeated without it.
   */
  tones: [
    [1.1, 0.98, 0.84],
    [0.94, 0.86, 0.9],
    [1, 1, 1],
    [0.95, 0.98, 1.05],
  ] as const,
  toneStrength: [0.4, 1] as const,
  /** A roof's own weathering: fresh terracotta, brown, as laid, greyed. */
  roofTones: [
    [1.07, 0.96, 0.86],
    [0.9, 0.84, 0.82],
    [1, 1, 1],
    [0.92, 0.95, 1.0],
  ] as const,
  roofToneStrength: [0.3, 0.9] as const,
  /** A roof's own lightness. */
  roofLightness: [0.82, 1.1] as const,
  /**
   * Share of buildings on a plinth, its height (m) and how dark; of those,
   * the share whose whole ground storey (to `groundStoreyM`) takes a tone of
   * its own instead, darker or lighter (a rendered or rusticated ground floor).
   */
  plinthShare: 0.6,
  plinthM: [0.6, 1.2] as const,
  plinthTone: [0.6, 0.8] as const,
  groundStoreyShare: 0.4,
  groundStoreyM: 2.85,
  groundStoreyTone: [0.78, 1.16] as const,
  /** Grime at the foot: how dark at the ground, over how many metres. */
  grime: 0.2,
  grimeM: 2.2,
  /** Share of buildings with string courses; floor pitch and half-width (m). */
  courseShare: 0.3,
  coursePitchM: 2.9,
  courseHalfM: 0.08,
  courseTone: [0.84, 1.1] as const,
  /** Roof lichen: patch size (m) and darkening. */
  lichenM: 2.6,
  lichen: 0.16,
  /** The factor's bounds, per channel. */
  minFactor: 0.45,
  maxFactor: 1.3,
} as const;

type Rgb = [number, number, number];

const fract = (x: number): number => x - Math.floor(x);
const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
const mix = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number): number => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};
const hash = (x: number, y: number): number => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
const noise = (x: number, y: number): number => {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(0, 1, x - ix);
  const fy = smoothstep(0, 1, y - iy);
  return mix(mix(hash(ix, iy), hash(ix + 1, iy), fx), mix(hash(ix, iy + 1), hash(ix + 1, iy + 1), fx), fy);
};
/** Coverage of a band of half-width `hw` at distance `d`, repeating every `pitch`, for a pixel `fp` wide. */
const band = (d: number, hw: number, fp: number, pitch: number): number => {
  const sharp = clamp((hw - d) / Math.max(fp, 1e-4) + 0.5, 0, 1);
  const cover = Math.min((2 * hw) / pitch, 1);
  return mix(sharp, cover, smoothstep(pitch * 0.125, pitch * 0.5, fp));
};

export const wallVariety = (y: number, u: number, fp: number, seed: number, roof: boolean): Rgb => {
  const v = WALL_VARIETY;
  const h1 = fract(Math.sin(seed * 12.989 + 4.1) * 43758.5453);
  const h2 = fract(Math.sin(seed * 78.233 + 1.3) * 24634.6345);
  const h3 = fract(Math.sin(seed * 39.425 + 7.7) * 31718.927);
  const bound = (k: Rgb): Rgb => [clamp(k[0], v.minFactor, v.maxFactor), clamp(k[1], v.minFactor, v.maxFactor), clamp(k[2], v.minFactor, v.maxFactor)];
  if (roof) {
    const l = mix(v.roofLightness[0], v.roofLightness[1], h1);
    const lichenAt = smoothstep(0.5, 0.8, noise(u / v.lichenM + 7.3, y / v.lichenM - 2.1)) * (1 - smoothstep(0.6, 2.5, fp));
    const d = 1 - v.lichen * h2 * lichenAt;
    const rt = v.roofTones[Math.min(v.roofTones.length - 1, Math.floor(fract(h1 * 5.7 + h3 * 2.9) * v.roofTones.length))]!;
    const rs = mix(v.roofToneStrength[0], v.roofToneStrength[1], fract(h3 * 4.1));
    return bound([l * d * mix(1, rt[0], rs), l * mix(d, 1, 0.4) * mix(1, rt[1], rs), l * d * 0.95 * mix(1, rt[2], rs)]);
  }
  const l = mix(v.lightness[0], v.lightness[1], h1);
  const w = v.warmth * (h2 - 0.5) * 2;
  let k = l;
  if (h3 < v.plinthShare) {
    const storey = fract(h3 * 11.3) < v.groundStoreyShare;
    const top = storey ? v.groundStoreyM : mix(v.plinthM[0], v.plinthM[1], fract(h3 * 7.1));
    const tone = storey ? mix(v.groundStoreyTone[0], v.groundStoreyTone[1], fract(h3 * 3.3)) : mix(v.plinthTone[0], v.plinthTone[1], fract(h3 * 3.3));
    const mask = clamp((top - y) / Math.max(fp, 1e-4) + 0.5, 0, 1);
    k *= mix(1, tone, mask);
  }
  const streak = 0.6 + 0.4 * noise(u / 1.5, 0.5) * (1 - smoothstep(0.3, 1.2, fp)) + 0.4 * 0.5 * smoothstep(0.3, 1.2, fp);
  k *= 1 - v.grime * streak * (1 - smoothstep(0, v.grimeM, y));
  if (h3 > 1 - v.courseShare) {
    const t = y / v.coursePitchM;
    const d = Math.abs(t - Math.round(t)) * v.coursePitchM;
    const m = y > v.coursePitchM * 0.5 ? band(d, v.courseHalfM, fp, v.coursePitchM) : 0;
    k *= mix(1, mix(v.courseTone[0], v.courseTone[1], fract(h3 * 5.7)), m);
  }
  const tone = v.tones[Math.min(v.tones.length - 1, Math.floor(fract(h1 * 7.9 + h2 * 3.1) * v.tones.length))]!;
  const ts = mix(v.toneStrength[0], v.toneStrength[1], fract(h2 * 5.3));
  return bound([k * (1 + w) * mix(1, tone[0], ts), k * mix(1, tone[1], ts), k * (1 - w) * mix(1, tone[2], ts)]);
};

const f = (x: number): string => x.toFixed(4);

export const WALL_VARIETY_WGSL = /* wgsl */ `
// \`wall-variety\` — see \`scenery/wallVariety.ts\`.
fn wvHash(x: f32, y: f32) -> f32 {
  return fract(sin(x * 127.1 + y * 311.7) * 43758.5453);
}
fn wvNoise(x: f32, y: f32) -> f32 {
  let ix = floor(x);
  let iy = floor(y);
  let fx = smoothstep(0.0, 1.0, x - ix);
  let fy = smoothstep(0.0, 1.0, y - iy);
  return mix(mix(wvHash(ix, iy), wvHash(ix + 1.0, iy), fx), mix(wvHash(ix, iy + 1.0), wvHash(ix + 1.0, iy + 1.0), fx), fy);
}
fn wallVariety(y: f32, u: f32, fp: f32, seed: f32, roof: bool) -> vec3<f32> {
  let h1 = fract(sin(seed * 12.989 + 4.1) * 43758.5453);
  let h2 = fract(sin(seed * 78.233 + 1.3) * 24634.6345);
  let h3 = fract(sin(seed * 39.425 + 7.7) * 31718.927);
  if (roof) {
    let l = mix(${f(WALL_VARIETY.roofLightness[0])}, ${f(WALL_VARIETY.roofLightness[1])}, h1);
    let lichenAt = smoothstep(0.5, 0.8, wvNoise(u / ${f(WALL_VARIETY.lichenM)} + 7.3, y / ${f(WALL_VARIETY.lichenM)} - 2.1)) * (1.0 - smoothstep(0.6, 2.5, fp));
    let d = 1.0 - ${f(WALL_VARIETY.lichen)} * h2 * lichenAt;
    let rti = min(u32(fract(h1 * 5.7 + h3 * 2.9) * 4.0), 3u);
    let rt = select(select(select(vec3<f32>(${f(WALL_VARIETY.roofTones[3][0])}, ${f(WALL_VARIETY.roofTones[3][1])}, ${f(WALL_VARIETY.roofTones[3][2])}), vec3<f32>(${f(WALL_VARIETY.roofTones[2][0])}, ${f(WALL_VARIETY.roofTones[2][1])}, ${f(WALL_VARIETY.roofTones[2][2])}), rti == 2u), vec3<f32>(${f(WALL_VARIETY.roofTones[1][0])}, ${f(WALL_VARIETY.roofTones[1][1])}, ${f(WALL_VARIETY.roofTones[1][2])}), rti == 1u), vec3<f32>(${f(WALL_VARIETY.roofTones[0][0])}, ${f(WALL_VARIETY.roofTones[0][1])}, ${f(WALL_VARIETY.roofTones[0][2])}), rti == 0u);
    let rk = mix(vec3<f32>(1.0), rt, mix(${f(WALL_VARIETY.roofToneStrength[0])}, ${f(WALL_VARIETY.roofToneStrength[1])}, fract(h3 * 4.1)));
    return clamp(vec3<f32>(l * d, l * mix(d, 1.0, 0.4), l * d * 0.95) * rk, vec3<f32>(${f(WALL_VARIETY.minFactor)}), vec3<f32>(${f(WALL_VARIETY.maxFactor)}));
  }
  let l = mix(${f(WALL_VARIETY.lightness[0])}, ${f(WALL_VARIETY.lightness[1])}, h1);
  let w = ${f(WALL_VARIETY.warmth)} * (h2 - 0.5) * 2.0;
  var k = l;
  if (h3 < ${f(WALL_VARIETY.plinthShare)}) {
    let storey = fract(h3 * 11.3) < ${f(WALL_VARIETY.groundStoreyShare)};
    let top = select(mix(${f(WALL_VARIETY.plinthM[0])}, ${f(WALL_VARIETY.plinthM[1])}, fract(h3 * 7.1)), ${f(WALL_VARIETY.groundStoreyM)}, storey);
    let tone = select(mix(${f(WALL_VARIETY.plinthTone[0])}, ${f(WALL_VARIETY.plinthTone[1])}, fract(h3 * 3.3)), mix(${f(WALL_VARIETY.groundStoreyTone[0])}, ${f(WALL_VARIETY.groundStoreyTone[1])}, fract(h3 * 3.3)), storey);
    let mask = clamp((top - y) / max(fp, 1e-4) + 0.5, 0.0, 1.0);
    k = k * mix(1.0, tone, mask);
  }
  // The grime runs only near the foot: skip its noise above (same pixels).
  if (y < ${f(WALL_VARIETY.grimeM)}) {
    let far = smoothstep(0.3, 1.2, fp);
    let streak = 0.6 + 0.4 * wvNoise(u / 1.5, 0.5) * (1.0 - far) + 0.2 * far;
    k = k * (1.0 - ${f(WALL_VARIETY.grime)} * streak * (1.0 - smoothstep(0.0, ${f(WALL_VARIETY.grimeM)}, y)));
  }
  if (h3 > ${f(1 - WALL_VARIETY.courseShare)} && y > ${f(WALL_VARIETY.coursePitchM * 0.5)}) {
    let t = y / ${f(WALL_VARIETY.coursePitchM)};
    let d = abs(t - round(t)) * ${f(WALL_VARIETY.coursePitchM)};
    let hw = ${f(WALL_VARIETY.courseHalfM)};
    let pitch = ${f(WALL_VARIETY.coursePitchM)};
    let sharp = clamp((hw - d) / max(fp, 1e-4) + 0.5, 0.0, 1.0);
    let m = mix(sharp, min(2.0 * hw / pitch, 1.0), smoothstep(pitch * 0.125, pitch * 0.5, fp));
    k = k * mix(1.0, mix(${f(WALL_VARIETY.courseTone[0])}, ${f(WALL_VARIETY.courseTone[1])}, fract(h3 * 5.7)), m);
  }
  let ti = min(u32(fract(h1 * 7.9 + h2 * 3.1) * 4.0), 3u);
  let tone = select(select(select(vec3<f32>(${f(WALL_VARIETY.tones[3][0])}, ${f(WALL_VARIETY.tones[3][1])}, ${f(WALL_VARIETY.tones[3][2])}), vec3<f32>(${f(WALL_VARIETY.tones[2][0])}, ${f(WALL_VARIETY.tones[2][1])}, ${f(WALL_VARIETY.tones[2][2])}), ti == 2u), vec3<f32>(${f(WALL_VARIETY.tones[1][0])}, ${f(WALL_VARIETY.tones[1][1])}, ${f(WALL_VARIETY.tones[1][2])}), ti == 1u), vec3<f32>(${f(WALL_VARIETY.tones[0][0])}, ${f(WALL_VARIETY.tones[0][1])}, ${f(WALL_VARIETY.tones[0][2])}), ti == 0u);
  let toned = mix(vec3<f32>(1.0), tone, mix(${f(WALL_VARIETY.toneStrength[0])}, ${f(WALL_VARIETY.toneStrength[1])}, fract(h2 * 5.3)));
  return clamp(vec3<f32>(k * (1.0 + w), k, k * (1.0 - w)) * toned, vec3<f32>(${f(WALL_VARIETY.minFactor)}), vec3<f32>(${f(WALL_VARIETY.maxFactor)}));
}
`;
