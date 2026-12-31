/**
 * `terrain-heightmap` — what the land is made of by its slope and height
 * (#1663 FR18): bare rock where it is too steep to hold soil, wood on the
 * hillsides the map says nothing about, heath above the treeline and snow
 * well above that. One rule for the bank pass and the water's reflection of
 * it, with a twin here for the tests.
 */

/** Rock shows from the first slope (40 degrees, where trees lose their hold) and is all there is at the second, metres up a metre along. */
export const ROCK_SLOPE = [0.85, 1.2] as const;
/** Unmapped land carries wood from the first slope, wholly at the second: too steep to farm. */
export const WOOD_SLOPE = [0.16, 0.34] as const;
/** The wood thins out over this around the treeline, metres. */
export const TREELINE_BAND_M = 120;
/** Snow lies from this far over the treeline in summer, and from the second in winter, metres. */
export const SNOW_OVER_TREELINE_M = [900, 150] as const;

/** Where trees stop growing, metres over the sea: about 2,000 m in the Alps, 800 m in Scotland, sea level by the Arctic. */
export const treelineM = (lat: number): number => Math.max(100, Math.min(3900, 3900 - 113 * (Math.abs(lat) - 30)));

export interface HighlandWeights {
  readonly rock: number;
  readonly heath: number;
  readonly snow: number;
  readonly wood: number;
}

const smoothstep = (a: number, b: number, x: number): number => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** CPU twin of `highlandWeights`: `slope` metres up a metre along, `over` metres over the treeline, `winter` 0 or 1. */
export const highlandWeights = (slope: number, over: number, winter: number): HighlandWeights => {
  const rock = smoothstep(ROCK_SLOPE[0], ROCK_SLOPE[1], slope);
  const heath = smoothstep(-TREELINE_BAND_M, TREELINE_BAND_M, over);
  const from = winter > 0 ? SNOW_OVER_TREELINE_M[1] : SNOW_OVER_TREELINE_M[0];
  return { rock, heath, snow: smoothstep(from, from + 250, over) * (1 - rock * 0.8), wood: smoothstep(WOOD_SLOPE[0], WOOD_SLOPE[1], slope) * (1 - heath) };
};

const f = (v: number): string => v.toFixed(3);

/** Linear albedos, before light. `highlandWeights` gives x rock, y heath, z snow, w wood. */
export const HIGHLAND_WGSL = /* wgsl */ `
// The stone of the kit's rock (ROCK_STONE in sceneryMesh.wgsl): a cliff's wall and what stands on it are one.
const HIGHLAND_ROCK = vec3<f32>(0.254, 0.223, 0.168);
const HIGHLAND_HEATH = vec3<f32>(0.165, 0.135, 0.07);
const HIGHLAND_SNOW = vec3<f32>(0.80, 0.84, 0.90);
const HIGHLAND_WOOD = vec3<f32>(0.030, 0.062, 0.022);
fn highlandWeights(slope: f32, over: f32, winter: f32) -> vec4<f32> {
  let rock = smoothstep(${f(ROCK_SLOPE[0])}, ${f(ROCK_SLOPE[1])}, slope);
  let heath = smoothstep(${f(-TREELINE_BAND_M)}, ${f(TREELINE_BAND_M)}, over);
  let snowFrom = mix(${f(SNOW_OVER_TREELINE_M[0])}, ${f(SNOW_OVER_TREELINE_M[1])}, winter);
  let snow = smoothstep(snowFrom, snowFrom + 250.0, over) * (1.0 - rock * 0.8);
  let wood = smoothstep(${f(WOOD_SLOPE[0])}, ${f(WOOD_SLOPE[1])}, slope) * (1.0 - heath);
  return vec4<f32>(rock, heath, snow, wood);
}
// The ground colour with them on it; unmapped: 1 where the map does not say what grows.
fn highlandColour(ground: vec3<f32>, w: vec4<f32>, unmapped: f32) -> vec3<f32> {
  var c = mix(ground, HIGHLAND_WOOD, w.w * unmapped);
  c = mix(c, HIGHLAND_HEATH, w.y);
  c = mix(c, HIGHLAND_ROCK, w.x);
  return mix(c, HIGHLAND_SNOW, w.z);
}
`;
