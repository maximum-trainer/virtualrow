/**
 * Shared WGSL snippets injected into the lit passes at module-build time
 * (#559 D5-a). WebGPU has no `#include`; a TS string concat keeps one
 * source of truth for the shadow-sampling helper the bank / water passes
 * (and future lit passes) call. #556 parks the preprocessor option.
 *
 * The `SHADOW_UNIFORMS_WGSL` + `SAMPLE_SHADOW_WGSL` pair is pasted after
 * each lit shader's `Frame` struct and before its vertex / fragment
 * entries. Pass authors use it by concatenation in TS:
 *
 *   const code = frameHeader + SHADOW_UNIFORMS_WGSL + SAMPLE_SHADOW_WGSL + body;
 *
 * The group / binding numbers are the engine's single contract — the lit
 * passes build their bind-group layouts to match.
 */

import { GROUND_HAZE_END_M, GROUND_HAZE_START_M } from '../plan/groundPlane';
import { MIST_BAND_TOP_M } from '../plan/conditionsLighting';
import { WATER_BODY_COLOUR, WATER_F0, WATER_SPECULAR_POWER, waterCapillaryWgsl, waterLaplacianWgsl, waterSlopeWgsl } from '../plan/waterWaves';

/**
 * `@group(1)` is the shadow bind group for lit passes with no other
 * per-draw group (bank / water). The scenery pass uses `@group(1)` for
 * its pool bindings and does not receive shadows in P4; shadow-casting
 * from foliage onto the ground is the AC9 win.
 */
export const SHADOW_GROUP = 1 as const;

/**
 * WGSL for the shadow uniform block + the atlas texture + comparison
 * sampler. Mirrors `ShadowUniforms` in `uniforms.ts`.
 */
export const SHADOW_UNIFORMS_WGSL = /* wgsl */ `
struct ShadowUniforms {
  cascadeViewProj: array<mat4x4<f32>, 4>,
  cascadeSplits: vec4<f32>,
  cascadeRadius: vec4<f32>,
  cascadeBlendStartRatio: f32,
  cascadeCount: u32,
  tileSize: f32,
  atlasWidth: f32,
};
@group(1) @binding(0) var<uniform> shadows: ShadowUniforms;
@group(1) @binding(1) var shadowAtlas: texture_depth_2d;
@group(1) @binding(2) var shadowCmp: sampler_comparison;
`;

/**
 * The shared `sampleShadow(worldPos, viewSpaceZ) -> f32` helper. Returns 1
 * = fully lit, 0 = fully shadowed. Picks the first cascade whose split
 * covers `viewSpaceZ`, blends into the next across
 * `cascadeBlendStartRatio` so there's no hard seam between cascades.
 *
 * Uses hardware PCF via `textureSampleCompareLevel` (D4-a).
 */
/**
 * #1185 FR7 — the most a tree's shadow darkens the grass and bank: a fully
 * shadowed ground fragment keeps 35 % of its direct sun, so a shadow reads
 * as shade on a bright day rather than a black hole under the crown.
 */
export const GROUND_SHADOW_STRENGTH = 0.65;

