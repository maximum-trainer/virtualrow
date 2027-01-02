// Bank pass (#550 FR7, #559 lit receiver): draws the two riverside strips.
// P2 ports the ground *colour* of `bankMaterial.ts` — procedural ground
// with a mild noise band along the water edge. P5 ported the per-biome
// density tile from the pre-#542 scene's `bankTriplanar.glsl` `grassDensityModulation`
// chunk: `grassTile` carries a baked density field (R channel) and
// `grass.strength` scales how much it biases the colour, so a lusher
// biome reads lusher at the ride-view camera; `strength = 0` on tiers
// where `isShaderGrassEnabled` is false. P4 adds a shadow receiver via
// the shared `sampleShadow` snippet (injected from `shaderSnippets.ts`
// at pipeline-build time).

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

struct Grass {
  strength: f32,
  tileMetres: f32,
  // #1185 FR6 — the row's season (0 spring .. 3 winter), as the trees take it.
  season: f32,
  // `ground-climate` — the route's summer dryness, 0 lush .. 1 straw.
  dryness: f32,
  // Linear-space mean of the grass half of the atlas. Far ground uses it in
  // place of the tile, which has no mips and would shimmer at distance.
  grassMean: vec3<f32>,
  _pad2: f32,
  // #725 FR5 — the ground plane's biome mix (fields, scrub, green, marsh in
  // xyzw; woodland in groundWood), taken at the boat each frame.
  groundBiome: vec4<f32>,
  groundWood: f32,
  // #745 FR1 — the land's relief at the boat; the ground plane sits at it.
  groundLift: f32,
  // `terrain-heightmap` — world y of the treeline.
  treelineY: f32,
  _pad5: f32,
  // #764 FR1 — the land-cover class mask: world XZ of texel (0, 0)'s corner,
  // metres per texel, 1 when a mask is bound (0: the 1x1 placeholder).
  maskOrigin: vec2<f32>,
  maskTexel: f32,
  maskOn: f32,
  maskSize: vec2<f32>,
  _pad6: vec2<f32>,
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
@group(2) @binding(0) var<uniform> grass: Grass;
@group(2) @binding(1) var grassTile: texture_2d<f32>;
@group(2) @binding(2) var grassSampler: sampler;
@group(2) @binding(3) var bankAtlas: texture_2d<f32>;
@group(2) @binding(4) var bankAtlasSampler: sampler;
// #764 FR1 — one class per texel (low 4 bits, `plan`'s LandCoverClass; 11 is
// the sea, FR6), bit 7 set where a real hedge lies within 500 m (FR3).
@group(2) @binding(5) var landCover: texture_2d<u32>;
// `ground-photo` — the photographic grain map (scenery/groundDetail.ts):
// R grass, G earth, each about 0.5; mipmapped, repeating.
@group(2) @binding(6) var groundDetail: texture_2d<f32>;
@group(2) @binding(7) var groundDetailSampler: sampler;
// `terrain-cliffs` — the photographed stone (scenery/rockPhoto.ts).
@group(2) @binding(8) var rockPhotoTex: texture_2d<f32>;

// `ground-photo` — the factor the ground colour takes from the two samples'
// detail: 1 where they average 0.5. Twin of `groundGrain` in groundDetail.ts.
fn groundGrain(fine: f32, coarse: f32) -> f32 {
  return 1.0 + GROUND_GAIN * (fine + coarse - 1.0);
}

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldXZ: vec2<f32>,
  // (sign, shoreDist). sign kept for compatibility; shoreDist drives the
  // triplanar grass-vs-earth mix in the fragment (0 at the water edge,
  // bankWidth at the outer edge of the strip).
  @location(1) side: vec2<f32>,
  @location(2) worldPos: vec3<f32>,
  @location(3) viewZ: f32,
  // #725 FR5 — biome weights (fields, scrub, green, marsh) and woodland;
  // meadow is what is left over.
  @location(4) biome: vec4<f32>,
  @location(5) wood: f32,
  // #725 FR10 — shoreline weights (sand, reed, gravel, rock); grass is the rest.
  @location(6) shore: vec4<f32>,
  // `terrain-heightmap` — the terrain's own normal; zero on the strips and the plane.
  @location(7) normal: vec3<f32>,
};

@vertex
fn vs_main(
  @location(0) position: vec3<f32>,
  @location(1) side: vec2<f32>,
  @location(2) biome: vec4<f32>,
  @location(3) wood: f32,
  @location(4) shore: vec4<f32>,
) -> VSOut {
  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(position, 1.0);
  out.worldXZ = position.xz;
  out.side = side;
  out.biome = biome;
  out.wood = wood;
  out.shore = shore;
  out.worldPos = position;
  out.normal = vec3<f32>(0.0);
  let viewPos = frame.view * vec4<f32>(position, 1.0);
  out.viewZ = -viewPos.z;
  return out;
}

// The land beyond the bank strips (`plan/groundPlane.ts`): one camera-relative
// square at bank height. It is shaded by the same fragment function as the
// strips, with `shoreDist` pinned to the strips' outer-edge value, so the two
// surfaces are the same colour where they meet.
const GROUND_SHORE_DIST_M: f32 = 60.0;
// Just under the water's surface (`WATER_SURFACE_Y`).
const WATER_BED_Y: f32 = -0.14;
// Where, across the bank strip, plain riverside grass starts giving way to
// the biome's own ground (#725 FR5). Complete at the outer edge.
const BIOME_BLEND_START_M: f32 = 10.0;

