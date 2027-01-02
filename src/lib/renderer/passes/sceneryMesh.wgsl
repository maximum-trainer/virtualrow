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
// #847 FR4 + #846 FR9 / #890 FR3 / #1040 FR1 — x: the season (0 spring,
// 1 summer, 2 autumn, 3 winter). y: window glow intensity for d-osm kit
// buildings (0 at midday, up to ~1.3 at dusk); fragments whose authored
// colour is the kit's sentinel blue emit against the ambient light so
// dusk windows read like windows, not flat tiles. z: AO strength, the
// mix factor applied as `shade *= mix(1.0, ao, aoStrength)`. Vertices
// whose source GLB does not carry a baked `_AO` read 1.0 from the
// shared default buffer, so z has no effect on unbaked kit rungs.
// w (#1146 FR1): the water state's wind strength, 0..1, for the sway.
@group(0) @binding(2) var<uniform> vegetation: vec4<f32>;
// `foliage-cards` — a leaf card's alpha test, and how much it sharpens per mip.
const LEAF_CARD_CUTOFF: f32 = 0.5;
const LEAF_CARD_MIP_SHARPEN: f32 = 0.3;
const CARD_EDGE_FROM: f32 = 5.0;
const CARD_EDGE_TO: f32 = 14.0;
// One record per instance (112 B, `SCENERY_INSTANCE_BYTES`). #1142 FR3 —
// `paint.x` is a scull blade's pattern code (0 none), `paint.y` its base and
// `paint.z` its accent colour, packed sRGB (`bladePattern.ts`). `tint.rgb` is
// the colour, `tint.a` how far the authored colour moves to it; `fx.x` is
// the opacity, `fx.y` a lime fresnel rim, `fx.z` how flat (unshaded) the
// tint is, `fx.w` the share of the distance haze it takes. The race ghost (#728 FR2) and the fleet's hulls (#713 D3a) set them;
// everything else draws as authored (tint.a 0, fx.x 1).
struct SceneryInstance {
  model: mat4x4<f32>,
  tint: vec4<f32>,
  fx: vec4<f32>,
  paint: vec4<f32>,
};
@group(1) @binding(1) var<storage, read> instances: array<SceneryInstance>;
// #726 VP-08 FR3 — per mesh: x the frame time it was registered, y the fade
// length in seconds, z the visibility distance beyond which there is no
// fade (`sceneryReveal.ts` holds the same curve on the CPU).
// #1146 FR1 — `motion.x` the mesh's sway kind (0 none, 1 crown, 2 plant,
// 3 flag; `plan/sceneryWind.ts`); y..z (#1184 FR1) a far rung's fade-in
// band in metres (0 for none); w reserved.
struct MeshParams {
  reveal: vec4<f32>,
  motion: vec4<f32>,
};
@group(1) @binding(2) var<uniform> meshParams: MeshParams;
// `scenery-pbr` — a window pane: the room behind it (dark, faintly cool),
// and the least share of the sky it reflects seen square-on.
const GLASS_TINT = vec3<f32>(0.035, 0.042, 0.05);
// `scenery-pbr` — gelcoat: a clear-coat's roughness, the dark river it
// mirrors below the horizon, and how much of the sky it shows (at least a
// sheen face-on, never all of it).
const GLOSS_ROUGHNESS = 0.18;
const GLOSS_WATER = vec3<f32>(0.05, 0.09, 0.09);
const GLOSS_REFLECT_MIN = 0.06;
const GLOSS_REFLECT_MAX = 0.8;
// The kit's sentinel glass, `OSM_COM_GLAZE` #2048A8, reaches the shader as
// its linear value (0.014, 0.065, 0.392): the loader passes baseColorFactor
// through. The sRGB-valued test this replaced (b > 0.5) matched nothing, so
// the dusk window glow never lit. The ratios keep FREMONT_BLUE (0.013,
// 0.078, 0.254), the kit's next-bluest colour, out. Twin: isKitWindowColour.
const WINDOW_MIN_B = 0.3;
const WINDOW_B_OVER_G = 4.5;
const WINDOW_B_OVER_R = 10.0;
const GLASS_REFLECT_MIN = 0.3;
// `town-furniture` — a lit lantern's colour and its strength against the dusk glow.
// `puppet-rower` — value noise for the grain of the figure's timber and cloth.
fn crewHash(p: vec2<f32>) -> f32 {
  return fract(sin(dot(p, vec2<f32>(127.1, 311.7))) * 43758.5453);
}
fn crewNoise(p: vec2<f32>) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(crewHash(i), crewHash(i + vec2<f32>(1.0, 0.0)), u.x), mix(crewHash(i + vec2<f32>(0.0, 1.0)), crewHash(i + vec2<f32>(1.0, 1.0)), u.x), u.y);
}
// The figure's timber: long straight veins that turn from honey to red-brown
// (a change of hue, not only of light), a slow drift, and open pores close up.
// `uv` is metres along and across the grain; it never closes into rings.
fn timberTone(uv: vec2<f32>, near: f32, closeUp: f32) -> vec3<f32> {
  let v = uv.y + 0.006 * (crewNoise(uv * vec2<f32>(5.0, 9.0) + 3.0) - 0.5);
  let vein = crewNoise(vec2<f32>(uv.x * 1.7, v * 175.0)) * 0.6 + crewNoise(vec2<f32>(uv.x * 4.0 + 17.0, v * 430.0)) * 0.4;
  let late = smoothstep(0.30, 0.88, vein);
  let drift = crewNoise(uv * vec2<f32>(3.0, 14.0) + 41.0) - 0.5;
  let pore = smoothstep(0.70, 0.86, crewNoise(vec2<f32>(uv.x * 48.0, v * 820.0)));
  let grain = mix(vec3<f32>(1.10, 1.09, 1.06), vec3<f32>(0.66, 0.50, 0.36), late * 0.55);
  return mix(vec3<f32>(1.0), grain * (1.0 + 0.22 * drift), near) * (1.0 - 0.34 * closeUp * pore);
}
// Gouge marks: shallow scoops a thumb wide, longer along the grain. Gives the
// slope along `uv`, and how far (0 to 1) the point is from its scoop's middle.
const GOUGE_M = vec2<f32>(0.034, 0.017);
const GOUGE_DEPTH_M = 0.0042;
fn gougeMarks(uv: vec2<f32>) -> vec3<f32> {
  let q = uv / GOUGE_M;
  let cell = floor(q);
  var best = vec2<f32>(9.0);
  for (var i = -1; i <= 1; i++) {
    for (var j = -1; j <= 1; j++) {
      let c = cell + vec2<f32>(f32(i), f32(j));
      let d = q - c - 0.5 - 0.7 * (vec2<f32>(crewHash(c), crewHash(c + 57.0)) - 0.5);
      if (dot(d, d) < dot(best, best)) { best = d; }
    }
  }
  return vec3<f32>(2.0 * GOUGE_DEPTH_M * best / GOUGE_M, clamp(dot(best, best) * 1.8, 0.0, 1.0));
}
// Turf on the rock as the bank's ground beside it in the sun and, by the second
// number, in the shade; it holds up to the slope of the third. Then the kit's
// CLIFF where stone shows through; both linear.
const ROCK_TURF: vec3<f32> = vec3<f32>(0.042, 0.135, 0.02);
const ROCK_TURF_SHADOW: f32 = 0.65;
const ROCK_TURF_UP: f32 = 0.5;
const ROCK_STONE: vec3<f32> = vec3<f32>(0.254, 0.223, 0.168);
const LAMP_LIGHT: vec3<f32> = vec3<f32>(1.0, 0.82, 0.5);
const LAMP_GLOW: f32 = 1.6;
// The dusk glow by room: the cell size, metres, and the share lit.
const ROOM_M = 3.0;
const ROOMS_LIT = 0.4;
// `glass-variety` — by day each pane reflects its own share of the sky (a
// sash ajar, a pane not quite plumb), and about one in five shows drawn
// blinds, pale and dull, so a facade is not one sheet of sky. A pane is
// told apart by the id the decoder gave it (`markWindowPanes`, uv.x) and
// the building by its seed, so no pane is split and no two copies match.
const GLASS_REFLECT_SPREAD = 0.45;
const GLASS_BLINDS = 0.2;
const GLASS_BLIND_TINT = vec3<f32>(0.30, 0.28, 0.25);
const GLASS_BLIND_REFLECT = 0.35;
// `window-detail` — the room behind a pane by day: how bright against the
// light outside, how far back the window's light reaches (m), the floor it
// falls to, the share the glass reflects of what it did, curtains' share of
// rooms and their light, and the room colour's weight in the dusk glow.
const WD_ROOM_DAYLIGHT = 0.32;
const WD_ROOM_FALL_M = 2.2;
const WD_ROOM_BACK = 0.25;
const WD_REFLECT = 0.8;
const WD_CURTAINS = 0.3;
const WD_CLOTH_LIGHT = 1.5;
const WD_BLIND_LIGHT = 2.2;
const WD_ROOM_GLOW = 1.6;
// #846 FR5 — the mesh's albedo texture (1×1 white for a flat-colour mesh);
// a vertex samples it where its `uv.z` is 1.
@group(1) @binding(3) var albedoTex: texture_2d<f32>;
@group(1) @binding(4) var albedoSampler: sampler;

