// Scenery render pass (#555 FR3). One `drawIndirect` per pool. Reads
// per-instance centres (vec4<f32> xyz + packed metadata) + the compact
// `indices` list the compute cull wrote. The vertex shader expands a
// crossed-quad billboard per instance; the fragment shader shades it with
// the frame uniforms' sun direction and fogs by distance to the camera.
//
// Full material parity with the three foliage material is a P5/P6 gate
// (see #556 for texture-pipeline and shader-grass items). P3's job is the
// pipeline, not the look.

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

// Sprout fade window (#562 FR6 / D6-b). Per-tier values 6/8/10/12/15 m.
// Sprites fade in BELOW sproutNear; the solid pool (floraSolid.wgsl) fades
// out ABOVE sproutFar. Together they form the hybrid LOD cross-fade with
// no hard swap at a single range.
struct Sprout {
  near: f32,
  far: f32,
  _pad: vec2<f32>,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<uniform> sprout: Sprout;
@group(0) @binding(2) var foliageAtlas: texture_2d_array<f32>;
@group(0) @binding(3) var foliageSampler: sampler;
// #847 FR4 — x: the season, shared with the kit trees (`VEGETATION_WGSL`).
@group(0) @binding(5) var<uniform> season: vec4<f32>;
@group(1) @binding(0) var<storage, read> centres: array<vec4<f32>>;
@group(1) @binding(1) var<storage, read> indices: array<u32>;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) normal: vec3<f32>,
  @location(1) worldY: f32,
  @location(2) worldDist: f32,
  @location(3) fade: f32,
  // Per-species palette, picked in vs_main from the metadata's species bits.
  @location(4) baseCol: vec3<f32>,
  @location(5) crownCol: vec3<f32>,
  // UV for sampling the per-species leaf texture: (u, v).
  @location(6) uv: vec2<f32>,
  // Species index (flat), 0..2 — selects the atlas layer in fs_main.
  @location(7) @interpolate(flat) species: u32,
  // #591-fu P1b: per-instance tint seed in [0, 1); used in the fragment
  // to jitter hue + lightness so a stand of billboard trees doesn't read
  // as the same stamp repeated. Reuses the sway seed.
  @location(8) tintSeed: f32,
  // #725 FR6 — camera to instance on the ground plane, for the fog.
  @location(9) toFragXZ: vec2<f32>,
};

// Four verts per billboard pair (two crossed quads, 6 indices each via a
// strip). Keep the shape simple: a unit-tall, aspect-wide card at origin
// facing +X, then rotated 90° for the crossed companion.
const QUAD_VERTS = array<vec3<f32>, 8>(
  // card A, facing +X
  vec3<f32>(-0.6, 0.0, 0.0),
  vec3<f32>( 0.6, 0.0, 0.0),
  vec3<f32>( 0.6, 1.0, 0.0),
  vec3<f32>(-0.6, 1.0, 0.0),
  // card B, facing +Z (90°)
  vec3<f32>( 0.0, 0.0,-0.6),
  vec3<f32>( 0.0, 0.0, 0.6),
  vec3<f32>( 0.0, 1.0, 0.6),
  vec3<f32>( 0.0, 1.0,-0.6),
);

const QUAD_NORMALS = array<vec3<f32>, 2>(
  vec3<f32>(0.0, 0.4, 1.0),
  vec3<f32>(1.0, 0.4, 0.0),
);

