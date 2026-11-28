// Buildings pass (#566 FR1-FR4, #591-fu P0a textured walls + pitched roof).
// Draws extruded OSM-footprint prisms with a pyramid roof cap and samples a
// shared albedo atlas (brick wall on the left half, tile roof on the right).
// Reads per-instance `(x, z, height, bitcast<u32>(paletteIndex))` from
// `centres`, half-sizes from `sizes`, and synthesises a 48-vertex geometry
// (36 box + 12 pyramid roof) scaled to that footprint and height. Receives
// CSM via the shared `sampleShadow` snippet from `shaderSnippets.ts`.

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

@group(2) @binding(0) var<storage, read> centres: array<vec4<f32>>;
@group(2) @binding(1) var<storage, read> sizes: array<vec2<f32>>;
// #846 FR1/FR2 — one slice per profile: albedo detail (roughness in alpha)
// and a tangent-space normal map, laid out by `scenery/buildingMaterials.ts`.
@group(2) @binding(2) var albedoTex: texture_2d_array<f32>;
@group(2) @binding(3) var materialSampler: sampler;
@group(2) @binding(5) var normalTex: texture_2d_array<f32>;
// #846 FR6/FR9 — the window glow for the hour and the tier's grime switch
// (`packBuildingParams` in `scenery/buildingSurface.ts`).
struct BuildingParams {
  glow: f32,
  grime: f32,
  normals: f32,
  _pad: f32,
};
@group(2) @binding(4) var<uniform> buildingParams: BuildingParams;

struct VSOut {
  @builtin(position) pos: vec4<f32>,
  @location(0) worldPos: vec3<f32>,
  @location(1) normal: vec3<f32>,
  @location(2) viewZ: f32,
  @location(3) @interpolate(flat) paletteIndex: u32,
  // #846 FR1 — the surface's own tile UV, unwrapped (metres / tile size).
  @location(4) uv: vec2<f32>,
  @location(5) @interpolate(flat) isRoof: u32,
  // #591-fu P1 (buildings colour variety): per-instance tint seed in
  // [0, 1); fragment jitters wall + roof hue + lightness so a row of
  // residential buildings doesn't collapse into one repeated colour.
  @location(6) @interpolate(flat) tintSeed: f32,
  // #846 FR6 — wall height, for the stain under the eaves.
  @location(7) @interpolate(flat) wallHeight: f32,
  // #846 FR10 — wall, roof, soffit, coping or parapet (`buildingGeometry.ts`).
  @location(8) @interpolate(flat) part: u32,
};

// #846 FR10 — the building's vertices come from `BUILDING_GEOMETRY_WGSL`
// (`scenery/buildingGeometry.ts`): walls, a hipped roof with eaves and a
// soffit on houses, a flat roof behind a parapet on commercial and
// industrial blocks. The depth pass draws the same table.