struct VsIn {
  @location(0) position: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) color: vec4<f32>,
  @location(3) uv: vec3<f32>,
  // #1040 FR1 — baked ambient occlusion in [0, 1]. The default vertex
  // buffer is filled with 1.0 so an unbaked kit rung renders unchanged.
  @location(4) ao: f32,
};

struct VsOut {
  // `foliage-cards` — invariant, so the cut-out pre-pass and the lit pass
  // (depth test `equal`) land on the very same depth.
  @builtin(position) @invariant clip: vec4<f32>,
  @location(0) worldNormal: vec3<f32>,
  @location(1) worldDist: f32,
  @location(2) color: vec4<f32>,
  @location(3) toCamera: vec3<f32>,
  @location(4) @interpolate(flat) instance: u32,
  @location(5) worldPos: vec3<f32>,
  @location(6) viewZ: f32,
  @location(7) uv: vec3<f32>,
  // #847 FR3 — the tree's seed from where it stands (−1..1).
  @location(8) @interpolate(flat) treeSeed: f32,
  // #1040 FR1 — the vertex's baked AO, interpolated across the primitive.
  @location(9) ao: f32,
  // `masonry-palette` / `roof-palette` — the recolour as a factor on the
  // albedo. The vertex colour stays authored: dividing it by the regional
  // multiplier pushed a dark brick's wall past 1, where the fragment's
  // stone-trim and glazing tests read it as stone or glass (cyan walls).
  @location(10) recolour: vec3<f32>,
};

@vertex
fn vs_main(in: VsIn, @builtin(instance_index) ii: u32) -> VsOut {
  let model = instances[ii].model;
  let foot = model[3].xyz;
  let seed = treeSeed(foot.x, foot.z);
  // #1146 FR1 — crowns, reeds and flags sway in the wind. A leaf is a
  // vertex the decoder coded 2 (deciduous) or 3 (evergreen) in uv.z.
  // A `foliage-cards` leaf card is coded 6 or 7 (leaf code + 4).
  let leafVertex = (in.uv.z > 1.5 && in.uv.z < 3.5) || in.uv.z > 5.5;
  let rest = model * vec4<f32>(in.position, 1.0);
  let world = vec4<f32>(rest.xyz + scenerySway(meshParams.motion.x, vegetation.w, frame.time, rest.xyz, foot, leafVertex, seed), 1.0);
  // #1323 — normals by the cofactor of the model's 3x3, not the model
  // itself: a ramp piece is stretched in height and sheared to its slope,
  // and only the inverse-transpose keeps its faces lit the way they face.
  // Same direction as `model * n` for a rotation with a uniform scale.
  let c0 = model[0].xyz;
  let c1 = model[1].xyz;
  let c2 = model[2].xyz;
  // The cofactor is det · inverse-transpose: fold the determinant's sign
  // back in so a mirrored instance's normals still face out.
  let det = dot(c0, cross(c1, c2));
  let n = mat3x3<f32>(cross(c1, c2), cross(c2, c0), cross(c0, c1)) * in.normal * select(1.0, -1.0, det < 0.0);

  var out: VsOut;
  out.clip = frame.viewProj * world;
  out.worldNormal = normalize(n);
  let d = world.xyz - frame.camPos;
  out.worldDist = length(vec3<f32>(d.x, 0.0, d.z));
  out.color = in.color;
  out.recolour = vec3<f32>(1.0);
  // `masonry-palette` / `roof-palette` — another brick or render for a
  // share of walls, another tile or slate for a share of roofs. Everything
  // they read is per vertex (the authored colour, the regional multiplier,
  // the normal, the building's seed), so they run here, not per pixel. A
  // terrace instance recolours as one (its houses part only per pixel).
  let pp = instances[ii].paint;
  if ((MASONRY_PALETTE || ROOF_PALETTE) && pp.x < 0.5 && pp.w > 0.5 && in.uv.z < 0.5) {
    let c = in.color.rgb;
    let glazingV = c.b > WINDOW_MIN_B && c.b > c.g * WINDOW_B_OVER_G && c.b > c.r * WINDOW_B_OVER_R;
    let codeV = u32(pp.w + 0.5);
    let industrialV = (codeV / KIT_INDUSTRIAL_BIT) % 2u == 1u;
    let roofV = (codeV % KIT_INDUSTRIAL_BIT) / 32u > 0u;
    let ny = out.worldNormal.y;
    let lane = select(pp.z, pp.y, ny > 0.6);
    let base = c * select(vec3<f32>(1.0), unpackRegionalMul(lane), lane > 0.5);
    // `stone-trim` — cornices, bands, bays and surrounds in the kit's stone
    // (`OSM_RES_TRIM`, linear 0.89 0.84 0.72: no wall in a recoloured profile
    // is lighter than 0.58 on a channel) stay stone, not the wall's brick.
    let trimV = STONE_TRIM && min(c.r, min(c.g, c.b)) > STONE_TRIM_MIN;
    // `roof-gardens` — the terrace shrubs' leaf (`OSM_PLANT`) stays green.
    let plantV = ROOF_GARDENS && c.g > c.r * PLANT_G_OVER_R && c.g > c.b * PLANT_G_OVER_B;
    if (!glazingV && !industrialV && !trimV && !plantV) {
      // Walls only: a mansard's steep slate (normal y about 0.35) is roof.
      if (MASONRY_PALETTE && abs(ny) < 0.25) {
        out.recolour = masonryRecolour(base, seed) / max(base, vec3<f32>(1e-3));
      } else if (ROOF_PALETTE && abs(ny) >= 0.25 && roofV) {
        // Tile or slate is the region's roof colour (paint.y), even on a
        // mansard's steep slope, which is painted in the wall's lane.
        let roofC = c * select(vec3<f32>(1.0), unpackRegionalMul(pp.y), pp.y > 0.5);
        out.recolour = roofRecolour(base, seed, roofC.r > roofC.b * 1.3) / max(base, vec3<f32>(1e-3));
      }
    }
  }
  out.toCamera = frame.camPos - world.xyz;
  out.instance = ii;
  out.worldPos = world.xyz;
  out.viewZ = -(frame.view * world).z;
  out.uv = in.uv;
  out.treeSeed = seed;
  out.ao = in.ao;
  return out;
}

// The reveal and far-rung fades' screen door: interleaved gradient noise on
// the pixel. Fixed, it is a checkerboard that TAA cannot soften (seen on the
// far hills' edges, reports/gfx/surv12). `taa` shifts it every frame by the
// projection's sub-pixel jitter (8 Halton phases, `engine/taa.ts`), so the
// history averages it into a fade. Without TAA the jitter is 0 and the
// pattern stays still: no flicker. Both passes see the same projection, so
// the pre-pass and the lit pass cut the same pixels.
fn ditherNoise(clip: vec2<f32>) -> f32 {
  var px = floor(clip);
  if (TEMPORAL_DITHER) {
    px = px + floor(fract(frame.proj[2].xy * 4096.0) * 64.0);
  }
  return fract(52.9829189 * fract(0.06711056 * px.x + 0.00583715 * px.y));
}

// `foliage-cards` — every fragment the lit pass throws away outside
// alpha-to-coverage: a winter twig gap, a card's cut-out, the reveal and
// far-rung dithers. The pre-pass (`fs_cutout`) lays down depth by it,
// `winter-bare` — the share of a winter crown's leaf cells kept near the
// camera (the default keeps WINTER_LEAF_SHARE), and their shade: what is left
// reads as dark twig clusters with the branches showing through. The fill
// back to a solid twig haze with distance is unchanged.
const WINTER_BARE_SHARE: f32 = 0.12;
const WINTER_TWIG_SHADE: f32 = 0.55;
fn winterCrownKept(p: vec3<f32>, dist: f32) -> bool {
  if (!WINTER_BARE) { return winterLeafKept(p, dist); }
  return winterCellHash(p) <= WINTER_BARE_SHARE + (1.0 - WINTER_BARE_SHARE) * smoothstep(WINTER_FILL_NEAR_M, WINTER_FILL_FAR_M, dist);
}
// `card-edge` — a leaf card seen nearly edge-on smears its leaves into one
// long blade. Its texels are then stretched one way: this is the ratio of the
// squared footprint to its area, 2 for a card facing the eye and rising as it
// turns away. The leaves shrink out of the card before the smear shows. Not on
// an evergreen's cards: reeds and grass are upright blades already, seen
// edge-on all along a bank, and a belt of them thinned away.
fn cardEdgeOn(alpha: f32, uvDx: vec2<f32>, uvDy: vec2<f32>) -> bool {
  if (!CARD_EDGE) { return false; }
  let area = abs(uvDx.x * uvDy.y - uvDx.y * uvDy.x);
  let stretch = (dot(uvDx, uvDx) + dot(uvDy, uvDy)) / max(area, 1e-6);
  return alpha * (1.0 - smoothstep(CARD_EDGE_FROM, CARD_EDGE_TO, stretch)) < LEAF_CARD_CUTOFF;
}
// so the lit pass can test `equal` and light each pixel once.
fn cutAway(in: VsOut, alpha: f32, uvDx: vec2<f32>, uvDy: vec2<f32>) -> bool {
  let card = in.uv.z > 5.5;
  let leaf = (in.uv.z > 1.5 && in.uv.z < 3.5) || card;
  let evergreen = leaf && ((in.uv.z > 2.5 && in.uv.z < 3.5) || in.uv.z > 6.5);
  let season = u32(vegetation.x + 0.5);
  if (leaf && season == 3u && !evergreen && !winterCrownKept(in.worldPos, in.worldDist)) {
    return true;
  }
  if (card && !evergreen && cardEdgeOn(alpha, uvDx, uvDy)) { return true; }
  if (card && !CARD_A2C) {
    let mip = max(0.0, 0.5 * log2(max(dot(uvDx, uvDx), dot(uvDy, uvDy))));
    if (alpha * (1.0 + mip * LEAF_CARD_MIP_SHARPEN) < LEAF_CARD_CUTOFF) {
      return true;
    }
  }
  let reveal = meshParams.reveal;
  var revealA = select(clamp((frame.time - reveal.x) / reveal.y, 0.0, 1.0), 1.0, in.worldDist > reveal.z);
  if (reveal.w > 0.0) {
    revealA = min(revealA, clamp((reveal.w - in.worldDist) / (0.2 * reveal.w), 0.0, 1.0));
  }
  let fadeIn = meshParams.motion.yz;
  let fadeInA = select(1.0, clamp((in.worldDist - fadeIn.x) / max(fadeIn.y - fadeIn.x, 1e-3), 0.0, 1.0), fadeIn.y > 0.0);
  if (revealA < 1.0 || fadeInA < 1.0) {
    let noise = ditherNoise(in.clip.xy);
    if (noise >= revealA || (1.0 - noise) > fadeInA) {
      return true;
    }
  }
  return false;
}

