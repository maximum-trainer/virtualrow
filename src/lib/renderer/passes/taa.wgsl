// `taa` — temporal anti-aliasing resolve (docs/graphics-roadmap.md, phase 1).
//
// Each frame is drawn with the projection nudged by a sub-pixel Halton
// offset (`engine/taa.ts`), so over eight frames every pixel sees eight
// sample positions. This pass blends the frame into a running history:
//
//   1. reproject — where this pixel's surface was last frame, from its depth
//      and one matrix (last frame's view-projection × the inverse of this
//      frame's). The depth is the nearest in the five-tap cross, so an edge takes
//      the foreground's motion and does not smear the background into it;
//   2. clip — the history is held inside the colour box of this pixel's
//      neighbourhood (variance clipping, in YCoCg), so a surface that moved
//      on its own (an oar, the boat, a passing crew) cannot leave a ghost.
//      Every neighbourhood is a five-tap cross, not a 3×3 block: about 18
//      texel reads a pixel instead of 30, which is what a phone pays for;
//   3. blend — a tenth of this frame into the history, weighted by inverse
//      luminance so a bright speck does not flash.
//
// The camera's motion is the only motion it knows: a moving object falls
// back to the clip, which is what keeps it from ghosting.

// Disocclusion: how much nearer (as a share of the distance) this surface may
// be than anything around its spot last frame before the history is dropped.
const TAA_DEPTH_TOLERANCE = 0.12;

// The centre and its four neighbours.
const TAA_CROSS = array<vec2<i32>, 5>(
  vec2<i32>(0, 0),
  vec2<i32>(1, 0),
  vec2<i32>(-1, 0),
  vec2<i32>(0, 1),
  vec2<i32>(0, -1),
);

struct Taa {
  // Clip space of this frame → clip space of the last one.
  reproject: mat4x4<f32>,
  // x: this frame's weight, y: 1 to start over, zw: 1 / size in pixels.
  params: vec4<f32>,
};

@group(0) @binding(0) var sceneTex: texture_2d<f32>;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var historyTex: texture_2d<f32>;
@group(0) @binding(3) var historySampler: sampler;
@group(0) @binding(4) var<uniform> taa: Taa;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) uv: vec2<f32>,
};

@vertex
fn vs_main(@builtin(vertex_index) i: u32) -> VSOut {
  let xy = vec2<f32>(f32((i << 1u) & 2u), f32(i & 2u));
  var out: VSOut;
  out.pos = vec4<f32>(xy * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2<f32>(xy.x, 1.0 - xy.y);
  return out;
}

fn toYCoCg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}

fn fromYCoCg(c: vec3<f32>) -> vec3<f32> {
  return vec3<f32>(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

// HDR values: tone them down for the neighbourhood statistics, so one very
// bright sky or specular pixel does not blow the box wide open.
fn tame(c: vec3<f32>) -> vec3<f32> {
  return c / (1.0 + luma(c));
}

fn untame(c: vec3<f32>) -> vec3<f32> {
  return c / max(1.0 - luma(c), 1e-4);
}

// Clip `h` toward the box centre until it lies inside [lo, hi].
fn clipToBox(h: vec3<f32>, lo: vec3<f32>, hi: vec3<f32>) -> vec3<f32> {
  let centre = 0.5 * (hi + lo);
  let extent = 0.5 * (hi - lo) + vec3<f32>(1e-4);
  let d = h - centre;
  let units = abs(d / extent);
  let m = max(units.x, max(units.y, units.z));
  return select(h, centre + d / m, m > 1.0);
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let size = vec2<i32>(textureDimensions(sceneTex));
  let px = vec2<i32>(in.pos.xy);
  let current = textureLoad(sceneTex, px, 0).rgb;
  // The history keeps this frame's depth in alpha, for the next frame's
  // disocclusion test (composite and bloom read rgb only), as 1 − depth:
  // the history is half float, which is fine near 0 and coarse near 1.
  let depthHere = 1.0 - textureLoad(depthTex, px, 0);
  if (taa.params.y > 0.5) {
    return vec4<f32>(current, depthHere);
  }

  let centre = toYCoCg(tame(current));
  var m1 = centre;
  var m2 = centre * centre;
  var lo = centre;
  var hi = centre;
  var nearest = textureLoad(depthTex, px, 0);
  for (var k = 1; k < 5; k++) {
    let q = clamp(px + TAA_CROSS[k], vec2<i32>(0), size - vec2<i32>(1));
    let c = toYCoCg(tame(textureLoad(sceneTex, q, 0).rgb));
    m1 = m1 + c;
    m2 = m2 + c * c;
    lo = min(lo, c);
    hi = max(hi, c);
    nearest = min(nearest, textureLoad(depthTex, q, 0));
  }

  let ndc = vec2<f32>(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0);
  let prevClip = taa.reproject * vec4<f32>(ndc, nearest, 1.0);
  let prevNdc = prevClip.xy / prevClip.w;
  let prevUv = vec2<f32>(prevNdc.x * 0.5 + 0.5, 0.5 - prevNdc.y * 0.5);
  if (prevClip.w <= 0.0 || any(prevUv < vec2<f32>(0.0)) || any(prevUv > vec2<f32>(1.0))) {
    return vec4<f32>(current, depthHere);
  }
  // Disocclusion: this surface was nowhere near this spot last frame. An
  // oar that has moved puts the water in its own thin colour box, so the
  // colour clip alone keeps the water's history and the oar fades. Last
  // frame's depths (1 − depth in the history's alpha) are searched one pixel
  // around the reprojected spot: if this surface is nearer than all of them,
  // the history shows something behind it, and only this frame counts. A
  // silhouette jittering by under a pixel finds itself there and keeps its
  // history; the far side of a moved edge is left to the colour clip.
  // 1 − depth runs as 1 / distance, so the tolerance is a share of the distance.
  let prevPx = vec2<i32>(prevUv * vec2<f32>(size));
  var histNearest = 0.0;
  for (var k = 0; k < 5; k++) {
    let q = clamp(prevPx + TAA_CROSS[k], vec2<i32>(0), size - vec2<i32>(1));
    histNearest = max(histNearest, textureLoad(historyTex, q, 0).a);
  }
  let expected = 1.0 - prevClip.z / prevClip.w;
  if (expected > histNearest * (1.0 + TAA_DEPTH_TOLERANCE) + 1e-5) {
    return vec4<f32>(current, depthHere);
  }

  // Variance box (mean ± 1σ), inside the plain min/max box.
  let mean = m1 / 5.0;
  let sigma = sqrt(max(m2 / 5.0 - mean * mean, vec3<f32>(0.0)));
  let boxLo = max(lo, mean - sigma);
  let boxHi = min(hi, mean + sigma);

  let history = textureSampleLevel(historyTex, historySampler, prevUv, 0).rgb;
  let clipped = fromYCoCg(clipToBox(toYCoCg(tame(history)), boxLo, boxHi));

  // Blend in the tamed space, so a bright speck is weighed like the rest.
  let blended = mix(clipped, tame(current), taa.params.x);
  return vec4<f32>(max(untame(blended), vec3<f32>(0.0)), depthHere);
}
