/**
 * #847 FR3, FR4, FR5, FR6, FR10 — how a tree's leaves are coloured.
 *
 * The kit's tier-e trees carry physically linear leaf colours that ACES
 * crushes to black. Here the crown keeps its species' own hue but is brought
 * to a display-referred brightness (FR5), and each tree is then nudged in hue
 * and value by a stable seed from where it stands (FR3): neighbours in a clump
 * stay close, trees a few hundred metres apart differ. The shadowed side of a
 * crown turns cooler, not just darker (FR5), a soft rim lights its edge against
 * the sky (FR10), and the season tints the lot (FR4). The sprite flora uses
 * the same season curve, so a tree does not change colour at the LOD seam
 * (FR6).
 *
 * The functions are the CPU twins of `VEGETATION_WGSL`; tests pin both.
 *
 * #1040 FR3 retired the per-vertex `VEGETATION_ALBEDO_GAIN` (3.5×) that used
 * to lift trunks and leaves. A single pre-tonemap `SCENE_EXPOSURE` multiply
 * in the composite now lifts the whole HDR scene (every tier, not just
 * vegetation) into ACES's useful range, so trunks reach their target through
 * the scene exposure and `CROWN_LUMINANCE` was divided by the same factor so
 * leaves land where they did before.
 */

type Rgb = readonly [number, number, number];

export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export const SEASONS: readonly Season[] = ['spring', 'summer', 'autumn', 'winter'];
/** D4-a — today's look. */
export const DEFAULT_SEASON: Season = 'summer';
export const seasonIndex = (s: Season | undefined): number => Math.max(0, SEASONS.indexOf(s ?? DEFAULT_SEASON));

/** Kit trees that keep their crowns in winter (conifers, cypress, palm, reeds). */
export const EVERGREEN_KIT_IDS: readonly string[] = [
  'e07-eastern-white-pine',
  'e08-scots-pine',
  'e10-italian-cypress',
  'e11-reed-bed-clump',
  'e15-palm',
];

/** Per-vertex material code in the third UV lane (`sceneryMesh`): 2 a deciduous leaf, 3 an evergreen one. */
export const LEAF_CODE_DECIDUOUS = 2;
export const LEAF_CODE_EVERGREEN = 3;

const lum = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Is this authored colour foliage? Green leads both red and blue. */
export const isLeafColour = ([r, g, b]: Rgb): boolean => g > r * 1.05 && g > b * 1.05;

/**
 * Linear luminance a crown is brought to before shading. #1040 FR3: this is
 * the pre-SCENE_EXPOSURE value (0.2 / 3.5); the composite's ×3.5 pre-tonemap
 * lift brings a summer crown back to ≈0.2 going into ACES, so leaves read as
 * they did before the scene-wide exposure replaced the vegetation gain.
 */
export const CROWN_LUMINANCE = 0.057;

/** FR5 — the crown colour: the species' authored hue at {@link CROWN_LUMINANCE}. */
export const crownColour = (authored: Rgb): [number, number, number] => {
  const k = CROWN_LUMINANCE / Math.max(lum(authored), 1e-4);
  return [authored[0] * k, authored[1] * k, authored[2] * k];
};

const hash = (x: number, z: number): number => {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
};

/** Metres across which a clump shares most of its jitter. */
export const CLUMP_M = 40;
/** Largest value change, as a share. */
export const JITTER_VALUE = 0.5;
/** Largest hue swing toward yellow or blue, as a share of the channel. */
export const JITTER_HUE = 0.14;

/** FR3 — a tree at (x, z): seed in −1..1, mostly from its clump, partly its own. */
export const treeSeed = (x: number, z: number): number =>
  (hash(Math.floor(x / CLUMP_M), Math.floor(z / CLUMP_M)) * 0.65 + hash(x, z) * 0.35) * 2 - 1;

/** FR3 — `crown` nudged by `seed`: warmer and lighter one way, cooler and darker the other. */
export const jitterCrown = (crown: Rgb, seed: number): [number, number, number] => {
  const v = 1 + seed * JITTER_VALUE;
  return [crown[0] * v * (1 + seed * JITTER_HUE), crown[1] * v, crown[2] * v * (1 - seed * JITTER_HUE)];
};

const mix = (a: Rgb, b: Rgb, t: number): [number, number, number] => [
  a[0] + (b[0] - a[0]) * t,
  a[1] + (b[1] - a[1]) * t,
  a[2] + (b[2] - a[2]) * t,
];

export const AUTUMN_AMBER: Rgb = [0.42, 0.2, 0.04];
export const AUTUMN_RED: Rgb = [0.4, 0.09, 0.04];
export const WINTER_BROWN: Rgb = [0.16, 0.12, 0.09];
/** Share of a deciduous crown still on the tree in winter. */
export const WINTER_LEAF_SHARE = 0.25;

/**
 * FR4 — `crown` in `season`. Spring is a fresher yellow-green, autumn turns
 * amber to red with the seed, winter browns and thins a deciduous crown
 * (the shader drops all but {@link WINTER_LEAF_SHARE} of its fragments) and
 * dulls an evergreen one. Summer is the identity.
 */