// `foliage-cards` — the depth-only pre-pass for meshes with leaf cards.
@fragment
fn fs_cutout(in: VsOut) -> @location(0) vec4<f32> {
  let texelA = textureSample(albedoTex, albedoSampler, in.uv.xy);
  let atlasTexels = vec2<f32>(textureDimensions(albedoTex));
  let uvDx = dpdx(in.uv.xy) * atlasTexels;
  let uvDy = dpdy(in.uv.xy) * atlasTexels;
  if (cutAway(in, texelA.a, uvDx, uvDy)) {
    discard;
  }
  return vec4<f32>(0.0);
}

@fragment
fn fs_main(in: VsOut) -> @location(0) vec4<f32> {
  // #846 FR5 — sampled before any discard (uniform control flow); a
  // flat-colour vertex (uv.z 0) keeps its colour.
  let texelA = textureSample(albedoTex, albedoSampler, in.uv.xy);
  let texel = texelA.rgb;
  // `foliage-cards` — how many atlas texels this pixel covers, for the
  // card's alpha test below (taken here, in uniform control flow).
  let atlasTexels = vec2<f32>(textureDimensions(albedoTex));
  let uvDx = dpdx(in.uv.xy) * atlasTexels;
  let uvDy = dpdy(in.uv.xy) * atlasTexels;
  let cardAlphaWidth = fwidth(texelA.a);
  // #1194 FR5 — world-space derivatives for the material atlas's
  // textureSampleGrad below, taken here in uniform control flow.
  let dWx = dpdx(in.worldPos);
  let dWy = dpdy(in.worldPos);
  // `window-detail` — a window pane's frame and the room behind it, worked
  // out here, where the derivatives are taken and little else is live: the
  // whole of it in the glass branch below cost the pass 0.15-0.25 ms in
  // registers (reports/gfx/wdx, wd4). What goes down is the frame and bars'
  // coverage and `wdRoom`: the room's colour before light (rgb) and what the
  // glass keeps of its reflection (w; 0 for no detail).
  //
  // The pane's size in metres: the world position's screen derivatives
  // solved for its (u, v) tangents (`markWindowPanes`), exact on a flat quad
  // whatever the kit's units or the instance's stretch.
  let paneDx = dpdx(in.uv.xy);
  let paneDy = dpdy(in.uv.xy);
  // `terrace-units` — a kit building's seed, per house on a terrace (one
  // instance draws two or three houses); the instance's own elsewhere.
  var bSeed = in.treeSeed;
  if (TERRACE_UNITS && in.uv.z < 0.5 && instances[in.instance].paint.w > 0.5) {
    bSeed = buildingSeed(u32(instances[in.instance].paint.w + 0.5), in.worldPos, instances[in.instance].model, in.treeSeed);
  }
  var frameK = 0.0;
  var surroundK = 0.0;
  // `window-reveals` — the wall turned in round the glass: coverage and its light.
  var revealK = 0.0;
  // The side of a pane's glass block (it stands 0.2 m proud for the depth
  // buffer), seen edge-on at a slant: drawn as the reveal, not dark glass.
  var paneSide = false;
  var revealSide = 1.0;
  var wdRoom = vec4<f32>(0.0);
  if (WINDOW_DETAIL && SCENERY_PBR && in.uv.z == 0.0 && in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R) {
    let vScale = 1.0 / (1.0 - 2.0 * PANE_V_PAD);
    let du = vec2<f32>(paneDx.x, paneDy.x);
    let dv = vec2<f32>(paneDx.y, paneDy.y) * vScale;
    let det = du.x * dv.y - dv.x * du.y;
    if (abs(det) > 1e-12) {
      let tu = (dWx * dv.y - dWy * dv.x) / det;
      let tv = (dWy * du.x - dWx * du.y) / det;
      var W = length(tu);
      var H = length(tv);
      let curtain = CURTAIN_WALL && H > CURTAIN_MIN_H && H < 600.0 && W < 600.0;
      paneSide = WINDOW_REVEALS && !curtain && min(W, H) <= 0.25 && max(W, H) < 30.0;
      if (W > 0.25 && H > 0.25 && ((W < 60.0 && H < 30.0) || curtain)) {
        var x = clamp(in.uv.x, 0.0, 1.0) * W;
        var y = clamp((fract(in.uv.y) - PANE_V_PAD) * vScale, 0.0, 1.0) * H;
        let fp = max(length(dWx), length(dWy));
        // `curtain-wall` — a tower's glass cut into its grid, each cell a pane.
        var cellKey = 0.0;
        var spandrel = 0.0;
        if (curtain) {
          let cc = curtainCell(x, y, W, H);
          x = cc[0].x;
          y = cc[0].y;
          W = cc[0].z;
          H = cc[1].x;
          cellKey = cc[1].y * 0.0371 + cc[1].z * 0.1173;
          spandrel = clamp((CURTAIN_SPANDREL_M - y) / max(fp, 1e-4) + 0.5, 0.0, 1.0);
        }
        // `window-surrounds` — a historic window's stone on the pane's outer
        // band (not a works', nor a ribbon pane), the frame inside it.
        var fx = x;
        var fy = y;
        var fW = W;
        var fH = H;
        if (WINDOW_SURROUNDS && !curtain && (u32(instances[in.instance].paint.w + 0.5) / KIT_INDUSTRIAL_BIT) % 2u == 0u) {
          let sStyle = surroundStyleOf(bSeed);
          let ins = surroundInsets(W, H, sStyle);
          surroundK = windowSurround(x, y, W, H, fp, ins, sStyle);
          fx = x - ins.x;
          fy = y - ins.z;
          fW = W - ins.x - ins.y;
          fH = H - ins.z - ins.w;
        }
        // `window-reveals` — inside the stone (or the pane's edge), the
        // reveal: sill lit, head shaded, the jamb the sun falls on lit; the
        // frame stands inside it.
        if (WINDOW_REVEALS && !curtain) {
          let rv = revealBand(fx, fy, fW, fH, fp, dot(normalize(frame.sunDir), tu / W));
          revealK = rv.x;
          revealSide = rv.y;
          fx = fx - rv.z;
          fy = fy - rv.z;
          fW = fW - 2.0 * rv.z;
          fH = fH - 2.0 * rv.z;
        }
        frameK = windowFrame(fx, fy, fW, fH, fp, windowStyleOf(bSeed), W, H);
        // The room (interior mapping): the view ray in the pane's frame, x
        // along the wall (as u runs), y up, z into the room.
        let nP = normalize(in.worldNormal);
        let ray = -normalize(in.toCamera);
        let dRoom = vec3<f32>(dot(ray, tu / W), dot(ray, tv / H), -dot(ray, nP));
        let wdPane = (floor(in.uv.y) + 0.5) / PANE_ID_BUCKETS + cellKey;
        let roomH = fract(sin(wdPane * 61.3 + bSeed * 23.9) * 31718.927);
        let room = windowRoom(x, y, dRoom, W, H, roomH);
        var col = room.rgb * (WD_ROOM_BACK + (1.0 - WD_ROOM_BACK) * exp(-room.w / WD_ROOM_FALL_M));
        var keep = WD_REFLECT;
        // At the glass: curtains drawn to the sides in some rooms, a roller
        // blind part way down in others (`glass-variety`'s blinds).
        let ph = fract(sin(wdPane * 91.7 + bSeed * 37.3) * 43758.5453);
        if (WINDOW_CURTAINS) {
          // `window-curtains` — each pane dressed: bare, side curtains, nets,
          // a blind or drawn; cloth covers the room and cuts the reflection.
          let dr = windowDressing(x, y, W, H, fract(roomH * 5.3), ph);
          col = mix(col, dr.rgb * WD_CLOTH_LIGHT, dr.w);
          keep = keep * (1.0 - dr.w * (1.0 - CLOTH_REFLECT));
        } else if (fract(roomH * 5.3) < WD_CURTAINS) {
          let cw = W * (0.1 + 0.12 * fract(roomH * 9.1));
          if (x < cw || x > W - cw) {
            let ck = u32(floor(fract(roomH * 2.9) * 5.0));
            var cloth = vec3<f32>(0.62, 0.57, 0.48);
            if (ck == 1u) { cloth = vec3<f32>(0.34, 0.08, 0.07); }
            if (ck == 2u) { cloth = vec3<f32>(0.08, 0.10, 0.22); }
            if (ck == 3u) { cloth = vec3<f32>(0.30, 0.30, 0.16); }
            if (ck == 4u) { cloth = vec3<f32>(0.40, 0.40, 0.42); }
            col = cloth * WD_CLOTH_LIGHT * (1.0 - 0.25 * (1.0 - smoothstep(0.01, 0.05, fp)) * (0.5 + 0.5 * sin(x * 38.0)));
          }
        }
        if (!WINDOW_CURTAINS && GLASS_VARIETY && ph < GLASS_BLINDS && y > H * (1.0 - mix(0.25, 1.0, fract(ph * 13.7)))) {
          col = GLASS_BLIND_TINT * WD_BLIND_LIGHT;
          keep = keep * GLASS_BLIND_REFLECT;
        }
        // The glass sits back in the wall: the head and the jambs shade it.
        let reveal = mix(0.5, 1.0, smoothstep(0.0, 0.3, H - y)) * mix(0.75, 1.0, smoothstep(0.0, 0.12, min(x, W - x)));
        // A curtain wall's spandrel: glass over a dark panel at each floor.
        col = mix(col, CURTAIN_SPANDREL, spandrel);
        keep = mix(keep, WD_REFLECT * CURTAIN_SPANDREL_REFLECT, spandrel);
        wdRoom = vec4<f32>(col * reveal, keep * mix(0.7, 1.0, reveal));
      }
    }
  }
  // `industrial-cladding` — a works' wall as wall * w + rgb, worked out here
  // where few values are live: in the kit block it cost a wall-filled
  // close-up 0.26 ms in registers (reports/gfx/ic2). Identity elsewhere.
  var icAffine = vec4<f32>(0.0, 0.0, 0.0, 1.0);
  var shopGlass = false;
  // `shop-glass` — the shopfront's glass coverage and its shop's hash.
  var shopG = vec2<f32>(0.0);
  // `ground-shops` shares the slot: a works has no shops.
  let codeI = u32(instances[in.instance].paint.w + 0.5);
  let worksI = INDUSTRIAL_CLADDING && (codeI / KIT_INDUSTRIAL_BIT) % 2u == 1u;
  let shopsI = GROUND_SHOPS && (codeI / KIT_SHOPS_BIT) % 2u == 1u;
  // `curtain-wall` — a glass-office wall as its grid (not a works, no shops).
  let curtainI = CURTAIN_WALL && !worksI && !shopsI && (codeI % KIT_INDUSTRIAL_BIT) % 32u == CURTAIN_GLASS_OFFICE;
  if (curtainI && in.uv.z < 0.5) {
    let nC = normalize(in.worldNormal);
    let glazingC = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
    // Not the parapet: the top band under a marked eave keeps its own wall.
    let eaveC = select(1e3, in.uv.y * length(instances[in.instance].model[1].xyz), abs(in.uv.x - WALL_EAVE_MARK) < 0.5);
    if (nC.y <= 0.6 && !glazingC && eaveC > CURTAIN_PARAPET_M) {
      let uC = select(in.worldPos.x * sign(nC.z), -in.worldPos.z * sign(nC.x), abs(nC.x) > abs(nC.z));
      icAffine = curtainFacade(uC, in.worldPos.y - instances[in.instance].model[3].y, max(length(dWx), length(dWy)), bSeed);
    }
  }
  if ((worksI || shopsI) && in.uv.z < 0.5) {
    let nI = normalize(in.worldNormal);
    if (nI.y <= 0.6) {
      var uI = select(in.worldPos.x, in.worldPos.z, abs(nI.x) > abs(nI.z));
      // `shop-fit` — u runs to the viewer's right on every face, so a sign
      // does not read mirrored on half the walls.
      if (SHOP_FIT && shopsI) {
        uI = select(in.worldPos.x * sign(nI.z), -in.worldPos.z * sign(nI.x), abs(nI.x) > abs(nI.z));
      }
      // `shop-fit` — the shop storey in the model's own height (within
      // 0.85–1.2), so a house drawn squat keeps its first-floor windows clear.
      let yI = (in.worldPos.y - instances[in.instance].model[3].y) / select(1.0, clamp(length(instances[in.instance].model[1].xyz), SHOP_FIT_MIN, SHOP_FIT_MAX), SHOP_FIT && shopsI);
      let fpI = max(length(dWx), length(dWy));
      // An if, not a select: a select would run both.
      if (worksI) {
        icAffine = industrialCladding(uI, yI, fpI, in.treeSeed);
      } else if (yI < 3.8 + fpI) {
        icAffine = groundShops(uI, yI, fpI, bSeed);
        // `street-doors` — a building left without shops gets its front doors.
        if (STREET_DOORS) {
          // Identity on a shop building: its own shop test inside.
          let sd = streetDoors(uI, yI, fpI, bSeed);
          icAffine = select(icAffine, sd, sd.w < 1.0 || sd.r + sd.g + sd.b > 0.0);
        }
        // The kit's own ground-floor windows give way to the shopfront.
        shopGlass = abs(icAffine.w - 1.0) > 1e-3 || icAffine.r + icAffine.g + icAffine.b > 1e-3;
        if (SHOP_GLASS) {
          shopG = gsGlass(uI, yI, fpI, bSeed);
        }
      }
    }
  }
  // A leaf card (uv.z 6 deciduous, 7 evergreen) samples the leaf atlas too.
  let card = in.uv.z > 5.5;
  let textured = (in.uv.z > 0.5 && in.uv.z < 1.5) || card;
  var albedo = in.color.rgb * in.recolour * select(vec3<f32>(1.0), texel, textured);
  // `eave-shade` — the share of the sun an eave leaves its wall (below).
  var eaveSun = 1.0;
  // #847 FR3/FR4 — a kit tree's leaves (uv.z 2 deciduous, 3 evergreen):
  // the species crown, nudged per tree, in the season.
  let leaf = (in.uv.z > 1.5 && in.uv.z < 3.5) || card;
  let evergreen = leaf && ((in.uv.z > 2.5 && in.uv.z < 3.5) || in.uv.z > 6.5);
  // #1142 FR3 — a scull blade (uv.z 4, uv.xy along / across the spoon)
  // wears its instance's club colours: base, accent and pattern.
  let paint = instances[in.instance].paint;
  if (in.uv.z > 3.5 && in.uv.z < 4.5 && paint.x > 0.5) {
    let accent = bladeAccentAt(u32(paint.x + 0.5), in.uv.xy);
    albedo = select(unpackSrgbLinear(paint.y), unpackSrgbLinear(paint.z), accent);
  }
  // #1142 FR1 — a carbon loom (uv.z 5, uv.xy along / around the shaft in
  // weave cells): a 2/2 twill, faded out before it can alias.
  if (in.uv.z > 4.5 && in.uv.z < 5.5) {
    let cell = vec2<i32>(floor(in.uv.xy));
    let twill = ((cell.x + cell.y) & 3) < 2;
    // The weave belongs to bare carbon. Under paint it does not show, and on a
    // timber loom it read as rope: there the grain runs instead.
    let bare = 1.0 - smoothstep(0.05, 0.12, max(albedo.r, max(albedo.g, albedo.b)));
    let k = 0.22 * bare * clamp(1.0 - in.worldDist / 6.0, 0.0, 1.0);
    let timberLoom = smoothstep(1.8, 2.4, albedo.r / max(albedo.b, 0.001)) * smoothstep(1.15, 1.35, albedo.g / max(albedo.b, 0.001)) * (1.0 - smoothstep(4.5, 6.0, albedo.r / max(albedo.b, 0.001))) * (1.0 - bare);
    let loomGrain = crewNoise(vec2<f32>(in.uv.x * 0.03, in.uv.y * 0.9));
    albedo = albedo * select(1.0 - k, 1.0 + k, twill) * mix(1.0, 0.8 + 0.32 * loomGrain, timberLoom * (1.0 - smoothstep(6.0, 18.0, in.worldDist)));
  }
  var gouge = vec3<f32>(0.0);
  // `puppet-rower` — wood grain (uv.z -3) and cloth (-4), uv.xy metres along
  // and across the part. Both fade before they can shimmer.
  if (in.uv.z < -2.5 && in.uv.z > -4.5) {
    let near = 1.0 - smoothstep(7.0, 22.0, in.worldDist);
    if (in.uv.z > -3.5) {
      let ring = crewNoise(vec2<f32>(in.uv.x * 3.0, in.uv.y * 55.0));
      let vein = crewNoise(vec2<f32>(in.uv.x * 9.0 + 31.0, in.uv.y * 170.0));
      let figure = ring * 0.65 + vein * 0.35;
      if (in.uv.z > -3.2) {
        // A deck painted white, carbon, blue or green is not warm, and shows no grain (hair, below -3.1, always does).
        let warm = (albedo.r - albedo.b) / max(albedo.r, 1e-3);
        let bare = select(1.0, smoothstep(0.1, 0.3, warm), in.uv.z > -3.1);
        albedo = albedo * mix(vec3<f32>(1.0), mix(vec3<f32>(0.70, 0.62, 0.54), vec3<f32>(1.14, 1.12, 1.08), figure), near * bare);
      } else {
        // The figure (UV_WOOD_FINE).
        let closeUp = 1.0 - smoothstep(2.0, 6.0, in.worldDist);
        albedo = albedo * timberTone(in.uv.xy, near, closeUp);
        // Oil gathers in the scoops; the ridges between them wear pale.
        gouge = gougeMarks(in.uv.xy) * (1.0 - smoothstep(3.0, 9.0, in.worldDist));
        albedo = albedo * mix(vec3<f32>(0.93, 0.90, 0.86), vec3<f32>(1.14, 1.14, 1.14), gouge.z);
      }
    } else {
      let fold = crewNoise(in.uv.xy * vec2<f32>(9.0, 26.0));
      let thread = crewNoise(in.uv.xy * 420.0);
      let closeUp = 1.0 - smoothstep(2.0, 5.0, in.worldDist);
      albedo = albedo * (1.0 + near * 0.22 * (fold - 0.5) + closeUp * 0.35 * (thread - 0.5));
    }
  }
  // #1194 FR5 — a kit building or masonry bridge (paint.w > 0; a blade's
  // paint.x is 0 here) wears the material atlas as detail on its own
  // colour: walls by a side projection, the roof (faces up) from above.
  // Glazing keeps its colour, and a bridge's deck (no roof code) too.
  if (paint.x < 0.5 && paint.w > 0.5 && in.uv.z < 0.5) {
    // `industrial-cladding` — the class rides above the atlas codes.
    let codeAll = u32(paint.w + 0.5);
    let code = codeAll % KIT_INDUSTRIAL_BIT;
    let industrial = (codeAll / KIT_INDUSTRIAL_BIT) % 2u == 1u;
    let roofCode = code / 32u;
    let nW = normalize(in.worldNormal);
    let up = nW.y > 0.6;
    let glazing = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
    if (GROUND_SHOPS && glazing && shopGlass) {
      // Kit glass in a shop storey: the shopfront, its wall parts in stone.
      albedo = surroundStone(bSeed) * icAffine.w + icAffine.rgb;
    }
    if (!glazing && (!up || roofCode > 0u)) {
      let tile = select((code % 32u) - 1u, roofCode - 1u, up);
      let sideX = abs(nW.x) > abs(nW.z);
      let p = in.worldPos / KIT_MATERIAL_TILE_M;
      let gx = dWx / KIT_MATERIAL_TILE_M;
      let gy = dWy / KIT_MATERIAL_TILE_M;
      var uv = select(select(p.xy, p.zy, sideX), p.xz, up);
      var ddx = select(select(gx.xy, gx.zy, sideX), gx.xz, up);
      var ddy = select(select(gy.xy, gy.zy, sideX), gy.xz, up);
      // Texture v runs down the wall.
      uv.y = -uv.y;
      ddx.y = -ddx.y;
      ddy.y = -ddy.y;
      let detail = textureSampleGrad(albedoTex, albedoSampler, kitAtlasUv(tile, uv), ddx / KIT_MATERIAL_GRID, ddy / KIT_MATERIAL_GRID).rgb;
      albedo = albedo * clamp(detail * KIT_DETAIL_GAIN, vec3<f32>(0.0), vec3<f32>(2.0));
      // `kit-weathering` — the wear a wall shows past the atlas grain: rain
      // streaks, patchy render, and a deck's formwork joints (no roof code).
      if (KIT_WEATHERING && !up) {
        albedo = albedo * kitWeathering(select(in.worldPos.x, in.worldPos.z, sideX), in.worldPos.y, max(length(dWx), length(dWy)), roofCode == 0u);
      }
      // `industrial-cladding` — a works' wall shows its frame and skin: bay
      // columns, ribbed panels, a base course, a clerestory, roller doors.
      // Worked out at the top of the shader (`icAffine`), applied here.
      // `works-colours` — a works' walls in one coil-coated sheet colour of
      // its own, its shading kept through the luminance; before the
      // cladding, so the doors and the base course keep theirs. Divided by
      // the regional multiplier applied further down.
      if (WORKS_COLOURS && worksI && in.uv.z < 0.5 && !up) {
        albedo = repaintWorksWall(albedo, in.treeSeed) / regionalWallMul(paint.z);
      }
      if ((INDUSTRIAL_CLADDING || GROUND_SHOPS || CURTAIN_WALL) && !up) {
        // Its colours are absolute: divided by the wall's regional
        // multiplier, applied further down, so they land as they are.
        albedo = albedo * icAffine.w + icAffine.rgb / regionalWallMul(paint.z);
      }
      // `wall-variety` — a building's own shade of its colour, a plinth,
      // string courses and grime at the foot; a roof's own shade and lichen.
      // A building, not a bridge: a roof code, or a d-osm block's palette
      // tint (#942, negative tint.a); a bridge has neither.
      if (WALL_VARIETY && (roofCode > 0u || instances[in.instance].tint.a < 0.0)) {
        // One call (inlined once): on a roof the lichen runs on world x/z.
        let wvY = select(in.worldPos.y - instances[in.instance].model[3].y, in.worldPos.z, up);
        let wvU = select(select(in.worldPos.x, in.worldPos.z, sideX), in.worldPos.x, up);
        albedo = albedo * wallVariety(wvY, wvU, max(length(dWx), length(dWy)), select(bSeed, in.treeSeed, up), up);
      }
      // `eave-cornices` and `storey-bands` share one block on a wall the
      // decoder marked (`markWallEaves`: uv.x WALL_EAVE_MARK, uv.y the depth
      // below the wall's eave in model units, metres through the matrix):
      // a cornice of the building's stone under the eave with its shadow and,
      // on some, a frieze; string courses on the kit's floor lines and a
      // plinth (none under a shopfront `ground-shops` painted).
      if ((EAVE_CORNICES || STOREY_BANDS || EAVE_SHADE) && !up && !industrial && abs(in.uv.x - WALL_EAVE_MARK) < 0.5 && (roofCode > 0u || instances[in.instance].tint.a < 0.0)) {
        let mD = in.uv.y * length(instances[in.instance].model[1].xyz);
        let mFp = max(length(dWx), length(dWy));
        // `timber-trim` — on clapboard the cornice and bands are painted
        // boards, white or (three in ten) cream, not the masonry's stone.
        let mPaint = select(TIMBER_PAINT, TIMBER_CREAM, fract(bSeed * 7.31) < 0.3);
        let mStone = select(surroundStone(bSeed), mPaint, TIMBER_TRIM && code % 32u == TIMBER_CODE) / regionalWallMul(paint.z);
        if (EAVE_CORNICES) {
          let ec = eaveCornice(mD, mFp, bSeed);
          albedo = mix(albedo, mStone * 0.95, ec.x * 0.9) * ((1.0 + 0.07 * ec.z) * (1.0 - 0.5 * ec.y));
        }
        // `eave-shade` — the eave's shadow on its own wall, deeper the higher
        // the sun, taken from the sun (applied to sunLit below), and the sky
        // light the soffit hides.
        if (EAVE_SHADE) {
          let esSun = normalize(frame.sunDir);
          let esN = normalize(vec2<f32>(nW.x, nW.z) + vec2<f32>(1e-4, 0.0));
          eaveSun = 1.0 - eaveSunShadow(mD, mFp, eaveOverhang(bSeed, roofCode > 0u), esSun.y, dot(esSun.xz, esN));
          albedo = albedo * eaveAmbient(mD);
        }
        if (STOREY_BANDS) {
          let sbY = in.worldPos.y - instances[in.instance].model[3].y;
          var sb = storeyBands(sbY, mD, mFp, bSeed);
          sb.x = select(sb.x, 0.0, sbY < 0.7 && icAffine.w < 0.999);
          albedo = mix(albedo, mStone * 0.9, sb.x * 0.85) * (1.0 - 0.45 * sb.y);
        }
      }
    }
  }
  // `regional-buildings` — a kit house's wall (paint.z) and pitched roof
  // (paint.y) in its region's colours, packed multipliers on the authored
  // colour (`regionalBuildings.ts`). Glazing keeps its blue; a 0 lane keeps
  // that surface as authored. Not a blade (uv.z 4) and not a plain kit
  // model (paint.y and paint.z are 0 there).
  if (paint.x < 0.5 && in.uv.z < 0.5 && (paint.y > 0.5 || paint.z > 0.5)) {
    let upR = normalize(in.worldNormal).y > 0.6;
    let glazingR = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
    let lane = select(paint.z, paint.y, upR);
    // `stone-trim` — the kit's stone keeps its colour on a pink or ochre wall.
    let trimR = STONE_TRIM && min(in.color.r, min(in.color.g, in.color.b)) > STONE_TRIM_MIN;
    let plantR = ROOF_GARDENS && in.color.g > in.color.r * PLANT_G_OVER_R && in.color.g > in.color.b * PLANT_G_OVER_B;
    if (!glazingR && !trimR && !plantR && lane > 0.5) {
      albedo = albedo * unpackRegionalMul(lane);
    }
  }
  // `roof-eaves` — a pitched slope's gutter and edge course along its eave
  // line (`markRoofEaves`: uv.x ROOF_EAVE_MARK, uv.y the height above it in
  // model units, metres through the matrix), after the regional colours.
  if (ROOF_EAVES && paint.x < 0.5 && in.uv.z < 0.5 && abs(in.uv.x - ROOF_EAVE_MARK) < 0.5) {
    let reH = in.uv.y * length(instances[in.instance].model[1].xyz);
    albedo = albedo * roofEave(reH, max(length(dWx), length(dWy)));
  }
  // `flat-roofs` — a kit building's flat top (not a works' shed, nor glass)
  // in bitumen, gravel, membrane or sedum, after the regional colours so
  // they land as they are.
  if (FLAT_ROOFS && paint.x < 0.5 && paint.w > 0.5 && in.uv.z < 0.5 && normalize(in.worldNormal).y > FLAT_ROOF_MIN_NY) {
    let codeF = u32(paint.w + 0.5);
    let glazingF = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
    // `roof-gardens` — a shrub's top is leaf, not deck.
    let plantF = ROOF_GARDENS && in.color.g > in.color.r * PLANT_G_OVER_R && in.color.g > in.color.b * PLANT_G_OVER_B;
    if (!glazingF && !plantF && (codeF / KIT_INDUSTRIAL_BIT) % 2u == 0u) {
      albedo = flatRoofDeck(in.worldPos.x, in.worldPos.z, bSeed, max(length(dWx), length(dWy)));
    }
  }
  // `terrain-cliffs` — a rock face or fallen blocks (paint.w below 0): the
  // photographed stone, its beds, stains and lichen, and turf where the model
  // has it and it lies flat, which then takes the grass detail and season below.
  let rock = ROCK_SURFACE && paint.w < -0.5;
  var rockBump = vec3<f32>(0.0);
  var turfed = false;
  if (rock) {
    let side = normalize(in.worldNormal);
    let photo = rockPhoto(albedoTex, albedoSampler, in.worldPos, side, dWx, dWy);
    let surface = rockSurface(in.worldPos, side.y, max(length(dWx), length(dWy)), photo);
    turfed = isKitGrass(in.color.rgb) && side.y > ROCK_TURF_UP;
    if (turfed) {
      albedo = ROCK_TURF * (0.65 + 0.4 * rkNoise(in.worldPos / 2.3).x + 0.3 * rkNoise(in.worldPos / 0.4).x);
    } else {
      // The kit's turf too, where it is steep: the edge of a cliff is stone.
      albedo = select(albedo, ROCK_STONE, isKitGrass(in.color.rgb)) * surface.tone;
      rockBump = surface.bump;
    }
  }
  // Ground stands still: a green shirt, deck or rigger moves, and is no grass.
  let kitGround = meshParams.motion.w < 0.5 && !leaf && paint.x < 0.5 && paint.w < 0.5;
  // `bank-detail` — plain green kit ground (a ramp embankment, a sedge mat)
  // takes the bank's grass instead of one flat colour.
  if (KIT_GRASS && kitGround && !textured && in.uv.z < 0.5 && isKitGrass(albedo)) {
    albedo = kitGrassDetail(albedo, in.worldPos, normalize(in.worldNormal), in.worldDist);
  }
  // `ground-climate` — the bank's dry-climate straw (bank.wgsl) on the kit's
  // green ground too, plain or photo-textured turf (a dike, a berm, a
  // margin), not leaves or buildings. The dryness rides in the season's
  // fraction (sceneryMesh.ts).
  if (GROUND_CLIMATE && kitGround && in.uv.z < 1.5 && isKitGrass(albedo)) {
    let kitDryness = fract(vegetation.x) / 0.4;
    // Straw at the grass's own brightness, as the bank's climateDry.
    let straw = vec3<f32>(0.58, 0.5, 0.3);
    let grassL = dot(albedo, vec3<f32>(0.2126, 0.7152, 0.0722));
    albedo = mix(albedo, straw * (grassL / dot(straw, vec3<f32>(0.2126, 0.7152, 0.0722))), kitDryness);
  }
  let season = u32(vegetation.x + 0.5);
  // `kit-ground-season` — the kit's grass follows the season as the bank's
  // ground does (bank.wgsl), not summer-green beside a winter-grey bank.
  if (KIT_GROUND_SEASON && kitGround && in.uv.z < 1.5 && isKitGrass(albedo)) {
    albedo = seasonalGround(albedo, season);
  }
  if (leaf) {
    // `card-shade` — the per-tree tone and its luminance clamp belong to the
    // crown's colour. Taken on the textured pixel they pull every leaf to one
    // brightness, and a crown to a flat cut-out: colour first, then the card.
    let crownBase = select(albedo, in.color.rgb, CARD_SHADE && card);
    albedo = seasonalCrown(jitterCrown(crownBase, in.treeSeed), season, in.treeSeed, evergreen);
    if (CARD_SHADE && card) { albedo = albedo * texel * CARD_SHADE_GAIN; }
    if (WINTER_BARE && season == 3u && !evergreen) { albedo = albedo * WINTER_TWIG_SHADE; }
    // Winter thins a deciduous crown to twig clusters. #1185: by world-space
    // cell, not per screen pixel (which drew a dotted screen door), filling
    // back to a twig haze with distance.
    if (season == 3u && !evergreen && !winterCrownKept(in.worldPos, in.worldDist)) {
      discard;
    }
  }
  // `grass-hue` — leaves and kit grass no greener than a plant is.
  if (GRASS_HUE && (leaf || (kitGround && in.uv.z < 1.5 && isKitGrass(albedo)))) { albedo = naturalGreen(albedo); }
  // `foliage-cards` — cut the leaf cluster out of its card. Box mips average
  // the alpha away, thinning a far crown to nothing; sharpening it by the mip
  // level keeps the crown's coverage at every distance.
  // With MSAA (`CARD_A2C`) the edge becomes coverage, a pixel wide.
  var cardCoverage = 1.0;
  if (card) {
    if (!evergreen && cardEdgeOn(texelA.a, uvDx, uvDy)) { discard; }
    let mip = max(0.0, 0.5 * log2(max(dot(uvDx, uvDx), dot(uvDy, uvDy))));
    let cardAlpha = texelA.a * (1.0 + mip * LEAF_CARD_MIP_SHARPEN);
    if (CARD_A2C) {
      cardCoverage = clamp((cardAlpha - LEAF_CARD_CUTOFF) / max(cardAlphaWidth, 1e-4) + 0.5, 0.0, 1.0);
      if (cardCoverage <= 0.0) {
        discard;
      }
    } else if (cardAlpha < LEAF_CARD_CUTOFF) {
      discard;
    }
  }
  // #726 FR3 — a model streamed in mid-ride dithers in over `reveal.y`
  // seconds instead of popping in at full opacity. Interleaved gradient
  // noise on the pixel picks which fragments survive, so the opaque pass
  // keeps writing depth and needs no sorting.
  let reveal = meshParams.reveal;
  var revealA = select(clamp((frame.time - reveal.x) / reveal.y, 0.0, 1.0), 1.0, in.worldDist > reveal.z);
  // #725 FR7 — small detail is drawn only to `reveal.w` metres, and
  // dithers out over the last fifth of that rather than popping.
  if (reveal.w > 0.0) {
    revealA = min(revealA, clamp((reveal.w - in.worldDist) / (0.2 * reveal.w), 0.0, 1.0));
  }
  // #1184 FR1 — a far tree rung dithers IN over [motion.y, motion.z], on the
  // pixels its near rung has already dithered out (the inverted noise), so
  // the switch neither doubles nor thins the crown.
  let fadeIn = meshParams.motion.yz;
  let fadeInA = select(1.0, clamp((in.worldDist - fadeIn.x) / max(fadeIn.y - fadeIn.x, 1e-3), 0.0, 1.0), fadeIn.y > 0.0);
  if (revealA < 1.0 || fadeInA < 1.0) {
    let noise = ditherNoise(in.clip.xy);
    if (noise >= revealA || (1.0 - noise) > fadeInA) {
      discard;
    }
  }
  let sun = normalize(frame.sunDir);
  var n = normalize(in.worldNormal);
  if (gouge.z > 0.0) {
    // The slope of the marks, laid on the surface through the screen derivatives.
    let r1 = cross(dWy, n);
    let r2 = cross(n, dWx);
    let det = dot(dWx, r1);
    let slope = dot(gouge.xy, uvDx / atlasTexels) * r1 + dot(gouge.xy, uvDy / atlasTexels) * r2;
    n = normalize(abs(det) * n - sign(det) * slope);
  }
  if (rock) {
    n = rockNormal(n, rockBump);
  }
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
  let sunLit = sceneryShadow(in.worldPos, in.viewZ, n) * eaveSun;
  // #1040 FR1 — fold the baked AO in before the shading is used. An
  // unbaked kit rung reads 1.0 from the shared default buffer and
  // `mix(1, 1, k) == 1`, so nothing changes until the kit is re-baked.
  // `canopy-depth` — a leaf squares its AO, so the inside of a crown
  // reads as shade under the lit shell, as in photographs of trees.
  let aoRaw = clamp(in.ao, 0.0, 1.0);
  let aoBaked = select(aoRaw, aoRaw * aoRaw, CANOPY_DEPTH && leaf);
  let aoMul = mix(1.0, aoBaked, clamp(vegetation.z, 0.0, 1.0));
  // #1185 — a crown passes light: its own shadow and the ground-facing
  // ambient are softened, with a floor (`foliageShade`).
  // `sky-ibl` (docs/graphics-roadmap.md): the kit takes the conditions' sun
  // and ambient like the bank does (`lighting.*` are tints, 1 at midday), and
  // a side face takes the hue of the sky it faces, so a low sun warms the
  // faces turned to it and cools the rest. Off, the fixed midday light.
  var sunTint = vec3<f32>(1.0);
  var ambientLit = ambient;
  var sunVis = sunLit;
  if (SKY_IBL) {
    sunTint = lighting.sun.rgb;
    if (lighting.sun.w < 1.0) {
      sunVis = mix(1.0, sunLit, lighting.sun.w);
    }
    let lum = vec3<f32>(0.2126, 0.7152, 0.0722);
    let facing = skyColourToward(normalize(vec3<f32>(n.x, 0.15, n.z) + vec3<f32>(1e-4, 0.0, 0.0)));
    let overhead = skyColourToward(vec3<f32>(0.0, 1.0, 0.0));
    let hue = (facing / max(dot(facing, lum), 1e-3)) / max(overhead / max(dot(overhead, lum), 1e-3), vec3<f32>(1e-3));
    let side = 1.0 - abs(n.y);
    ambientLit = ambient * lighting.ambient.rgb * mix(vec3<f32>(1.0), clamp(hue, vec3<f32>(0.6), vec3<f32>(1.6)), 0.45 * side);
  }
  if (turfed) { sunVis = mix(1.0, sunVis, ROCK_TURF_SHADOW); }
  let leafShade = foliageShade(n.y, halfLambert, sunVis) * select(vec3<f32>(1.0), mix(lighting.ambient.rgb, sunTint, halfLambert * sunVis), SKY_IBL);
  var shade = select(ambientLit + halfLambert * halfLambert * 0.75 * sunVis * sunTint, leafShade, leaf) * aoMul;
  // `wall-bounce` — a kit building's wall turned from the sun still takes
  // the light the sunlit street and the facades across it throw back: a
  // shaded brick wall read black under the hemisphere ambient alone. It
  // grows with the sun's height and fades where the sun reaches the wall.
  if (WALL_BOUNCE && paint.x < 0.5 && paint.w > 0.5 && in.uv.z < 0.5 && !leaf) {
    let direct = clamp(dot(n, sun), 0.0, 1.0) * sunVis;
    shade = shade + WALL_BOUNCE_K * max(sun.y, 0.0) * (1.0 - abs(n.y)) * (1.0 - direct) * sunTint * aoMul;
  }
  let inst = instances[in.instance];
  var lit = albedo * shade;
  // #890 FR3 / #846 FR9 — a d-osm kit building's windows carry the sentinel
  // blue `OSM_COM_GLAZE` (r≈0.125, g≈0.282, b≈0.659) baked into the GLB.
  // `vegetation.y` is the hour's dusk-window glow (0 at midday, higher at
  // dusk); a window fragment emits a warm interior wash against that so
  // the glow reads through the shade. No palette tint, glazing-band
  // overlay or per-building hue jitter: those were a procedural answer to
  // the extrusion-pass's abstract geometry; the authored kit ships them
  // in the GLB's materials.
  let isWindow = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R && !shopGlass;
  // `scenery-pbr` — glass reflects the sky it faces (Schlick Fresnel, a
  // floor so a pane seen square-on still reads as glass), before the dusk
  // glow is added over it.
  let v = normalize(in.toCamera);
  let nDotV = max(dot(n, v), 1e-3);
  // `scenery-pbr` — a scull hull's gelcoat (uv.z -1): it mirrors the sky,
  // or the water below the horizon, by Schlick Fresnel, so the white shell
  // takes the day's colours along its flanks instead of reading as paper.
  let gloss = in.uv.z < -0.5 && in.uv.z > -2.5;
  let skin = in.uv.z < -4.5;
  let cloth = in.uv.z < -3.5 && !skin;
  let timber = in.uv.z < -2.5 && in.uv.z > -3.5;
  // Oiled, not varnished: a gloss made the figure read as plastic.
  let carved = timber && in.uv.z < -3.2;
  if (SCENERY_PBR && gloss) {
    let r = reflect(-v, n);
    let env = select(skyColourToward(r), GLOSS_WATER, r.y < 0.0) * lighting.ambient.rgb;
    let fresnel = 0.04 + 0.96 * pow(1.0 - nDotV, 5.0);
    lit = mix(lit, env, clamp(GLOSS_REFLECT_MIN + fresnel, 0.0, GLOSS_REFLECT_MAX));
  }
  // `shop-glass` — a shopfront reflects the sky like the storeys' windows,
  // over the shop's lit interior (warm or cool, brighter or dimmer, one per
  // shop, darker towards the back of the display), where its flat
  // near-black read as a void.
  if (SHOP_GLASS && shopG.x > 0.0) {
    let rS = reflect(-v, n);
    var envS = select(skyColourToward(rS) * lighting.ambient.rgb, vec3<f32>(0.16, 0.18, 0.17) * lighting.ambient.rgb, rS.y < 0.0);
    if (GLASS_OCCLUSION) {
      envS = mix(GLASS_STREET * lighting.ambient.rgb, envS, smoothstep(0.02, 0.45, rS.y));
    }
    let fresS = 0.04 + 0.96 * pow(1.0 - nDotV, 5.0);
    let hS = shopG.y;
    // The display: lit goods in the window's lower half, the shop dimmer
    // behind, with racks as soft vertical stripes across the bay.
    let yS = (in.worldPos.y - instances[in.instance].model[3].y) / select(1.0, clamp(length(instances[in.instance].model[1].xyz), SHOP_FIT_MIN, SHOP_FIT_MAX), SHOP_FIT);
    let display = 1.0 - smoothstep(0.9, 2.2, yS);
    let alongS = in.worldPos.x + in.worldPos.z;
    let racks = 0.8 + 0.2 * sin(alongS * 3.1 + hS * 40.0);
    var room = mix(vec3<f32>(0.42, 0.33, 0.22), vec3<f32>(0.28, 0.30, 0.32), fract(hS * 5.7)) * (0.35 + 0.65 * fract(hS * 13.3)) * (0.45 + 0.75 * display * racks);
    var roomLight = SHOP_ROOM_LIGHT;
    if (SHOP_FIT) {
      // Goods on shelves: a mosaic of muted colours in the display, the
      // shelves' edges as darker lines, the back of the shop a pale wall.
      // Shelves 0.3 m apart; on each, items of their own width with gaps,
      // under the shelf above's shadow.
      // The shop's kind: shelves (books, groceries), a boutique's rails
      // (few, tall things, wide apart), or a cafe (tables low down only).
      let kindS = fract(hS * 17.3);
      let boutique = kindS > 0.5 && kindS <= 0.8;
      let cafe = kindS > 0.8;
      let rowS = yS * select(3.3, 1.1, boutique);
      let fy = fract(rowS);
      let ax = alongS * select(9.0, 2.2, boutique);
      let cellS = vec2<f32>(floor(ax), floor(rowS));
      let gS = fract(sin(dot(cellS, vec2<f32>(12.9898, 78.233)) + hS * 91.0) * 43758.5453);
      var itemIn = step(fract(ax), 0.6 + 0.35 * fract(gS * 3.1)) * step(fy, 0.55 + 0.3 * fract(gS * 5.3));
      if (boutique) {
        itemIn = step(fract(ax), 0.35) * step(0.25, fy) * step(fy, 0.92) * step(0.35, gS);
      }
      if (cafe) {
        // Tables and chairs: a dark band to 0.75 m with gaps, then the room.
        itemIn = step(yS, 0.75) * step(fract(alongS * 1.3), 0.55);
      }
      let nearS = 1.0 - smoothstep(12.0, 45.0, in.worldDist);
      var goods = vec3<f32>(0.62, 0.22, 0.16);
      if (gS > 0.25) { goods = vec3<f32>(0.70, 0.56, 0.28); }
      if (gS > 0.45) { goods = vec3<f32>(0.22, 0.32, 0.52); }
      if (gS > 0.62) { goods = vec3<f32>(0.78, 0.75, 0.68); }
      if (gS > 0.80) { goods = vec3<f32>(0.26, 0.42, 0.28); }
      var back = mix(vec3<f32>(0.80, 0.77, 0.70), vec3<f32>(0.66, 0.70, 0.72), fract(hS * 5.7));
      if (cafe) {
        back = vec3<f32>(0.72, 0.52, 0.34);
        goods = vec3<f32>(0.20, 0.13, 0.08);
      }
      // Muted towards the back wall, and to their mean far off, where the
      // cells would shimmer.
      let shelfDark = vec3<f32>(0.16, 0.14, 0.12);
      let item = mix(mix(shelfDark, mix(goods, back, 0.3) * (0.7 + 0.3 * fract(gS * 7.3)), itemIn), vec3<f32>(0.36, 0.31, 0.26), 1.0 - nearS);
      room = mix(back * 0.4, item, display * 0.9);
      roomLight = SHOP_FIT_LIGHT;
    }
    // A shop is lit from inside by day too: its own light, plus some daylight.
    let paneS = room * (roomLight + lighting.ambient.rgb * SHOP_ROOM_DAYLIGHT) + room * vegetation.y * SHOP_ROOM_GLOW;
    lit = mix(lit, mix(paneS, envS, clamp(SHOP_REFLECT_MIN + fresS, 0.0, 0.6)), shopG.x);
  }
  // `window-detail` — the tint the room gives the dusk glow below.
  var glowTint = vec3<f32>(1.0);
  // The pane's id (`markWindowPanes` packs it in uv.y's integer part).
  let paneId = (floor(in.uv.y) + 0.5) / PANE_ID_BUCKETS;
  // `puppet-rower` — cloth lifts toward its edges where the nap catches the
  // sky; skin lets some light through, red, where it turns from the sun.
  if (cloth) {
    lit = lit + albedo * shade * 0.45 * pow(1.0 - nDotV, 3.0);
  }
  if (skin) {
    let turn = 1.0 - smoothstep(0.0, 0.45, abs(dot(n, sun)));
    lit = lit + albedo * (vec3<f32>(0.20, 0.06, 0.03) * turn * sunTint * sunVis + shade * 0.16 * pow(1.0 - nDotV, 3.0));
  }
  if (SCENERY_PBR && isWindow) {
    let r = reflect(-v, n);
    var env = select(skyColourToward(r) * lighting.ambient.rgb, vec3<f32>(0.16, 0.18, 0.17) * lighting.ambient.rgb, r.y < 0.0);
    // `glass-occlusion` — a pane looking out level sees the street, trees
    // and facades opposite, not open sky: the sky shows only higher up.
    if (GLASS_OCCLUSION) {
      env = mix(GLASS_STREET * lighting.ambient.rgb, env, smoothstep(0.02, 0.45, r.y));
    }
    let fresnel = 0.04 + 0.96 * pow(1.0 - nDotV, 5.0);
    // The sentinel blue only marks the glass: a pane is dark and nearly
    // neutral (the room behind it), and what shows on it is mostly the
    // sky it reflects. Saturated marker blue read as painted-on windows.
    var pane = GLASS_TINT * shade;
    var reflectK = clamp(GLASS_REFLECT_MIN + fresnel, 0.0, 0.95);
    let ph = fract(sin(paneId * 91.7 + bSeed * 37.3) * 43758.5453);
    if (GLASS_VARIETY) {
      reflectK = reflectK * (1.0 - GLASS_REFLECT_SPREAD * fract(ph * 7.31));
      if (ph < GLASS_BLINDS && !WINDOW_DETAIL) {
        pane = GLASS_BLIND_TINT * shade;
        reflectK = reflectK * GLASS_BLIND_REFLECT;
      }
    }
    if (WINDOW_DETAIL && wdRoom.w > 0.0) {
      pane = wdRoom.rgb * lighting.ambient.rgb * select(WD_ROOM_DAYLIGHT, GLASS_ROOM_DAYLIGHT, GLASS_OCCLUSION);
      reflectK = reflectK * wdRoom.w;
      glowTint = wdRoom.rgb * WD_ROOM_GLOW;
    }
    lit = mix(pane, env, reflectK);
    if (WINDOW_DETAIL && frameK > 0.0) {
      // The frame's paint, one per building: white, dark grey, stained
      // wood, cream, or a rare green.
      let fh = fract(sin(bSeed * 47.1 + 1.7) * 24634.6345);
      var frameAlbedo = vec3<f32>(0.80, 0.79, 0.76);
      if (fh > 0.45) { frameAlbedo = vec3<f32>(0.07, 0.07, 0.075); }
      if (fh > 0.70) { frameAlbedo = vec3<f32>(0.20, 0.12, 0.07); }
      if (fh > 0.85) { frameAlbedo = vec3<f32>(0.72, 0.68, 0.58); }
      if (fh > 0.95) { frameAlbedo = vec3<f32>(0.08, 0.16, 0.10); }
      lit = mix(lit, frameAlbedo * shade, frameK);
    }
    if (WINDOW_SURROUNDS && surroundK > 0.0) {
      lit = mix(lit, surroundStone(bSeed) * shade, surroundK);
    }
    if (WINDOW_REVEALS && revealK > 0.0) {
      lit = mix(lit, surroundStone(bSeed) * shade * revealSide, revealK);
    }
    if (paneSide) {
      lit = surroundStone(bSeed) * shade * REVEAL_PANE_SIDE;
    }
  }
  if (isWindow) {
    let dusk = vegetation.y;
    // A warm candle-cream against the cool sentinel glass, scaled by the
    // hour's glow. Mixed over the shaded colour so a bright-moon afternoon
    // leaves the pane cool and only dusk lights it up.
    let warm = vec3<f32>(1.0, 0.85, 0.55);
    // `scenery-pbr` — rooms, not a building, light up: a 3 m cell of the
    // facade is lit or dark by a hash (about two in five lit), at its own
    // strength, so a block at dusk reads as lived in, not as one lamp.
    var room = 1.0;
    if (SCENERY_PBR) {
      let cell = floor(in.worldPos / ROOM_M);
      // `glass-variety`: by the pane, so a lit window is never half lit.
      let h = select(
        fract(sin(dot(cell, vec3<f32>(12.9898, 78.233, 37.719))) * 43758.5453),
        fract(sin(paneId * 53.1 + bSeed * 19.7) * 24634.6345),
        GLASS_VARIETY,
      );
      room = select(0.0, 0.6 + h * 1.6, h < ROOMS_LIT);
    }
    lit = lit + warm * glowTint * dusk * 0.55 * room * (1.0 - max(max(frameK, surroundK), select(revealK, 1.0, paneSide)));
  }
  // `town-furniture` — a lamp post's lantern glass (the decoder codes it
  // uv.z −1, `markLampGlass`) lights with the hour's window glow: dark at
  // midday, a warm lamp at dusk. The scull's codes run from −2 down.
  if (in.uv.z < -0.5 && in.uv.z > -1.5) {
    lit = lit + LAMP_LIGHT * vegetation.y * LAMP_GLOW;
  }
  // #1185 — a bare winter crown is twigs: no cool shade tint or sky rim,
  // which turned the warm twig brown a blue-grey on the laptop.
  let bare = leaf && season == 3u && !evergreen;
  if (leaf && !bare) {
    // #847 FR5 — the crown's shaded side turns cooler, not only darker;
    // FR10 — a soft rim where the crown meets the sky.
    lit = shadeCrown(lit, 1.0 - halfLambert * mix(1.0, sunLit, FOLIAGE_SHADOW_STRENGTH));
    let rimNDotV = dot(n, v);
    lit = lit + albedo * vec3<f32>(1.15, 1.2, 0.85) * rimLight(abs(rimNDotV)) * shade;
  }
  // `scenery-pbr` — a GGX sun highlight (Smith-Schlick visibility, F0 0.04):
  // matte kit surfaces (roughness 0.7) catch a soft sheen at a low sun,
  // glass (0.08) a sharp glint. Crowns keep their own rim instead.
  if (SCENERY_PBR && !leaf) {
    let nDotL = max(dot(n, sun), 0.0);
    if (nDotL > 0.0) {
      let h = normalize(sun + v);
      let rough = select(select(select(select(0.7, 0.92, cloth || carved), select(0.42, 0.58, skin), (timber && !carved) || skin), 0.08, isWindow && !paneSide && max(max(frameK, surroundK), revealK) < 0.5), GLOSS_ROUGHNESS, gloss);
      let a2 = rough * rough * rough * rough;
      let nh = max(dot(n, h), 0.0);
      let dd = nh * nh * (a2 - 1.0) + 1.0;
      let distribution = a2 / (3.14159265 * dd * dd);
      let k = rough * rough * 0.5;
      let vis = 1.0 / ((nDotL * (1.0 - k) + k) * (nDotV * (1.0 - k) + k) * 4.0);
      let fh = 0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
      lit = lit + sunTint * min(distribution * vis * fh, 8.0) * nDotL * sunVis * 0.6 * aoMul;
    }
  }
  // #728 FR2 / #713 D3a — per-instance tint. `flat` holds the tint's
  // brightness whatever the light, so the ghost reads the same at dusk
  // as at midday.
  //
  // #942 — a negative `tint.a` reads as a per-instance palette multiplier
  // instead: the shaded wall/roof colour is blended toward
  // `lit * tint.rgb` with strength `-tint.a` (0..1). Windows are left
  // alone so the #846 FR9 dusk-glow sentinel keeps working and the
  // kit's glazing stays the authored blue.
  let tinted = mix(inst.tint.rgb * shade, inst.tint.rgb, inst.fx.z);
  var col = select(
    mix(lit, lit * inst.tint.rgb, select(-inst.tint.a, 0.0, isWindow)),
    mix(lit, tinted, inst.tint.a),
    inst.tint.a >= 0.0,
  );
  if (inst.fx.y > 0.0) {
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
  // #725 FR9 — a distant silhouette (`haze` < 0): the sky's own colour,
  // darker and a touch cooler by its strength, the sunlit side a little
  // lighter, so a ridge 4 km off reads as land in the air, not cut out.
  if (inst.fx.w < 0.0) {
    let strength = -inst.fx.w;
    let land = toSky * vec3<f32>(0.62, 0.68, 0.78) * (0.85 + 0.3 * halfLambert);
    return vec4<f32>(mix(toSky, land, strength), in.color.a * inst.fx.x * cardCoverage);
  }
  let hazed = mix(toSky, fogged, landAlpha(in.worldDist, frame.fog.z));
  return vec4<f32>(mix(col, hazed, inst.fx.w), in.color.a * inst.fx.x * cardCoverage);
}
