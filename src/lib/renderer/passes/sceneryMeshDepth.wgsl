// GLB-kit scenery shadow-depth pass (#591-fu P1c). Mirrors the lit
// `sceneryMesh.wgsl` geometry so the shadow volume matches the lit
// kit mesh. Only `position` is needed for depth; colour and normal are
// unused. The kit is opaque, so a plain depth write is enough — except a
// leaf-card tree's crown, which takes the cutout entry points below.

struct SceneryMeshDepth {
  viewProj: mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> cascade: SceneryMeshDepth;
// The lit pass's 112 B instance record (#728, #1142); depth reads only `model`.
struct SceneryInstance {
  model: mat4x4<f32>,
  tint: vec4<f32>,
  fx: vec4<f32>,
  paint: vec4<f32>,
};
@group(1) @binding(0) var<storage, read> instances: array<SceneryInstance>;

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @builtin(instance_index) ii: u32,
) -> @builtin(position) vec4<f32> {
  let model = instances[ii].model;
  let world = model * vec4<f32>(position, 1.0);
  return cascade.viewProj * world;
}

@fragment
fn fs_main() {
  // Depth-only; opaque, no alpha discard.
}

// `foliage-cards` — a leaf card casts the leaves it shows, not its quad. The
// cutout entry points read the mesh's UVs (uv.z 6, 7 a card) and its albedo
// (the leaf atlas), and drop the texels the lit pass drops; any other vertex
// of the mesh (the bark) writes depth as above.
@group(2) @binding(0) var cutoutTex: texture_2d<f32>;
@group(2) @binding(1) var cutoutSampler: sampler;
// The lit pass's cut-off and mip sharpening (`sceneryMesh.wgsl`): a shadow
// map samples the atlas at a coarse mip, where box-filtered alpha is thin.
const CUTOUT_CUTOFF: f32 = 0.5;
const CUTOUT_MIP_SHARPEN: f32 = 0.3;

struct CutoutOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) uv: vec3<f32>,
};

@vertex
fn vs_cutout(
  @location(0) position: vec3<f32>,
  @location(1) uv: vec3<f32>,
  @builtin(instance_index) ii: u32,
) -> CutoutOut {
  let model = instances[ii].model;
  var out: CutoutOut;
  out.clip = cascade.viewProj * (model * vec4<f32>(position, 1.0));
  out.uv = uv;
  return out;
}

@fragment
fn fs_cutout(in: CutoutOut) {
  let a = textureSample(cutoutTex, cutoutSampler, in.uv.xy).a;
  let texels = vec2<f32>(textureDimensions(cutoutTex));
  let dx = dpdx(in.uv.xy) * texels;
  let dy = dpdy(in.uv.xy) * texels;
  let mip = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  if (in.uv.z > 5.5 && a * (1.0 + mip * CUTOUT_MIP_SHARPEN) < CUTOUT_CUTOFF) {
    discard;
  }
}
