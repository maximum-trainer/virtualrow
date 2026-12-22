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
};

// #1183 D2 — red/white chequer, linear rgb (the kit's BUOY_RED and WHITE).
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

// #894 FR3 — a repeatable 0..1 per glitter cell.
fn glitterHash(c: vec2<f32>) -> f32 {
  return fract(sin(dot(c, vec2<f32>(127.1, 311.7))) * 43758.5453);
}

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
  let k = vec2<f32>(0.9, 0.2);
  let w = dot(k, position.xz) + frame.time * 1.3;
  let dy = sin(w) * 0.18 + sin(w * 1.9 + 0.4) * 0.09;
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
  var g = waterSlope(in.worldXZ, frame.time, camDist, frame.waveScale, frame.chopScale);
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
  let body = WATER_BODY * lighting.waterTint.rgb * fx.tint.rgb * (0.7 + 0.3 * lit) * edgeDark * kelvinShade;
  let nv = clamp(dot(n, v), 0.0, 1.0);
  let r = reflect(-v, n);
  let sky = skyColourToward(vec3<f32>(r.x, max(r.y, 0.0), r.z));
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
  if (fx.flags.z > 0.5 && camDist < 400.0) {
    // #1615 FR1 / D1 — the SSR marches the same calm ray as the panorama
    // lookup: the full wave reflection jumped between bank hits and misses
    // and broke the near water into dark-rimmed patches (laptop, 12-20).
    let hit = ssrHit(in.worldPos, normalize(vec3<f32>(rPano.x, max(rPano.y, 0.02), rPano.z)));
    // #1190 FR1 — on a water fragment close to a bank the reflected ray is
    // almost sure to strike the canopy right above that bank, which the
    // SSR has no way to tie to the waterline: the hit reads as a floating
    // dark blob on open water. Fade the SSR contribution out over the
    // first 3 m of shore distance, so near-bank water uses the sky and
    // only open water keeps the mirror.
    reflected = mix(reflected, hit.rgb, hit.a * nearGuard);
  }
  // #1190 FR2 — a reflection must never read darker than 0.5× the local
  // water colour, so a shadowed canopy pixel can't paint an inky patch.
  // Clamp the per-channel reflected colour to that floor; the sky it fades
  // into is already brighter so the clamp only ever bites on hits.
  reflected = max(reflected, body * 0.5);
  var col = mix(body, reflected, fresnel);
  // The sun's lobe: none under Overcast (sunDisc 0), brighter for a low
  // sun (waterSpecular, the #730 glint), always masked by the shadow.
  let hv = normalize(v + normalize(frame.sunDir));
  let lobe = pow(max(dot(n, hv), 0.0), WATER_SPECULAR_POWER)
    * lighting.ambient.w * (0.6 + lighting.horizonWarm.w) * lit;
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
  let foamCell = glitterHash(floor(in.worldXZ / 0.2));
  let foam = (1.0 - fx.tint.w)
    * jitteredShoreFoam(shoreDist, foamCell)
    * (0.55 + 0.45 * foamCell);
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
