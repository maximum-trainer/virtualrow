/**
 * #893 FR1 — the Hosek-Wilkie sky model (SIGGRAPH 2012), evaluated from
 * coefficients `scripts/bake_sky_model.py` baked by sun elevation at build
 * time (`skyModelTable.json`: turbidity 3, ground albedo 0.1, every 2°).
 *
 * Radiance along a view ray is the model's nine-coefficient formula of the
 * view zenith angle theta and the view-to-sun angle gamma, times an overall
 * radiance, per RGB channel. The table is interpolated linearly between
 * elevations; the CPU packs the state for the current sun into a uniform
 * and `SKY_MODEL_WGSL` evaluates the same formula per pixel.
 *
 * Model and data: Lukas Hosek and Alexander Wilkie, Charles University in
 * Prague; 3-clause BSD (see LICENSES.md).
 */
import table from './skyModelTable.json';

type Vec3 = readonly [number, number, number];
/** Per channel: coefficients A..I, then the channel's radiance. */
export type SkyModelState = readonly [readonly number[], readonly number[], readonly number[]];

const ROWS = (table as { table: number[][][] }).table;
const STEP_RAD = ((table as { elevationStepDeg: number }).elevationStepDeg * Math.PI) / 180;

/** The model's state for a sun `elevationRad` above the horizon (clamped to 0..90°). */
export const skyModelStateFor = (elevationRad: number): SkyModelState => {
  const f = Math.max(0, Math.min(ROWS.length - 1, elevationRad / STEP_RAD));
  const i = Math.min(ROWS.length - 2, Math.floor(f));
  const t = f - i;
  const lerp = (c: number) => ROWS[i]![c]!.map((v, k) => v + (ROWS[i + 1]![c]![k]! - v) * t);
  return [lerp(0), lerp(1), lerp(2)];
};

const internal = (c: readonly number[], theta: number, gamma: number): number => {
  const cosG = Math.cos(gamma);
  const expM = Math.exp(c[4]! * gamma);
  const rayM = cosG * cosG;
  const mieM = (1 + cosG * cosG) / Math.pow(1 + c[8]! * c[8]! - 2 * c[8]! * cosG, 1.5);
  const zenith = Math.sqrt(Math.cos(theta));
  return (1 + c[0]! * Math.exp(c[1]! / (Math.cos(theta) + 0.01))) * (c[2]! + c[3]! * expM + c[5]! * rayM + c[6]! * mieM + c[7]! * zenith);
};

/** Radiance (model units, linear RGB) at view zenith `theta` and view-to-sun angle `gamma`, radians. */
export const skyRadianceAt = (state: SkyModelState, theta: number, gamma: number): [number, number, number] => [
  internal(state[0], theta, gamma) * state[0][9]!,
  internal(state[1], theta, gamma) * state[1][9]!,
  internal(state[2], theta, gamma) * state[2][9]!,
];

/** Radiance seen along unit `viewDir` with the sun towards unit `sunDir` (y up). Below the horizon reads the horizon. */
export const skyRadiance = (sunDir: Vec3, viewDir: Vec3): [number, number, number] => {
  const len = Math.hypot(viewDir[0], Math.max(viewDir[1], 0), viewDir[2]) || 1;
  const v: Vec3 = [viewDir[0] / len, Math.max(viewDir[1], 0) / len, viewDir[2] / len];
  const elevation = Math.asin(Math.max(-1, Math.min(1, sunDir[1])));
  const theta = Math.acos(Math.min(1, v[1]));
  const gamma = Math.acos(Math.max(-1, Math.min(1, v[0] * sunDir[0] + v[1] * sunDir[1] + v[2] * sunDir[2])));
  return skyRadianceAt(skyModelStateFor(elevation), Math.min(theta, Math.PI / 2 - 1e-3), gamma);
};

/** Floats `packSkyModel` writes: 3 channels × (9 coefficients + radiance), padded to whole vec4s. */
export const SKY_MODEL_FLOATS = 32;

/** Packs `state` as the shader reads it: channel r's ten values, then g's, then b's. */
export const packSkyModel = (state: SkyModelState, out: Float32Array, offset = 0): Float32Array => {
  for (let c = 0; c < 3; c += 1) for (let i = 0; i < 10; i += 1) out[offset + c * 10 + i] = state[c]![i]!;
  out[offset + 30] = 0;
  out[offset + 31] = 0;
  return out;
};

/**
 * The shader twin. Needs a `skyModel: array<vec4<f32>, 8>` uniform packed by
 * `packSkyModel`; `hosekRadiance(viewDir, sunDir)` returns model units.
 */
export const SKY_MODEL_WGSL = /* wgsl */ `
fn skyModelAt(i: u32) -> f32 {
  return sky.model[i / 4u][i % 4u];
}
fn hosekChannel(base: u32, theta: f32, gamma: f32) -> f32 {
  let cosG = cos(gamma);
  let expM = exp(skyModelAt(base + 4u) * gamma);
  let rayM = cosG * cosG;
  let g = skyModelAt(base + 8u);
  let mieM = (1.0 + cosG * cosG) / pow(max(1.0 + g * g - 2.0 * g * cosG, 1e-4), 1.5);
  let zenith = sqrt(cos(theta));
  return (1.0 + skyModelAt(base) * exp(skyModelAt(base + 1u) / (cos(theta) + 0.01)))
    * (skyModelAt(base + 2u) + skyModelAt(base + 3u) * expM + skyModelAt(base + 5u) * rayM
      + skyModelAt(base + 6u) * mieM + skyModelAt(base + 7u) * zenith)
    * skyModelAt(base + 9u);
}
fn hosekRadiance(viewDir: vec3<f32>, sunDir: vec3<f32>) -> vec3<f32> {
  let v = normalize(vec3<f32>(viewDir.x, max(viewDir.y, 0.0), viewDir.z) + vec3<f32>(0.0, 1e-4, 0.0));
  let theta = min(acos(clamp(v.y, -1.0, 1.0)), 1.5698);
  let gamma = acos(clamp(dot(v, normalize(sunDir)), -1.0, 1.0));
  return vec3<f32>(hosekChannel(0u, theta, gamma), hosekChannel(10u, theta, gamma), hosekChannel(20u, theta, gamma));
}
`;