export const SAMPLE_SHADOW_WGSL = /* wgsl */ `
fn shadowAtlasUv(index: u32, lightUv: vec2<f32>) -> vec2<f32> {
  // atlas layout: tiles arranged horizontally; tileSize texels each.
  let tilesPerRow = f32(shadows.cascadeCount);
  let tileU = (f32(index) + lightUv.x) / tilesPerRow;
  return vec2<f32>(tileU, lightUv.y);
}

fn sampleCascade(index: u32, worldPos: vec3<f32>) -> f32 {
  return sampleCascadeKernel(index, worldPos, 0);
}

// #1185 FR7 — taps 0 is the one hardware-PCF tap; 1 averages a 3x3 of
// them a texel apart, whose 2x2 bilinear footprints give a 2-3 texel
// penumbra. Offsets stay inside the cascade's own tile of the atlas.
fn sampleCascadeKernel(index: u32, worldPos: vec3<f32>, taps: i32) -> f32 {
  let clip = shadows.cascadeViewProj[index] * vec4<f32>(worldPos, 1.0);
  // Expect orthographic — w is 1.
  let proj = clip.xyz / clip.w;
  if (proj.x < -1.0 || proj.x > 1.0 || proj.y < -1.0 || proj.y > 1.0) {
    return 1.0;
  }
  if (proj.z < 0.0 || proj.z > 1.0) {
    return 1.0;
  }
  let lightUv = vec2<f32>(proj.x * 0.5 + 0.5, 1.0 - (proj.y * 0.5 + 0.5));
  let atlasUv = shadowAtlasUv(index, lightUv);
  // WebGPU writes clip z straight to the depth buffer: the light projection
  // already produces 0..1 (see mat4Ortho in cascadedShadows.ts), so there is
  // no GL-style remap here.
  let refDepth = proj.z - 0.0025;
  if (taps == 0) {
    return textureSampleCompareLevel(shadowAtlas, shadowCmp, atlasUv, refDepth);
  }
  let texel = vec2<f32>(1.0 / max(shadows.atlasWidth, 1.0), 1.0 / max(shadows.tileSize, 1.0));
  let tiles = f32(max(shadows.cascadeCount, 1u));
  let uMin = f32(index) / tiles + texel.x;
  let uMax = (f32(index) + 1.0) / tiles - texel.x;
  var sum = 0.0;
  for (var dy = -1; dy <= 1; dy = dy + 1) {
    for (var dx = -1; dx <= 1; dx = dx + 1) {
      let uv = atlasUv + vec2<f32>(f32(dx), f32(dy)) * texel;
      sum = sum + textureSampleCompareLevel(
        shadowAtlas, shadowCmp,
        vec2<f32>(clamp(uv.x, uMin, uMax), clamp(uv.y, texel.y, 1.0 - texel.y)),
        refDepth,
      );
    }
  }
  return sum / 9.0;
}

fn sampleShadow(worldPos: vec3<f32>, viewSpaceZ: f32) -> f32 {
  return sampleShadowKernel(worldPos, viewSpaceZ, 0);
}

// #1185 FR7 — the soft variant the ground takes. Shadows are drawn only at
// medium and up, so it costs nothing below that.
fn sampleShadowSoft(worldPos: vec3<f32>, viewSpaceZ: f32) -> f32 {
  return sampleShadowKernel(worldPos, viewSpaceZ, 1);
}

fn sampleShadowKernel(worldPos: vec3<f32>, viewSpaceZ: f32, taps: i32) -> f32 {
  if (shadows.cascadeCount == 0u) {
    return 1.0;
  }
  // Pick the first cascade whose split covers viewSpaceZ.
  var idx: u32 = shadows.cascadeCount - 1u;
  for (var i: u32 = 0u; i < shadows.cascadeCount; i = i + 1u) {
    if (viewSpaceZ <= shadows.cascadeSplits[i]) {
      idx = i;
      break;
    }
  }
  let lit = sampleCascadeKernel(idx, worldPos, taps);
  // Soft handoff into the next cascade.
  if (idx + 1u < shadows.cascadeCount) {
    let splitHere = shadows.cascadeSplits[idx];
    let splitPrev = select(0.0, shadows.cascadeSplits[idx - 1u], idx > 0u);
    let span = max(splitHere - splitPrev, 0.001);
    let blendStart = splitHere - span * (1.0 - shadows.cascadeBlendStartRatio);
    if (viewSpaceZ > blendStart) {
      let t = (viewSpaceZ - blendStart) / (splitHere - blendStart);
      let litNext = sampleCascadeKernel(idx + 1u, worldPos, taps);
      return mix(lit, litNext, clamp(t, 0.0, 1.0));
    }
  }
  return lit;
}
`;

/** Hills drawn further than the ground's haze start and finish dissolving at these shares of their reach. */
export const LAND_HAZE_SHARE = [0.45, 0.97] as const;

/**
 * `horizonAlpha(distance) -> f32`: 1 near the camera, falling to 0 as the
 * land and water dissolve into whatever was drawn behind them (sky, sun,
 * clouds). Used as the fragment alpha by the ground, bank and water
 * pipelines, which blend `src-alpha / one-minus-src-alpha`.
 *
 * Fading by alpha, not by mixing toward a fog colour, is what makes the
 * horizon seamless: the sky is a screen-space gradient with clouds over it,
 * so no single fog colour matches it at every camera pitch.
 *
 * The range comes from `plan/groundPlane.ts` so the plan and the shaders
 * cannot drift apart.
 */