@vertex
fn vs_main(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> VSOut {
  let instance = centres[ii];
  let origin = vec3<f32>(instance.x, 0.0, instance.y);
  let height = max(0.1, instance.z);
  let half = sizes[ii];
  let packed = bitcast<u32>(instance.w);
  let flat = buildingFlatRoof(min(packed & 0xffu, PALETTE_SLOTS - 1u) / PALETTE_VARIANTS);
  let world = origin + buildingCorner(vi, half, height, flat);
  // Face normal from the triangle this vertex belongs to.
  let t0 = vi - vi % 3u;
  let a = buildingCorner(t0, half, height, flat);
  let e = cross(buildingCorner(t0 + 1u, half, height, flat) - a, buildingCorner(t0 + 2u, half, height, flat) - a);
  let part = buildingPart(vi);

  var out: VSOut;
  out.pos = frame.viewProj * vec4<f32>(world, 1.0);
  out.worldPos = world;
  out.normal = select(vec3<f32>(0.0, 1.0, 0.0), normalize(e), dot(e, e) > 1e-12);
  let viewPos = frame.view * vec4<f32>(world, 1.0);
  out.viewZ = -viewPos.z;
  out.paletteIndex = packed;
  out.part = part;

  // #846 FR1 — tile UV, unwrapped: walls run U round the perimeter (z on
  // the X-facing walls, x on the Z-facing) and V down from the eaves; roof,
  // soffit and coping project world (x, z). The fragment picks the tile.
  var uv: vec2<f32>;
  var isRoof: u32 = 0u;
  if (part == 0u || part == 4u) {
    let perim = select(world.z, world.x, abs(out.normal.z) > 0.5);
    uv = vec2<f32>(perim, -world.y) / MATERIAL_TILE_M;
  } else {
    uv = vec2<f32>(world.x, world.z) / MATERIAL_TILE_M;
    isRoof = select(0u, 1u, part == 1u);
  }
  out.uv = uv;
  out.isRoof = isRoof;
  // Hash the instance id into a stable [0, 1) seed — cheap LCG using the
  // two low bytes of `ii`, enough variety for a ~1k-instance pool.
  let seed = (f32((ii * 2654435769u) & 0xffffu) / 65536.0);
  out.tintSeed = seed;
  out.wallHeight = height;
  return out;
}

// Palette (#846 FR3): twelve (base, wall, roof, accent) slots, three
// variants per profile, prepended from `BUILDING_PALETTE_WGSL` in
// `scenery/buildingPalette.ts`. Slot = profile * 3 + variant.

// #567 follow-up: per-palette window stripe profile. MUST stay in lockstep
// with `src/lib/scenery/buildingWindowProfile.ts` — a drift there means
// the shader and the unit tests disagree on where windows land. The four
// vec4s pack (spacingU, spacingV, baseOffsetV, _pad); the paneUV + frame +
// band arrays pack the remaining fields.
const WINDOW_SPACING = array<vec4<f32>, 4>(
  vec4<f32>(1.8, 3.0, 1.5, 0.0),  // 0 residential
  vec4<f32>(1.8, 3.0, 1.5, 0.0),  // 1 commercial
  vec4<f32>(3.0, 10.0, 1.5, 0.0), // 2 industrial
  vec4<f32>(2.2, 3.0, 1.5, 0.0),  // 3 fallback
);
const WINDOW_PANE = array<vec4<f32>, 4>(
  vec4<f32>(1.0, 1.6, 0.15, 0.0), // 0 res: paneU, paneV, frameThickness
  vec4<f32>(1.4, 2.0, 0.15, 0.0), // 1 com
  vec4<f32>(2.0, 1.0, 0.20, 0.0), // 2 ind
  vec4<f32>(1.1, 1.5, 0.12, 0.0), // 3 fallback
);
const WINDOW_BAND = array<vec2<f32>, 4>(
  vec2<f32>(1.0, 60.0),   // 0 res: minHeight, maxHeight
  vec2<f32>(1.0, 120.0),  // 1 com
  vec2<f32>(6.0, 9.0),    // 2 ind: clerestory band
  vec2<f32>(1.0, 40.0),   // 3 fallback
);
@fragment
fn fs_main(in: VSOut) -> @location(0) vec4<f32> {
  let packed = in.paletteIndex;
  let slot = min(packed & 0xffu, PALETTE_SLOTS - 1u);
  let idx = slot / PALETTE_VARIANTS;
  let base = PALETTE_BASE[slot];
  let wall = PALETTE_WALL[slot];
  let roof = PALETTE_ROOF[slot];

  // Pick the palette tint by surface: roof slopes land on `roof`, the base
  // course (lower 0.5 m of the walls) on `base`, everything else on `wall`.
  // `in.isRoof` is set for the roof slopes only (#846 FR10: not the soffit,
  // coping or parapet).
  var surface: vec3<f32>;
  if (in.isRoof == 1u) {
    surface = roof;
  } else if (in.worldPos.y < 0.5) {
    surface = base;
  } else {
    surface = wall;
  }

  // Per-instance tint jitter: shift the surface hue slightly cooler or
  // warmer and ±8% in lightness so a row of ~20 buildings reads as its
  // own set of houses rather than one stamp repeated. The wall gets a
  // bigger lightness delta than the roof so the eye doesn't lock onto the
  // roof's tile pattern as the de-facto tiling.
  let tj = (in.tintSeed - 0.5) * 2.0;
  let hue = vec3<f32>(1.0 + tj * 0.09, 1.0 + tj * 0.04, 1.0 - tj * 0.07);
  let lightMul = select(1.0 + tj * 0.10, 1.0 + tj * 0.06, in.isRoof == 1u);
  surface = surface * clamp(hue, vec3<f32>(0.75), vec3<f32>(1.25)) * lightMul;

  // Sample the shared albedo atlas (brick/stone wall on the LEFT half, tile
  // on the RIGHT). The texture is neutral grey so `tint * texel` reads as a
  // palette-tinted brick/tile rather than a wholly new colour.
  // #846 FR1/FR2/FR8 — this building's facade or roof tile of its profile's
  // slice. Explicit gradients from the unwrapped UV keep the tile seams out
  // of the mip selection.
  let roofSurface = in.isRoof == 1u;
  let tile = select(select(0u, 1u, (packed & FACADE_BIT) != 0u), select(0u, 1u, (packed & ROOF_BIT) != 0u), roofSurface);
  let auv = materialAtlasUv(roofSurface, tile, in.uv);
  let gx = dpdx(in.uv) * 0.5;
  let gy = dpdy(in.uv) * 0.5;
  let detail = textureSampleGrad(albedoTex, materialSampler, auv, idx, gx, gy);
  let roughness = detail.a;
  var shaded = surface * detail.rgb * DETAIL_GAIN;
  // #846 FR6 — at tier medium+ a low-frequency grime layer darkens the
  // splash zone near the ground and the run-off under the eaves.
  if (buildingParams.grime > 0.5 && in.isRoof == 0u) {
    shaded = shaded * grimeFactor(in.worldPos.y, in.wallHeight, grimeNoise(in.worldPos));
  }
  let geomN = normalize(in.normal);
  var n = geomN;
  if (buildingParams.normals > 0.5) {
    // Tangent frame of the tile UV: U along the wall (or world x on the
    // roof), the map's up the wall (or world -z on the roof).
    // Roof, soffit and coping are mapped in plan, so their frame is world x
    // and -z; walls and the parapet's inner face run along and up.
    let planMapped = in.part != 0u && in.part != 4u;
    let along = select(vec3<f32>(0.0, 0.0, 1.0), vec3<f32>(1.0, 0.0, 0.0), abs(geomN.z) > 0.5 || planMapped);
    let up = select(vec3<f32>(0.0, 1.0, 0.0), vec3<f32>(0.0, 0.0, -1.0), planMapped);
    let t = normalize(along - geomN * dot(geomN, along));
    let b = normalize(up - geomN * dot(geomN, up) - t * dot(t, up));
    let m = textureSampleGrad(normalTex, materialSampler, auv, idx, gx, gy).xyz * 2.0 - 1.0;
    n = normalize(t * m.x + b * m.y + geomN * max(m.z, 0.05));
  }
  let toFrag = in.worldPos - frame.camPos;
  let viewDir = normalize(toFrag);
  // Glass is lit by what it reflects, not by the wall's diffuse term.
  var glass = false;
  var glow = vec3<f32>(0.0);

  // #567 follow-up: wall faces (not roof, not the base course) get a
  // per-profile window grid overlay. The classifier mirrors
  // `classifyWindowCell` in `buildingWindowProfile.ts`.
  if (in.part == 0u && in.worldPos.y >= 0.5 && in.worldPos.y < in.wallHeight - 0.3) {
    let band = WINDOW_BAND[idx];
    if (in.worldPos.y >= band.x && in.worldPos.y <= band.y) {
      // Walls perpendicular to X use `worldPos.z` as the perimeter axis,
      // Z-perpendicular walls use `worldPos.x`. Normal picks one.
      let perim = select(in.worldPos.z, in.worldPos.x, abs(in.normal.z) > 0.5);
      let spacing = WINDOW_SPACING[idx];
      let pane = WINDOW_PANE[idx];
      let halfPaneU = pane.x * 0.5;
      let halfPaneV = pane.y * 0.5;
      let vRel = in.worldPos.y - band.x - spacing.z;
      let localU = perim - round(perim / spacing.x) * spacing.x;
      let localV = vRel - round(vRel / spacing.y) * spacing.y;
      let absU = abs(localU);
      let absV = abs(localV);
      let inPane = absU < halfPaneU && absV < halfPaneV;
      let inFrame = (absU <= halfPaneU + pane.z) && (absV <= halfPaneV + pane.z);
      if (inPane) {
        // #846 FR4 — the pane reflects the sky (and the sun's highlight)
        // over a dark interior; after dark some rooms are lit (FR9).
        let r = reflect(viewDir, geomN);
        shaded = glazingColour(skyColourToward(r), -dot(viewDir, geomN), dot(r, normalize(frame.sunDir)), lighting.sun.rgb);
        glass = true;
        let cell = vec3<f32>(round(perim / spacing.x), round(vRel / spacing.y), in.tintSeed * 97.0);
        let lit = step(1.0 - WINDOW_LIT_SHARE, buildingHash(cell));
        glow = WINDOW_LIGHT * buildingParams.glow * lit;
      } else if (inFrame) {
        // #846 FR3 — trim in the palette's accent colour.
        shaded = PALETTE_ACCENT[slot];
      }
    }
  }

  // Half-lambert against the global sun direction, scaled by the shadow map,
  // with a soft hemisphere ambient so a face in shadow still carries hue.
  let ndotl = max(dot(n, normalize(frame.sunDir)), 0.0);
  let lit = sampleShadow(in.worldPos, in.viewZ);
  var diffuse = shaded * (0.28 + 0.72 * ndotl * lit);
  // #846 FR2 — a broad sheen from the roughness map: wet slate and metal
  // catch the sun, render and brick barely do.
  let h = normalize(normalize(frame.sunDir) - viewDir);
  let gloss = 1.0 - roughness;
  diffuse = diffuse + lighting.sun.rgb * (gloss * gloss * 0.3 * pow(max(dot(n, h), 0.0), mix(8.0, 96.0, gloss)) * ndotl * lit);
  if (glass) {
    diffuse = shaded + glow;
  }
  // #765 FR6 — past the ground's haze start a building fades into the sky
  // behind it over the same range as the ground and the kit models.
  let hazed = mix(skyColourToward(normalize(toFrag)), applyFog(diffuse, toFrag), horizonAlpha(length(toFrag.xz)));
  return vec4<f32>(hazed, 1.0);
}
