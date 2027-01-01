// Water pass (#550 FR6, #559 lit receiver): route-aligned strip. P2 ships
// colour and a Gerstner ripple approximation of today's
// `waterMaterial.ts` look. Reflections and caustics are later phases.
// P4 adds a shadow receiver via the shared `sampleShadow` snippet
// (injected from `shaderSnippets.ts` at pipeline-build time).

struct Frame {
  view: mat4x4<f32>,
  proj: mat4x4<f32>,
  viewProj: mat4x4<f32>,
  camPos: vec3<f32>,
  _pad0: f32,
  sunDir: vec3<f32>,
  _pad1: f32,
  fog: vec4<f32>,
  time: f32,
  // #1146 FR1/FR5 — the water state: the breeze in the scenery (unused
  // here), the slope scale of every wave train and the extra on the short
  // ones. Flat packs (_, 1, 1): today's surface. In what was the implicit
  // padding before the trailing vec3, so the struct stays 272 B.
  windStrength: f32,
  waveScale: f32,
  chopScale: f32,
  _pad2: vec3<f32>,
};

@group(0) @binding(0) var<uniform> frame: Frame;

// #730 VP-12 — the rower's conditions (Dawn / Midday / Golden hour /
// Overcast / Dusk). Mirrors `packFrameLighting` in `engine/uniforms.ts`;
// `wgsl.test.ts` checks the size. Midday (and no conditions) packs every
// multiplier as exactly 1 and every shift as 0, so the maths below draws
// the pre-#730 frame unchanged.
struct Lighting {
  sun: vec4<f32>,          // rgb direct-light multiplier, w shadowStrength
  ambient: vec4<f32>,      // rgb ambient multiplier, w sunDisc
  zenith: vec4<f32>,       // rgb day zenith, w cloudThresholdShift
  horizonCool: vec4<f32>,  // rgb, w cloudAlpha
  horizonWarm: vec4<f32>,  // rgb, w waterSpecular
  sunDisc: vec4<f32>,      // rgb disc colour, w exposureBias (postFx)
  cloudTint: vec4<f32>,    // rgb, w cloudCover
  waterTint: vec4<f32>,    // rgb, w fogDensityScale (CPU-side)
  mist: vec4<f32>,         // #1133 FR3: density, band top (m)
};
@group(0) @binding(1) var<uniform> lighting: Lighting;

// #894 / #1134 — what the boat, the tier and the water type add to the
// surface. Mirrors `packWaterFx` in `passes/water.ts`. `flags.x` wake on
// (FR1), `flags.y` glitter on (FR3), `flags.z` reflections on (FR4);
// `tint.rgb` is the per-type body-colour multiplier (#1134 FR4) and
// `tint.w` is 1 for still-water types (no shore foam, #1134 FR3);
// `trail` is the boat's last positions, newest first:
// x, z, age (s), live (0 or 1).
// #1183 FR4 / D2 — `finish` is the finish line: a point on it (xy) and the
// course direction across it (zw); `finishBand` is the chequered band's
// depth before the line (x), its square size (y) and on/off (z).
struct WaterFx {
  flags: vec4<f32>,
  tint: vec4<f32>,
  trail: array<vec4<f32>, 8>,
  finish: vec4<f32>,
  finishBand: vec4<f32>,
  // #1602 FR1 — the Kelvin wedge: stern (xy) and unit direction of travel
  // (zw); speed m/s, bow-wave intensity, table slope scale, on (0/1).
  kelvin: vec4<f32>,
  kelvinB: vec4<f32>,
  // #1602 FR2 — the blade-ripple patch: corner (xy), side in metres (z), on (w).
  ripple: vec4<f32>,
  // #1601 — the shoreline field: corner (xy), side in metres (z), on (w).
  shoreField: vec4<f32>,
  // #1600 — the live horizon panorama: the bake eye (xyz), on (w).
  panorama: vec4<f32>,
  // `hull-contact` — the boat's waterline: x, z, then its axis (sin, cos of
  // the heading); zero when there is no boat.
  hull: vec4<f32>,
};

// #1183 D2 — red/white chequer, linear rgb (the kit's BUOY_RED and WHITE).
// `water-shoreline` — the mirrored bank lip: metres out from the bank, how far
// it replaces the sky, and the grass-in-shade colour it mirrors.
const SHORE_MIRROR_M = 3.5;
const SHORE_MIRROR_STRENGTH = 0.8;
const SHORE_BANK_TONE = vec3<f32>(0.075, 0.095, 0.05);
// `water-reflections` — no kit reflection on water nearer the camera than
// this (the player's boat from above), full from 2.5× it. Was 8 m, which
// left the side view (camera 5-12 m out) with no mirrored crew at all; at
// 2 m the chase view shows no smear (reports/gfx/near0-1).
const KIT_SSR_NEAR_M = 2.0;
// `water-far-calm` — the slope the far water's reflection and Fresnel take,
// eased from whole at FAR_CALM_NEAR_M to FAR_CALM_SLOPE of it at FAR_CALM_FAR_M.
const FAR_CALM_NEAR_M = 12.0;
const FAR_CALM_FAR_M = 90.0;
const FAR_CALM_SLOPE = 0.35;
// `water-ssr-cull` — the Fresnel weight under which the reflection march is
// skipped, and over which its hit fades back in.
const SSR_CULL_FRESNEL = vec2<f32>(0.03, 0.05);
// `water-reflections` — the share of the ripple slope the mirror image keeps.
const SSR_RIPPLE = 0.12;
// `sky-world` — the cloud deck's mirror image follows the ripples' mean too:
// 1200 m up, a few degrees of ripple moved the sample hundreds of metres and
// folded each cloud's edge into rings of cloud tint and blue sky (an oil
// slick). The ripples still show in the sky gradient and the Fresnel.
const CLOUD_RIPPLE = 0.25;
// `water-caustics` — seen from above, water is mostly its body, and a
// uniform body read as a flat sheet. Ripple crests focus sunlight into the
// water: the body is lifted where the surface curves down (`waterLaplacian`)
// and a little darker under the troughs, fading out between NEAR and FAR m.
const CAUSTIC_GAIN = 2.5;
const CAUSTIC_STRENGTH = 0.45;
const CAUSTIC_DARK = 0.25;
const CAUSTIC_NEAR_M = 15.0;
const CAUSTIC_FAR_M = 40.0;
// `water-caustics-warp` — the noise that bends the caustic lattice: about
// its own cell size, moved by less than a cell (reports/gfx/hg2).
const CAUSTIC_WARP_SCALE_M = 6.0;
const CAUSTIC_WARP_M = 1.5;
// `water-caustics-shallow` — metres from the bank over which the caustics
// fade from whole to the floor they keep mid-river (reports/gfx/hm2).
const CAUSTIC_SHALLOW_M = vec2<f32>(4.0, 15.0);
const CAUSTIC_DEEP_FLOOR = 0.25;
// `water-scatter` — how far the slope toward the camera shades the body.
const SCATTER_GAIN = 4.0;
const SCATTER_STRENGTH = 0.35;
const SCATTER_NEAR_M = 12.0;
const SCATTER_FAR_M = 30.0;
// `water-scatter-graze` — the view elevation (sine) over which the scatter
// fades out: light through a crest shows along the water, not looking down.
const SCATTER_GRAZE = vec2<f32>(0.25, 0.7);
// `water-diffuse-light` — the scatter left under a sky with no direct sun.
const DIFFUSE_SCATTER_FLOOR = 0.4;
// `water-diffuse-light` — how much of the body's colour an overcast sky takes away.
const DIFFUSE_BODY_DESAT = 0.5;
// `water-diffuse-light` — how much of a low sun gets into the water, by the
// sine of its elevation: none at dusk (2°), some at golden hour (8°), all
// of it from about 17° up (reports/gfx/dk1).
const SUN_IN_WATER = vec2<f32>(0.03, 0.3);
const FINISH_RED = vec3<f32>(0.807, 0.06, 0.024);
const FINISH_WHITE = vec3<f32>(0.888, 0.888, 0.871);
const FINISH_MAX_ACROSS_M = 150.0;

