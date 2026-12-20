// Procedural cloud layer (#566 FR6, D7-a). Fullscreen quad drawn after
// the sky, before the lit passes. Reads the frame uniform's `time` and
// `sunDir` so clouds scroll with the wind direction and brighten toward
// the sun. 2D value-noise, two octaves — zero-asset and cheap, and the
// alpha blend keeps the sky visible through gaps.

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
  // #567 "Animated cloud flow": the former `_pad2` slot now carries a 2D
  // wind vector (wind.x, wind.y). Zero means the clouds don't move; a
  // non-zero vector scrolls the noise UV with `wind * time`. The uniforms
  // packer (`packFrameUniforms`) writes it here; other passes still name
  // this slot `_pad2` and ignore it.
  wind: vec3<f32>,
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

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  let xy = vec2<f32>(
    f32((vid << 1u) & 2u),
    f32(vid & 2u),
  );
  var out: VSOut;
  out.ndc = xy * 2.0 - 1.0;
  // Just inside the sky's z (sky draws at 0.9999 with depthCompare 'always';
  // we draw clouds at 0.9998 so the lit passes still write over them).
  out.pos = vec4<f32>(out.ndc, 0.9998, 1.0);
  return out;
}

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let a = hash12(i);
  let b = hash12(i + vec2<f32>(1.0, 0.0));
  let c = hash12(i + vec2<f32>(0.0, 1.0));
  let d = hash12(i + vec2<f32>(1.0, 1.0));
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// `sky-world` — the world ray through this pixel (as in `sky.wgsl`).
fn viewRay(ndc: vec2<f32>) -> vec3<f32> {
  let right = vec3<f32>(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
  let up = vec3<f32>(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
  let back = vec3<f32>(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
  return normalize(right * (ndc.x / frame.proj[0][0]) + up * (ndc.y / frame.proj[1][1]) - back);
}

// `sky-world` — the cloud deck: its height above the camera, the size of a
// noise cell on it (metres), and the wind's drift in deck cells per
// wind unit (the screen-space clouds' scroll, rescaled).
const CLOUD_DECK_M = 1200.0;
const CLOUD_SCALE_M = 2400.0;
const CLOUD_DRIFT = 0.35;

// Four octaves where the deck is near overhead; the fine ones fade out as
// the ray grazes the deck, where they would alias into shimmer.
fn cloudFbm(p: vec2<f32>, fine: f32) -> f32 {
  var sum = valueNoise(p) * 0.52 + valueNoise(p * 2.03 + vec2<f32>(13.0, 7.0)) * 0.28;
  sum = sum + (valueNoise(p * 4.11 + vec2<f32>(3.7, 17.1)) * 0.13 + valueNoise(p * 8.3 + vec2<f32>(23.0, 5.0)) * 0.07) * fine;
  return sum + 0.2 * 0.5 * (1.0 - fine);
}

fn worldClouds(ndc: vec2<f32>) -> vec4<f32> {
  let ray = viewRay(ndc);
  if (ray.y < 0.012) {
    return vec4<f32>(0.0);
  }
  let scroll = frame.wind.xy * CLOUD_DRIFT * (frame.time - floor(frame.time / 1024.0) * 1024.0);
  let deck = (frame.camPos.xz + ray.xz * (CLOUD_DECK_M / ray.y)) / CLOUD_SCALE_M;
  let fine = smoothstep(0.05, 0.2, ray.y);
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

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // `sky-world` — the clouds lie on a deck in the world, not on the screen.
  if (SKY_WORLD) {
    return worldClouds(in.ndc);
  }
  // Push samples toward the horizon in Y so clouds thin out near the top.
  // ndc.y goes -1 (bottom) → +1 (top); we only render clouds for y > 0.
  let altitude = clamp(in.ndc.y, 0.0, 1.0);
  if (altitude < 0.02) {
    return vec4<f32>(0.0, 0.0, 0.0, 0.0);
  }
  // UV scroll driven by `frame.wind.xy * frame.time` (#567 "Animated
  // cloud flow"). A zero wind leaves the sky static; otherwise the whole
  // cloud field drifts in that direction at a rate proportional to the
  // wind magnitude. #1133 RV-14 (FR4): wrap `time` into a bounded window
  // (noise period 1024) so the UV never grows large enough for float
  // precision to shear the band into visible parallelograms.
  let scroll = frame.wind.xy * (frame.time - floor(frame.time / 1024.0) * 1024.0);
  // #1133 RV-14 (FR4): isotropic UV — the former `* vec2(2.0, 1.0)` stretched
  // noise contours horizontally, so with a tight cover band they read as
  // parallelograms in the top of the frame.
  let uv = in.ndc + scroll;

  // Two-octave value noise, lightly ridged.
  let n1 = valueNoise(uv * 2.5);
  let n2 = valueNoise(uv * 5.3 + vec2<f32>(13.0, 7.0));
  var density = n1 * 0.65 + n2 * 0.35;
  // Soft horizon fade and top fade so clouds live in a band.
  density = density * smoothstep(0.02, 0.35, altitude) * (1.0 - smoothstep(0.75, 0.98, altitude));
  // Threshold so the alpha has gaps rather than a uniform haze.
  // #730: more cover lowers the threshold (Overcast closes the gaps).
  let shift = lighting.zenith.w;
  let cover = smoothstep(0.46 - shift, 0.72 - shift, density);
  let shade = 0.78 + 0.22 * max(normalize(frame.sunDir).y, 0.0);
  let col = vec3<f32>(shade) * lighting.cloudTint.rgb;
  return vec4<f32>(col, cover * lighting.horizonCool.w);
}
