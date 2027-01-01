// #1600 FR1 — the horizon panorama's bake: the kit scenery (`sceneryMesh`'s
// static casters) seen from a point at the boat just above the water, one
// 45° slice at a time (`plan/horizonPanorama.ts`). Shaded as the lit kit
// pass shades it, without the detail a low band cannot show (textures,
// seasons, shadows): hemisphere ambient + half-lambert sun, the aerial fog
// and the horizon haze. Alpha 1 where the kit is, 0 (cleared) elsewhere, so
// the water keeps its sky there.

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
  windStrength: f32,
  waveScale: f32,
  chopScale: f32,
  _pad2: vec3<f32>,
};
@group(0) @binding(0) var<uniform> frame: Frame;

// The slice: its view-projection, the bake eye (xyz) and the treeline's world y (w).
struct PanoramaView {
  viewProj: mat4x4<f32>,
  eye: vec4<f32>,
};
@group(0) @binding(2) var<uniform> pano: PanoramaView;

// The lit pass's 112 B instance record (`sceneryMesh.wgsl`).
struct SceneryInstance {
  model: mat4x4<f32>,
  tint: vec4<f32>,
  fx: vec4<f32>,
  paint: vec4<f32>,
};
@group(1) @binding(0) var<storage, read> instances: array<SceneryInstance>;

struct VsOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
  @location(2) color: vec4<f32>,
  @location(3) @interpolate(flat) instance: u32,
};

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
  @builtin(instance_index) ii: u32,
) -> VsOut {
  let model = instances[ii].model;
  let world = model * vec4<f32>(position, 1.0);
  var out: VsOut;
  out.clip = pano.viewProj * world;
  out.worldPos = world.xyz;
  out.worldNormal = (model * vec4<f32>(normal, 0.0)).xyz;
  out.color = color;
  out.instance = ii;
  return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  let inst = instances[in.instance];
  let sun = normalize(frame.sunDir);
  let n = normalize(in.worldNormal);
  let halfLambert = clamp(dot(n, sun) * 0.5 + 0.5, 0.0, 1.0);
  let skyward = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  let ambient = mix(vec3<f32>(0.22, 0.20, 0.18), vec3<f32>(0.42, 0.46, 0.52), skyward);
  let shade = ambient + halfLambert * halfLambert * 0.75;
  let lit = in.color.rgb * shade;
  let tinted = mix(inst.tint.rgb * shade, inst.tint.rgb, inst.fx.z);
  let col = select(lit, mix(lit, tinted, inst.tint.a), inst.tint.a >= 0.0);
  let toFrag = in.worldPos - pano.eye.xyz;
  let toSky = skyColourToward(normalize(toFrag));
  // The far silhouettes (#1184) read as land in the sky's colour.
  if (inst.fx.w < 0.0) {
    let land = toSky * vec3<f32>(0.62, 0.68, 0.78) * (0.85 + 0.3 * halfLambert);
    return vec4<f32>(mix(toSky, land, -inst.fx.w), 1.0);
  }
  let hazed = mix(toSky, applyFog(col, toFrag), landAlpha(length(toFrag.xz), frame.fog.z));
  return vec4<f32>(mix(col, hazed, inst.fx.w), 1.0);
}

struct TerrainOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) worldNormal: vec3<f32>,
};

// `terrain-heightmap` — the land beyond the bank (`bankTerrain.ts`).
@vertex
fn vs_terrain(@location(0) position: vec3<f32>, @location(1) normal: vec3<f32>) -> TerrainOut {
  var out: TerrainOut;
  out.clip = pano.viewProj * vec4<f32>(position, 1.0);
  out.worldPos = position;
  out.worldNormal = normal;
  return out;
}

// The bank's grass from far off, without its texture and land cover.
const TERRAIN_GRASS = vec3<f32>(0.09, 0.19, 0.05);

@fragment
fn fs_terrain(in: TerrainOut) -> @location(0) vec4<f32> {
  let n = normalize(in.worldNormal);
  let halfLambert = clamp(dot(n, normalize(frame.sunDir)) * 0.5 + 0.5, 0.0, 1.0);
  let ambient = mix(vec3<f32>(0.22, 0.20, 0.18), vec3<f32>(0.42, 0.46, 0.52), clamp(n.y * 0.5 + 0.5, 0.0, 1.0));
  let weights = highlandWeights(length(n.xz) / max(n.y, 0.05), in.worldPos.y - pano.eye.w, 0.0);
  let col = highlandColour(TERRAIN_GRASS, weights, 1.0) * (ambient + halfLambert * halfLambert * 0.75);
  let toFrag = in.worldPos - pano.eye.xyz;
  return vec4<f32>(mix(skyColourToward(normalize(toFrag)), applyFog(col, toFrag), landAlpha(length(toFrag.xz), frame.fog.z)), 1.0);
}