@vertex
fn vs_ground(@location(0) position: vec3<f32>) -> VSOut {
  return groundVertex(position);
}

fn groundVertex(position: vec3<f32>) -> VSOut {
  var out: VSOut;
  let world = vec3<f32>(position.x + frame.camPos.x, position.y + grass.groundLift, position.z + frame.camPos.z);
  // From below, the land's top cannot be seen; with no depth test it would
  // cover the sky. Every corner off screen: nothing is drawn
  // (`groundPlaneVisible`, `GROUND_EYE_CLEARANCE_M` 0.05).
  let seen = frame.camPos.y > world.y + 0.05;
  out.pos = select(vec4<f32>(2.0, 2.0, 2.0, 1.0), frame.viewProj * vec4<f32>(world, 1.0), seen);
  out.worldXZ = world.xz;
  out.side = vec2<f32>(0.0, GROUND_SHORE_DIST_M);
  out.biome = grass.groundBiome;
  out.wood = grass.groundWood;
  out.shore = vec4<f32>(0.0);
  out.normal = vec3<f32>(0.0);
  out.worldPos = world;
  let viewPos = frame.view * vec4<f32>(world, 1.0);
  out.viewZ = -viewPos.z;
  return out;
}

// `terrain-heightmap` — the land beyond the strips as a mesh (`bankTerrain.ts`),
// with the ground plane's biome mix.
@vertex
fn vs_terrain(@location(0) position: vec3<f32>, @location(1) normal: vec3<f32>) -> VSOut {
  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(position, 1.0);
  out.worldXZ = position.xz;
  out.side = vec2<f32>(0.0, GROUND_SHORE_DIST_M);
  out.biome = grass.groundBiome;
  out.wood = grass.groundWood;
  out.shore = vec4<f32>(0.0);
  out.normal = normal;
  out.worldPos = position;
  out.viewZ = -(frame.view * vec4<f32>(position, 1.0)).z;
  return out;
}

fn hash12(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.xyx) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Farmland seen from the water: a patchwork of fields with hedge lines
// between them. Returns a tint (rgb) and how much of the grass texture to
// keep (a): crops and ploughed earth are flatter than pasture.
//
// Rows run on a rotated grid so they never line up with a north-south or
// east-west course; each row is cut into fields of uneven length.
const FIELD_ROW_M: f32 = 140.0;
const FIELD_LEN_M: f32 = 230.0;
const HEDGE_HALF_M: f32 = 2.5;

fn fieldPattern(worldXZ: vec2<f32>, dist: f32, inventedHedges: f32) -> vec4<f32> {
  let c = 0.819; // cos 35 deg
  let s = 0.574; // sin 35 deg
  let p = vec2<f32>(worldXZ.x * c - worldXZ.y * s, worldXZ.x * s + worldXZ.y * c);
  let row = floor(p.y / FIELD_ROW_M);
  let along = p.x / FIELD_LEN_M + hash12(vec2<f32>(row, 7.0)) * 5.0;
  let col = floor(along);
  let cell = vec2<f32>(col, row);
  let pick = hash12(cell + vec2<f32>(3.1, 17.7));
  let shade = 0.88 + 0.24 * hash12(cell + vec2<f32>(91.0, 5.3));

  // Pasture is the common case; the rest are share-weighted.
  var tint = vec3<f32>(1.0, 1.0, 1.0);
  var keepTex = 1.0;
  if (pick > 0.86) {
    tint = vec3<f32>(0.55, 0.68, 0.50); // copse / rough woodland floor
  } else if (pick > 0.70) {
    tint = vec3<f32>(1.55, 1.30, 0.62); // ripe crop
    keepTex = 0.35;
  } else if (pick > 0.56) {
    tint = vec3<f32>(1.25, 0.92, 0.66); // ploughed
    keepTex = 0.3;
  } else if (pick > 0.36) {
    tint = vec3<f32>(0.82, 1.08, 0.72); // lush ley
  }
  tint = tint * shade;

  // Hedges: distance to the nearest field boundary, in metres.
  let dRow = min(fract(p.y / FIELD_ROW_M), 1.0 - fract(p.y / FIELD_ROW_M)) * FIELD_ROW_M;
  let dCol = min(fract(along), 1.0 - fract(along)) * FIELD_LEN_M;
  let d = min(dRow, dCol);
  // Widen with distance so a hedge stays about a pixel wide, then fade it
  // out before it would alias.
  let halfW = HEDGE_HALF_M + dist * 0.004;
  // #764 FR3: none where the map has real hedges within 500 m.
  let hedge = (1.0 - smoothstep(halfW * 0.6, halfW, d)) * (1.0 - smoothstep(700.0, 1300.0, dist)) * inventedHedges;
  tint = mix(tint, vec3<f32>(0.36, 0.50, 0.33), hedge * 0.85);
  keepTex = mix(keepTex, 1.0, hedge);
  return vec4<f32>(tint, keepTex);
}

// Smooth value noise, 0..1, one lattice cell per unit.
// `bank-detail` — straw-dry grass (a multiplier on green), how far a dry
// patch goes towards it, and the saturation kept.
const BANK_DRY_TINT = vec3<f32>(1.35, 1.08, 0.62);
const BANK_DRY_SHARE = 0.65;