export const HORIZON_HAZE_WGSL = /* wgsl */ `
const HAZE_START_M: f32 = ${GROUND_HAZE_START_M.toFixed(1)};
const HAZE_END_M: f32 = ${GROUND_HAZE_END_M.toFixed(1)};
fn horizonAlpha(dist: f32) -> f32 {
  let h = smoothstep(HAZE_START_M, HAZE_END_M, dist);
  // Ease out: most of the fade happens in the last third, so the middle
  // distance keeps its colour.
  return 1.0 - h * h;
}
// \`terrain-heightmap\` — the same for land and what stands on it, where a
// high-relief course's hills reach further (\`frame.fog.z\`, metres; 0: they do not).
fn landAlpha(dist: f32, reach: f32) -> f32 {
  if (reach <= HAZE_END_M) { return horizonAlpha(dist); }
  let h = smoothstep(reach * ${LAND_HAZE_SHARE[0]}, reach * ${LAND_HAZE_SHARE[1]}, dist);
  return 1.0 - h * h;
}
`;

/**
 * #734 VP-16 FR2 — the sky's colours, for the sky pass and for anything
 * that reflects it. Needs the `frame` (sunDir) and `lighting` (#730)
 * uniforms in the including shader.
 *
 * - `skyHorizonColour(warmShare)`: cool horizon pulled warm toward the sun.
 * - `skyZenithColour()`: day zenith, darkening as the sun sets.
 * - `skyColourToward(dir)`: the gradient seen along a world direction.
 */
type Rgb = readonly [number, number, number];
const LUMA: Rgb = [0.2126, 0.7152, 0.0722];
const lumOf = (c: Rgb): number => c[0] * LUMA[0] + c[1] * LUMA[1] + c[2] * LUMA[2];

/** CPU mirror of `skyChromaMix` in {@link SKY_COLOUR_WGSL} (`sky-chroma`). */
export const skyChromaMix = (a: Rgb, b: Rgb, k: number): [number, number, number] => {
  const la = lumOf(a);
  const lb = lumOf(b);
  const ca = a.map((v) => v - la);
  const cb = b.map((v) => v - lb);
  const c = ca.map((v, i) => v + (cb[i]! - v) * k);
  const want = Math.hypot(...ca) + (Math.hypot(...cb) - Math.hypot(...ca)) * k;
  const have = Math.hypot(...c);
  const scale = want > 1e-6 ? want / Math.max(have, want * 0.25) : 1;
  const l = la + (lb - la) * k;
  return [Math.max(l + c[0]! * scale, 0), Math.max(l + c[1]! * scale, 0), Math.max(l + c[2]! * scale, 0)];
};

export const SKY_COLOUR_WGSL = /* wgsl */ `
fn skyHorizonColour(warmShare: f32) -> vec3<f32> {
  let s = normalize(frame.sunDir);
  return mix(lighting.horizonCool.rgb, lighting.horizonWarm.rgb, warmShare * max(s.y, 0.0));
}

fn skyZenithColour() -> vec3<f32> {
  let s = normalize(frame.sunDir);
  return mix(vec3<f32>(0.08, 0.13, 0.26), lighting.zenith.rgb, clamp(s.y, 0.0, 1.0));
}

fn skyColourToward(dir: vec3<f32>) -> vec3<f32> {
  let s = normalize(frame.sunDir);
  let sunAz = normalize(vec2<f32>(s.x, s.z) + vec2<f32>(1e-5, 0.0));
  let az = normalize(dir.xz + vec2<f32>(1e-5, 0.0));
  let warmShare = clamp(dot(sunAz, az) * 0.5 + 0.5, 0.0, 1.0);
  let k = sqrt(clamp(dir.y, 0.0, 1.0));
  if (lighting.mist.w > 0.5) {
    return skyChromaMix(skyHorizonColour(warmShare), skyZenithColour(), k);
  }
  return mix(skyHorizonColour(warmShare), skyZenithColour(), k);
}

// \`sky-chroma\` (lighting.mist.w) — a warm horizon and a blue zenith are
// nearly opposite hues, so a straight mix cancels their colour to grey
// part-way up. Mix the brightness and the colour apart, and keep the
// colour's strength at the two ends' own blend (amplified at most 4×, so
// the hand-over where the hue turns stays soft).
fn skyChromaMix(a: vec3<f32>, b: vec3<f32>, k: f32) -> vec3<f32> {
  let w = vec3<f32>(0.2126, 0.7152, 0.0722);
  let la = dot(a, w);
  let lb = dot(b, w);
  let c = mix(a - vec3<f32>(la), b - vec3<f32>(lb), k);
  let want = mix(length(a - vec3<f32>(la)), length(b - vec3<f32>(lb)), k);
  let have = length(c);
  let scale = select(1.0, want / max(have, want * 0.25), want > 1e-6);
  return max(vec3<f32>(mix(la, lb, k)) + c * scale, vec3<f32>(0.0));
}
`;