// 1 on the band's red squares, 0 on its white, -1 off the band.
fn finishChequer(p: vec2<f32>) -> f32 {
  if (fx.finishBand.z < 0.5) { return -1.0; }
  let d = p - fx.finish.xy;
  let along = dot(d, fx.finish.zw);
  let across = dot(d, vec2<f32>(-fx.finish.w, fx.finish.z));
  if (along < -fx.finishBand.x || along > 0.0 || abs(across) > FINISH_MAX_ACROSS_M) { return -1.0; }
  let cell = floor(vec2<f32>(along, across) / fx.finishBand.y);
  return abs(cell.x + cell.y) % 2.0;
}
@group(0) @binding(2) var<uniform> fx: WaterFx;
// #894 FR4 — the frame so far, for the reflections (`waterSsrCapture`); a
// 1×1 stand-in where the tier draws none.
@group(2) @binding(0) var ssrColour: texture_2d<f32>;
@group(2) @binding(1) var ssrDepth: texture_2d<f32>;
// #1602 FR1 — the normalised Kelvin table (`plan/kelvinWake.ts`): slope
// (u, v) in rg and height in b, each 0.5 ± 0.5.
@group(2) @binding(2) var kelvinTex: texture_2d<f32>;
@group(2) @binding(3) var kelvinSampler: sampler;
// #1602 FR2 — the blade-ripple patch (`engine/waterMotion.ts`): slope
// (∂h/∂x, ∂h/∂z) in rg, height in b; a flat 1×1 stand-in below medium.
@group(2) @binding(4) var rippleTex: texture_2d<f32>;
// #1601 — the shoreline field (`plan/shoreField.ts`): signed metres to the
// shore in r (0.5 ± d / 64), tree canopy cover in g; a 1×1 stand-in where
// the tier bakes none.
@group(2) @binding(5) var shoreTex: texture_2d<f32>;
const SHORE_FIELD_RANGE_M: f32 = 32.0;
// #1600 — the horizon panorama (`plan/horizonPanorama.ts`): the kit scenery
// round the horizon, as PANORAMA_SLICES perspective slices side by side,
// alpha 0 where there is none; a clear 1×1 stand-in below medium.
@group(2) @binding(6) var panoTex: texture_2d<f32>;
// `water-spectrum` — the wave set summed into a tiling 64 m slope tile with
// mips (`engine/waterSpectrum.ts`); a 1×1 stand-in (alpha 0) until bound.
@group(2) @binding(7) var spectrumTex: texture_2d<f32>;
@group(2) @binding(8) var spectrumSampler: sampler;

// #1600 FR3 — what the panorama holds along the reflected ray `r` leaving
// the water at `p`, parallax-corrected against the proxy cylinder round
// the bake eye; alpha 0 where it holds nothing (the sky stands in).
fn panoramaAt(p: vec3<f32>, r: vec3<f32>) -> vec4<f32> {
  if (fx.panorama.w < 0.5) { return vec4<f32>(0.0); }
  let eye = fx.panorama.xyz;
  var d = r;
  let q = p.xz - eye.xz;
  let a = dot(r.xz, r.xz);
  let b = dot(q, r.xz);
  let c = dot(q, q) - PANORAMA_PROXY_RADIUS_M * PANORAMA_PROXY_RADIUS_M;
  let disc = b * b - a * c;
  if (a > 1e-8 && disc >= 0.0) {
    let t = (-b + sqrt(disc)) / a;
    if (t > 0.0) { d = normalize(p + r * t - eye); }
  }
  let tau = 6.28318530718;
  var az = atan2(d.x, -d.z);
  if (az < 0.0) { az = az + tau; }
  let k = min(floor(az / tau * PANORAMA_SLICES), PANORAMA_SLICES - 1.0);
  let yaw = (k + 0.5) * tau / PANORAMA_SLICES;
  let fwd = d.x * sin(yaw) - d.z * cos(yaw);
  let right = d.x * cos(yaw) + d.z * sin(yaw);
  if (fwd <= 1e-6) { return vec4<f32>(0.0); }
  let tanUp = d.y / fwd;
  if (tanUp > PANORAMA_TAN_TOP) { return vec4<f32>(0.0); }
  // #1615 — only near-level lookups are true; higher up the band holds
  // near scenery that the proxy lays on the water beside the boat.
  let fade = 1.0 - smoothstep(PANORAMA_FADE_TAN_LO, PANORAMA_FADE_TAN_HI, tanUp);
  if (fade <= 0.0) { return vec4<f32>(0.0); }
  let dims = vec2<f32>(textureDimensions(panoTex));
  let half = 0.5 * PANORAMA_SLICES / dims.x;
  let local = clamp(0.5 + 0.5 * right / fwd / PANORAMA_TAN_HALF, half, 1.0 - half);
  let v = clamp((PANORAMA_TAN_TOP - tanUp) / (PANORAMA_TAN_TOP - PANORAMA_TAN_BOTTOM), 0.0, 1.0 - 0.5 / dims.y);
  // A 3×3 grid of taps, kept inside this slice, wider down the slice than
  // across: the bake's silhouette is hard-edged (alpha 0 or 1 per texel),
  // and the laptop (12-20) showed it as hard, outlined patches on the
  // water. A real far shore's reflection is smeared, most of all
  // vertically.
  let texel = vec2<f32>(PANORAMA_SLICES / dims.x, 1.0 / dims.y) * PANORAMA_BLUR_TEXELS;
  var acc = vec4<f32>(0.0);
  for (var i = 0; i < 9; i = i + 1) {
    let o = vec2<f32>(f32(i % 3) - 1.0, (f32(i / 3) - 1.0) * 2.0) * texel;
    let uv = vec2<f32>(
      (k + clamp(local + o.x, half, 1.0 - half)) / PANORAMA_SLICES,
      clamp(v + o.y, 0.0, 1.0 - 0.5 / dims.y),
    );
    acc = acc + textureSampleLevel(panoTex, kelvinSampler, uv, 0.0);
  }
  return acc * (fade / 9.0);
}

