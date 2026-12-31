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
// so the lit pass can test `equal` and light each pixel once.
fn cutAway(in: VsOut, alpha: f32, uvDx: vec2<f32>, uvDy: vec2<f32>) -> bool {
  let card = in.uv.z > 5.5;
  let leaf = (in.uv.z > 1.5 && in.uv.z < 3.5) || card;
  let evergreen = leaf && ((in.uv.z > 2.5 && in.uv.z < 3.5) || in.uv.z > 6.5);
  let season = u32(vegetation.x + 0.5);
  if (leaf && season == 3u && !evergreen && !winterCrownKept(in.worldPos, in.worldDist)) {
    return true;
  }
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
  // A leaf card (uv.z 6 deciduous, 7 evergreen) samples the leaf atlas too.
  let card = in.uv.z > 5.5;
  let textured = (in.uv.z > 0.5 && in.uv.z < 1.5) || card;
  var albedo = in.color.rgb * select(vec3<f32>(1.0), texel, textured);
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
    let code = u32(paint.w + 0.5);
    let roofCode = code / 32u;
    let nW = normalize(in.worldNormal);
    let up = nW.y > 0.6;
    let glazing = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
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
    if (!glazingR && lane > 0.5) {
      albedo = albedo * unpackRegionalMul(lane);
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
    albedo = seasonalCrown(jitterCrown(albedo, in.treeSeed), season, in.treeSeed, evergreen);
    if (WINTER_BARE && season == 3u && !evergreen) { albedo = albedo * WINTER_TWIG_SHADE; }
    // Winter thins a deciduous crown to twig clusters. #1185: by world-space
    // cell, not per screen pixel (which drew a dotted screen door), filling
    // back to a twig haze with distance.
    if (season == 3u && !evergreen && !winterCrownKept(in.worldPos, in.worldDist)) {
      discard;
    }
  }
  // `foliage-cards` — cut the leaf cluster out of its card. Box mips average
  // the alpha away, thinning a far crown to nothing; sharpening it by the mip
  // level keeps the crown's coverage at every distance.
  // With MSAA (`CARD_A2C`) the edge becomes coverage, a pixel wide.
  var cardCoverage = 1.0;
  if (card) {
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
  let sunLit = sceneryShadow(in.worldPos, in.viewZ, n);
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
  let shade = select(ambientLit + halfLambert * halfLambert * 0.75 * sunVis * sunTint, leafShade, leaf) * aoMul;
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
  let isWindow = in.color.b > WINDOW_MIN_B && in.color.b > in.color.g * WINDOW_B_OVER_G && in.color.b > in.color.r * WINDOW_B_OVER_R;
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
    let env = select(skyColourToward(r) * lighting.ambient.rgb, vec3<f32>(0.16, 0.18, 0.17) * lighting.ambient.rgb, r.y < 0.0);
    let fresnel = 0.04 + 0.96 * pow(1.0 - nDotV, 5.0);
    // The sentinel blue only marks the glass: a pane is dark and nearly
    // neutral (the room behind it), and what shows on it is mostly the
    // sky it reflects. Saturated marker blue read as painted-on windows.
    var pane = GLASS_TINT * shade;
    var reflectK = clamp(GLASS_REFLECT_MIN + fresnel, 0.0, 0.95);
    if (GLASS_VARIETY) {
      let ph = fract(sin(in.uv.x * 91.7 + in.treeSeed * 37.3) * 43758.5453);
      reflectK = reflectK * (1.0 - GLASS_REFLECT_SPREAD * fract(ph * 7.31));
      if (ph < GLASS_BLINDS) {
        pane = GLASS_BLIND_TINT * shade;
        reflectK = reflectK * GLASS_BLIND_REFLECT;
      }
    }
    lit = mix(pane, env, reflectK);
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
        fract(sin(in.uv.x * 53.1 + in.treeSeed * 19.7) * 24634.6345),
        GLASS_VARIETY,
      );
      room = select(0.0, 0.6 + h * 1.6, h < ROOMS_LIT);
    }
    lit = lit + warm * dusk * 0.55 * room;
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
      let rough = select(select(select(select(0.7, 0.92, cloth || carved), select(0.42, 0.58, skin), (timber && !carved) || skin), 0.08, isWindow), GLOSS_ROUGHNESS, gloss);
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
