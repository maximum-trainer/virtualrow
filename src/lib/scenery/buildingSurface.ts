/**
 * #846 FR4, FR6, FR9 — how a building's wall surface reads beyond its
 * palette colour: glass that reflects the sky, a grime layer near the ground
 * and under the eaves, and windows that light up after dark.
 *
 * Each rule is a pure function here and the same arithmetic in
 * `BUILDING_SURFACE_WGSL`, which `buildings.wgsl` calls. The functions are
 * never called at render time; they pin the shader's numbers in tests.
 */
import type { Conditions } from '../../components/rower3d/conditions';

type Rgb = readonly [number, number, number];

/** The glass seen straight on, with nothing reflected in it. */
export const WINDOW_PANE_DARK: Rgb = [0.05, 0.06, 0.08];
/**
 * Share of the sky a pane reflects seen straight on. Real glass reflects 4%,
 * which reads as a black hole at ride distance; the panes are stylised to
 * read as glass against a matte wall (FR4), rising to all of it at grazing.
 */
export const WINDOW_REFLECT_MIN = 0.6;
/** The sun's highlight on glass: a tight lobe. */
export const WINDOW_SPECULAR_POWER = 64;
export const WINDOW_SPECULAR_GAIN = 0.8;

/** FR4 — a pane's colour reflecting `sky`, seen at `cosView` (view · normal), with `sunLobe` = reflected view · sun. */
export const glazingColour = (sky: Rgb, cosView: number, sunLobe: number, sun: Rgb = [1, 1, 1]): [number, number, number] => {
  const f = WINDOW_REFLECT_MIN + (1 - WINDOW_REFLECT_MIN) * Math.pow(1 - Math.max(0, Math.min(1, cosView)), 5);
  const spec = Math.pow(Math.max(0, sunLobe), WINDOW_SPECULAR_POWER) * WINDOW_SPECULAR_GAIN;
  return [0, 1, 2].map((c) => WINDOW_PANE_DARK[c] + (sky[c] - WINDOW_PANE_DARK[c]) * f + spec * sun[c]) as [number, number, number];
};

/** How dark the grime gets at its worst: albedo × (1 − this). */
export const GRIME_DEPTH = 0.3;
/** Metres the ground splash fades over. */
export const GRIME_GROUND_FADE_M = 1.2;
/** Metres under the eaves the run-off stain reaches. */
export const GRIME_EAVE_M = 1.5;

/**
 * FR6 — the albedo multiplier at height `y` on a wall `height` tall, with a
 * low-frequency `noise` (0..1) breaking the bands up. 1 is clean.
 */
export const grimeFactor = (y: number, height: number, noise: number): number => {
  const ground = Math.exp(-Math.max(0, y) / GRIME_GROUND_FADE_M);
  const t = Math.max(0, Math.min(1, (y - (height - GRIME_EAVE_M)) / GRIME_EAVE_M));
  const eave = t * t * (3 - 2 * t);
  const mask = Math.min(1, ground * 0.9 + eave * 0.6) * (0.6 + 0.4 * Math.max(0, Math.min(1, noise)));
  return 1 - GRIME_DEPTH * mask;
};

/** FR9 — the window-glow curve over the local day, `[hour, glow]`, linear between. */
const GLOW_CURVE: readonly (readonly [number, number])[] = [
  [0, 0.45],
  [5, 0.3],
  [6.5, 0.4],
  [7.5, 0],
  [16.5, 0],
  [18, 0.35],
  [20, 1],
  [22, 1],
  [24, 0.45],
];

/** FR9 — how lit a building's windows are at local `hour` (0..24): none by day, peaking 20–22. */
export const windowGlowForHour = (hour: number): number => {
  const h = ((hour % 24) + 24) % 24;
  for (let i = 1; i < GLOW_CURVE.length; i += 1) {
    const [h1, g1] = GLOW_CURVE[i];
    if (h <= h1) {
      const [h0, g0] = GLOW_CURVE[i - 1];
      return g0 + ((g1 - g0) * (h - h0)) / (h1 - h0);
    }
  }
  return GLOW_CURVE[GLOW_CURVE.length - 1][1];
};

/** The hour each conditions preset stands for (inside `conditionsForHour`'s band for it). */
export const CONDITIONS_HOUR: Record<Conditions, number> = {
  dawn: 6,
  midday: 12,
  golden: 17.5,
  overcast: 12,
  dusk: 20.5,
};