/**
 * `sky-world` — the cloud deck, seen along a world ray from a point (`origin`): the
 * clouds pass looks up it from the camera, the water along its reflected
 * ray. `worldCloudsToward(ray, origin, wind, time)` gives a straight
 * (colour, cover). Needs `lighting` and {@link SKY_COLOUR_WGSL}.
 */
export const WORLD_CLOUDS_WGSL = /* wgsl */ `
// The deck's height above the viewer, the size of a noise cell on it
// (metres), and the wind's drift in deck cells per wind unit (the
// screen-space clouds' scroll, rescaled).
const CLOUD_DECK_M = 1200.0;
const CLOUD_SCALE_M = 2400.0;
const CLOUD_DRIFT = 0.35;

fn cloudHash(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn cloudNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(cloudHash(i), cloudHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(cloudHash(i + vec2<f32>(0.0, 1.0)), cloudHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}

// Four octaves where the deck is near overhead; the fine ones fade out as
// the ray grazes the deck, where they would alias into shimmer.
fn cloudFbm(p: vec2<f32>, fine: f32) -> f32 {
  var sum = cloudNoise(p) * 0.52 + cloudNoise(p * 2.03 + vec2<f32>(13.0, 7.0)) * 0.28;
  // Skipped, not multiplied by 0, where they have no weight.
  if (fine > 0.0) {
    sum = sum + (cloudNoise(p * 4.11 + vec2<f32>(3.7, 17.1)) * 0.13 + cloudNoise(p * 8.3 + vec2<f32>(23.0, 5.0)) * 0.07) * fine;
  }
  return sum + 0.2 * 0.5 * (1.0 - fine);
}

fn worldCloudsToward(ray: vec3<f32>, origin: vec3<f32>, wind: vec2<f32>, time: f32) -> vec4<f32> {
  return worldCloudsTowardFine(ray, origin, wind, time, 1.0);
}

// \`water-clouds-coarse\` — \`fineCap\` scales the fine octaves: the water reads
// the deck through ripples, where they cannot show, at 0.
fn worldCloudsTowardFine(ray: vec3<f32>, origin: vec3<f32>, wind: vec2<f32>, time: f32, fineCap: f32) -> vec4<f32> {
  if (ray.y < 0.012) {
    return vec4<f32>(0.0);
  }
  let scroll = wind * CLOUD_DRIFT * (time - floor(time / 1024.0) * 1024.0);
  let deck = (origin.xz + ray.xz * (CLOUD_DECK_M / ray.y)) / CLOUD_SCALE_M;
  let fine = smoothstep(0.05, 0.2, ray.y) * fineCap;
  let density = cloudFbm(deck * 2.5 + scroll, fine);
  // #730: more cover lowers the threshold (Overcast closes the gaps).
  let shift = lighting.zenith.w;
  let cover = smoothstep(0.46 - shift, 0.72 - shift, density);
  // A thick core is darker underneath; thin edges toward the sun glow.
  let core = smoothstep(0.62 - shift, 0.88 - shift, density);
  let s = normalize(frame.sunDir);
  let silver = pow(max(dot(ray, s), 0.0), 6.0) * (1.0 - core) * 0.35;
  let shade = (0.84 + 0.16 * max(s.y, 0.0)) * mix(1.0, 0.74, core) + silver;
  var col = vec3<f32>(shade) * lighting.cloudTint.rgb;
  // Far away the deck melts into the haze: toward the horizon colour, and
  // thinner, until it is gone at the horizon itself.
  let far = 1.0 - smoothstep(0.012, 0.22, ray.y);
  col = mix(col, skyColourToward(ray), far * 0.75);
  let alpha = cover * lighting.horizonCool.w * (1.0 - far * far) * smoothstep(0.012, 0.05, ray.y);
  return vec4<f32>(col, alpha);
}
`;

