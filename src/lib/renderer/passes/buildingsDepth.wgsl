// Buildings shadow-depth pass (#566 FR4, D4-a). Mirrors `sceneryDepth`
// in shape: one draw per cascade, instance-indexed over the same
// centres/sizes buffers the lit pass uses. No colour target, no shadow
// receive. Builds the prism from `vertex_index` + `instance_index`
// alone so the depth atlas records the full occluder volume.

struct BuildingsDepth {
  viewProj: mat4x4<f32>,
};
@group(0) @binding(0) var<uniform> cascade: BuildingsDepth;
@group(1) @binding(0) var<storage, read> centres: array<vec4<f32>>;
@group(1) @binding(1) var<storage, read> sizes: array<vec2<f32>>;

// #846 FR10 — the same vertices as the lit pass, from
// `BUILDING_GEOMETRY_WGSL`, so the shadow matches the hipped or flat roof.

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> @builtin(position) vec4<f32> {
  let instance = centres[ii];
  let height = max(0.1, instance.z);
  let half = sizes[ii];
  let flat = buildingFlatRoof(min(bitcast<u32>(instance.w) & 0xffu, PALETTE_SLOTS - 1u) / PALETTE_VARIANTS);
  let world = vec3<f32>(instance.x, 0.0, instance.y) + buildingCorner(vi, half, height, flat);
  return cascade.viewProj * vec4<f32>(world, 1.0);
}

@fragment
fn fs_main() {
  // Depth-only; opaque, no alpha discard.
}
