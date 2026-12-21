// `upscale-sharp` — the finished frame, drawn at the tier's pixel budget, up
// to the screen's own pixels. The browser's stretch of a small canvas is
// bilinear, which softens a 2x upscale on a phone into a blur. This is a
// Catmull-Rom bicubic in five bilinear taps (the four corner taps of the
// full nine carry at most about 2 % of the weight; the rest is renormalised), held
// inside the range of the four nearest source texels so its lobes never
// ring, plus a light unsharp step against the bilinear blend of those same
// four texels. Nine fetches a pixel, down from fourteen: it runs at the
// screen's full pixel count.

@group(0) @binding(0) var src: texture_2d<f32>;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> u: vec4<f32>; // xy: source size, z: sharpen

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

fn tap(x: f32, y: f32) -> vec3<f32> {
  return textureSampleLevel(src, samp, vec2<f32>(x, y), 0.0).rgb;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let size = u.xy;
  let pos = in.uv * size;
  let t1 = floor(pos - 0.5) + 0.5;
  let f = pos - t1;
  // Catmull-Rom weights; the middle two merge into one bilinear tap.
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let p0 = (t1 - 1.0) / size;
  let p3 = (t1 + 2.0) / size;
  let p12 = (t1 + w2 / w12) / size;
  // The cross of five taps; the corners dropped and the weights renormalised.
  let wc = w12.x * w12.y;
  let wn = w12.x * w0.y;
  let ws = w12.x * w3.y;
  let ww = w0.x * w12.y;
  let we = w3.x * w12.y;
  let c = (tap(p12.x, p12.y) * wc + tap(p12.x, p0.y) * wn + tap(p12.x, p3.y) * ws + tap(p0.x, p12.y) * ww + tap(p3.x, p12.y) * we)
    / (wc + wn + ws + ww + we);
  // The four texels around this pixel bound it: no halo past an edge.
  let maxTexel = vec2<i32>(size) - vec2<i32>(1, 1);
  let base = vec2<i32>(t1 - 0.5);
  let a = textureLoad(src, clamp(base, vec2<i32>(0, 0), maxTexel), 0).rgb;
  let b = textureLoad(src, clamp(base + vec2<i32>(1, 0), vec2<i32>(0, 0), maxTexel), 0).rgb;
  let d = textureLoad(src, clamp(base + vec2<i32>(0, 1), vec2<i32>(0, 0), maxTexel), 0).rgb;
  let e = textureLoad(src, clamp(base + vec2<i32>(1, 1), vec2<i32>(0, 0), maxTexel), 0).rgb;
  let lo = min(min(a, b), min(d, e));
  let hi = max(max(a, b), max(d, e));
  // The bilinear sample, from the same four texels.
  let soft = mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
  let sharp = c + (c - soft) * u.z;
  return vec4<f32>(clamp(sharp, lo, hi), 1.0);
}