/**
 * #725 VP-07 FR6 — aerial perspective, one curve for every lit pass (bank,
 * water, buildings, kit scenery, sprite scenery, boat). Nothing within
 * {@link AERIAL_FOG_START_M} of the camera is touched, so near scenery keeps
 * its colour (the old kit-scenery haze bleached trees, #622); past that the
 * colour eases toward the sky's own horizon colour in that direction, up to
 * {@link AERIAL_FOG_MAX}, so the far bank and the backdrop recede.
 *
 * The density follows `frame.fog.y`, which already carries the conditions'
 * fog scale (#730) and the view-distance tier (#596).
 */
export const AERIAL_FOG_START_M = 150;
export const AERIAL_FOG_MAX = 0.55;
/** Density per metre for each unit of `frame.fog.y` (0.0005 baseline → 0.0006/m). */
export const AERIAL_FOG_DENSITY_PER_FOG_Y = 1.2;

/** CPU mirror of `aerialFogAmount` in {@link AERIAL_FOG_WGSL}. */
/** #1133 FR3 — the most ground mist hides, so the far water still reads. */
export const GROUND_MIST_MAX = 0.75;

/**
 * #1133 FR3 — Dawn's ground mist: thickest at the water, gone at
 * `MIST_BAND_TOP_M`, building with horizontal distance. Mirrors
 * `groundMistAmount` in {@link AERIAL_FOG_WGSL}.
 */
export const groundMistAmount = (distMetres: number, fragY: number, density: number): number => {
  if (density <= 0) return 0;
  const t = Math.min(Math.max(fragY / MIST_BAND_TOP_M, 0), 1);
  const band = 1 - t * t * (3 - 2 * t);
  if (band <= 0) return 0;
  return GROUND_MIST_MAX * band * (1 - Math.exp(-Math.max(distMetres, 0) * density));
};

export const aerialFogAmount = (distMetres: number, fogY: number): number =>
  AERIAL_FOG_MAX * (1 - Math.exp(-Math.max(distMetres - AERIAL_FOG_START_M, 0) * fogY * AERIAL_FOG_DENSITY_PER_FOG_Y));

/** CPU mirror of `horizonAlpha` in {@link HORIZON_HAZE_WGSL}. */
export const horizonAlpha = (distMetres: number): number => {
  const t = Math.max(0, Math.min(1, (distMetres - GROUND_HAZE_START_M) / (GROUND_HAZE_END_M - GROUND_HAZE_START_M)));
  const h = t * t * (3 - 2 * t);
  return 1 - h * h;
};

/**
 * #1221 / #1189 FR6 — how much of a kit model's own colour survives to the
 * screen at `distMetres`, as `sceneryMesh.wgsl` draws it: the ground haze
 * (`horizonAlpha`) times what the aerial fog leaves. `fogY` is `frame.fog.y`.
 * 1 near the camera, 0 at `GROUND_HAZE_END_M` and beyond.
 */
export const sceneryFogTransmittance = (distMetres: number, fogY: number): number =>
  horizonAlpha(distMetres) * (1 - aerialFogAmount(distMetres, fogY));

/**
 * #1221 — the distance at which {@link sceneryFogTransmittance} falls to
 * `threshold`: past it, a kit model is lost in the haze. Bisection; the curve
 * falls monotonically from 1 to 0 by `GROUND_HAZE_END_M`.
 */
export const sceneryFogVisibleMeters = (fogY: number, threshold: number): number => {
  let lo = 0;
  let hi = GROUND_HAZE_END_M;
  for (let i = 0; i < 40; i += 1) {
    const mid = (lo + hi) / 2;
    if (sceneryFogTransmittance(mid, fogY) >= threshold) lo = mid;
    else hi = mid;
  }
  return lo;
};

