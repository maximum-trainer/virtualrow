// PostFx composite pass (#573 FR2 / D3-a + D4-a + D5-a). Reads the HDR scene
// colour, the bloom result, the colour-grade LUT, and the AO buffer. Applies
// scene + bloom add → LUT → vignette → ACES tone-map → sRGB encode (the
// swap-chain target is sRGB, so hardware does the final gamma).

struct CompositeUniforms {
  bloomStrength: f32,
  vignetteStrength: f32,
  lutSize: f32,
  aoEnabled: f32,
  // #574: when non-zero, divide the scene by `exp(avgLogLum) / EXPOSURE_KEY`
  // (middle-grey target key) before tonemap. The 1-pixel `exposureTex`
  // carries the measured log-luminance of the last-encoded scene.
  autoExposureEnabled: f32,
  // #574: radial chromatic aberration offset (UV units at corner). 0 = off.
  // #732: at most 0.0012, and only outside the centre 60% (see `caScale`).
  caOffset: f32,
  // #730 VP-12: stops added for the rower's conditions (a dim Dusk is
  // lifted a little). 0 at Midday and with no conditions.
  exposureBias: f32,
  // `taa-sharpen`: strength of the clamped sharpen on the resolved scene,
  // 0 = off. Only set with TAA, whose blend of jittered frames softens a
  // still frame a little.
  sharpen: f32,
  // `low-sun-lift`: stops added to the shadows only, weighted by luminance
  // (SHADOW_LIFT_KNEE), so a bright sky keeps its colour. 0 = off.
  shadowLift: f32,
  // `grade-contrast`: the exponent added to a power curve on luminance
  // about GRADE_PIVOT (middle grey). 0 = off.
  contrast: f32,
  // Rounds the struct to 48 bytes; unused.
  reserved1: f32,
  reserved2: f32,
};

// `low-sun-lift` — the lift is whole below .x (linear luminance before the
// tone curve) and gone above .y. Mirrors `SHADOW_LIFT_KNEE` in postFxMath.ts.
const SHADOW_LIFT_KNEE = vec2<f32>(0.08, 0.30);
// `grade-contrast` — the curve's pivot. Mirrors `GRADE_PIVOT` in postFxMath.ts.
const GRADE_PIVOT: f32 = 0.18;

@group(0) @binding(0) var scene: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var bloom: texture_2d<f32>;
@group(0) @binding(3) var lut: texture_2d<f32>;
@group(0) @binding(4) var ao: texture_2d<f32>;
@group(0) @binding(5) var<uniform> u: CompositeUniforms;
// 1×1 R32F log-luminance of the previous composite's input, written by
// `luminance.wgsl`. Sampled once per fragment; the value is uniform
// across the whole frame.
@group(0) @binding(6) var exposureTex: texture_2d<f32>;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vi: u32) -> VSOut {
  var tri = array<vec2<f32>, 3>(
    vec2<f32>(-1.0, -3.0),
    vec2<f32>(-1.0,  1.0),
    vec2<f32>( 3.0,  1.0),
  );
  var out: VSOut;
  let xy = tri[vi];
  out.pos = vec4<f32>(xy, 0.0, 1.0);
  out.uv = vec2<f32>((xy.x + 1.0) * 0.5, 1.0 - (xy.y + 1.0) * 0.5);
  return out;
}

fn sampleLut(c: vec3<f32>) -> vec3<f32> {
  // 1024x32 slice-packed LUT. Slice index runs along u in 32-pixel chunks.
  let n = u.lutSize;
  let r = clamp(c.r, 0.0, 1.0);
  let g = clamp(c.g, 0.0, 1.0);
  let b = clamp(c.b, 0.0, 1.0);
  let zF = b * (n - 1.0);
  let zL = floor(zF);
  let zH = min(n - 1.0, zL + 1.0);
  let tz = zF - zL;
  let uLo = (zL * n + r * (n - 1.0) + 0.5) / (n * n);
  let uHi = (zH * n + r * (n - 1.0) + 0.5) / (n * n);
  let v = (g * (n - 1.0) + 0.5) / n;
  let lo = textureSample(lut, samp, vec2<f32>(uLo, v)).rgb;
  let hi = textureSample(lut, samp, vec2<f32>(uHi, v)).rgb;
  return mix(lo, hi, tz);
}

