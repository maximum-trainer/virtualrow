// GTAO-lite SSAO (#573 D6-a). Reads scene depth; writes a single-channel AO
// factor to its own target (sampled by composite.wgsl). 8 taps around a
// disc; closer-than-centre neighbours cast occlusion. Not photoreal, but
// enough to make building/ground creases visibly darker on tier high+
// (P8-AC5).

struct AoUniforms {
  radiusUV: f32,
  strength: f32,
  // `ao-reach` - the view's near and far planes, metres; near 0 leaves the reach unbounded.
  near: f32,
  far: f32,
};

@group(0) @binding(0) var depthTex: texture_depth_2d;
@group(0) @binding(1) var samp: sampler;
@group(0) @binding(2) var<uniform> u: AoUniforms;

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

fn metres(d: f32) -> f32 {
  return (u.near * u.far) / max(u.far - d * (u.far - u.near), 1e-6);
}

// `ao-reach` - how much of a nearer neighbour's shade counts: none once it is
// far in front, or a head shades the water metres behind it and wears a dark
// outline. Mirrors `occluderShare` in postFxMath.ts.
fn occluderShare(centre: f32, tap: f32) -> f32 {
  if (u.near <= 0.0) { return 1.0; }
  let at = metres(centre);
  let reach = 0.35 + 0.05 * at;
  return 1.0 - smoothstep(0.5 * reach, reach, at - metres(tap));
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // texture_depth_2d's textureSampleLevel takes i32 level, not f32 (#592).
  let centre = textureSampleLevel(depthTex, samp, in.uv, 0i);
  var occlusion = 0.0;
  // 8 taps on a disc.
  let TAU = 6.2831853;
  for (var i = 0u; i < 8u; i = i + 1u) {
    let a = (f32(i) / 8.0) * TAU;
    let o = vec2<f32>(cos(a), sin(a)) * u.radiusUV;
    let d = textureSampleLevel(depthTex, samp, in.uv + o, 0i);
    if (d < centre) {
      occlusion = occlusion + (centre - d) * occluderShare(centre, d);
    }
  }
  let ao = clamp(1.0 - occlusion * u.strength, 0.0, 1.0);
  return vec4<f32>(ao, ao, ao, 1.0);
}