// `ground-climate` — a dry climate's grass: toward the dry tint by the
// route's dryness, and less green. The long fringe takes it too.
const CLIMATE_STRAW = vec3<f32>(0.58, 0.5, 0.3);
fn climateDry(c: vec3<f32>, dryness: f32) -> vec3<f32> {
  // Straw at the grass's own brightness, so the ground does not light up.
  let l = dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
  let straw = CLIMATE_STRAW * (l / dot(CLIMATE_STRAW, vec3<f32>(0.2126, 0.7152, 0.0722)));
  return mix(c, straw, dryness);
}
const BANK_SATURATION = 0.7;
const BANK_TILE_FLATTEN = 0.65;

fn valueNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash12(i);
  let b = hash12(i + vec2<f32>(1.0, 0.0));
  let c = hash12(i + vec2<f32>(0.0, 1.0));
  let d = hash12(i + vec2<f32>(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

// `bank-fringe` — the uncut grass a towpath keeps along the water: a band
// from just above the waterline over the wet-earth strip, about
// FRINGE_TOP_M up the bank, its
// top edge ragged (a 2.6 m wander plus, near, a per-20 cm jag), with mown
// or trodden gaps. Painted, not geometry: a blade card is sub-pixel at bank
// distance (see the roadmap's `bank-grass`).
const FRINGE_FOOT_M: f32 = 0.15;
const FRINGE_TOP_M: f32 = 2.4;
const FRINGE_MOWN_FROM: f32 = 0.74;
const FRINGE_TINT: vec3<f32> = vec3<f32>(0.5, 0.64, 0.34);
const FRINGE_STRAW: vec3<f32> = vec3<f32>(1.9, 1.6, 1.05);
fn bankFringe(xz: vec2<f32>, d: f32, farTex: f32) -> f32 {
  let top = FRINGE_TOP_M * (0.55 + 0.8 * valueNoise(xz / 2.6)) + 0.35 * (hash12(floor(xz * 5.0)) - 0.5) * (1.0 - farTex);
  let mown = smoothstep(FRINGE_MOWN_FROM, FRINGE_MOWN_FROM + 0.06, valueNoise(xz / 23.0 + vec2<f32>(5.3, 1.7)));
  let band = smoothstep(FRINGE_FOOT_M, FRINGE_FOOT_M + 0.25, d) * (1.0 - smoothstep(top - 0.05, top + 0.05, d));
  return band * (1.0 - mown);
}

// Stripes `periodM` apart along `dir`, faded out before they would alias.
fn stripes(worldXZ: vec2<f32>, dir: vec2<f32>, periodM: f32, dist: f32, fadeM: f32) -> f32 {
  let w = 0.5 + 0.5 * sin(dot(worldXZ, dir) * 6.2832 / periodM);
  return mix(w, 0.5, smoothstep(fadeM * 0.4, fadeM, dist));
}

// #725 FR5 — the ground of each biome as a tint (rgb) and how much of the
// grass texture to keep (a). Tints come from `plan/bankBiome.ts`.
fn meadowGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // Drifts of seed heads and buttercups at tens of metres.
  let drift = valueNoise(worldXZ / 23.0);
  let tint = BIOME_TINT_MEADOW * mix(vec3<f32>(0.92, 0.98, 0.95), vec3<f32>(1.12, 1.06, 0.80), drift);
  return vec4<f32>(tint, 0.85);
}

fn fieldsGround(worldXZ: vec2<f32>, dist: f32, inventedHedges: f32) -> vec4<f32> {
  let field = fieldPattern(worldXZ, dist, inventedHedges);
  // Drill rows inside cropped and ploughed fields (the ones that drop the
  // grass texture), at 3 m, running with the field rows.
  let rows = stripes(worldXZ, vec2<f32>(0.574, 0.819), 3.0, dist, 160.0);
  let cropped = 1.0 - field.a;
  let striped = field.rgb * mix(1.0, 0.82 + 0.36 * rows, cropped);
  return vec4<f32>(striped * BIOME_TINT_FIELDS, field.a);
}

fn scrubGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // Dry ochre ground with dark gorse and bramble clumps.
  let clumps = smoothstep(0.55, 0.75, valueNoise(worldXZ / 7.0));
  let clumpsFar = mix(clumps, 0.3, smoothstep(120.0, 360.0, dist));
  let tint = mix(BIOME_TINT_SCRUB, BIOME_TINT_SCRUB * vec3<f32>(0.42, 0.55, 0.40), clumpsFar);
  return vec4<f32>(tint, 0.55);
}

fn greenGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // Mown: an even bright green in light and dark mower stripes.
  let band = stripes(worldXZ, vec2<f32>(0.819, -0.574), 10.0, dist, 220.0);
  let tint = BIOME_TINT_GREEN * (0.90 + 0.20 * band);
  return vec4<f32>(tint, 0.35);
}

fn marshGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // Reed beds with dark wet hollows between them.
  let wet = smoothstep(0.58, 0.72, valueNoise(worldXZ / 17.0));
  let tint = mix(BIOME_TINT_MARSH, vec3<f32>(0.30, 0.42, 0.44), wet);
  return vec4<f32>(tint, mix(0.7, 0.2, wet));
}