// #1601 — (metres to the shore, canopy cover) at `p`; (1e3, 0) off the field.
fn shoreFieldAt(p: vec2<f32>) -> vec2<f32> {
  if (fx.shoreField.w < 0.5) { return vec2<f32>(1000.0, 0.0); }
  let uv = (p - fx.shoreField.xy) / fx.shoreField.z;
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) { return vec2<f32>(1000.0, 0.0); }
  let t = textureSampleLevel(shoreTex, kelvinSampler, uv, 0.0);
  return vec2<f32>((t.r - 0.5) * 2.0 * SHORE_FIELD_RANGE_M, t.g);
}

// #1602 FR2 — the ripple patch's slope at `p`; zero outside the patch
// (the simulation fades its own edges).
fn rippleSlope(p: vec2<f32>) -> vec2<f32> {
  if (fx.ripple.w < 0.5) { return vec2<f32>(0.0); }
  let uv = (p - fx.ripple.xy) / fx.ripple.z;
  if (any(uv < vec2<f32>(0.0)) || any(uv > vec2<f32>(1.0))) { return vec2<f32>(0.0); }
  return textureSampleLevel(rippleTex, kelvinSampler, uv, 0.0).rg;
}

// #1602 FR1 — the Kelvin wedge at `p` (world XZ): slope (xy) and height share (z): the table looked
// up behind the stern in boat space, its wavelength scaled by the speed
// (k0 = g / U²) and its height by the bow-wave intensity. The exact wedge
// mask sharpens the table where its texels are coarse. Zero ahead of the
// stern and outside the 19.47° half-angle.
fn kelvinWave(p: vec2<f32>) -> vec3<f32> {
  if (fx.kelvinB.w < 0.5) { return vec3<f32>(0.0); }
  let dir = fx.kelvin.zw;
  let perp = vec2<f32>(dir.y, -dir.x);
  let d = p - fx.kelvin.xy;
  let behind = -dot(d, dir);
  let across = dot(d, perp);
  if (behind <= 0.0) { return vec3<f32>(0.0); }
  let mask = 1.0 - smoothstep(KELVIN_MASK_INNER_TAN, KELVIN_MASK_OUTER_TAN, abs(across) / behind);
  if (mask <= 0.0) { return vec3<f32>(0.0); }
  let speed = max(KELVIN_MIN_SPEED_MPS, fx.kelvinB.x);
  let k0 = 9.81 / (speed * speed);
  let st = vec2<f32>(behind * k0 / KELVIN_U_MAX, across * k0 / (2.0 * KELVIN_V_MAX) + 0.5);
  if (st.x > 1.0 || st.y < 0.0 || st.y > 1.0) { return vec3<f32>(0.0); }
  let texel = textureSampleLevel(kelvinTex, kelvinSampler, st, 0.0);
  let dH = (texel.rg * 2.0 - 1.0) * fx.kelvinB.z;
  let reach = min(fx.kelvinB.y, 1.0) * mask;
  // dh/dp = A · k0 · (dH/du · ∂u/∂p + dH/dv · ∂v/∂p), u = k0·behind, v = k0·across.
  let amp = KELVIN_AMPLITUDE_M * reach * k0;
  // The height, as a share of the peak (−1..1): crests and troughs shade.
  return vec3<f32>(amp * (dH.x * -dir + dH.y * perp), (texel.b * 2.0 - 1.0) * reach);
}

// #894 FR1 — the summed height of the live wake rings at `p`. #1166: `w`
// is each ring's height multiplier from the boat speed when it was laid
// (0 for an empty or expired slot).
fn wakeField(p: vec2<f32>) -> f32 {
  var h = 0.0;
  for (var i = 0u; i < 8u; i = i + 1u) {
    let s = fx.trail[i];
    if (s.w > 0.0) { h = h + s.w * wakeHeight(p - s.xy, s.z); }
  }
  return h;
}