/** Colour a lit window gives off, before the glow. A warm interior. */
export const WINDOW_LIGHT: Rgb = [1.0, 0.78, 0.48];
/** Share of window cells with a light on. */
export const WINDOW_LIT_SHARE = 0.6;

/** Floats in the buildings pass's own uniform: (glow, grime, normals, 0). */
export const BUILDING_PARAMS_FLOATS = 4;

/** Packs the pass uniform: the window glow now, and whether this tier draws grime and normal maps. */
export const packBuildingParams = (
  glow: number,
  grime: boolean,
  normals = false,
  out: Float32Array<ArrayBuffer> = new Float32Array(BUILDING_PARAMS_FLOATS),
): Float32Array<ArrayBuffer> => {
  out[0] = Math.max(0, Math.min(1, glow));
  out[1] = grime ? 1 : 0;
  out[2] = normals ? 1 : 0;
  out[3] = 0;
  return out;
};

const v3 = (c: Rgb): string => `vec3<f32>(${c.map((v) => v.toFixed(3)).join(', ')})`;

/** The shader twin. Needs `frame` (sun) and the `buildingParams` uniform. */
export const BUILDING_SURFACE_WGSL = /* wgsl */ `
const WINDOW_PANE_DARK: vec3<f32> = ${v3(WINDOW_PANE_DARK)};
const WINDOW_REFLECT_MIN: f32 = ${WINDOW_REFLECT_MIN.toFixed(3)};
const WINDOW_SPECULAR_POWER: f32 = ${WINDOW_SPECULAR_POWER.toFixed(1)};
const WINDOW_SPECULAR_GAIN: f32 = ${WINDOW_SPECULAR_GAIN.toFixed(3)};
const WINDOW_LIGHT: vec3<f32> = ${v3(WINDOW_LIGHT)};
const WINDOW_LIT_SHARE: f32 = ${WINDOW_LIT_SHARE.toFixed(3)};
const GRIME_DEPTH: f32 = ${GRIME_DEPTH.toFixed(3)};
const GRIME_GROUND_FADE_M: f32 = ${GRIME_GROUND_FADE_M.toFixed(3)};
const GRIME_EAVE_M: f32 = ${GRIME_EAVE_M.toFixed(3)};
fn glazingColour(sky: vec3<f32>, cosView: f32, sunLobe: f32, sun: vec3<f32>) -> vec3<f32> {
  let f = WINDOW_REFLECT_MIN + (1.0 - WINDOW_REFLECT_MIN) * pow(1.0 - clamp(cosView, 0.0, 1.0), 5.0);
  let spec = pow(max(sunLobe, 0.0), WINDOW_SPECULAR_POWER) * WINDOW_SPECULAR_GAIN;
  return mix(WINDOW_PANE_DARK, sky, f) + spec * sun;
}
fn buildingHash(p: vec3<f32>) -> f32 {
  return fract(sin(dot(p, vec3<f32>(127.1, 311.7, 74.7))) * 43758.5453);
}
// Value noise at roughly 2 m features: breaks the grime bands up.
fn grimeNoise(p: vec3<f32>) -> f32 {
  let q = p * 0.5;
  let i = floor(q);
  let f = fract(q);
  let u = f * f * (3.0 - 2.0 * f);
  let a = mix(buildingHash(i), buildingHash(i + vec3<f32>(1.0, 0.0, 0.0)), u.x);
  let b = mix(buildingHash(i + vec3<f32>(0.0, 1.0, 0.0)), buildingHash(i + vec3<f32>(1.0, 1.0, 0.0)), u.x);
  let c = mix(buildingHash(i + vec3<f32>(0.0, 0.0, 1.0)), buildingHash(i + vec3<f32>(1.0, 0.0, 1.0)), u.x);
  let d = mix(buildingHash(i + vec3<f32>(0.0, 1.0, 1.0)), buildingHash(i + vec3<f32>(1.0, 1.0, 1.0)), u.x);
  return mix(mix(a, b, u.y), mix(c, d, u.y), u.z);
}
fn grimeFactor(y: f32, height: f32, noise: f32) -> f32 {
  let ground = exp(-max(y, 0.0) / GRIME_GROUND_FADE_M);
  let eave = smoothstep(height - GRIME_EAVE_M, height, y);
  let mask = min(ground * 0.9 + eave * 0.6, 1.0) * (0.6 + 0.4 * clamp(noise, 0.0, 1.0));
  return 1.0 - GRIME_DEPTH * mask;
}
`;