/** The #730 conditions block, for passes that did not declare it themselves. */
export const LIGHTING_STRUCT_WGSL = /* wgsl */ `
struct Lighting {
  sun: vec4<f32>,
  ambient: vec4<f32>,
  zenith: vec4<f32>,
  horizonCool: vec4<f32>,
  horizonWarm: vec4<f32>,
  sunDisc: vec4<f32>,
  cloudTint: vec4<f32>,
  waterTint: vec4<f32>,
  mist: vec4<f32>,
};
`;

/** Declare the lighting block at group 0, binding `binding`. */
export const lightingBindingWgsl = (binding: number): string =>
  `${LIGHTING_STRUCT_WGSL}@group(0) @binding(${binding}) var<uniform> lighting: Lighting;\n`;

/**
 * `applyFog(col, toFrag)`: `toFrag` is the fragment's world position minus
 * the camera's. Needs `frame`, `lighting` and {@link SKY_COLOUR_WGSL}.
 */
export const AERIAL_FOG_WGSL = /* wgsl */ `
const AERIAL_FOG_START_M: f32 = ${AERIAL_FOG_START_M.toFixed(1)};
const AERIAL_FOG_MAX: f32 = ${AERIAL_FOG_MAX.toFixed(3)};
const AERIAL_FOG_DENSITY_PER_FOG_Y: f32 = ${AERIAL_FOG_DENSITY_PER_FOG_Y.toFixed(3)};
fn aerialFogAmount(dist: f32) -> f32 {
  return AERIAL_FOG_MAX * (1.0 - exp(-max(dist - AERIAL_FOG_START_M, 0.0) * frame.fog.y * AERIAL_FOG_DENSITY_PER_FOG_Y));
}
const GROUND_MIST_MAX: f32 = ${GROUND_MIST_MAX.toFixed(3)};
// #1133 FR3 — ground mist in the 0..lighting.mist.y band; lighting.mist.x is
// the density per metre (0 except Dawn).
fn groundMistAmount(dist: f32, fragY: f32) -> f32 {
  if (lighting.mist.x <= 0.0) {
    return 0.0;
  }
  let band = 1.0 - smoothstep(0.0, lighting.mist.y, fragY);
  return GROUND_MIST_MAX * band * (1.0 - exp(-max(dist, 0.0) * lighting.mist.x));
}
fn applyFog(col: vec3<f32>, toFrag: vec3<f32>) -> vec3<f32> {
  let f = aerialFogAmount(length(toFrag.xz));
  // Near fragments skip the fog, unless (medium and up) Dawn's mist reaches them.
  if (f <= 0.0 && (frame.fog.w < 0.5 || lighting.mist.x <= 0.0)) {
    return col;
  }
  let dir = normalize(vec3<f32>(toFrag.x, 0.0, toFrag.z) + vec3<f32>(1e-5, 0.0, 0.0));
  let horizon = skyColourToward(dir);
  if (frame.fog.w < 0.5) {
    return mix(col, horizon, f);
  }
  // #893 FR2 (medium and up) — scattering by wavelength: blue is scattered
  // out of the line of sight sooner than red (Rayleigh), so distance takes
  // the blue first and a far bank goes warm-grey into blue haze; toward the
  // sun, forward (Mie) scattering adds a warm glow that a low sun makes
  // golden.
  let fc = clamp(vec3<f32>(f * 0.8, f, f * 1.2), vec3<f32>(0.0), vec3<f32>(AERIAL_FOG_MAX));
  let s = normalize(frame.sunDir);
  let toward = max(dot(dir, normalize(vec3<f32>(s.x, 0.0, s.z) + vec3<f32>(1e-5, 0.0, 0.0))), 0.0);
  let mie = pow(toward, 8.0) * (1.0 - clamp(s.y * 2.0, 0.0, 1.0)) * 0.35;
  let inscatter = horizon + lighting.horizonWarm.rgb * mie;
  let fogged = mix(col, inscatter, fc);
  // #1133 FR3 — Dawn's mist lies on the water: a pale, sun-warmed veil.
  let mist = groundMistAmount(length(toFrag.xz), frame.camPos.y + toFrag.y);
  let mistColour = mix(lighting.horizonCool.rgb, lighting.horizonWarm.rgb, 0.35 + mie);
  return mix(fogged, mistColour, mist);
}
`;