fn woodlandGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // Moss under the canopy, with patches of leaf litter.
  let litter = smoothstep(0.45, 0.70, valueNoise(worldXZ / 9.0));
  let litterFar = mix(litter, 0.35, smoothstep(140.0, 400.0, dist));
  let tint = mix(BIOME_TINT_WOODLAND, vec3<f32>(0.95, 0.72, 0.46), litterFar * 0.6);
  return vec4<f32>(tint, 0.6);
}

fn builtGround(worldXZ: vec2<f32>, dist: f32) -> vec4<f32> {
  // #764 FR2: a town from afar: grey roofs and roads over garden green, in
  // blocks of tens of metres. Never the field patchwork.
  let blocks = smoothstep(0.35, 0.65, valueNoise(worldXZ / 31.0));
  let blocksFar = mix(blocks, 0.5, smoothstep(300.0, 900.0, dist));
  let tint = mix(vec3<f32>(0.72, 0.86, 0.64), vec3<f32>(1.05, 0.98, 0.92), blocksFar);
  return vec4<f32>(tint, mix(0.7, 0.15, blocksFar));
}

// Mixes the six looks by weight. Patterns with no weight are skipped (no
// texture reads inside, so the branches are safe in non-uniform control flow).
fn biomeGround(
  biome: vec4<f32>,
  wood: f32,
  built: f32,
  inventedHedges: f32,
  worldXZ: vec2<f32>,
  dist: f32,
) -> vec4<f32> {
  let meadowW = max(0.0, 1.0 - biome.x - biome.y - biome.z - biome.w - wood - built);
  var acc = vec4<f32>(0.0);
  if (meadowW > 0.001) { acc = acc + meadowGround(worldXZ, dist) * meadowW; }
  if (biome.x > 0.001) { acc = acc + fieldsGround(worldXZ, dist, inventedHedges) * biome.x; }
  if (built > 0.001) { acc = acc + builtGround(worldXZ, dist) * built; }
  if (biome.y > 0.001) { acc = acc + scrubGround(worldXZ, dist) * biome.y; }
  if (biome.z > 0.001) { acc = acc + greenGround(worldXZ, dist) * biome.z; }
  if (biome.w > 0.001) { acc = acc + marshGround(worldXZ, dist) * biome.w; }
  if (wood > 0.001) { acc = acc + woodlandGround(worldXZ, dist) * wood; }
  // Low-frequency light and dark over a few hundred metres, so no biome is
  // one flat colour from the high camera.
  let broad = 0.86 + 0.28 * valueNoise(worldXZ / 180.0);
  return vec4<f32>(acc.rgb * broad, acc.a);
}

// #764 FR1/FR2 — one mask texel; 0 (unknown) outside the mask.
fn maskTexel(ij: vec2<i32>) -> u32 {
  let size = vec2<i32>(grass.maskSize);
  if (any(ij < vec2<i32>(0)) || any(ij >= size)) { return 0u; }
  return textureLoad(landCover, ij, 0).r;
}

// A class as weights: a = (fields, scrub, green, marsh), b = (woodland,
// built, hedge, known). Pasture is the meadow left over; unknown is not known.
struct ClassWeights {
  a: vec4<f32>,
  b: vec4<f32>,
};

fn classWeights(raw: u32) -> ClassWeights {
  var w: ClassWeights;
  w.a = vec4<f32>(0.0);
  w.b = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  switch (raw & 15u) {
    case 1u: { }
    case 2u: { w.a.x = 1.0; }
    case 3u: { w.b.x = 1.0; }
    case 4u, 6u, 7u: { w.a.y = 1.0; }
    case 5u, 9u, 11u: { w.a.w = 1.0; }
    case 8u: { w.b.y = 1.0; }
    case 10u: { w.b.z = 1.0; }
    default: { w.b.w = 0.0; }
  }
  return w;
}

// The mask's classes at a point, blended across the four nearest texels.
fn landCoverAt(worldXZ: vec2<f32>) -> ClassWeights {
  let f = (worldXZ - grass.maskOrigin) / grass.maskTexel - vec2<f32>(0.5);
  let base = floor(f);
  let t = f - base;
  let i = vec2<i32>(base);
  let c00 = classWeights(maskTexel(i));
  let c10 = classWeights(maskTexel(i + vec2<i32>(1, 0)));
  let c01 = classWeights(maskTexel(i + vec2<i32>(0, 1)));
  let c11 = classWeights(maskTexel(i + vec2<i32>(1, 1)));
  var w: ClassWeights;
  w.a = mix(mix(c00.a, c10.a, t.x), mix(c01.a, c11.a, t.x), t.y);
  w.b = mix(mix(c00.b, c10.b, t.x), mix(c01.b, c11.b, t.x), t.y);
  return w;
}

// A line `halfM` wide each side of 0, for a coordinate whose pixel covers `px`
// metres: softened to the pixel, and gone once it is far thinner than one, so
// joints never shimmer.
fn joint(d: f32, halfM: f32, px: f32) -> f32 {
  return (1.0 - smoothstep(halfM, halfM + max(px, 0.004), abs(d))) * clamp(halfM * 3.0 / max(px, 0.001), 0.0, 1.0);
}
// Signed metres to the nearest multiple of `period`.
fn toLine(x: f32, period: f32) -> f32 {
  return (fract(x / period + 0.5) - 0.5) * period;
}