// `highlight-hue` — sampleLut clamps each channel to [0, 1]: a colour
// brighter than 1 clipped toward white channel by channel and lost its
// hue. Ease the brightest channel under 1 above the knee and scale the
// others with it (CPU twin: postFxMath `highlightCompress`).
const HIGHLIGHT_HUE: bool = false;
const HIGHLIGHT_KNEE: f32 = 0.8;
fn highlightCompress(c: vec3<f32>) -> vec3<f32> {
  let m = max(max(c.r, c.g), c.b);
  if (m <= HIGHLIGHT_KNEE) {
    return c;
  }
  let room = 1.0 - HIGHLIGHT_KNEE;
  let eased = HIGHLIGHT_KNEE + room * (1.0 - exp(-(m - HIGHLIGHT_KNEE) / room));
  return c * (eased / m);
}

fn acesFilmic(x: vec3<f32>) -> vec3<f32> {
  let a = 2.51;
  let b = 0.03;
  let c = 2.43;
  let d = 0.59;
  let e = 0.14;
  return clamp((x * (a * x + b)) / (x * (c * x + d) + e), vec3<f32>(0.0), vec3<f32>(1.0));
}

fn vignetteStrength(uv: vec2<f32>) -> f32 {
  let d = uv - vec2<f32>(0.5, 0.5);
  let r = length(d) * 1.41421356;
  return max(0.0, 1.0 - r * r * u.vignetteStrength);
}

// #574 lens-dirt: a procedural speckle pattern that modulates the bloom
// contribution. Adds "character" to the glow at zero asset cost — the
// bright highlights read as though the lens has a few specks of dust
// smearing light out, rather than the clean mathematical bloom of the
// bare composite. Four octaves of hash noise, dot-product-combined so
// the pattern is non-repeating across the frame. Peak modulation is
// ±15 % of the bloom (so a highlight-less scene stays visually
// identical).
fn lensDirtMul(uv: vec2<f32>) -> f32 {
  let p = uv * vec2<f32>(13.0, 7.0);
  let n1 = fract(sin(dot(p, vec2<f32>(12.9898, 78.233))) * 43758.5453);
  let p2 = uv * vec2<f32>(27.0, 19.0) + vec2<f32>(0.37, 0.91);
  let n2 = fract(sin(dot(p2, vec2<f32>(39.3468, 11.135))) * 24634.6345);
  let p3 = uv * vec2<f32>(53.0, 41.0) + vec2<f32>(0.73, 0.29);
  let n3 = fract(sin(dot(p3, vec2<f32>(68.1123, 52.981))) * 15731.743);
  let p4 = uv * vec2<f32>(97.0, 83.0) + vec2<f32>(0.17, 0.62);
  let n4 = fract(sin(dot(p4, vec2<f32>(21.6342, 93.871))) * 9876.5432);
  let avg = n1 * 0.4 + n2 * 0.3 + n3 * 0.2 + n4 * 0.1; // ∈ [0, 1]
  // Centre on 1.0, keep swing within ±0.15 so bloom-less fragments stay
  // visually identical (shaded colour comes from the scene, bloom goes
  // through this multiplier so a 15 % jitter on near-zero is invisible).
  return 0.85 + avg * 0.3;
}

// #732 FR1: share of the CA offset at `uv`. Zero inside the centre 60% of
// the centre-to-corner radius, then the square of the distance past it.
// Mirrors `chromaticAberrationScale` in postFxMath.ts.
fn caScale(uv: vec2<f32>) -> f32 {
  let r = length(uv - vec2<f32>(0.5, 0.5)) * 1.41421356;
  let t = max(0.0, (r - 0.6) / 0.4);
  return min(1.0, t * t);
}