/**
 * #734 VP-16 FR1/FR5 — the water surface both water passes (the river
 * strip and the #493 lake polygons) shade with: `waterSlope(p, t, dist)`
 * from the wave table in `plan/waterWaves.ts`, and its Fresnel and sun-lobe
 * constants.
 */
export const WATER_SURFACE_WGSL = /* wgsl */ `
const WATER_F0: f32 = ${WATER_F0.toFixed(3)};
const WATER_SPECULAR_POWER: f32 = ${WATER_SPECULAR_POWER.toFixed(1)};
const WATER_BODY: vec3<f32> = vec3<f32>(${WATER_BODY_COLOUR.map((c) => c.toFixed(3)).join(', ')});
${waterSlopeWgsl()}
${waterLaplacianWgsl()}
${waterCapillaryWgsl()}`;

/** The blend state every pass that outputs `horizonAlpha` must use. */
export const HORIZON_BLEND: GPUBlendState = {
  color: { srcFactor: 'src-alpha', dstFactor: 'one-minus-src-alpha', operation: 'add' },
  // Keep the target's alpha opaque whatever the fragment's is.
  alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' },
};

/**
 * `bank-detail` on the kit — the bank's grass look (dry patches ~20 m,
 * clumps ~2 m near the camera, a ~60 m tone wander, saturation pulled back)
 * on plain green kit ground: bridge-ramp embankments, sedge mats, lawns.
 * Those are one flat colour per model, so a 100 m embankment read as a
 * painted wall. Projected on the plane the face is closest to, so a batter
 * gets it as well as a top. The constants are `bank.wgsl`'s, so kit ground
 * and the bank beside it dry out alike.
 */
export const KIT_GRASS_WGSL = /* wgsl */ `
const KIT_GRASS_DRY_TINT = vec3<f32>(1.35, 1.08, 0.62);
const KIT_GRASS_DRY_SHARE = 0.65;
const KIT_GRASS_SATURATION = 0.7;

// Wrapped by a period centred on the origin (plan/hashWrap.ts): a 1.8 m
// clump cell kilometres out would hand the sine an argument of millions.
fn kitGrassHash(c: vec2<f32>) -> f32 {
  let w = c - 578.0 * round(c / 578.0);
  return fract(sin(dot(w, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

fn kitGrassNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = kitGrassHash(i);
  let b = kitGrassHash(i + vec2<f32>(1.0, 0.0));
  let c = kitGrassHash(i + vec2<f32>(0.0, 1.0));
  let d = kitGrassHash(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// Plain kit grass: clearly green, and dark as ground is (not a painted sign).
fn isKitGrass(c: vec3<f32>) -> bool {
  return c.g > c.r * 1.15 && c.g > c.b * 1.2 && dot(c, vec3<f32>(0.2126, 0.7152, 0.0722)) < 0.4;
}

fn kitGrassDetail(col: vec3<f32>, worldPos: vec3<f32>, n: vec3<f32>, dist: f32) -> vec3<f32> {
  let a = abs(n);
  let p = select(select(worldPos.xy, worldPos.zy, a.x > a.z), worldPos.xz, a.y > 0.6);
  let near = 1.0 - smoothstep(90.0, 320.0, dist);
  let patchN = kitGrassNoise(p / 19.0) * 0.7 + kitGrassNoise(p / 7.0 + vec2<f32>(4.1, 9.3)) * 0.3;
  let dry = smoothstep(0.4, 0.66, patchN);
  var c = mix(col, col * KIT_GRASS_DRY_TINT, dry * KIT_GRASS_DRY_SHARE);
  let clumps = mix(1.0, 0.7 + 0.5 * kitGrassNoise(p / 1.8 + vec2<f32>(2.7, 0.4)), near);
  let wander = 0.9 + 0.2 * kitGrassNoise(p / 61.0 + vec2<f32>(8.8, 3.3));
  c = c * clumps * wander;
  return mix(vec3<f32>(dot(c, vec3<f32>(0.2126, 0.7152, 0.0722))), c, KIT_GRASS_SATURATION);
}
`;