// `meadow-flowers` — a flowering meadow: drifts a few metres across, each
// mostly one colour, of heads drawn one by one near the boat, then as
// clusters, then as the drift's tint, by the metres a pixel covers. `a` is
// how much of the grass they hide.
fn meadowFlowers(xz: vec2<f32>, px: f32) -> vec4<f32> {
  let drift = smoothstep(0.5, 0.72, valueNoise(xz / 7.3) + 0.35 * (valueNoise(xz / 2.1 + vec2<f32>(5.2, 1.7)) - 0.5));
  if (drift < 0.01) { return vec4<f32>(0.0); }
  let kind = valueNoise(xz / 12.7 + vec2<f32>(31.4, 8.6));
  var c = vec3<f32>(0.62, 0.62, 0.52);
  if (kind > 0.6) { c = vec3<f32>(0.34, 0.17, 0.40); } else if (kind > 0.42) { c = vec3<f32>(0.66, 0.46, 0.05); }
  let cell = floor(xz / 0.24);
  let jitter = vec2<f32>(hash12(cell + vec2<f32>(7.0, 3.0)), hash12(cell + vec2<f32>(2.0, 9.0))) * 0.5 + 0.25;
  let head = (1.0 - smoothstep(0.2, 0.3, length(fract(xz / 0.24) - jitter))) * step(hash12(cell), 0.55);
  let cluster = step(hash12(floor(xz / 0.8) + vec2<f32>(11.0, 4.0)), 0.4) * 0.45;
  let cover = mix(mix(head, cluster, smoothstep(0.03, 0.1, px)), 0.18, smoothstep(0.2, 0.8, px));
  return vec4<f32>(c, cover * drift);
}
// `terrain-heightmap` — true in the terrain mesh's own pipeline: what only a
// strip has (its shore, its cut-away sea) is compiled out of it. Hills fill
// far more of the frame than the strips, and without the `discard` the GPU
// can leave out what a nearer hill hides.
override TERRAIN: bool = false;

// A steep wall reads its shadow this far off its face: the rock let into it would shade it from behind.
const STEEP_SHADOW_OFFSET_M: f32 = 0.6;