// #732 FR2: auto-exposure moves the authored exposure by at most ±0.7 EV.
const EXPOSURE_MIN: f32 = 0.61557221; // 2^-0.7
const EXPOSURE_MAX: f32 = 1.62450479; // 2^0.7
// #732: what the authored daylight scene meters at (lower 60%, centre
// weighted), so that scene keeps its authored exposure. Middle grey (0.18)
// pulled high 29% darker than medium on a real GPU; 0.30 matched it within
// 4% with sharpness and fringing equal (laptop sweep, 2026-11-23).
const EXPOSURE_KEY: f32 = 0.30;
// #732 FR3: SSAO darkens by at most 35%.
const AO_FLOOR: f32 = 0.65;

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // #574 chromatic aberration: offset the R and B samples along a radial
  // direction from the centre; keep G at the centre so the perceived image
  // sharpness is preserved. #732: only the outer edge of the frame shifts.
  let dir = in.uv - vec2<f32>(0.5, 0.5);
  let dirLen = max(length(dir), 1e-6);
  let caShift = (dir / dirLen) * u.caOffset * caScale(in.uv);
  let sR = textureSample(scene, samp, in.uv + caShift).r;
  let sG = textureSample(scene, samp, in.uv).g;
  let sB = textureSample(scene, samp, in.uv - caShift).b;
  var s = vec3<f32>(sR, sG, sB);
  if (u.sharpen > 0.0) {
    // Unsharp mask on a five-tap cross, clamped to the cross's own min and
    // max: detail gains contrast, and an edge cannot overshoot into a halo.
    // HDR-safe, since nothing leaves the range the neighbours already span.
    let t = 1.0 / vec2<f32>(textureDimensions(scene));
    let n = textureSampleLevel(scene, samp, in.uv + vec2<f32>(0.0, -t.y), 0.0).rgb;
    let so = textureSampleLevel(scene, samp, in.uv + vec2<f32>(0.0, t.y), 0.0).rgb;
    let e = textureSampleLevel(scene, samp, in.uv + vec2<f32>(t.x, 0.0), 0.0).rgb;
    let w = textureSampleLevel(scene, samp, in.uv + vec2<f32>(-t.x, 0.0), 0.0).rgb;
    let lo = min(min(min(n, so), min(e, w)), s);
    let hi = max(max(max(n, so), max(e, w)), s);
    let sharpened = s + u.sharpen * (s - (n + so + e + w) * 0.25);
    s = clamp(sharpened, lo, hi);
  }
  // #574 lens-dirt: modulate the bloom by a procedural dirt pattern.
  let bl = textureSample(bloom, samp, in.uv).rgb * lensDirtMul(in.uv);
  var combined = s + bl * u.bloomStrength;
  if (u.aoEnabled > 0.5) {
    // #732 FR3: half-resolution, depth-aware blurred AO, upsampled here. It
    // only darkens, and by at most 35%.
    let aoV = max(AO_FLOOR, clamp(textureSample(ao, samp, in.uv).r, 0.0, 1.0));
    combined = combined * aoV;
  }
  if (u.autoExposureEnabled > 0.5) {
    // Pull the single-pixel log-luminance texel (metered below the sky and
    // adapted over time, #732 FR2). The key is EXPOSURE_KEY, the metered
    // level of the authored daylight scene. Clamped to ±0.7 EV so a
    // bright sky can no longer pull the whole scene down.
    let avgLogLum = textureLoad(exposureTex, vec2<i32>(0, 0), 0).r;
    let avgLum = max(exp(avgLogLum), 1e-4);
    let exposureScale = clamp(EXPOSURE_KEY / avgLum, EXPOSURE_MIN, EXPOSURE_MAX);
    combined = combined * exposureScale;
  }
  // #730: after auto-exposure, so the bias survives its normalisation.
  if (u.exposureBias != 0.0) {
    combined = combined * exp2(u.exposureBias);
  }
  if (u.shadowLift != 0.0) {
    combined = combined * exp2(u.shadowLift * (1.0 - smoothstep(SHADOW_LIFT_KNEE.x, SHADOW_LIFT_KNEE.y, dot(combined, vec3<f32>(0.2126, 0.7152, 0.0722)))));
  }
  if (u.contrast != 0.0) {
    // Luminance only: the three channels scale together, so hue and
    // saturation stay where they are.
    let lum = dot(combined, vec3<f32>(0.2126, 0.7152, 0.0722));
    if (lum > 0.0) {
      combined = combined * pow(lum / GRADE_PIVOT, u.contrast);
    }
  }
  let graded = sampleLut(select(combined, highlightCompress(combined), HIGHLIGHT_HUE));
  let v = vignetteStrength(in.uv);
  let dimmed = graded * v;
  let tm = acesFilmic(dimmed);
  return vec4<f32>(tm, 1.0);
}