// Each billboard pair = 12 indices (two quads × 2 triangles × 3 verts).
const QUAD_INDICES = array<u32, 12>(
  0u, 1u, 2u,
  0u, 2u, 3u,
  4u, 5u, 6u,
  4u, 6u, 7u,
);

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let instanceId = indices[ii];
  let instance = centres[instanceId];
  let world = instance.xyz;
  // Metadata layout (matches `buildSmokeFoliagePools` + `batchFoliagePools`):
  //   bits 0..15   species index
  //   bits 16..31  sway seed (f32 in [0, 1) via /65535)
  let packed = bitcast<u32>(instance.w);
  let species = packed & 0xffffu;
  let swaySeed = f32((packed >> 16u) & 0xffffu) / 65535.0;

  // Species sizes (metres). 0-7 are trees (#917 FR1 grew the sprite
  // species set from 3 to 8). 8 is reed and 9 is rock: the sprite
  // billboard would read as a tree-shaped card at reed/rock positions,
  // so we collapse the quad to zero and let the fragment discard. The
  // solid-flora pass was retired in #623 so reeds and rocks render only
  // if their own mesh pool kind exists — this pass just makes sure the
  // sprite card doesn't show.
  const SPECIES_HEIGHTS = array<f32, 10>(4.0, 4.6, 5.0, 3.8, 3.5, 7.0, 6.5, 4.0, 0.0, 0.0);
  const SPECIES_WIDTHS  = array<f32, 10>(0.9, 0.6, 0.55, 0.5, 1.15, 0.4, 0.4, 0.9, 0.0, 0.0);
  let sIdx = min(species, 9u);
  let heightM = SPECIES_HEIGHTS[sIdx];
  let widthFactor = SPECIES_WIDTHS[sIdx];

  let local = QUAD_VERTS[QUAD_INDICES[vi]];
  // Gentle sway at the top of the card so standing fields are not static.
  let sway = sin(frame.time * 1.6 + swaySeed * 6.283) * 0.05 * local.y;
  let swept = vec3<f32>(
    (local.x + sway) * widthFactor * heightM,
    local.y * heightM,
    (local.z + sway * 0.5) * widthFactor * heightM,
  );
  let p = world + swept;
  let normalIdx = vi / 6u;
  let n = normalize(QUAD_NORMALS[normalIdx]);

  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(p, 1.0);
  out.normal = n;
  out.worldY = p.y / max(heightM, 0.001); // 0..1 along the crown.

  // Per-species foliage palettes (#917 FR3). Each entry is one species
  // from `FOLIAGE_SHAPES` — broadleaf, broadleaf-pointed (birch), conifer
  // (pine), conifer-sparse (cypress / shore pine), willow, palm, poplar
  // (lombardy / ornamental), autumn-broadleaf. Trunk darker than crown
  // so the mix on worldY reads from bottom to top. The eight hues are
  // picked so oak-like (index 0) and willow (index 4) sit ≥ 15° apart
  // in HSV — the #847 FR3 distinctness criterion extended to sprites.
  const BASE_PAL = array<vec3<f32>, 8>(
    vec3<f32>(0.20, 0.34, 0.18),  // broadleaf — oak-green
    vec3<f32>(0.22, 0.32, 0.20),  // broadleaf-pointed — birch-green (cooler)
    vec3<f32>(0.18, 0.26, 0.16),  // conifer — pine
    vec3<f32>(0.14, 0.22, 0.14),  // conifer-sparse — scrub-pine
    vec3<f32>(0.32, 0.45, 0.22),  // willow — pale lime
    vec3<f32>(0.22, 0.30, 0.14),  // palm — tropical dark
    vec3<f32>(0.26, 0.36, 0.18),  // poplar — ornamental yellow-green
    vec3<f32>(0.36, 0.20, 0.08),  // autumn-broadleaf — burnt umber
  );
  const CROWN_PAL = array<vec3<f32>, 8>(
    vec3<f32>(0.42, 0.60, 0.30),  // broadleaf — oak-crown
    vec3<f32>(0.48, 0.62, 0.34),  // broadleaf-pointed — birch-crown
    vec3<f32>(0.30, 0.52, 0.28),  // conifer — pine-crown
    vec3<f32>(0.26, 0.42, 0.22),  // conifer-sparse
    vec3<f32>(0.60, 0.74, 0.38),  // willow
    vec3<f32>(0.34, 0.56, 0.22),  // palm — tropical crown
    vec3<f32>(0.52, 0.66, 0.26),  // poplar — bright yellow-green
    vec3<f32>(0.80, 0.42, 0.14),  // autumn-broadleaf — orange
  );
  // Palettes cover the 8 tree species. Species 8/9 (reeds/rocks) ride the
  // last tree palette — they never show because `heightM = 0` collapses
  // the billboard and `species` is clamped before the fragment reads the
  // atlas layer.
  let paletteIdx = min(species, 7u);
  out.baseCol = BASE_PAL[paletteIdx];
  out.crownCol = CROWN_PAL[paletteIdx];
  // Billboard UV (#719 VP-01): each crossed quad maps its own varying
  // in-plane horizontal axis to u in [0, 1]. For quad A (verts 0..3)
  // `local.z` is 0 so the sum collapses to `local.x`; for quad B (verts
  // 4..7) `local.x` is 0 so it collapses to `local.z`. Divide by the
  // full quad width (1.2) and offset by 0.5 so u is 0 at -0.6 and 1 at
  // +0.6 on either card. Mirrored in `src/lib/renderer/plan/spriteQuadUv.ts`
  // (TS twin + regression tests).
  out.uv = vec2<f32>((local.x + local.z) / 1.2 + 0.5, 1.0 - local.y);
  out.species = paletteIdx;
  out.tintSeed = swaySeed;
  let d = p - frame.camPos;
  let worldDist = length(vec3<f32>(d.x, 0.0, d.z));
  out.worldDist = worldDist;
  out.toFragXZ = d.xz;
  // Sprite fades IN above `sproutNear`, peaks at `sproutFar` and beyond.
  let span = max(1.0, sprout.far - sprout.near);
  out.fade = clamp((worldDist - sprout.near) / span, 0.0, 1.0);
  return out;
}

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  if (in.fade <= 0.001) { discard; }
  // Sample the per-species leaf texture atlas. Alpha carries the silhouette;
  // use it to mask the quad into a tree shape via alpha blending (the pass's
  // blend state is premult-friendly src-alpha / one-minus-src-alpha).
  //
  // #917 FR1 — each layer is one species, holding FOLIAGE_VARIANT_COUNT
  // (= 4) crown silhouettes packed as a 2×2 tile grid. The quadrant is
  // picked from the per-instance seed so two broadleaves next to each
  // other read as "the same species, different tree" without a per-
  // instance texture-array lookup. Clamping the sampled UV a half-texel
  // inside the quadrant stops filtering from bleeding the neighbour's
  // crown over the tile edge.
  let variantIdx = u32(floor(in.tintSeed * 4.0));
  let v = min(variantIdx, 3u);
  let quadX = f32(v & 1u);
  let quadY = f32((v >> 1u) & 1u);
  // Each layer is one 2×2 tile grid: a half-wide tile times (quadX, quadY).
  // `in.uv` is [0, 1] in tile-local coords; `tileUv` is the same point in
  // layer-local coords.
  let tileUv = vec2<f32>(quadX, quadY) * 0.5 + in.uv * 0.5;
  let layer = i32(min(in.species, 7u));
  let tex = textureSample(foliageAtlas, foliageSampler, tileUv, layer);
  // Discard pixels that are mostly transparent so the depth test still carves
  // the tree silhouette (otherwise distant foliage occludes the water behind).
  if (tex.a < 0.05) { discard; }
  // #847 FR4 — winter thins a deciduous crown. Conifers (species 2),
  // conifer-sparse (3) and palm (5) keep theirs year-round.
  let evergreen = in.species == 2u || in.species == 3u || in.species == 5u;
  // #1185 — by cells of the card (twig clusters), not per screen pixel,
  // which drew as a dotted screen door.
  if (u32(season.x + 0.5) == 3u && !evergreen) {
    let cell = vec3<f32>(floor(in.uv * 7.0), floor(in.tintSeed * 97.0));
    if (fract(sin(dot(cell, vec3<f32>(127.1, 269.5, 311.7))) * 43758.5453) > WINTER_LEAF_SHARE) { discard; }
  }
  let sun = normalize(frame.sunDir);
  let shade = clamp(dot(in.normal, sun) * 0.5 + 0.6, 0.3, 1.0);
  // #686 D2b: per-instance ±5 % luminance + ±4° hue jitter. The maintainer asked
  // for a quieter shift than the #591-fu P1b defaults (±8 % R / ±5 % G/B
  // and ±10 % luminance) so the shift reads as "two trees of the same
  // species, slightly different" rather than "two trees of a different
  // species". Magnitudes picked to put the warm → cool swing at roughly
  // 4° of hue rotation (empirical, measured against an RGB-to-HSV
  // probe).
  let tj = (in.tintSeed - 0.5) * 2.0;
  // ±4° hue via an asymmetric R/B shift at near-constant G. 0.035 was
  // chosen so the maximum tj=1 pair (R×1.035, B×0.965) produces a hue
  // delta of ~4.0° in HSV without a divide-by-luminance in the shader.
  let tintMul = clamp(vec3<f32>(
    1.0 + tj * 0.035,
    1.0 + tj * 0.010,
    1.0 - tj * 0.035,
  ), vec3<f32>(0.9), vec3<f32>(1.1));
  // ±5 % luminance.
  let lightMul = 1.0 + tj * 0.05;
  // #847 FR4/FR6 — the season's palette, by the same curve as the kit
  // trees so a crown keeps its colour across the LOD seam. Conifers
  // (species 2/3) and palm (5) are evergreen; `autumn-broadleaf`
  // (species 7) carries its own baked autumn palette and bypasses the
  // seasonal shift so it stays warm year-round.
  let paletteCol = seasonalCrown(
    mix(in.baseCol, in.crownCol, clamp(in.worldY, 0.0, 1.0)) * tintMul * lightMul,
    u32(season.x + 0.5),
    tj,
    evergreen || in.species == 7u,
  );
  // Leaf texture's RGB is a grey leaf tone; multiply by the species palette.
  let col = paletteCol * tex.rgb * shade;
  // #725 FR6 — the shared aerial fog. The old exponential fog bleached
  // sprite leaves toward a pale fixed colour from ~30 m (so it was dropped
  // here); this one leaves everything within 150 m alone and eases toward
  // the sky's own horizon colour, as the bank and buildings beside them do.
  return vec4<f32>(applyFog(col, vec3<f32>(in.toFragXZ.x, 0.0, in.toFragXZ.y)), in.fade * tex.a);
}