@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  // Base palette: the pre-port damp-grass/dry-grass pair stays as a tint
  // so the triplanar albedo doesn't wash the bank into one neutral grey.
  let baseGreen = vec3<f32>(0.32, 0.42, 0.22);
  let baseDry = vec3<f32>(0.52, 0.49, 0.33);
  // Half-metre speckle; averaged out with distance for the same reason the
  // tile is (see `farTex` below).
  let speckleFar = smoothstep(60.0, 220.0, length(in.worldPos.xz - frame.camPos.xz));
  let paletteNoise = mix(hash12(floor(in.worldXZ * 2.0)), 0.5, speckleFar);
  let paletteTint = mix(baseGreen, baseDry, paletteNoise * 0.4);

  // #591-fu P0b: triplanar albedo port of pre-#542 `bankTriplanar.glsl`'s
  // grass/earth blend. Both tiles live in one atlas (grass left, earth
  // right); UVs tile every ~4 m so bricks of grass and earth don't
  // register as a seamless carpet.
  const GRASS_U_OFFSET: f32 = 0.0;
  const EARTH_U_OFFSET: f32 = 0.5;
  const HALF_U: f32 = 0.5;
  // #591-fu P2b: coarsen the tiling so grass/earth patches read as
  // metres-scale blobs at ride-view distance rather than averaging to a
  // soft gradient. 0.08 u/m means one atlas half covers ~12 m of bank,
  // close to Biketerra's visible patch size on medium chase cam. Both
  // UVs use the same world-space step so the two halves register.
  const BANK_TILE_FREQ: f32 = 0.08;
  let tileU = fract(in.worldXZ.x * BANK_TILE_FREQ) * HALF_U;
  let tileV = fract(in.worldXZ.y * BANK_TILE_FREQ);
  let grassUv = vec2<f32>(GRASS_U_OFFSET + tileU, tileV);
  let earthUv = vec2<f32>(EARTH_U_OFFSET + tileU, tileV);
  let grassTex = textureSample(bankAtlas, bankAtlasSampler, grassUv).rgb;
  var earthTex = vec3<f32>(0.0);
  if (!TERRAIN) { earthTex = textureSample(bankAtlas, bankAtlasSampler, earthUv).rgb; }

  // Shore mix: 0 at the water edge, 1 by ~2.5 m out — matches the pre-#542 scene's
  // `smoothstep(0.0, 2.5, vBankShoreDist)`. Near the shore the ground
  // reads as wet earth; past the band it reads as lush grass.
  let shoreDist = in.side.y;
  let shoreMix = smoothstep(0.0, 2.5, shoreDist);
  let camDist = length(in.worldPos.xz - frame.camPos.xz);
  // The metres a pixel covers, for the rock; taken here, in uniform control flow.
  let stepX = dpdx(in.worldPos);
  let stepY = dpdy(in.worldPos);
  // The atlas has no mip chain. Past the middle distance a 12 m tile is
  // sub-pixel and shimmers, so ease to its mean colour instead.
  let farTex = smoothstep(90.0, 320.0, camDist);
  // `bank-detail` draws its own clumps, which never repeat: the tile's dark
  // tufts under them read as camouflage, so most of its contrast goes.
  let grassCol = mix(grassTex, grass.grassMean, select(farTex, max(farTex, BANK_TILE_FLATTEN), BANK_DETAIL));
  // `shore-wet` — the soil at the water's edge is damp and dark, not dry sand.
  let soil = select(earthTex, earthTex * mix(WET_SOIL, vec3<f32>(1.0), smoothstep(0.4, WET_SAND_M, shoreDist)), SHORE_WET);
  var albedo = mix(soil, grassCol, shoreMix);
  // #725 FR5: the biome's own ground takes over from riverside grass across
  // the bank strip and covers the whole ground plane.
  // #764 FR2: where the map knows the land, its class decides the ground;
  // elsewhere (and with no mask, FR9) the route's biome bands do.
  var biome = in.biome;
  var wood = in.wood;
  var built = 0.0;
  var realHedge = 0.0;
  var inventedHedges = 1.0;
  var tidal = 0.0;
  var mapped = 0.0;
  if (grass.maskOn > 0.5) {
    let lc = landCoverAt(in.worldXZ);
    let known = lc.b.w;
    mapped = known;
    biome = biome * (1.0 - known) + lc.a;
    wood = wood * (1.0 - known) + lc.b.x;
    built = lc.b.y;
    realHedge = lc.b.z;
    let here = vec2<i32>(floor((in.worldXZ - grass.maskOrigin) / grass.maskTexel));
    let raw = maskTexel(here);
    // #764 FR6: seaward of the coastline there is no ground; the sea shows.
    // Where the water drawn is narrower than the sea mapped, that left a hole
    // with the sky in it: `shore-wet` draws the tidal flat between them. The
    // terrain mesh dips under the sea by itself: cut away, it left holes
    // along a shore the water does not quite reach.
    if (!TERRAIN && (raw & 15u) == 11u) {
      if (!SHORE_WET || shoreDist > TIDAL_FLAT_M * (0.7 + 0.6 * valueNoise(in.worldXZ / 13.0))) { discard; }
      tidal = 1.0;
    }
    inventedHedges = select(1.0, 0.0, (raw & 128u) != 0u);
  }
  var ground = biomeGround(biome, wood, built, inventedHedges, in.worldXZ, camDist);
  // #764 FR3: the map's hedges and tree rows as the dark hedge line.
  ground = vec4<f32>(mix(ground.rgb, vec3<f32>(0.36, 0.50, 0.33), realHedge * 0.85), mix(ground.a, 1.0, realHedge));
  let groundW = smoothstep(BIOME_BLEND_START_M, GROUND_SHORE_DIST_M, shoreDist);
  albedo = mix(albedo, mix(grass.grassMean, albedo, ground.a) * ground.rgb, groundW);
  // Palette-tint the albedo so a residential profile keeps the warm
  // sandstone tone and a wetland reads cool/green, same way the
  // triplanar tile is multiplied by `diffuseColor.rgb` on the pre-#542 side.
  albedo = albedo * paletteTint * 1.6;

  // #725 FR10 — the shoreline material along the water's edge: sand, reed,
  // gravel or rock (grass keeps the riverside earth-to-grass above), each
  // with its own texture of noise, fading out a few metres up the bank.
  // Mud rides in sand's slot, below zero (plan/bankShore.ts).
  let muddy = in.shore.x < 0.0;
  let shoreW = vec4<f32>(abs(in.shore.x), in.shore.yzw) * shoreBandWeight(shoreDist);
  let shoreSum = min(1.0, shoreW.x + shoreW.y + shoreW.z + shoreW.w);
  if (!TERRAIN && shoreSum > 0.001) {
    let near = 1.0 - farTex;
    let grain = mix(0.5, hash12(floor(in.worldXZ * 7.0)), near);
    let ripple = mix(0.5, hash12(floor(in.worldXZ * vec2<f32>(0.6, 1.8))), near);
    let stalks = mix(0.5, hash12(floor(in.worldXZ * vec2<f32>(9.0, 2.0))), near);
    let blotch = mix(0.5, hash12(floor(in.worldXZ * 0.7)), near);
    var sand = SHORE_SAND * (0.88 + 0.12 * ripple + 0.08 * grain);
    if (SHORE_WET) {
      // Wet to a wandering line up the beach; a mudflat gleams with puddles.
      let line = WET_SAND_M * (0.6 + 0.8 * valueNoise(in.worldXZ / 5.3));
      sand = select(sand * mix(WET_SAND_SHADE, 0.8, smoothstep(line * 0.5, line, shoreDist)),
        SHORE_MUD * (0.75 + 0.5 * valueNoise(in.worldXZ / vec2<f32>(1.7, 4.1)) + 0.12 * grain), muddy);
    }
    let reed = SHORE_REED * (0.7 + 0.6 * stalks);
    let gravel = SHORE_GRAVEL * (0.65 + 0.7 * grain);
    let rock = SHORE_ROCK * (0.7 + 0.5 * blotch + 0.15 * grain);
    let material = (sand * shoreW.x + reed * shoreW.y + gravel * shoreW.z + rock * shoreW.w) / max(shoreSum, 1e-4);
    albedo = mix(albedo, material, shoreSum);
  }

  // Macro-scale lushness noise (the pre-#542 scene's `bankMacroNoise`): a 64 m-grid
  // light/dark modulation so a long bank doesn't read as a repeating
  // 4 m stamp. Keeps near-camera texel density but adds metres-scale
  // variation.
  let macroN = 0.9 + 0.2 * hash12(floor(in.worldXZ * 0.015625));
  var col = albedo * macroN;

  // Biome-density grass modulation (#496 Phase 2, kept from the earlier
  // slice). Scales the colour, not the texture mix, so a wetter biome
  // boosts lushness without turning the shore wet-earth strip green.
  let tileMetres = max(grass.tileMetres, 1.0);
  let densityUv = in.worldXZ / tileMetres;
  let density = mix(textureSample(grassTile, grassSampler, densityUv).r, 0.5, farTex);
  let boost = mix(1.0, 0.72 + 0.56 * density, grass.strength);
  col = col * boost;
  // #1185 FR6 — the grass and bank follow the season the trees are in.
  col = seasonalGround(col, u32(grass.season + 0.5));
  // `ground-climate` — a dry climate's grass is straw and olive, not lawn:
  // the whole ground turns toward the dry tint by the route's dryness and
  // loses some green, and the bank-detail patches below spread wider.
  if (GROUND_CLIMATE) {
    col = climateDry(col, grass.dryness);
  }
  // `bank-detail` — real grass is not one green: it dries to straw in
  // patches, grows in darker clumps and is less saturated than a lawn
  // swatch. Three scales of value noise: dry patches (~20 m), clumps
  // (~2 m, near only: they fade with the texture past the middle
  // distance) and a tone wander (~60 m). Then pull the saturation back.
  if (BANK_FRINGE && !TERRAIN) {
    let fringeW = bankFringe(in.worldXZ, shoreDist, farTex) * (1.0 - shoreSum) * (1.0 - built);
    var long = seasonalGround(grass.grassMean * paletteTint * 1.6 * FRINGE_TINT, u32(grass.season + 0.5));
    if (GROUND_CLIMATE) {
      long = climateDry(long, grass.dryness);
    }
    let stalk = mix(0.5, hash12(floor(in.worldXZ * 11.0)), 1.0 - farTex);
    let tipped = mix(long, long * FRINGE_STRAW, step(0.78, stalk));
    col = mix(col, tipped * (0.6 + 0.8 * stalk), fringeW);
  }
  if (BANK_DETAIL) {
    let patchN = valueNoise(in.worldXZ / 19.0) * 0.7 + valueNoise(in.worldXZ / 7.0 + vec2<f32>(4.1, 9.3)) * 0.3;
    let dry = smoothstep(0.4, 0.66, patchN);
    col = mix(col, col * BANK_DRY_TINT, dry * select(BANK_DRY_SHARE, mix(BANK_DRY_SHARE, 0.9, grass.dryness), GROUND_CLIMATE));
    var clumps = 1.0;
    if (farTex < 1.0) { clumps = mix(1.0, 0.7 + 0.5 * valueNoise(in.worldXZ / 1.8 + vec2<f32>(2.7, 0.4)), 1.0 - farTex); }
    let wander = 0.9 + 0.2 * valueNoise(in.worldXZ / 61.0 + vec2<f32>(8.8, 3.3));
    col = col * clumps * wander;
    col = mix(vec3<f32>(dot(col, vec3<f32>(0.2126, 0.7152, 0.0722))), col, BANK_SATURATION);
  }
  // `ground-photo` — photographed grain, grass inland and wet earth at the
  // water, at two scales (the coarse one turned) so neither tile repeats in
  // step. Its mips average to 0.5, so it fades out by itself with distance.
  if (GROUND_PHOTO) {
    let turn = vec2<f32>(cos(GROUND_TURN), sin(GROUND_TURN));
    let turned = vec2<f32>(in.worldXZ.x * turn.x - in.worldXZ.y * turn.y, in.worldXZ.x * turn.y + in.worldXZ.y * turn.x);
    let fine = textureSample(groundDetail, groundDetailSampler, in.worldXZ / GROUND_TILE_FINE_M).rg;
    let coarse = textureSample(groundDetail, groundDetailSampler, turned / GROUND_TILE_COARSE_M).rg;
    col = col * groundGrain(mix(fine.y, fine.x, shoreMix), mix(coarse.y, coarse.x, shoreMix));
  }

  var rockBump = vec3<f32>(0.0);
  // `terrain-heightmap` — rock, wood, heath and snow by the land's slope and height (`plan/highland.ts`).
  if (TERRAIN) {
    let slope = length(in.normal.xz) / in.normal.y + 0.2 * (valueNoise(in.worldXZ / 14.0) - 0.5) + 0.16 * (valueNoise(in.worldXZ / 57.0) - 0.5);
    let over = in.worldPos.y - grass.treelineY + 160.0 * (valueNoise(in.worldXZ / 90.0) - 0.5);
    let weights = highlandWeights(slope, over, select(0.0, 1.0, grass.season > 2.5));
    // Crowns and tussocks; the rock has marks of its own (`rockSurface.ts`).
    var tufts = 0.5;
    if (camDist < 1500.0) { tufts = mix(valueNoise(in.worldXZ / 7.0), 0.5, smoothstep(500.0, 1500.0, camDist)); }
    let tone = 0.7 + 0.6 * mix(tufts, 0.5, weights.x);
    col = highlandColour(col / tone, weights, 1.0 - mapped) * tone;
    if (weights.x > 0.01) {
      let photo = rockPhoto(rockPhotoTex, groundDetailSampler, in.worldPos, normalize(in.normal), stepX, stepY);
      let stone = rockSurface(in.worldPos, 0.0, max(length(stepX), length(stepY)), photo);
      col = col * mix(vec3<f32>(1.0), stone.tone, weights.x * (1.0 - weights.z));
      rockBump = stone.bump * weights.x;
    }
  }
  // `house-grounds`, `mapped-ways`, `field-trails` (plan/groundPatchGrid.ts).
  // The derivatives are taken here because they need uniform control flow.
  let xzDx = dpdx(in.worldXZ);
  let xzDy = dpdy(in.worldXZ);
  if (GROUND_PATCHES) {
    // On the terrain a way runs over the hills, but not up a rock face.
    let laid = 1.0 - smoothstep(1.0, 1.5, select(0.0, length(in.normal.xz) / max(in.normal.y, 0.01), TERRAIN));
    col = mix(col, paintGroundPatches(col, in.worldXZ, xzDx, xzDy).rgb, laid);
  }

  // `grass-hue` — no greener than a plant is (scenery/grassHue.ts).
  if (GRASS_HUE) { col = naturalGreen(col); }
  if (SHORE_WET) { col = mix(col, SHORE_MUD * (0.75 + 0.5 * valueNoise(in.worldXZ / vec2<f32>(1.7, 4.1))), tidal); }

  // Metres a pixel covers across the shore, taken here because derivatives
  // need uniform control flow.
  let groundPx = fwidth(shoreDist);
  if (MEADOW_FLOWERS && grass.season < 1.5) {
    let meadow = max(0.0, 1.0 - biome.x - biome.y - biome.z - biome.w - wood - built) * groundW * (1.0 - shoreSum);
    if (meadow > 0.01) {
      // Seed heads first: a hay meadow is as much buff as green.
      col = mix(col, col * vec3<f32>(1.4, 1.16, 0.8), 0.7 * meadow * valueNoise(in.worldXZ / 3.4));
      let flowers = meadowFlowers(in.worldXZ, groundPx);
      col = mix(col, flowers.rgb, flowers.a * meadow);
    }
  }

  // #591-fu P2a: sky/ground hemisphere ambient + half-lambert, mirroring
  // the term `floraSolid.wgsl` and `sceneryMesh.wgsl` already use. The
  // bank is flat, so the geometric normal is (0, 1, 0) — `sky` always
  // reads 1 and the ground tint drops out, which is the right answer for
  // a horizontal surface facing up at the sky. The sun contribution is
  // half-lambert squared, modulated by the cascade shadow factor so a
  // fully-shadowed bank fragment carries just the hemisphere ambient.
  // #745 FR1: the bank climbs with the route's relief, so take the normal
  // from the surface itself (flat ground gives straight up).
  let faceN = normalize(cross(dpdy(in.worldPos), dpdx(in.worldPos)));
  var n = select(vec3<f32>(0.0, 1.0, 0.0), faceN * sign(faceN.y), abs(faceN.y) > 0.2);
  if (TERRAIN) {
    n = rockNormal(normalize(in.normal), rockBump);
  }
  let sun = normalize(frame.sunDir);
  let halfLambert = clamp(dot(n, sun) * 0.5 + 0.5, 0.0, 1.0);
  let sky = clamp(n.y * 0.5 + 0.5, 0.0, 1.0);
  // #730: the conditions tint the ambient and the sun; both are exactly 1
  // at Midday, so the shade below is the pre-#730 value there.
  let ambient = mix(vec3<f32>(0.22, 0.20, 0.18), vec3<f32>(0.42, 0.46, 0.52), sky) * lighting.ambient.rgb;
  // #1185 FR7 — a soft-edged shadow, held to GROUND_SHADOW_STRENGTH so the
  // shade under a tree is not black.
  var shadowAt = in.worldPos;
  if (TERRAIN) {
    shadowAt = shadowAt + normalize(in.normal) * STEEP_SHADOW_OFFSET_M * smoothstep(0.6, 1.4, length(in.normal.xz) / in.normal.y);
  }
  var lit = mix(1.0, sampleShadowSoft(shadowAt, in.viewZ), GROUND_SHADOW_STRENGTH);
  // #730 FR4: Overcast softens the shadow; strength 1 leaves it untouched.
  if (lighting.sun.w < 1.0) {
    lit = mix(1.0, lit, lighting.sun.w);
  }
  let shade = ambient + halfLambert * halfLambert * 0.75 * lit * lighting.sun.rgb;
  let shaded = col * shade;
  // Dissolve into the sky behind at the horizon (HORIZON_HAZE_WGSL).
  // On a high-relief course the land shows past the water's haze. Its bed
  // must not: it goes with the water over it, and where no water is drawn
  // over low land it is ground, not a hole.
  let bed = TERRAIN && in.worldPos.y < WATER_BED_Y;
  return vec4<f32>(applyFog(shaded, in.worldPos - frame.camPos), select(landAlpha(camDist, frame.fog.z), horizonAlpha(camDist), bed));
}
