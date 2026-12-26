// Sky pass (#550 FR8, upgraded in #566 FR5 to a Preetham-ish analytic
// model). The horizon colour varies with the sun's XZ azimuth so a
// setting sun pulls warm tones from the horizon the sun is on, and the
// opposite horizon stays cool. The zenith stays blue regardless. The
// cheap sun disc from P2 stays — a full atmospheric model with Rayleigh
// / Mie is a #567 backlog candidate.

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

// #893 FR1, FR4 — the Hosek-Wilkie sky for the current sun (`packSkyUniform`
// in `passes/sky.ts`). `params.x` 1 draws it (medium and up), `params.y`
// exposes the model to the preset's zenith, `params.z` the clear-sky share.
struct SkyModel {
  model: array<vec4<f32>, 8>,
  params: vec4<f32>,
};
@group(0) @binding(2) var<uniform> sky: SkyModel;

// The world ray through this pixel, from the camera's basis and lens.
fn viewRay(ndc: vec2<f32>) -> vec3<f32> {
  let right = vec3<f32>(frame.view[0][0], frame.view[1][0], frame.view[2][0]);
  let up = vec3<f32>(frame.view[0][1], frame.view[1][1], frame.view[2][1]);
  let back = vec3<f32>(frame.view[0][2], frame.view[1][2], frame.view[2][2]);
  return normalize(right * (ndc.x / frame.proj[0][0]) + up * (ndc.y / frame.proj[1][1]) - back);
}

// `sky-offcentre-ray` — the HUD's insets shift the projection off centre
// (proj[2].xy); without that shift the sky's horizon stands above the drawn
// one, and at a low sun the model's horizon glow fills the gap in a hard band.
fn skyRayAt(ndc: vec2<f32>) -> vec3<f32> {
  return viewRay(select(ndc, ndc + vec2<f32>(frame.proj[2][0], frame.proj[2][1]), SKY_OFFCENTRE_RAY));
}

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) ndc: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) vid: u32) -> VSOut {
  // One oversized triangle covering the viewport.
  let xy = vec2<f32>(
    f32((vid << 1u) & 2u),
    f32(vid & 2u),
  );
  var out: VSOut;
  out.ndc = xy * 2.0 - 1.0;
  out.pos = vec4<f32>(out.ndc, 0.9999, 1.0);
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // t = 0 at the bottom edge, 1 at the top.
  let t = clamp(in.ndc.y * 0.5 + 0.5, 0.0, 1.0);

  // Horizon palette: cool and warm. We mix between them by `azimuthDot`,
  // which is 1 when the fragment is in the sun's azimuth, -1 opposite,
  // 0 at 90°. This gives the whole horizon ring a varying hue instead
  // of a static one — the Preetham model's dominant visual, cheap.
  let sunDir = normalize(frame.sunDir);
  let sunAzimuth = normalize(vec2<f32>(sunDir.x, sunDir.z));
  // ndc.x maps roughly to view azimuth; this is intentionally a cheap
  // approximation that works for the fixed-camera smoke and the chase
  // camera the engine uses — a view-ray lookup is a later refinement.
  let viewAzimuth = normalize(vec2<f32>(in.ndc.x, -1.0));
  let azimuthDot = dot(sunAzimuth, viewAzimuth);
  let warmShare = clamp(azimuthDot * 0.5 + 0.5, 0.0, 1.0);

  // #734: the two ends of the gradient come from SKY_COLOUR_WGSL, which
  // the water also reads for the sky it reflects.
  let horizon = skyHorizonColour(warmShare);
  // Zenith stays blue; a touch darker when the sun is low.
  let zenith = skyZenithColour();

  var col = mix(horizon, zenith, t);
  // `sky-world` — the gradient along this pixel's world ray: the horizon
  // colour sits on the horizon at any camera pitch, and is the very colour
  // the fog, the aerial perspective and the water's reflection use.
  if (SKY_WORLD) {
    col = skyColourToward(skyRayAt(in.ndc));
  }

  if (sky.params.x > 0.5) {
    // #893 — the model's radiance along this pixel's ray, exposed to the
    // preset, and a disc where the ray meets the sun (0.53° across).
    // The model gives the hue and how it falls off across the dome; the
    // tuned gradient keeps the brightness (its haze is several times the
    // zenith's, which would wash the frame out), with a little of the
    // model's own shading toward the sun.
    let ray = skyRayAt(in.ndc);
    let model = hosekRadiance(ray, sunDir);
    let modelLum = max(dot(model, vec3<f32>(0.2126, 0.7152, 0.0722)), 1e-5);
    let colLum = dot(col, vec3<f32>(0.2126, 0.7152, 0.0722));
    let shaded = mix(colLum, modelLum * sky.params.y, 0.25);
    col = mix(col, model * (min(shaded, colLum * 1.6) / modelLum), sky.params.z);
    let disc = smoothstep(0.99996, 0.99999, dot(ray, sunDir)) * step(0.0, ray.y);
    let halo = pow(max(dot(ray, sunDir), 0.0), 600.0) * 0.35;
    col = col + lighting.sunDisc.rgb * (disc * 4.0 + halo) * lighting.ambient.w;
  } else if (SKY_SUN_WORLD) {
    // `sky-sun-world` — the disc and halo where this pixel's world ray meets
    // the sun, as the model path draws them: the sun stays put as the camera
    // turns, round on any screen, and high at midday.
    let sunRay = skyRayAt(in.ndc);
    let disc = smoothstep(0.99996, 0.99999, dot(sunRay, sunDir)) * step(0.0, sunRay.y);
    let halo = pow(max(dot(sunRay, sunDir), 0.0), 600.0) * 0.35;
    col = col + lighting.sunDisc.rgb * (disc * 4.0 + halo) * lighting.ambient.w;
  } else {
    // Cheap sun disc as before: scale the sun's XY by a soft radius. A spot
    // on the screen, not in the world: see `sky-sun-world`.
    let sun2 = normalize(vec2<f32>(sunDir.x, sunDir.y));
    let d = length(in.ndc - sun2 * 0.6);
    let sun = smoothstep(0.18, 0.08, d);
    // Overcast (#730 FR4) packs sunDisc = 0: no disc behind the cloud deck.
    col = col + lighting.sunDisc.rgb * sun * 0.6 * lighting.ambient.w;
  }

  // #957 FR2 — the sky-shader horizon ridge was removed now that the
  // authored mountain kit (`m-*`) draws the far row through sceneryMeshPass.

  return vec4<f32>(col, 1.0);
}