// #894 FR3 — a repeatable 0..1 per glitter cell. Wrapped to [0, 289) first:
// a GPU's f32 sine of the millions a 6 cm cell index reaches out on the
// course turns correlated along lines (reports/gfx/hs1).
fn glitterHash(c: vec2<f32>) -> f32 {
  let w = c - 289.0 * floor(c / 289.0);
  return fract(sin(dot(w, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

// `water-detail` — a repeatable 0..1 per noise cell. Wrapped by a period
// centred on the origin (plan/hashWrap.ts): cells within ±289 keep their
// value, so the gusts stay where they were tuned, and a 1.2 m foam cell 5 km
// out no longer hands the sine an argument near two million.
fn waterNoiseHash(c: vec2<f32>) -> f32 {
  let w = c - 578.0 * round(c / 578.0);
  return fract(sin(dot(w, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

// `water-detail` — smooth value noise in [0, 1] (bilinear over hashed cells).
fn waterNoise(p: vec2<f32>) -> f32 {
  let c = floor(p);
  let f = p - c;
  let u = f * f * (3.0 - 2.0 * f);
  let a = waterNoiseHash(c);
  let b = waterNoiseHash(c + vec2<f32>(1.0, 0.0));
  let d = waterNoiseHash(c + vec2<f32>(0.0, 1.0));
  let e = waterNoiseHash(c + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(d, e, u.x), u.y);
}

// `water-detail` — gust patches (metres across, and how fast they drift
// downwind, m/s), how far crests bend (metres of warp), and how calm the
// calmest patch is against the roughest.
const WATER_GUST_SIZE_M = 34.0;
const WATER_GUST_DRIFT = vec2<f32>(1.3, 0.55);
const WATER_WARP_M = 5.0;
// A calm patch keeps most of its ripple: from above (high-water-dawn) one
// patch fills the frame, and 0.35 / 0.45 left the water glassy.
// `water-body` — the river body (linear), olive-teal: sRGB about (62, 89, 87).
const RIVER_BODY: vec3<f32> = vec3<f32>(0.048, 0.100, 0.095);
const WATER_GUST_CALM = 0.65;
const WATER_SWELL_CALM = 0.7;
// `water-capillary` — the short ripples show in cat's paws this many metres
// across, drifting with the gusts, with smoother water between (noise
// below .x: none, above .y: all). One 34 m gust patch covers the whole
// 16 m ripple zone, and evenly spread the three trains drew a crosshatch.
// `water-glint` — near the camera the sun's glint is a field of sparkles:
// each small cell a facet tilted at random, so only some catch the sun.
// A cell is at least GLINT_CELL_PX pixels across (it grows with distance)
// so no facet is small enough to shimmer; past GLINT_FAR_M the broad lobe
// and the glitter take over again.
const GLINT_CELL_M = 0.06;
// `shore-foam-soft` — the foam's noise scale (metres), and the pixel
// footprint, as a share of the foam band, over which it fades out.
const SOFT_FOAM_CELL_M = 1.2;
const SOFT_FOAM_FADE = vec2<f32>(0.3, 0.8);
const GLINT_CELL_PX = 6.0;
const GLINT_TILT = 0.2;
const GLINT_SHARPEN = 2.0;
const GLINT_GAIN = 4.0;
// The share of cells with no facet.
const GLINT_EMPTY = 0.45;
// The broad lobe kept under the points, so the glint still reads as one region.
const GLINT_SHEEN = 0.25;
const GLINT_NEAR_M = 12.0;
// `water-glint-smooth` — the sheen's exponent and peak, as a share of the lobe's.
const GLINT_SMOOTH_SPREAD = 0.25;
// `water-glint-crests` — the cell size on screen (pixels) over which the dots
// give way to a sharp highlight on the rippled normal, and that highlight.
const GLINT_DOT_PX = vec2<f32>(3.0, 6.0);
const GLINT_CREST_SHARPEN = 6.0;
const GLINT_CREST_GAIN = 3.0;
const GLINT_FAR_M = 30.0;
const CAPILLARY_PAW_M = 3.5;
const CAPILLARY_PAW_EDGE = vec2<f32>(0.3, 0.7);

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldXZ: vec2<f32>,
  @location(1) worldPos: vec3<f32>,
  @location(2) viewZ: f32,
  // #894 FR2 — metres to the left and to the right bank.
  @location(3) shore: vec2<f32>,
};

@vertex
fn vs_main(@location(0) position: vec3<f32>, @location(1) shore: vec2<f32>) -> VSOut {
  // Larger wave amplitude so the river visibly rolls under the chase
  // camera; the previous 8/4 cm reads as still water from a 2.6 m cam.
  // `waterSwell` (plan/waterSwell.ts): `boat-waterline` floats the boat
  // on the very surface this draws.
  // `water-flat-strip` — the strip is one pair of vertices across the river
  // on long segments, too coarse for a 7 m swell: sampled per vertex it
  // tilts each triangle on its own, and the wave pattern folds along their
  // edges (reports/gfx/seam1-8). The waves stay in the shading.
  let dy = select(waterSwell(position.xz, frame.time), 0.0, WATER_FLAT_STRIP);
  let p = vec3<f32>(position.x, position.y + dy, position.z);

  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(p, 1.0);
  out.worldXZ = position.xz;
  out.worldPos = p;
  let viewPos = frame.view * vec4<f32>(p, 1.0);
  out.viewZ = -viewPos.z;
  out.shore = shore;
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // #734 VP-16 — the surface normal comes from twelve wave trains a golden
  // angle apart plus a detail octave (`waterSlope`, generated from
  // `plan/waterWaves.ts`), so no camera sees the old sin(x)·cos(z)
  // checkerboard. The colour is the body of the water mixed, by Fresnel,
  // toward the sky it reflects (`skyColourToward`, the sky pass's own
  // gradient), plus a lobe of sun. `plan/waterWaves.ts` holds a CPU twin.
  let toCam = frame.camPos - in.worldPos;
  let camDist = length(toCam.xz);
  let v = normalize(toCam);
  // `water-detail` — a sum of twelve sines still reads as regular bands
  // where it is seen edge-on. Real water is patchy: wind gusts ruffle it
  // in drifting patches (cat's paws) between calm ones, and crests bend.
  // The same wave table, fed a position warped by a slow noise and wave /
  // chop scales that gust: the bands break into patches for a few hashes.
  var waveAt = in.worldXZ;
  var waveScale = frame.waveScale;
  var chopScale = frame.chopScale;
  if (WATER_DETAIL) {
    let q = in.worldXZ / WATER_GUST_SIZE_M;
    let drift = WATER_GUST_DRIFT * frame.time / WATER_GUST_SIZE_M;
    let warp = vec2<f32>(waterNoise(q * 0.7 + vec2<f32>(3.1, 7.7)), waterNoise(q * 0.7 + vec2<f32>(11.3, 1.9))) - 0.5;
    waveAt = in.worldXZ + warp * 2.0 * WATER_WARP_M;
    let gustNoise = waterNoise(q - drift) * 0.65 + waterNoise(q * 2.3 - drift * 1.7 + vec2<f32>(5.0, 2.0)) * 0.35;
    chopScale = chopScale * mix(WATER_GUST_CALM, 1.45, smoothstep(0.25, 0.75, gustNoise));
    waveScale = waveScale * mix(WATER_SWELL_CALM, 1.3, smoothstep(0.2, 0.8, gustNoise));
  }
  // `water-short-crests` — each train's crest dies away over a few of its
  // wavelengths (`plan/waterWaves.ts`), so a reach is not parallel bands.
  // `water-spectrum` — the slope from a continuous spectrum (two samples of
  // the tile, `plan/waterSpectrum.ts`) instead of the twelve trains, whose
  // crests read as streaks edge-on. As rough as the trains; the gusts scale
  // it the same way (chop on half, as the trains put it on the short half).
  var spec = vec3<f32>(0.0, 0.0, 0.0);
  if (WATER_SPECTRUM) {
    spec = spectrumSlope(waveAt);
  }
  var g = vec2<f32>(0.0, 0.0);
  if (spec.z > 0.5) {
    g = spec.xy * waveScale * mix(1.0, chopScale, 0.5);
  } else if (WATER_SHORT_CRESTS) {
    g = waterSlopeCrested(waveAt, frame.time, camDist, waveScale, chopScale);
  } else {
    g = waterSlope(waveAt, frame.time, camDist, waveScale, chopScale);
  }
  // `water-capillary` — the short ripples near the camera (`plan/waterWaves.ts`),
  // each fading as it shrinks on screen; fwidth here, in uniform control flow.
  if (WATER_CAPILLARY) {
    let paws = smoothstep(CAPILLARY_PAW_EDGE.x, CAPILLARY_PAW_EDGE.y, waterNoise(in.worldXZ / CAPILLARY_PAW_M - WATER_GUST_DRIFT * frame.time / CAPILLARY_PAW_M));
    g = g + waterCapillary(waveAt, frame.time, camDist, length(fwidth(in.worldXZ)), chopScale * paws);
  }
  // `water-fine-ripples` — centimetre ripples everywhere close in, as noise
  // slope (`plan/waterRipples.ts`): without them the water under a phone's
  // camera is a smear of metre-wide sines. fwidth here, in uniform control flow.
  // `water-glint-smooth` — the slope before the fine ripples, for the glint's sheen.
  let gSmooth = g;
  if (WATER_FINE_RIPPLES) {
    g = g + waterRippleNoise(in.worldXZ, frame.time, length(fwidth(in.worldXZ)), WATER_RIPPLE_SLOPE * rippleNear(camDist) * chopScale);
  }
  // `water-glint` — the pixel footprint on the water, for the facet size;
  // fwidth here, in uniform control flow.
  let glintFootprint = length(fwidth(in.worldXZ));
  var kelvinShade = 1.0;
  // #894 FR1 — the boat's wake rings tilt the surface (medium and up).
  if (fx.flags.x > 0.5 && camDist < 120.0) {
    let e = 0.15;
    let gx = (wakeField(in.worldXZ + vec2<f32>(e, 0.0)) - wakeField(in.worldXZ - vec2<f32>(e, 0.0))) / (2.0 * e);
    let gz = (wakeField(in.worldXZ + vec2<f32>(0.0, e)) - wakeField(in.worldXZ - vec2<f32>(0.0, e))) / (2.0 * e);
    g = g + vec2<f32>(gx, gz);
    // #1602 FR1 — the Kelvin wedge; a choppier water state (#1146) hides it.
    // A real wake's slope (~0.03) tilts the surface into the same even sky
    // it already reflects, so the V never showed on the laptop (12-20):
    // the slope is drawn KELVIN_NORMAL_GAIN times steeper, and the crests
    // lighten and the troughs darken the body by KELVIN_SHADE.
    let kw = kelvinWave(in.worldXZ) / max(1.0, frame.chopScale);
    g = g + kw.xy * KELVIN_NORMAL_GAIN;
    kelvinShade = 1.0 + KELVIN_SHADE * kw.z;
    // #1602 FR2 — the blade ripples and the stern's push, every boat's.
    g = g + rippleSlope(in.worldXZ);
  }
  // #1601 — lake vertices carry shore.y < 0: the shoreline field, finer
  // than the lake mesh, gives their shore distance; the river keeps its own
  // per-vertex banks (FR4). The field's canopy channel shades both.
  let lakeVertex = in.shore.y < 0.0;
  var shoreDist = select(min(in.shore.x, in.shore.y), in.shore.x, lakeVertex);
  let field = shoreFieldAt(in.worldXZ);
  if (lakeVertex && field.x < 999.0) { shoreDist = max(field.x, 0.0); }
  // FR3 — calmer water in the last few metres of a lake's edge.
  let edgeCalm = select(1.0, mix(0.45, 1.0, smoothstep(0.0, 8.0, shoreDist)), lakeVertex);
  g = g * edgeCalm;
  let n = normalize(vec3<f32>(-g.x, 1.0, -g.y));
  // #730 FR4: Overcast softens the shadow (strength < 1); 1 is today's.
  var lit = sampleShadow(in.worldPos, in.viewZ);
  if (lighting.sun.w < 1.0) {
    lit = mix(1.0, lit, lighting.sun.w);
  }
  // #1135 RV-16 FR3 — fade shadows on water at grazing angles so a low
  // sun doesn't stretch a near-black streak across the surface. Below
  // N·L = 0.15 the shadow melts into the water; smoothstep to full
  // strength by 0.3. `lit` is 1 - shadow, so the fade lifts lit back
  // toward 1 when the sun is too low to project a clean shadow.
  {
    let nDotL = clamp(dot(n, normalize(frame.sunDir)), 0.0, 1.0);
    let grazing = smoothstep(0.15, 0.3, nDotL);
    lit = mix(1.0, lit, grazing);
  }
  // Light scattered up out of the water; a shadow dims it, not the sky
  // it reflects. #1134 FR4 — the per-type tint (`fx.tint.rgb`) nudges the
  // base body for each WaterBodyType (river keeps multiplier 1 so the
  // river baseline is unchanged).
  // #1601 FR3 — beyond the last shadow cascade, the canopy over the water
  // shades it (the cascades draw the near trees' own shadows).
  let csmFar = shadows.cascadeSplits[max(shadows.cascadeCount, 1u) - 1u];
  lit = lit * (1.0 - 0.45 * field.y * smoothstep(csmFar * 0.85, csmFar, in.viewZ));
  // FR3 — a lake's water darkens toward its shore.
  let edgeDark = select(1.0, mix(0.78, 1.0, smoothstep(0.0, 6.0, shoreDist)), lakeVertex);
  // `water-body` — a river's body is dark: seen from above it is most of
  // the pixel, and the bright pool cyan drowned the 2-5 % of sky that
  // shows the ripples.
  let bodyBase = select(WATER_BODY, RIVER_BODY, WATER_BODY_NATURAL);
  var body = bodyBase * lighting.waterTint.rgb * fx.tint.rgb * (0.7 + 0.3 * lit) * edgeDark * kelvinShade;
  // `water-diffuse-light` — the share of direct light: under overcast the
  // sun is a third of its strength (the shadow strength), and caustics and
  // scatter, which both need a sun, scale with it (reports/gfx/oc1).
  let direct = select(1.0, clamp(lighting.sun.w, 0.0, 1.0), WATER_DIFFUSE_LIGHT);
  // The colour of the body is sunlight scattered up through the water; under
  // an even sky less of it gets in, and the river goes grey-green (dc1).
  body = mix(vec3<f32>(dot(body, vec3<f32>(0.2126, 0.7152, 0.0722))), body, mix(1.0 - DIFFUSE_BODY_DESAT, 1.0, direct));
  // A low sun's light glances off the surface: what gets in to focus into
  // caustics or to shade the slopes falls with its elevation.
  let inWater = select(1.0, direct * smoothstep(SUN_IN_WATER.x, SUN_IN_WATER.y, normalize(frame.sunDir).y), WATER_DIFFUSE_LIGHT);
  if (WATER_CAUSTICS && camDist < CAUSTIC_FAR_M) {
    // `water-caustics-warp` — the strongest trains interfere into a lattice
    // that the high camera sees as a grid of blobs; a warp on the lattice's
    // own scale bends it into an irregular web.
    let cq = in.worldXZ / CAUSTIC_WARP_SCALE_M;
    let cw = select(vec2<f32>(0.0), (vec2<f32>(waterNoise(cq + vec2<f32>(17.3, 4.1)), waterNoise(cq + vec2<f32>(2.9, 23.7))) - 0.5) * 2.0 * CAUSTIC_WARP_M, WATER_CAUSTICS_WARP);
    let lap = waterLaplacian(waveAt + cw, frame.time, waveScale, chopScale);
    let f = -lap * CAUSTIC_GAIN;
    let focus = clamp(f, 0.0, 1.5) - CAUSTIC_DARK * clamp(-f, 0.0, 1.0);
    let near = 1.0 - smoothstep(CAUSTIC_NEAR_M, CAUSTIC_FAR_M, camDist);
    // `water-caustics-shallow` — focused light shows on a bed you can see:
    // whole along the banks, a floor of it mid-river.
    let shallow = select(1.0, mix(CAUSTIC_DEEP_FLOOR, 1.0, 1.0 - smoothstep(CAUSTIC_SHALLOW_M.x, CAUSTIC_SHALLOW_M.y, shoreDist)), WATER_CAUSTICS_SHALLOW);
    body = body * (1.0 + CAUSTIC_STRENGTH * focus * lit * near * inWater * inWater * shallow);
  }
  // `water-scatter` — looking steeply down at the water near the camera,
  // Fresnel is near F0, the body is the whole pixel, and the body did not
  // depend on the ripples: a flat dark teal under the boat. A face tilted
  // away from the camera mirrors the brighter low sky and lets less of the
  // dark depth through; one tilted toward it, the reverse. The slope along
  // the view shades the body, fading out where the reflection takes over.
  if (WATER_SCATTER && camDist < SCATTER_FAR_M) {
    let away = -toCam.xz / max(camDist, 0.001);
    let facing = clamp(dot(g, away) * SCATTER_GAIN, -1.0, 1.0);
    let near = 1.0 - smoothstep(SCATTER_NEAR_M, SCATTER_FAR_M, camDist);
    let graze = select(1.0, 1.0 - smoothstep(SCATTER_GRAZE.x, SCATTER_GRAZE.y, v.y), WATER_SCATTER_GRAZE);
    body = body * (1.0 + SCATTER_STRENGTH * facing * near * graze * mix(DIFFUSE_SCATTER_FLOOR, 1.0, inWater));
  }
  // `water-far-calm` — a pixel of far water seen edge-on averages many
  // slopes: its mirrored sky and Fresnel are a calmer surface's, or the
  // long trains flip the reflection between bright and dark in regular
  // bands. The shading, glint and SSR keep their own normals.
  let calm = select(1.0, mix(1.0, FAR_CALM_SLOPE, smoothstep(FAR_CALM_NEAR_M, FAR_CALM_FAR_M, camDist)), WATER_FAR_CALM);
  let nCalm = normalize(vec3<f32>(n.x * calm, n.y, n.z * calm));
  let nv = clamp(dot(nCalm, v), 0.0, 1.0);
  let r = reflect(-v, nCalm);
  let skyDir = vec3<f32>(r.x, max(r.y, 0.0), r.z);
  var sky = skyColourToward(skyDir);
  // `sky-world` — the clouds overhead, mirrored. Looking down at the water
  // the reflected ray points up, where the sky gradient is flat: the
  // ripples only show by what they mirror, and that is the cloud deck.
  if (WATER_CLOUDS) {
    let nDeck = normalize(vec3<f32>(n.x * CLOUD_RIPPLE, 1.0, n.z * CLOUD_RIPPLE));
    let rDeck = reflect(-v, nDeck);
    let deckDir = vec3<f32>(rDeck.x, max(rDeck.y, 0.0), rDeck.z);
    // `water-clouds-coarse` — the fine octaves cannot show through ripples.
    let deck = worldCloudsTowardFine(deckDir, in.worldPos, frame._pad2.xy, frame.time, select(1.0, 0.0, WATER_CLOUDS_COARSE));
    sky = mix(sky, deck.rgb, deck.a);
  }
  let fresnel = WATER_F0 + (1.0 - WATER_F0) * pow(1.0 - nv, 5.0);
  // #894 FR4 — from medium up, the bank and the buildings the reflected ray
  // meets stand in for the sky along it.
  // #1600 FR3 / FR4 — where nothing nearer is hit, the horizon panorama
  // (the kit's trees, buildings and hills) stands in for the sky along the
  // perturbed reflected ray. The #1190 near-bank fade applies to it too.
  let nearGuard = smoothstep(0.5, 3.0, shoreDist);
  // The panorama is looked up along a calmer normal than the one that
  // lights the surface: the full wave normal swung the ray between the far
  // shore and the open sky and broke the shore into blobs (laptop, 12-20).
  let rPano = reflect(-v, normalize(mix(vec3<f32>(0.0, 1.0, 0.0), n, PANORAMA_NORMAL_SHARE)));
  // #1615 (laptop pass 5) — also fade by the flat mirror ray, which no wave
  // moves: a wave that laid the lookup ray flat near the boat left a small
  // dark-rimmed island of panorama there.
  let flatTan = v.y / max(length(v.xz), 1e-4);
  let pano = panoramaAt(in.worldPos, normalize(vec3<f32>(rPano.x, max(rPano.y, 0.0), rPano.z)))
    * (1.0 - smoothstep(PANORAMA_FADE_TAN_LO, PANORAMA_FADE_TAN_HI, flatTan));
  // The bake writes opaque texels over a clear (0, 0, 0, 0) target, so a
  // filtered sample is premultiplied: blending it as straight alpha mixed
  // black into every edge (the dark outlines seen on the laptop, 12-20).
  var reflected = sky * (1.0 - pano.a * nearGuard) + pano.rgb * nearGuard;
  // `hull-contact` — how much of the reflection is a mirror hit, not sky.
  var mirrorCover = 0.0;
  // `water-ssr-cull` — the hit reaches the screen scaled by the Fresnel
  // term: where it sits near F0 (looking steeply down) the march is skipped,
  // and the hit fades in above, so no seam shows.
  let ssrWorth = !WATER_SSR_CULL || fresnel > SSR_CULL_FRESNEL.x;
  if (fx.flags.z > 0.5 && camDist < 400.0 && ssrWorth) {
    // `water-reflections` (flags.w) — with the kit in the capture, a tight
    // march (no speckles behind thin oars), and none on the water right
    // under the chase camera, where the only reflection is the player's own
    // boat seen from above: its mirror image is hidden under the hull.
    let kit = fx.flags.w > 0.5;
    var hit: vec4<f32>;
    if (kit) {
      // `water-reflections` — the mirror image follows the ripples' mean,
      // not each ripple (SSR_RIPPLE of the slope): a pixel out there
      // averages many ripples.
      let nMirror = normalize(vec3<f32>(n.x * SSR_RIPPLE, 1.0, n.z * SSR_RIPPLE));
      let rm = reflect(-v, nMirror);
      let rr = normalize(vec3<f32>(rm.x, max(rm.y, 0.02), rm.z));
      // `water-ssr-contact` — the hull low on the water, within the first step.
      // (Branches, not `select`: that would run both.)
      var probe = vec4<f32>(0.0);
      if (WATER_SSR_CONTACT && camDist < SSR_PROBE_MAX_M) {
        probe = ssrProbe(in.worldPos, rr, ssrFirstStep(camDist));
      }
      if (probe.a > 0.0) {
        hit = probe;
      } else {
        hit = ssrHitTight(in.worldPos, rr, ssrFirstStep(camDist));
      }
      hit.a = hit.a * smoothstep(KIT_SSR_NEAR_M, KIT_SSR_NEAR_M * 2.5, camDist);
    } else {
      // #1615 FR1 / D1 — the SSR marches the same calm ray as the panorama
      // lookup: the full wave reflection jumped between bank hits and misses
      // and broke the near water into dark-rimmed patches (laptop, 12-20).
      hit = ssrHit(in.worldPos, normalize(vec3<f32>(rPano.x, max(rPano.y, 0.02), rPano.z)));
    }
    hit.a = hit.a * select(1.0, smoothstep(SSR_CULL_FRESNEL.x, SSR_CULL_FRESNEL.y, fresnel), WATER_SSR_CULL);
    // #1190 FR1 — on a water fragment close to a bank the reflected ray is
    // almost sure to strike the canopy right above that bank, which the
    // SSR has no way to tie to the waterline: the hit reads as a floating
    // dark blob on open water. Fade the SSR contribution out over the
    // first 3 m of shore distance, so near-bank water uses the sky and
    // only open water keeps the mirror.
    // `water-reflections` — the tight march ties a hit to the waterline,
    // so the bank and its trees may mirror right up to the shore.
    reflected = mix(reflected, hit.rgb, hit.a * select(nearGuard, 1.0, kit));
    mirrorCover = hit.a * select(nearGuard, 1.0, kit);
  }
  // #1190 FR2 — a reflection must never read darker than 0.5× the local
  // water colour, so a shadowed canopy pixel can't paint an inky patch.
  // Clamp the per-channel reflected colour to that floor; the sky it fades
  // into is already brighter so the clamp only ever bites on hits.
  reflected = max(reflected, body * 0.5);
  // `water-shoreline` — right at the bank the reflected ray meets the bank's
  // own lip and the grass on it, not the sky: a narrow dark band of
  // mirrored bank along the shore, its width wandering with a slow noise so
  // it never reads as a ruled line. (Taller things on the bank, trees and
  // reeds, are the SSR's: see `water-reflections` above.)
  if (WATER_SHORELINE) {
    let cell = floor(in.worldXZ / 9.0);
    let along = smoothstep(0.0, 1.0, fract(in.worldXZ.x / 9.0));
    let wander = mix(glitterHash(cell), glitterHash(cell + vec2<f32>(1.0, 0.0)), along);
    let width = SHORE_MIRROR_M * (0.7 + 0.6 * wander);
    let shoreBand = 1.0 - smoothstep(0.0, width, shoreDist);
    let bankMirror = SHORE_BANK_TONE * lighting.ambient.rgb * (0.75 + 0.25 * lit);
    reflected = mix(reflected, bankMirror, shoreBand * SHORE_MIRROR_STRENGTH);
  }
  var col = mix(body, reflected, fresnel);
  // `hull-contact` — the wet line and the sky the hull hides: the water is
  // darker right along the hull's waterline (`plan/hullContact.ts`).
  if (WATER_HULL_CONTACT && dot(fx.hull.zw, fx.hull.zw) > 0.5) {
    let rel = in.worldXZ - fx.hull.xy;
    let contact = hullContactShade(dot(rel, fx.hull.zw), dot(rel, vec2<f32>(fx.hull.w, -fx.hull.z)));
    // The hull's own reflection lies in the band: no sky is hidden there.
    col = col * hullContactOverMirror(contact, mirrorCover);
  }
  // The sun's lobe: none under Overcast (sunDisc 0), brighter for a low
  // sun (waterSpecular, the #730 glint), always masked by the shadow.
  let hv = normalize(v + normalize(frame.sunDir));
  var lobe = pow(max(dot(n, hv), 0.0), WATER_SPECULAR_POWER)
    * lighting.ambient.w * (0.6 + lighting.horizonWarm.w) * lit;
  // `water-glint` — near the camera the smooth normals put the whole glint
  // in one soft blob, where real water shows many tiny suns. Each cell's
  // facet is tilted at random and its lobe is tighter, so the glint breaks
  // into round points; the cells drift with time, so they twinkle.
  if (WATER_GLINT) {
    let glintCell = max(GLINT_CELL_M, glintFootprint * GLINT_CELL_PX);
    // `water-glint-smooth` — the sheen is the points' average, so it takes
    // the normal before the fine ripples: on the rippled one it shaded each
    // ripple into a grey lump under the phone's camera. The facets' average
    // is also a broader lobe, with a lower peak for the same light; at full
    // spread the long wave trains drew it as a ruled, milky rectangle.
    let sheenN = select(n, normalize(vec3<f32>(-gSmooth.x, 1.0, -gSmooth.y)), WATER_GLINT_SMOOTH);
    let sheenSpread = select(1.0, GLINT_SMOOTH_SPREAD, WATER_GLINT_SMOOTH);
    let qg = in.worldXZ / glintCell + vec2<f32>(frame.time * 0.9, frame.time * 0.5);
    let cg = floor(qg);
    let jg = vec2<f32>(glitterHash(cg + vec2<f32>(5.0, 9.0)), glitterHash(cg + vec2<f32>(23.0, 1.0))) - vec2<f32>(0.5);
    let nf = normalize(n + vec3<f32>(jg.x, 0.0, jg.y) * GLINT_TILT);
    // A random spot, a random size, and a facet in only some cells, so the
    // points never line up on the cell grid.
    let spot = vec2<f32>(0.5) + (vec2<f32>(glitterHash(cg + vec2<f32>(41.0, 7.0)), glitterHash(cg + vec2<f32>(3.0, 61.0))) - vec2<f32>(0.5)) * 0.6;
    let radius = mix(0.15, 0.35, glitterHash(cg + vec2<f32>(13.0, 29.0)));
    let present = step(GLINT_EMPTY, glitterHash(cg + vec2<f32>(71.0, 37.0)));
    let dotMask = (1.0 - smoothstep(radius * 0.6, radius, length(fract(qg) - spot))) * present;
    // `water-glint-crests` — near the camera a cell is tens of pixels and its
    // dot a disc of snow; the ripples are resolved there, so their own facets
    // catch the sun, as thin crescents on a sharper lobe.
    let cellPx = glintCell / max(glintFootprint, 1e-6);
    let crestShare = select(0.0, smoothstep(GLINT_DOT_PX.x, GLINT_DOT_PX.y, cellPx), WATER_GLINT_CRESTS);
    let sparkle = (pow(max(dot(nf, hv), 0.0), WATER_SPECULAR_POWER * GLINT_SHARPEN) * GLINT_GAIN * dotMask * (1.0 - crestShare)
      + GLINT_CREST_GAIN * crestShare * pow(max(dot(n, hv), 0.0), WATER_SPECULAR_POWER * GLINT_CREST_SHARPEN))
      * lighting.ambient.w * (0.6 + lighting.horizonWarm.w) * lit
      + GLINT_SHEEN * sheenSpread * pow(max(dot(sheenN, hv), 0.0), WATER_SPECULAR_POWER * sheenSpread)
        * lighting.ambient.w * (0.6 + lighting.horizonWarm.w) * lit;
    let glintNear = 1.0 - smoothstep(GLINT_NEAR_M, GLINT_FAR_M, camDist);
    lobe = mix(lobe, sparkle, glintNear);
  }
  col = col + vec3<f32>(1.0, 0.96, 0.88) * lighting.sun.rgb * lobe;
  // #894 FR3 — glitter: each 15 cm cell holds one small facet at a random
  // spot, tilted a little; the facets that catch the sun flash, so the
  // glint breaks into a field of points. Faded out close to the camera
  // (where a cell is many pixels) and far away (where it would shimmer).
  if (fx.flags.y > 0.5) {
    let q = in.worldXZ / 0.15 + vec2<f32>(frame.time * 0.7, frame.time * 0.4);
    let cell = floor(q);
    let jitter = vec2<f32>(glitterHash(cell), glitterHash(cell + vec2<f32>(17.0, 3.0))) - vec2<f32>(0.5);
    let ng = normalize(n + vec3<f32>(jitter.x, 0.0, jitter.y) * 0.35);
    let point = 1.0 - smoothstep(0.04, 0.16, length(fract(q) - (vec2<f32>(0.5) + jitter * 0.6)));
    let spark = pow(max(dot(ng, hv), 0.0), 128.0) * lighting.ambient.w * lit * point
      * smoothstep(6.0, 16.0, camDist) * (1.0 - smoothstep(60.0, 220.0, camDist));
    col = col + vec3<f32>(1.0, 0.97, 0.9) * lighting.sun.rgb * spark * 2.0;
  }
  // #894 FR2 / #1134 FR3 / #1190 FR5 — foam along the bank, broken up so
  // it is not a ruled line. On still water (lake, reservoir, open water:
  // `fx.tint.w ≈ 1`) there is no foam line; the shore reads through the
  // fresnel-body mix alone, as the review asked. The per-cell hash drives
  // both the band's width (via `jitteredShoreFoam`) and a brightness
  // speckle on top, so no camera sees a faceted edge.
  var foamCell = glitterHash(floor(in.worldXZ / 0.2));
  var foamFade = 1.0;
  // `shore-foam-soft` — 20 cm hash cells alias into a dashed line once the
  // band is under a pixel: smooth metre-scale noise instead, and the foam
  // fades as the pixel's footprint outgrows the band.
  if (WATER_SOFT_FOAM) {
    foamCell = waterNoise(in.worldXZ / SOFT_FOAM_CELL_M);
    foamFade = 1.0 - smoothstep(SOFT_FOAM_FADE.x, SOFT_FOAM_FADE.y, glintFootprint / SHORE_FOAM_METRES);
  }
  let foam = (1.0 - fx.tint.w)
    * jitteredShoreFoam(shoreDist, foamCell)
    * (0.55 + 0.45 * foamCell)
    * foamFade;
  col = mix(col, vec3<f32>(0.86, 0.9, 0.92) * (0.6 + 0.4 * lit) * lighting.ambient.rgb, foam);
  // #1183 FR4 — the finish line's chequered band, painted on the water so it
  // rides the waves; the surface's own sheen still shows a little through.
  let chequer = finishChequer(in.worldXZ);
  if (chequer >= 0.0) {
    let paint = select(FINISH_WHITE, FINISH_RED, chequer > 0.5) * (0.6 + 0.4 * lit) * lighting.ambient.rgb;
    col = mix(col, paint, 0.8);
  }
  // FR3: dissolve into the sky at the horizon in step with the land
  // (HORIZON_HAZE_WGSL), so the far waterline is soft.
  return vec4<f32>(applyFog(col, in.worldPos - frame.camPos), horizonAlpha(camDist));
}
