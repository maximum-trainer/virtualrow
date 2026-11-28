// Instanced static-mesh scenery pass. Draws GLB-loaded meshes (course
// furniture, structures, …) at per-instance mat4 transforms. Each vertex
// carries its glTF primitive's base colour (so a multi-material model keeps
// trunk/leaves, walls/roof/windows distinct); sun shade from the frame uniform,
// masked by the shadow atlas at medium and up (#734 FR4).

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
// One record per instance (96 B, `SCENERY_INSTANCE_BYTES`). `tint.rgb` is
// the colour, `tint.a` how far the authored colour moves to it; `fx.x` is
// the opacity, `fx.y` a lime fresnel rim, `fx.z` how flat (unshaded) the
// tint is, `fx.w` the share of the distance haze it takes. The race ghost (#728 FR2) and the fleet's hulls (#713 D3a) set them;
// everything else draws as authored (tint.a 0, fx.x 1).
struct SceneryInstance {
  model: mat4x4<f32>,
  tint: vec4<f32>,
  fx: vec4<f32>,
};
@group(1) @binding(1) var<storage, read> instances: array<SceneryInstance>;
// #726 VP-08 FR3 — per mesh: x the frame time it was registered, y the fade
// length in seconds, z the visibility distance beyond which there is no
// fade (`sceneryReveal.ts` holds the same curve on the CPU).
@group(1) @binding(2) var<uniform> reveal: vec4<f32>;
// #846 FR5 — the mesh's albedo texture (1×1 white for a flat-colour mesh);
// a vertex samples it where its `uv.z` is 1.
@group(1) @binding(3) var albedoTex: texture_2d<f32>;
@group(1) @binding(4) var albedoSampler: sampler;

struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
  @location(3) uv: vec3<f32>,
};

struct VsOut {
  @builtin(position) clip: vec4<f32>,
  @location(0) worldNormal: vec3<f32>,
  @location(1) worldDist: f32,
  @location(2) color: vec4<f32>,
  @location(3) toCamera: vec3<f32>,
  @location(4) @interpolate(flat) instance: u32,
  @location(5) worldPos: vec3<f32>,
  @location(6) viewZ: f32,
  @location(7) uv: vec3<f32>,
};

@vertex
fn vs_main(in: VsIn, @builtin(instance_index) ii: u32) -> VsOut {
  let model = instances[ii].model;
  let world = model * vec4<f32>(in.position, 1.0);
  let n = (model * vec4<f32>(in.normal, 0.0)).xyz;

  var out: VsOut;
  out.clip = frame.viewProj * world;
  out.worldNormal = normalize(n);
  let d = world.xyz - frame.camPos;
  out.worldDist = length(vec3<f32>(d.x, 0.0, d.z));
  out.color = in.color;
  out.toCamera = frame.camPos - world.xyz;
  out.instance = ii;
  out.worldPos = world.xyz;
  out.viewZ = -(frame.view * world).z;
  out.uv = in.uv;
  return out;
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  // #846 FR5 — sampled before any discard (uniform control flow); a
  // flat-colour vertex (uv.z 0) keeps its colour.
  let texel = textureSample(albedoTex, albedoSampler, in.uv.xy).rgb;
  let albedo = in.color.rgb * mix(vec3<f32>(1.0), texel, clamp(in.uv.z, 0.0, 1.0));
  // #726 FR3 — a model streamed in mid-ride dithers in over `reveal.y`
  // seconds instead of popping in at full opacity. Interleaved gradient
  // noise on the pixel picks which fragments survive, so the opaque pass
  // keeps writing depth and needs no sorting.
  var revealA = select(clamp((frame.time - reveal.x) / reveal.y, 0.0, 1.0), 1.0, in.worldDist > reveal.z);
  // #725 FR7 — small detail is drawn only to `reveal.w` metres, and
  // dithers out over the last fifth of that rather than popping.
  if (reveal.w > 0.0) {
    revealA = min(revealA, clamp((reveal.w - in.worldDist) / (0.2 * reveal.w), 0.0, 1.0));
  }
  if (revealA < 1.0) {
    let px = floor(in.clip.xy);
    let noise = fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
    if (noise >= revealA) {
      discard;
    }
  }
  let sun = normalize(frame.sunDir);
  let n = normalize(in.worldNormal);
  // Hemisphere ambient (sky above, ground below) + half-lambert for the
  // sun: the old `0.35 + 0.65*diffuse` had no sky/ground bias, so GLB
  // kit trees and buildings read as uniformly flat and foliage lost its
  // depth. The ambient magnitudes keep an unlit face above the old 0.35
  // floor so nothing goes muddy.
  let halfLambert = clamp(dot(n, sun) * 0.5 + 0.5, 0.0, 1.0);
  let sky = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  let ambient = mix(vec3<f32>(0.22, 0.20, 0.18), vec3<f32>(0.42, 0.46, 0.52), sky);
  // #734 FR4 — the sun term is masked by the cascaded shadow atlas at
  // medium and up (`sceneryShadow`, prepended by `sceneryMesh.ts`; it is
  // 1 everywhere on basic/low, which draw exactly as before).
  let sunLit = sceneryShadow(in.worldPos, in.viewZ, n);
  let shade = ambient + halfLambert * halfLambert * 0.75 * sunLit;
  let inst = instances[in.instance];
  let lit = albedo * shade;
  // #728 FR2 / #713 D3a — per-instance tint. `flat` holds the tint's
  // brightness whatever the light, so the ghost reads the same at dusk
  // as at midday.
  let tinted = mix(inst.tint.rgb * shade, inst.tint.rgb, inst.fx.z);
  var col = mix(lit, tinted, inst.tint.a);
  if (inst.fx.y > 0.0) {
    let v = normalize(in.toCamera);
    let fresnel = pow(1.0 - clamp(abs(dot(n, v)), 0.0, 1.0), 4.0);
    col = col + vec3<f32>(0.55, 1.0, 0.25) * fresnel * inst.fx.y;
  }
  // #725 FR6 — the shared aerial fog (nothing within 150 m, then toward
  // the sky's horizon colour). It replaces a pale fixed-colour haze that
  // reached its 0.35 cap by ~60 m and bleached every kit tree. `fx.w` is the
  // share an instance takes: the race ghost opts out (0), as a haze over its
  // dark hull would pull it towards the water's brightness (#728 FR2).
  let fogged = applyFog(col, in.worldPos - frame.camPos);
  // #763 FR5 / #764 FR7 — past the ground's haze start a kit model fades
  // into the sky behind it over the same range the ground and water fade
  // (`horizonAlpha`), so far hills and treelines sit in the atmosphere, not
  // cut out against it. Opaque, so it blends to the sky's colour rather than
  // through alpha; the share follows `fx.w` like the fog.
  let toSky = skyColourToward(normalize(in.worldPos - frame.camPos));
  let hazed = mix(toSky, fogged, horizonAlpha(in.worldDist));
  return vec4<f32>(mix(col, hazed, inst.fx.w), in.color.a * inst.fx.x);
}