export const seasonalCrown = (crown: Rgb, season: number, seed: number, evergreen: boolean): [number, number, number] => {
  const l = lum(crown);
  if (season === 0) return mix(crown, [crown[0] * 1.25 + 0.02, crown[1] * 1.12, crown[2] * 0.8], 0.6);
  if (season === 2) {
    if (evergreen) return mix(crown, [crown[0] * 1.1, crown[1] * 0.95, crown[2] * 0.85], 0.3);
    const turned = mix(AUTUMN_AMBER, AUTUMN_RED, seed * 0.5 + 0.5);
    const k = Math.max(l, 0.12) / lum(turned);
    return mix(crown, [turned[0] * k, turned[1] * k, turned[2] * k], 0.85);
  }
  if (season === 3) {
    const grey: Rgb = [l, l, l];
    return evergreen ? mix(crown, grey, 0.35) : mix(grey, WINTER_BROWN, 0.6);
  }
  return [crown[0], crown[1], crown[2]];
};

/** FR5 — the tint the shadowed side of a crown takes, toward blue-green. */
export const SHADE_TINT: Rgb = [0.78, 0.92, 1.12];
/** FR5 — `colour` with `shadow` (0 lit .. 1 fully in shade) cooled, not just darkened. */
export const shadeCrown = (colour: Rgb, shadow: number): [number, number, number] =>
  mix(colour, [colour[0] * SHADE_TINT[0], colour[1] * SHADE_TINT[1], colour[2] * SHADE_TINT[2]], Math.max(0, Math.min(1, shadow)));

/** FR10 — rim strength at `nDotV` (normal · view): `(1 − n·v)²`, a quarter of the crown lifted toward yellow-green. */
export const RIM_MIX = 0.25;
export const rimLight = (nDotV: number): number => Math.pow(1 - Math.max(0, Math.min(1, nDotV)), 2) * RIM_MIX;

const v3 = (c: Rgb): string => `vec3<f32>(${c.map((v) => v.toFixed(3)).join(', ')})`;

/**
 * The shader twin. `seasonalCrown(crown, season, seed, evergreen)`,
 * `jitterCrown`, `shadeCrown`, `rimLight`, `treeSeed`. Needs no bindings.
 */
export const VEGETATION_WGSL = /* wgsl */ `
const CROWN_LUMINANCE: f32 = ${CROWN_LUMINANCE.toFixed(3)};
const CLUMP_M: f32 = ${CLUMP_M.toFixed(1)};
const JITTER_VALUE: f32 = ${JITTER_VALUE.toFixed(3)};
const JITTER_HUE: f32 = ${JITTER_HUE.toFixed(3)};
const AUTUMN_AMBER: vec3<f32> = ${v3(AUTUMN_AMBER)};
const AUTUMN_RED: vec3<f32> = ${v3(AUTUMN_RED)};
const WINTER_BROWN: vec3<f32> = ${v3(WINTER_BROWN)};
const WINTER_LEAF_SHARE: f32 = ${WINTER_LEAF_SHARE.toFixed(3)};
const SHADE_TINT: vec3<f32> = ${v3(SHADE_TINT)};
const RIM_MIX: f32 = ${RIM_MIX.toFixed(3)};
fn vegLum(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}
fn vegHash(x: f32, z: f32) -> f32 {
  return fract(sin(x * 127.1 + z * 311.7) * 43758.5453);
}
fn treeSeed(x: f32, z: f32) -> f32 {
  return (vegHash(floor(x / CLUMP_M), floor(z / CLUMP_M)) * 0.65 + vegHash(x, z) * 0.35) * 2.0 - 1.0;
}
fn crownColour(authored: vec3<f32>) -> vec3<f32> {
  return authored * (CROWN_LUMINANCE / max(vegLum(authored), 1e-4));
}
fn jitterCrown(crown: vec3<f32>, seed: f32) -> vec3<f32> {
  let v = 1.0 + seed * JITTER_VALUE;
  return crown * v * vec3<f32>(1.0 + seed * JITTER_HUE, 1.0, 1.0 - seed * JITTER_HUE);
}
fn seasonalCrown(crown: vec3<f32>, season: u32, seed: f32, evergreen: bool) -> vec3<f32> {
  let l = vegLum(crown);
  if (season == 0u) {
    return mix(crown, vec3<f32>(crown.x * 1.25 + 0.02, crown.y * 1.12, crown.z * 0.8), 0.6);
  }
  if (season == 2u) {
    if (evergreen) {
      return mix(crown, crown * vec3<f32>(1.1, 0.95, 0.85), 0.3);
    }
    let turned = mix(AUTUMN_AMBER, AUTUMN_RED, seed * 0.5 + 0.5);
    return mix(crown, turned * (max(l, 0.12) / vegLum(turned)), 0.85);
  }
  if (season == 3u) {
    let grey = vec3<f32>(l);
    return select(mix(grey, WINTER_BROWN, 0.6), mix(crown, grey, 0.35), evergreen);
  }
  return crown;
}
fn shadeCrown(colour: vec3<f32>, shadow: f32) -> vec3<f32> {
  return mix(colour, colour * SHADE_TINT, clamp(shadow, 0.0, 1.0));
}
fn rimLight(nDotV: f32) -> f32 {
  let r = 1.0 - clamp(nDotV, 0.0, 1.0);
  return r * r * RIM_MIX;
}
`;
