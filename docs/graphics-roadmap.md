# Graphics roadmap

_Long-term plan for a large step up in VirtualRow's scene quality, with an
Android phone as the main target. Started 2026-12-20 on the
`claude/graphics-overhaul` branch. Companion: [graphics-quality-lab.md](graphics-quality-lab.md),
the tooling that measures every step._

## Next phase (state on 2026-12-25, after the branch review)

The flag work is shipped: 106 flags are `ready` and on by default from their
`minTier` (the Graphics quality setting; 50 of them from basic); frame
pacing holds on all five tiers (real 90 s rows). 19 experimental flags stay
behind the 🐛 panel. `embankment-scrub` graduated from medium and
`governor-detail` on every tier.

Done in the branch review (2026-12-25): GPU buffers freed for every LOD
rung, the governor's detail step no longer holds back the render scale,
far-out shader hashes wrapped, no sprite leaf atlas without sprite pools,
the landscape telemetry kept out of production, no matrices built per
frame with TAA on. Every GLB under `public/assets` now has a licence row
(`backdrop/`, the building sets and the card trees included, and the
ambientCG leaf photos as third party), and a kit model keeps its biome's
palette, metalness and no-texture rules in any folder
(docs/art-direction.md).

What is left, in order:

1. **Before promotion to `main`.** Re-record the visual baselines (they date
   from 2026-12-18, and the shipped defaults change every frame): the
   `visual-baseline` label on the PR. Decide the art direction for
   `kit-textured`, which puts the photographic materials on the authored
   tier-a, tier-b and tier-d models too; docs/art-direction.md still scopes
   them to `tier-d-osm` and the bridges c01, c02, c04.
2. **Ship the app.** The TWA: icon set, Digital Asset Links on the Pages
   site, a signing key held by the owner, Play listing. Later, at the
   owner's request; needs the owner's accounts.
3. **Models.** Paused at the owner's request. When it resumes, start with
   the worst offenders the surveys found: the spiky-topped tree on
   Cuyahoga, the bare V-trunked tree (Cambridge). The kit swaps waiting on
   it: `kit-pylon`, `kit-launch-hull`, `kit-moored-hulls`,
   `kit-bridge-detail`, `kit-bank-plants`, `town-furniture`, `bank-berm`,
   `ramp-turf`, `bark-natural`.
4. **Experimental flags with a result but no decision.**
   `wood-drawn-ground` (the experiment log says it graduates with
   `parkland`, which is ready from low: park trees float without it) and
   `building-far` (-18 % GPU on the low phone, no rejection recorded).
   Candidates for deletion, each needing the owner's word: `ground-photo`
   (next to no visible change), `bank-detail` (a stopgap until `bank-grass`,
   now ready; it also carries `KIT_GRASS`), `far-cards` (at the noise floor).
5. **Water.** Spectrum and glint tuning sits with #1600-#1602 on `dev`;
   agree it with their owner before touching the water passes.
6. **Retire graduated flags** (below, "How every change ships", step 4):
   none yet; the first candidates are the 50 flags ready from basic, whose
   flag-off path no tier draws, after a release on production.

How each flag was built, measured, graduated or dropped is the experiment
log: [graphics-experiments.md](graphics-experiments.md), in the order the
work was done.

## Where the look comes from today

The engine is not the bottleneck. It already has cascaded shadows, SSAO, bloom,
depth of field, SSR water, particles and weather. What limits the picture is
the **content** and a few **self-imposed rules**:

| Measured (`gfx:report`, base rung, 2026-12-20) | |
|---|---|
| Kit materials with any texture | 0% in every tier except tier-e (17%, bark) |
| Kit materials with a normal map | 0 of ~1,600 |
| Mean triangles per kit model | 500 – 4,000 |
| Scenery on disk | 51 MB (all rungs) |

- **The kit is CAD solids with flat colours.** `scripts/scenery_kit/` builds every
  tree, hill and bank from CadQuery primitives. That suits buoys, docks and
  bridges. For anything organic it reads as a toy set, and
  [art-direction.md](art-direction.md) says so itself. Better prompts to the LLM
  that writes CadQuery won't fix it: the medium is the ceiling.
- **The rules cap it.** ≤24 colours per biome, no textures on tier-f hills, a
  scenery shader that ignores roughness and metalness, flat strips for ground
  until #762, and no billboard cards for trees.
- **The rower, boat and water are already at a higher level** than the scenery
  around them. That gap is what the eye catches first.
- **The framing hides the world.** A survey of the demo route
  (`GFX_SURVEY=chase,side,high`) found about 80% of every chase frame is
  water: the camera sits low and the horizon sits near the top. In portrait on a
  phone, the boat is mid-screen with roughly 45% empty water below it. That is
  the cheapest quality lever on the list.

## Platform decision

**Stay on the WebGPU web app, and ship it to Android as a Trusted Web Activity.**

- WebGPU is a Vulkan/Metal-class API. What it lacks (hardware ray tracing, mesh
  shaders, bindless resources) is not usable on a phone GPU anyway. Chrome on
  Android 12+ ships WebGPU on Qualcomm and ARM GPUs.
- On a phone the real limits are the same for web and native: GPU power,
  thermal throttling, memory and download size.
- A TWA (Bubblewrap) runs the deployed app in Chrome. WebGPU and Web Bluetooth
  (PM5/FTMS) keep working, and it is a Play Store app. A plain WebView wrapper
  (default Capacitor) would lose Web Bluetooth.
- A native engine (Unity URP, Godot, Unreal) means rewriting the renderer, the
  UI, BLE, FIT export and sync. What it really buys is an asset ecosystem, and
  phase 5 gets most of that through CC0 and generated assets.

**Revisit at the phase 2 exit** with numbers: if a mid-range Android phone
cannot hold the `medium` tier at 30 fps with phase 1–2 features on, evaluate a
native client for the scene alone.

## How every change ships

1. **Behind a flag, off by default.** Flags live in
   `src/lib/scene/graphicsFeatures.ts`. They are set by the build
   (`VITE_GFX_FEATURES`), the 🐛 panel ("Graphics features (roadmap)") or the
   URL (`?gfx=scenery-pbr,-taa`). Outside production only the build counts.
   A pass reads `opts.graphicsFeatures` at creation.
2. **Measured before and after.**
   `GFX_VARIANTS="baseline=none;candidate=none,<flag>" npm run gfx:measure -- --against <last run>`.
   The PR carries `report.md` and the contact sheet.
3. **Graduated into the user's Graphics quality setting, not a new switch.**
   When a feature is proven, its status becomes `ready` and it turns on from
   its `minTier` up. Rowers keep the one control they already have. The flag
   stays as a developer override and a kill switch.
4. **Retired.** Once a feature has been `ready` on production for a release
   with no regressions, the old path and the flag are deleted. A flag ready
   from basic is dead code when off (no tier draws its old path), so it
   goes first; one ready from low or medium keeps its old path for the
   tiers below. Nothing is retired yet (2026-12-25).

### Graduation criteria (per feature)

- The contact sheet looks better, reviewed by a person, not just by the numbers.
- **realism** (distance to the reference photos) improves on the shots in the
  feature's scope and gets worse on none beyond the noise floor.
- GPU p95 stays inside `RENDER_BUDGET[minTier]`, and the frame-pacing spec
  passes on the laptop and on the reference Android phone.
- The download-size increase is stated, and the phone tier stays within its
  budget (set in phase 6).
- Unit tests for the new pure logic, and a visual baseline re-recorded with the
  `visual-baseline` label.

## Phases

Rough sizes assume one developer with an agent. Phases 1 and 5 can overlap
with the others.

### Phase 0: Foundations (this branch)

- [x] Graphics flags with tier graduation, a 🐛-panel UI and engine plumbing.
- [x] Quality lab: GPU capture per shot × variant, image metrics, diff heat
      maps, contact sheet, kit statistics, run-to-run comparison.
- [x] Add a **narrow-river route** to the shot catalogue. The Charles basin is
      wide, so banks are small in frame; a prebaked river route (like the
      guest-row fixtures) puts the scenery where the camera can judge it.
      Done 2026-12-21: a shot may name a recorded course (`route`, which
      `GFX_ROUTE` overrides), and `chase-canal-midday` rides the Heerenveen
      canal (course 277, 56 m wide). Full stack against baseline
      (reports/gfx/canal1): 2.00 → 2.24 ms.
- [x] Record the **baseline run** on the laptop and keep it as the
      `--against` reference. Done 2026-12-21: `reports/gfx/baseline-2026-12-21`
      (git-ignored, on the laptop), the plain engine against the whole stack
      over the ten catalogue shots. Stack: GPU p50 2.10 → 2.63 ms (+25 %),
      detail +64 %, flat area −38 %, colourfulness −43 % (the saturated
      cartoon tones taken down to natural ones). Measure a change with
      `npm run gfx:measure -- --against reports/gfx/baseline-2026-12-21`.
- [x] Gather 20–40 **reference photos** of real rowing venues (own photos,
      or CC0) in `reports/gfx-reference/`. Same framing as the shots: chase
      height, river with banks, a mix of light conditions.
      Done 2026-12-23: 24 water-level views from Wikimedia Commons (Thames,
      Schuylkill, Lake Carnegie, Vltava, Neckar, Mosoni-Duna, ...), licence
      and author per file in `reports/gfx-reference/SOURCES.md`. Most are
      CC BY / BY-SA: local reference only, never shipped. See "Realism
      against photographs" below.
- [ ] **Android capture**: run the lab against Chrome on a phone over
      `adb` (Playwright `_android` or CDP), so cost numbers come from the target.

### Phase 1: Light and image, 2–4 weeks, cheap per millisecond

| Flag | What | Notes |
|---|---|---|
| `camera-framing` | Horizon height and camera pitch per aspect ratio | Portrait phones first; no GPU cost at all |
| `low-sun-lift` | A third of a stop more exposure for a low sun where there is no auto-exposure (added; **removed 2026-12-27**: every tier meters) | Phones look down at dark water in golden light; no GPU cost |
| `taa-sharpen` | A clamped sharpen after the TAA resolve (added) | TAA's blend of jittered frames softens a still frame; +0.03 ms |
| `water-glint` | The near sun glint as sparkles from tilted facets (added) | A phone looking down into the glint saw one soft blob; +0.02 ms |
| `sky-sun-world` | The low tiers' sun disc where the sun is (added; **removed 2026-12-27**: every tier draws the sky model) | A screen-space disc: same spot at any heading, stretched tall in portrait, at the horizon at midday; no cost |
| `tonemap-agx` | AgX tone map, exposure per condition | Fixes saturated, plasticky highlights; almost free |
| `scenery-pbr` | GGX specular from kit roughness/metalness | The kit already carries the values (#1132 hygiene) |
| `sky-ibl` | Ambient and specular from the sky dome (SH + prefiltered cube) | Ties scenery to the sky; biggest single "grounding" win |
| `aerial-perspective` | In-scatter and extinction by distance from the sky model | Depth for hills and far banks. Already in the engine outside the flag: `applyFog` (`AERIAL_FOG_WGSL`, #893) fogs toward the sky's own colour in each direction, takes the blue first with distance and adds a warm Mie glow toward a low sun |
| `taa` | Jittered temporal AA, replacing FXAA from medium up | Kills foliage shimmer; prerequisite for alpha-tested leaves |

Exit: realism improves on every shot; `medium` stays inside its budget.

Status (2026-12-20, Radeon VII, lab runs in `reports/gfx/`):

- [x] `camera-framing` (ready): chase horizon at NDC 0.3 with a
      waterline floor. Detail +2.1 %, flat −2.5 %, GPU unchanged.
      Later the side view too: a route survey (reports/gfx/survey2) showed
      its frames as water to the top edge, because on narrow water
      `sideOffsetMetres` brings the camera in close at the open-water 2.2 m
      height, looking steeply down. With the flag the side camera's height
      scales with its distance out (`framedSideUpMetres`, never below
      0.9 m), and it aims for the horizon like the chase view
      (reports/gfx/survey3, sideframe1): the bank, its trees and the hills
      are in the frame.
      Later the cockpit view too: its survey (reports/gfx/surv14) showed
      only water and the stern deck, the banks at or past the top edge,
      since the eye looks 11° down (#1142 FR5, to see a stroke coach that
      is ~53° down and never in frame). With the flag it aims for the
      same horizon, without the chase's waterline floor (the stern deck is
      under the eye and stays in frame); a portrait phone, whose horizon
      is already lower, is unchanged. The rower now sees the banks, the
      buildings, the sky and the crews astern (cock3). GPU +0.16 ms on
      the cockpit frames, for the scenery now in view.
      The lab catalogue gains `cockpit-crews-midday` (1280×720, high,
      survey point 0.55), so the rower's own view is measured with the
      rest; at full size it shows the same change (reports/gfx/cock4).
- [x] `sky-ibl` (ready): the kit scenery takes the conditions' sun
      colour, ambient tint and shadow strength, plus the hue of the sky a
      side face looks at. A cheap analytic stand-in for SH lighting from the sky.
      Colourfulness +4.6 %, GPU +3 % (~0.06 ms).
- [x] `scenery-pbr` (ready): GGX sun highlight (roughness 0.7 kit,
      0.08 glass) and Schlick sky reflection on glazing. Small on these
      shots (few windows in view); GPU +1 %.
      Later: the glazing branch had never run. The shader looked for the
      sentinel glass by its sRGB value (b > 0.5), but the vertex colour is
      the GLB's linear 0.392, so neither this nor the #846 FR9 dusk window
      glow (flags off too) ever lit a pane. Fixed (`isKitWindowColour`,
      tested against every kit palette colour). The pane is now a dark
      neutral reflecting at least 30 % sky, not the marker blue, and at
      dusk about two in five 3 m "rooms" glow, at their own strengths
      (reports/gfx/glass3).
- [ ] `tonemap-agx`: the composite already uses ACES, so this is a smaller win than first thought.
      Probed 2026-12-20 (reports/gfx/agx1): the minimal AgX fit, exposure
      matched to ACES at mid-grey (× 1.333), lifts the shadows and compresses
      the highlights. The frames, already hazy, came out grey and washed out.
      Not worth a flag as is; only with a "punchy" look (more contrast and
      saturation) and a reason, such as clipped sun highlights.

### Phase 2: Vegetation, 4–8 weeks, the biggest perceived gap

| Flag | What |
|---|---|
| `foliage-cards` | New `tier-e2` kit: textured leaf-cluster cards with an atlas, alpha-to-coverage, LODs to a far impostor |
| `foliage-wind` | Vertex sway on leaf/bark materials, driven by the water state (#1146). Already in the engine outside the flag (`plan/sceneryWind.ts`: crowns, reeds and flags sway with a gust wave); what is left, per-leaf flutter, is sub-pixel past ~15 m and not worth a flag |
| `bank-grass` | GPU-instanced grass and reed blades on the bank strips |

Content pipeline: generate trees with Blender from Python (Sapling-style
generator, deterministic seeds, like `build_scenery.py` today) or ingest CC0
photoscans, then bake atlases with `build-flora-atlas.mjs` and KTX2.

Status (2026-12-20): `foliage-cards` is **experimental**, without Blender.
`scripts/build-tree-cards.mjs` grows a branching skeleton per species,
fitted to the CAD tree's bounds and using its colours. It clothes the skeleton in
alpha-tested leaf-cluster cards whose normals point out of the crown, and
writes LOD0 / `.lod1` / `.lod0_hq` (the CAD `.far` rung is reused) to
`public/assets/flora/tree-cards/`. That folder is outside the kit, so
`build:assets` never touches it. A procedurally painted atlas
(`public/assets/flora/leaf-cards.png`) holds the leaf sprays and the kit's
bark families. The engine marks card leaves `uv.z` 6/7 and alpha-tests them
with a cutoff that adjusts to the mip level, so far crowns keep their coverage.
All 33 deciduous and conifer trees (summer and autumn) are built; palm, reeds and the woodland blocks stay CAD.
Cards cut their leaves out of the shadow map too (a cutout depth pipeline).
Reed beds (`e11-reed-bed-clump`) are cards too now: the CAD clump was sixteen
20 mm square straw sticks, which read as glowing yellow columns on summer
banks. The atlas's free bark-row slot (tile 11) holds reed blades with plumes
above them. The clump is crossed two-sided cards: blades in the kit's
`SCRUBG` green, plumes in its `REED_HEAD`, both leaf cards (so they sway, cut
out, and keep through winter as evergreens). A/B twice (reports/gfx/reedoff1-2,
reedon1-2): GPU unchanged.
The bank's reed margin (`f03-bank-reed-margin`, tier-f) follows: its 54 CAD
stems become green blade cards with plumes over the kit's own sedge mat,
which is kept. `tierFLook` now keeps a card a card, and the margin is
evergreen like the e11 clump. Tan blades were tried and dropped: the
crown colouring normalises every leaf to one luminance, and at that
brightness tan reads as autumn red. A/B twice (margoff/margon 1-2): GPU
−0.01 to −0.03 ms.
The reed stand (`f20`, twelve 22 mm stems) and the grass tuft (`f18`, nine
16 × 7 mm sticks, blades only) follow, both evergreen. A/B twice
(tuftoff/tufton 1-2): under 0.6 % of pixels on these shots, GPU unchanged.
Real leaf photos for the atlas: built as `leaf-photo` (2026-12-22, below). (`taa` shipped as its own flag;
the card far rung is `far-cards`, below.)

**Decision needed (team):** leaf cards *inside a GLB* are authored kit
geometry, not the procedural "billboard cards for trees" that #957 forbids.
Confirm that reading before the work starts.

#### `bark-natural` (2026-12-21)

Tree trunks on every bank shot read as glowing orange poles. Two reasons:
the kit writes bark as its sRGB hex (oak `#5A4A3A` is stored as 0.35) and
the decoder read it as linear light, then lifted it 3.5× (`VEGETATION_ALBEDO_GAIN`,
from before the crowns had their own rule): a luminance near 1, five times
the tree's own crown. And a leaf-card tree's trunk also samples its bark
texture, which carries the same brown again, so the tint is applied twice.

`bark-natural` (experimental, from `low`) decodes the hex to linear, halves
its saturation, gives it a gain of 1.25 and holds it in [0.06, 0.45]; a
textured trunk then divides by its texture's linear mean
(`BARK_TEXTURE_MEAN`, which a test recomputes from the PNGs), so
texel × colour averages the authored bark and the texture adds only grain.
Only vertices the kit tags as wood change. Oak is dark under its crown,
plane and birch stay pale (reports/gfx/bark4): side-bank trunks go from
(162, 114, 55) to (151, 134, 111). Decode-time only, so no GPU cost.
Three tunings on the way (bark1-3) were too dark, unchanged (clamped by the
ceiling) and birch-white.

#### `ramp-turf` (2026-12-21)

In both bridge shots a dark green wall stood at each end of the bridge: the
approach embankment (`c26-ramp-embankment`, #1323), whose batter faces the
river. The kit paints it `ALGAE` (#4A5E3E), the waterline-slime green, so
it read as a slab, not a grass bank. `ramp-turf` (experimental, from `low`)
scales its colours per channel at decode, in linear light, from `ALGAE` to
the kit's bank `GRASS` (#5E8A46), keeping its baked AO; a test checks the
gain against the built GLB's material. At midday the embankments now carry
the bank on up to the deck; at dusk they are backlit and stay dark, but
green (reports/gfx/turf1). Decode-time only, no GPU cost. A kit rebuild
with the colour changed in `tier_c_ramps.py` would do the same without a
flag once it graduates.

The c02 road bridge's LOD0 builds a `railposts` solid and never adds it to
its parts. Read closely, that solid is not posts: 200 × 13,600 × 250 mm bars
laid across the whole deck every 4 m, 125 mm proud of the road. The rails
are already solid 1.1 m walls, so the dead code is harmless and adding it
would put twenty bumps across the roadway; it stays out. (Corrects an
earlier note here that called it missing posts.)

### Phase 3: Terrain, with #762, 4–6 weeks

| Flag | What |
|---|---|
| `terrain-heightmap` | The land from the bank to 2 km as a mesh over the elevation grid: 30 m from the course's terrain file, else the live 90 m. See "Real terrain" below |
| `terrain-cliffs` | The map's `natural=cliff` lines as breaks in that mesh, with rock faces from the kit. Needs `terrain-heightmap` |
| `terrain-ways` | Ways on a hillside level across, houses in level yards, cut and filled into the slope. Needs `terrain-heightmap` and the ground plan (`house-grounds`, `mapped-ways`) |
| `terrain-splat` | Splat-textured ground (grass, soil, mud, rock) with a wet band at the shoreline |

**Decision needed (team):** the art direction bans textures on tier-f hills.
Splatting needs textured ground: relax the rule for the terrain path.
(Settled for foliage only, 2026-12-25: a tier-f model may draw leaf cards
through the card atlas, as the graduated `treeline-cards` do; any other
texture still fails the lint, in `scenery/tier-f/` and in `backdrop/`.)

#### Real terrain (`terrain-heightmap`, `terrain-cliffs`, 2026-12-29, #1663)

- **One ground.** `scenery/terrain.ts` plans the field and the mesh and gives
  `groundHeightAt(x, z)`, which buildings, trees and props stand on. On the
  strip the bank's own height holds; the strip's outer edge takes the mesh's.
- **Mesh.** `plan/terrainMesh.ts`: right-angled triangles, split where the
  land bends. The allowed error grows with distance from the course and by
  tier. It depends on the course, not the camera, so nothing changes while
  rowing and nothing can pop.
- **Water.** Mapped water caps the ground, so land never rises through it.
- **Hills.** Kit landforms are left out where the mesh shows the hill. The
  silhouettes past the data stay.
- **Reflection.** The horizon panorama the water reflects draws the mesh too.
- **Data.** `<id>.terrain.json` beside the landscape bundle
  ([landscape-bundles.md](landscape-bundles.md)). With no file the 90 m grid
  is used, and with no complete grid the scene is as before.
- **High relief.** Where the file has a grid out to 5 km, the hills are drawn
  that far with a haze of their own (`landAlpha`, `frame.fog.z`), and the
  kit's silhouettes give way to them. The water keeps its 1.7 km haze.
- **Steep shores.** Land that rises 22 to 38 % and more over its first 80 m
  leaves the water in one line, over the bank strip and past its 8 m cap. The
  line comes from below the surface, so it crosses it on the land's side.
- **Slope and height.** `plan/highland.ts`: rock from 40 to 50 degrees, wood on
  hillsides the map says nothing about, heath over the treeline (by latitude),
  snow well above it. The reflection uses the same rule.
- **Cliffs.** Low ground is on the right of an OSM cliff line. The height is
  the `height` tag, else the step across the line; under 4 m there is no
  cliff, and the kit stands up to 60 m. The wall is the hill's own: the mesh is
  cut along the line (`scenery/cliffCut.ts`, 2 m cells from high, 4 m below)
  and leans back 0.4 m for each metre up, as jointed rock does. So the edge is
  the hill's line, and both ends run out into the slope. Three kit models
  (`f55`, `f58`, `f59`), slanted beds of slabs, are let into it every 14 m, and
  `fitFaces` fits each to the drawn ground: no slab stands over the edge, and
  where a cliff has no wall there is no rock. Wall and models are one stone.
  `f57-broken-rock` is what has come off them: blocks at the foot of most
  faces, and along steep shores (`shoreRocks.ts`). Bushes stand in clumps
  against the foot, more of them where the cliff runs low
  (`scenery/cliffScrub.ts`), off ways, houses and water.
- **Rock.** `scenery/rockSurface.ts` gives the kit's rock and the mesh's bare
  slopes one stone: a photographed rock face (`scenery/rockPhoto.ts`, 425 kB,
  loaded with the first cliff or terrain) laid on from three sides at 2.7 m
  and 10.3 m a tile, for the breaks, cracks and grain down to 3 mm. Beds, rain
  stains, lichen, turf on what lies flat and a dark wet foot are noise in
  world space, so copies of a model differ and the tile does not show. The
  models are shaded smooth and creased only at real edges (`CREASED` in the
  scenery kit). Both have an HQ rung (from high, inside 40 m). At 4K on ultra,
  course 14, the photo in place of the computed cracks and grain: 16.6 to
  15.4 ms at the shore blocks, 14.2 to 13.4 ms by a cliff.
- **No holes.** Land below the water's surface fades with the water's own
  haze instead of being cut away: where the map has water the scene does not
  draw, the sky showed through.
- **Slopes.** A building stands level at its middle; `f56-foundation` fills the
  gap under its downhill side (`scenery/foundations.ts`).
- **Ways and yards** (`terrain-ways`, 2026-12-31). `scenery/gradedGround.ts`
  works the ground level across each way, drive and car park, which still climb
  along their line, and round each house at the height of its floor. Grass
  banks take it back to the hill. No more than 3 m is dug or filled: a large
  hall on a steep hill keeps its foundation wall. Where outlines overlap, the
  smaller house has its own height. The mesh's cells there are drawn finer (2 m
  from high, 4 m below; `FineCells`), and squares of them that are flat and
  evenly lit are drawn as one (`plan/fineCells.ts`); past 20 m from the strip on high,
  30 m on extra-high and 200 m on ultra they are 4 m: on a cliff's wall always, on
  turf where that moves the ground by less than 0.6 m. They come in blocks of 128 m, left out when out of view. In view that
  is 42k triangles where an even grid had 283k. So there is one ground and
  `groundHeightAt` includes it. Flat land gets no triangle more. What is laid
  round a house because it is there (paving, beds) is left out at the sides
  that stay steeper than 0.3 m a metre, and all of it where the house itself
  is dropped for standing on a cliff. Rock faces,
  the first 2 m by the water and the bank strip on gentle shores stay as they
  are, as does what lies far off (80 m past the strip on basic, 320 m on ultra).
- **Far hills.** Models fade out with the ground at 1.7 km. Left standing they
  hung in the sky, whose drawn colour they do not match up a hillside.

**Measured** on course 14, the hilliest with cliffs, both flags against none
(GPU p50, measured alone; triangles without shadows):

| Tier | GPU ms | Triangles | Draws, shadows aside |
|---|---|---|---|
| basic | 0.81 to 1.05 | 99k to 100k | 101 to 101 |
| low | 0.88 to 1.07 | 181k to 177k | 137 to 140 |
| medium | 1.21 to 1.59 | unchanged within 1k | 343 to 352 |
| high | 3.16 to 4.02 | 961k to 956k | 549 to 565 |
| extra-high | 3.17 to 3.74 | 535k to 501k | 481 to 477 |
| ultra | 3.36 to 4.30 | 562k to 567k | 455 to 465 |

These counts are the kit's alone: until 2026-12-31 the frame's triangles left the
land mesh out. It is now a group of its own (`land` in the render stats) and
counts towards the budget. On high, course 14, with shadows and land:

| View | No terrain | All three flags | Of that, land |
|---|---|---|---|
| bank, golden | 1,125k | 1,153k | 42k |
| bridge, midday | 1,292k | 1,351k | 63k |
| side, overcast | 780k | 764k | 18k |
| high water, dawn | 684k | 708k | 29k |

The bridge view is over high's 1.2M without the terrain as well: trees, houses
and meadows, no single one of them large. Low and medium draw 4k to 5k of land.

`terrain-ways` on top of both, course 14: no change on basic to medium in these
shots, +0.21 ms on high (8k triangles), +0.17 ms on extra-high and ultra.
Course 237: within 0.1 ms on every tier. The layout takes 0.3 to 0.4 s longer,
in steps of mostly under 15 ms, the longest 50 to 160 ms, on the broad courses the most.

`terrain-cliffs` as rebuilt on 2026-12-31, course 14, against the other two
flags alone: no change on basic to medium, +0.37 ms on high (9k triangles),
+0.28 ms on extra-high, +0.37 ms on ultra. Over a 90 s row
with all three flags the p95 is 16.8 ms from basic to extra-high, as without
them; the longest stall is 30 ms, on medium (one round).

| Asphalt tilted sideways by over 8 % | without | with |
|---|---|---|
| course 14 | 40 % | 4 % |
| course 13 | 52 % | 8 % |
| course 237 | 42 % | 4 % |
| course 1 | 40 % | 3 % |

Unpaved ways still tilt in places (37 % of course 14's gravel): by the cliffs
and at the water's edge the ground is left alone.

On Loch Ness (course 180, 512 m of relief, shown to 5 km), measured alone, with
the budget for each tier (`RENDER_BUDGET`):

| Tier | GPU ms (budget) | Triangles with shadows (budget) | Draws, shadows aside (budget) |
|---|---|---|---|
| basic | 0.84 to 1.22 (6) | 16k to 16k (400k) | 87 to 85 (450) |
| low | 0.81 to 1.11 (9) | 131k to 54k (500k) | 99 to 87 (600) |
| medium | 1.35 to 1.76 (12) | 171k to 165k (600k) | 300 to 298 (800) |
| high | 2.22 to 2.90 (18) | 530k to 524k (1.2M) | 326 to 309 (900) |
| extra-high | 2.56 to 3.45 (24) | 862k to 830k (2M) | 299 to 292 (1,100) |
| ultra | 2.88 to 3.61 (33) | 888k to 843k (3.5M) | 356 to 346 (1,600) |

90 s rows pass the pacing budget on every tier. Course 14, basic to extra-high:
p95 16.8 ms, longest stall 22 ms. Loch Ness, basic to ultra: p95 16.8 ms,
longest stall 36 ms (ultra with other load on the machine). The layout takes
40-200 ms longer on course 14, and about a second on the 33 km of Loch Ness, in
steps of mostly under 100 ms.

Flags off, the frame is as before on all 23 lab shots, at the low, medium
and high tiers: 21 match a frame of the branch point with no pixel more than 8/255 off, two
differ in 0.03 % of the pixels or less. A frozen shot settles in one of several
anti-aliasing phases, up to 5.9 % apart, so compare against several renders.

Not done: cliffs within 15 m of the shore are skipped, since the bank strip
draws the water's edge. Imported routes stay at 2 km: their live source has a
point limit.

### Phase 4: Water edge, 2–3 weeks

| Flag | What |
|---|---|
| `water-shoreline` | Depth-faded colour near the banks, a foam line, refraction |
| `water-contact` | Water darkens where a hull, blade, buoy or pier meets it (added; removed, superseded by `hull-contact`) |
| `boat-waterline` | The boat floats on the drawn swell at its draft (added) |
| `water-swell-mesh` | The swell drawn on a strip fine enough to hold it, so the river shows no straight folds (added, planned) |
| `water-flat-strip` | The strip drawn without the swell: no folds, the boat level on the same flat water (added) |


Status (2026-12-20): `water-reflections` is **experimental** (medium and up,
where the SSR exists). Since #957 every tree, building and boat is a kit
model drawn after the water, so the SSR mirrored only the sky and the bank
strip. With the flag, the opaque kit draws ahead of the SSR capture
(`engine/framePasses.ts`) and its translucent draws (the race ghost) after
the water. A tight march, whose hit slab is twice the step, removes the
speckles behind thin oars. Water within 8–20 m of the camera fades out, so
the player's own boat isn't mirrored from above. GPU +1.5 %.
With the tight march the #1190 near-bank SSR guard is no longer needed in
kit mode, so reeds and trees mirror right up to the shore.

Two fixes later, the banks actually show in the water (reflections were
still near-absent in every lab shot; reports/gfx/refldbg3 maps why):
- *Reach.* The march stopped after ~143 m, but water 100 m out mirrors a
  bank or a bridge tens to hundreds of metres beyond it. The tight march's
  first step now grows with the water's distance (`ssrFirstStep`, +0.02 m
  per metre), so the steps stay about the same size on screen.
- *Ripples.* Seen at a few degrees, a 3° ripple swings the reflected ray
  6°, into the sky or under the clamp. A distant pixel averages many
  ripples, so the march uses the normal with 12 % of its slope
  (`SSR_RIPPLE`); the sky keeps the full ripple.
Trees, houses and bridge piers mirror as broken columns now
(reports/gfx/refl4); the GPU cost is unchanged or slightly lower, as long
steps leave the screen sooner (reports/gfx/refl5). Still missing: anything
whose reflected ray leaves the top of the screen (tall buildings close to
the bank), the usual SSR limit.

`water-shoreline` is **experimental**: a narrow mirrored-bank lip (3.5 m,
its width wandering along the shore) in place of the sky the guard used to
put there. GPU +0.3 %. A wide band computed from the reflected ray's run to
the bank was tried and dropped: screen-derivative gradients of the shore
distance are too noisy (blocky), and the SSR does that job now.

`boat-waterline` (added to the plan, **experimental**, from `low`): the
scull's origin is its waterline, but it was lifted 20 cm so the swell
(±0.27 m, vertex-displaced) never came through the shell. The boat
didn't ride the swell, so it hovered with daylight under it in a trough
and still met crests. Now the CPU evaluates the same swell
(`plan/waterSwell.ts`, one source with the shader) on the strip's
triangles. The strip is one vertex per bank and a row every ~10 m, so the
drawn surface is a plane per triangle, not the swell. The hull rests on it
at bow, middle and stern (a triangle edge runs down the river) and
pitches with it. It sits 12 cm above it (keel on the water, room for the
stroke's trim). No roll: rolling the 3 m oar span buried a blade. The old
lift stays on lake polygons and in the turning basins. Same GPU cost
(reports/gfx/float3, float4; in motion, float-motion).

`water-contact` (added, **experimental**, from `medium`): eight taps in the
SSR capture darken water within 0.45 m of a captured surface. Measured
+2 % GPU for little: a hull, seen from the chase camera, rarely has a
captured surface that close in depth beside it; only the blades show it
(reports/gfx/contact2). A candidate to drop unless a better test (a
proper hull-footprint term once the boat's pose reaches the water) pays.

`hull-contact` (**ready**, from `low`) is that better test: the
boat's pose (position and heading, as the wake uses them) now reaches the
water in the fx uniform, and the water darkens within 0.35 m of the hull's
tapered waterline (`plan/hullContact.ts`, a CPU twin with property tests
and the WGSL built from the same numbers). The white hull sits in the
water instead of on it, most clearly from the high and phone cameras.
GPU unchanged (reports/gfx/hull1-2). `water-contact` stays a candidate to
drop.

`water-contact` checked again on top of the full stack (reports/gfx/contact9):
+0.05 to +0.07 ms on the desktop shots for at most 1.2 % of pixels changed,
mostly a barely darker band under the hull in the side view, where
`hull-contact` and `boat-waterline` already draw the waterline, and a little
along the far bank. Verdict: superseded by `hull-contact`. Removed (flag,
shader block, constants, tests); the stack renders the same, pixel for
pixel (reports/gfx/rmc1 against halo1).

`water-reflections` retuned: the kit mirror was switched off on water
within 8 m of the camera (fading in by 20 m), for the chase camera's view
of its own boat from above. The side camera stands 5-12 m out, so the
crew was never mirrored there. At 2 m the side view shows the rower and
hull in the water and the chase view no smear (reports/gfx/near0-1);
GPU unchanged (nearA/B).

`water-swell-mesh` (added to the plan, **planned**): the side survey
(reports/gfx/surv13) shows straight seams across the river, where the
wave pattern bends. They are folds in the geometry: `waterSwell` (a 7 m
wave, ±0.27 m) displaces the strip per vertex, and the strip
(`plan/waterStrip.ts`) is one pair of vertices across the river with long
segments, so each triangle is a differently tilted flat. The "roll" the
chase camera sees is those tilts. Checked: with the swell zeroed the seams
go (seam3); shading at the flat surface, TAA off and SSAO off leave them
(seam4-8). Fix: either a flat strip, with `boat-waterline` floating the boat
on flat water (`createStripSurface`), or a strip subdivided near the camera
finely enough for a 7 m wave (a few metres a cell across a band of the
river), with the boat on the same surface.

Built the first option as `water-flat-strip` (added, **experimental**,
from `basic`): the vertex stage leaves the swell out, and
`createStripSurface(strip, { swell: false })` floats the boat on the same
flat water. The folds go (reports/gfx/flat1, survey side 95), and the boat
sits level instead of tilted with a triangle; the waves stay in the
shading. What goes is the slow tilting of the whole river that the chase
camera saw as a roll: an art call, so it stays off. GPU unchanged on every
default shot (flat2).
A second case for it, from the stern survey (reports/gfx/surv14, stern1):
`boat-waterline` tilts the boat with the triangle under it, and from the
stern camera the near end of the hull dips under the water in three of
ten frames. With `water-flat-strip` the hull stays above it the whole
length.
A third, from the side view near the start (reports/gfx/seam-bow, a
temporary `side` shot at progress 0.01, desktop high, the full stack): a
hard vertical seam runs through the water's reflections from the far bank
down to the bottom of the frame. It shows only when the start's camera
settles on one position (z ≈ 42.7, about half the cold runs), where a
strip triangle edge lines up with the bow. Bisected over a dozen cold runs:
not the wake, the hull contact, the shadow, the SSR cull, TAA, the clouds or
`sky-world`. The sky term alone shows it; the normal and the body colour do
not; and with `water-flat-strip` the same position is seamless. So it is the
same fold, seen in the mirror: each tilted triangle reflects a different
patch of sky, and at a grazing angle the step is a line across the screen.
A user sees it whenever a strip edge falls in a side or chase view.

`water-swell-shade` tried, not kept (reports/gfx/ss1): with the strip
flat, the swell's own slope (a 6.8 m wave, peak slope ≈ 0.32) added to the
fragment normal, to give back the river's slow roll without the folds. At
full and at half strength it draws the regular diagonal bands that VP-16's
twelve wave trains were built to remove, from mid-distance to the bank, on
every chase shot. The roll the swell gave was only ever the aliased tilt of
long triangles; in the chase views the flat strip is within a few levels of
it (phone chase mean |Δ| 2.3, bridge chase 5.2, mostly the boat's own
float). Nothing worth keeping in the swell's look, so the art call for
`water-flat-strip` is now only about the boat's float.

`water-swell-mesh` assessed, not built: the strip's layout (two vertices a
station, `uint16` indices) is shared by `routeWaterFootprint`,
`createStripSurface` and the shore distances, so a drawn swell needs its
own camera-following grid, joined to the strip without a seam, with the
boat on it. That is a large engine feature for a ±0.27 m swell that adds
little over the waves the shading already draws. Recommended instead:
graduate `water-flat-strip` once art direction accepts losing the tilt.

#### The puppet crew, the boat afloat and the blades' water (2026-12-27)

| Flag | What |
|---|---|
| `puppet-rower` | A person or a carved puppet rows a wood-decked shell; the rower chooses who (below) |
| `boat-float` | The hull lies in the water, heaves, pitches and rocks with the crew sliding in it |
| `oar-water` | Drops, a faint wash and puddles start where the blades enter, pull and leave |
| `ao-reach` | Ambient shading only between surfaces close in depth: a head no longer wears a dark outline against the water behind it. No GPU cost |
| `boat-lod` | A boat draws the model its distance needs (full to 25 m, light to 80 m, far beyond), only where it is in view, and casts its shadow from a model of 14 parts |

`boat-float`, `oar-water` and `ao-reach` are **ready**, from `high` like the
rest of the overhaul. `boat-lod` is **ready** from `medium` (2027-01-02, below).
`puppet-rower` is on at **every tier** (2026-12-29): what
a rower picks has to show whatever the device. It is the one exception to the
overhaul's floor (`everyTier`), and it may cost the low tiers no more than the
first crews did. Below high the crew, the boat, the coach and the launch come
from light models (`*.lod1.glb`, `scripts/build-light-boats.mjs`): the same parts
and colours, at most 15,000 triangles a model against 41,700 for a first crew.
High draws the full crew and the light coach, extra-high and ultra the full
models of both. The same script trims the full ones of what no view shows (surfaces
move about 1 mm at most on the crew, 0.2 mm on cloth, under 2 mm on the launch): a crew went from 54,000 triangles to
32,000, and the 6 to 8 % that high and up had cost over `dev` went with them.
GPU time per frame against `dev`, coach included (Radeon VII, 1280 x 720):

| Tier | `dev` | this crew |
|---|---|---|
| basic | 0.84 ms | 0.83 ms |
| low | 0.93 ms | 0.91 ms |
| medium | 1.44 ms | 1.39 ms |
| medium, phone portrait | 1.35 ms | 1.26 ms |
| high | 2.95 ms | 2.94 ms |
| extra-high | 3.53 ms | 3.49 ms |
| ultra | 3.77 ms | 3.73 ms |

The profile page offers the crew the next row will
draw, so it follows the quality setting too.

The first crews slid 9 cm, swung the oars through 55 degrees and never
feathered or cleared the water. `plan/puppetRig.ts` rows a 43 cm slide and 98
degrees of oar, with the hands on the handles all the way; the blade squares,
buries, lifts and feathers (`plan/oarBlade.ts`). `scripts/build_puppet.py`
makes every figure on one skeleton, so they share the stroke, the kit and the
picker's slots.

**Who rows** is two choices in the appearance preference (2026-12-28), and one
model per build serves both looks:

- `figure`, the build: `neutral` (the default), `female` or `male`. They differ
  in shoulders, jaw and brows only; each has a face, four hairstyles, and a cap,
  visor or beanie shaped on its own head.
- `look`: a `human` (the default since 2026-12-29) with skin, or, for fun, a
  `puppet` of carved wood with a ball at each elbow, wrist and knee. Each keeps
  its own tone: nine skin tones, eight woods.

A first jointed figure with an egg of a head, and felt and vinyl versions, were
tried and dropped: the carved people's heads looked better on the puppet too.

The wood is shaded procedurally: long veins that turn from honey to red-brown
(no rings), and shallow gouge marks that catch the light. Skin is smooth and
matt, a little red where it turns from the sun.

A man or woman meets both in the fleet and among live rowers; with the neutral
build everyone rows as that one. The others take the player's look. Live
rowers' frames do not carry tone, trim, look or build, so tone and trim are
seeded from who they are.

**Clothes and boat**: a t-shirt or a jacket, shorts or trousers; cloth tones
beside the flag colours; a trim colour through kit and boat; a deck in four
woods or four paints (paint shows no grain); blades in their own colour or the
hat's (the top's with no hat on); and eight matching kits that set every colour
at once (`scene/appearanceKits.ts`).

**The coach** of a structured workout is in the same style (2026-12-28):
`scripts/build_coach.py` stands the crew's figure at the helm of a small open
launch, one GLB per build, and `plan/coachCrew.ts` paints it by the crew's
slots. The coach takes the player's look and build but is no second rower: the
kit is turned over (the rower's trousers colour as jacket, the shirt's as
trousers, collar and chest band; a one-colour kit gives its trim to the
jacket), the hair is grey, and the hat is the coach's alone: a white boonie,
charcoal where the blades are white. The blades' colour marks the hat's belt,
life jacket, megaphone rim, hull stripe and pennant, so blades
that match the rower's hat carry to the launch as well. The hull says "COACH". The
launch, the coach and the megaphone arm are a mesh each, fetched when a workout
first brings the launch out. Without `puppet-rower` the kit's launch and coach
stay.

**`boat-lod` (2027-01-02).** Every boat used to draw the player's model wherever
it was, and again into every shadow cascade. Prague (course 14, terrain flags
on), chase view at 25 % of the course, Radeon VII:

| Tier | Triangles | Draws | GPU |
|---|---|---|---|
| extra-high | 2,103k to 1,472k | 887 to 714 | 2.84 to 2.67 ms |
| high | 1,481k to 1,123k | 656 to 471 | 2.23 to 2.13 ms |
| medium, phone portrait | 400k to 280k | 564 to 297 | 1.91 to 1.89 ms |
| low, phone portrait (flag forced on) | 187k to 168k | 172 to 199 | 1.12 to 1.12 ms |

Low stays as it was: it casts no boat shadows and rows the light crew already,
so it would only pay more draws. Over a 90 s row on medium and high the frame
pacing is the same with and without. It costs the CPU about
0.1 ms a frame (0.07 to 0.2 ms measured on high): more models to pose and hand
over. Not measured: a full race room.

### Phase 5: Textured kit, ongoing

| Flag | What |
|---|---|
| `kit-textured` | Textured PBR variants beside the CAD kit (boathouses, bridges, quays, landmarks) |
| `kit-facades` | OSM buildings glazed on every wall a rower sees (added to the plan) |

- An **ingest tool** that normalises external GLBs into the kit: scale,
  upright, decimate, LODs, KTX2, baked AO, and a licence record per file.
  Sources are CC0 libraries (Poly Haven, Quaternius), our own photogrammetry,
  and open image-to-3D models (Hunyuan3D, TRELLIS) for one-off landmarks.
- **Decision needed (team):** exempt textured variants from the ≤24-swatch
  palette gate, which was written for flat colours. (Not needed so far,
  2026-12-25: the textured variants keep their kit base colour under the
  photographic detail, so they pass the gate as they are. The variants
  under `backdrop/` and `buildings/` are now held to it; the off-palette
  colours of `kit-ridges`, `kit-launch-hull` and `kit-bank-plants`, ΔE 4.6
  to 8, were snapped onto their biome, and tree parts keep their colours by
  role as tier-e's do.)

Built (2026-12-22): `scripts/ingest-kit-glb.mjs`. It takes a GLB, Y or Z up,
with any node transforms, meshopt or quantised, and writes
`<tier>/<id>.glb` (≤ `--tris`, 8 000 by default) and `<id>.lod0_hq.glb`
(≤ `--hq-tris`) as `build_scenery.py` would: millimetres, Y up, centred,
on y = 0, flat `mat_N` materials (a texture's or vertex colours' mean,
in linear light, folded into the base colour; metalness binary,
dielectric roughness in [0.4, 1]), no UVs, skins or extensions. It
refuses a licence the public repo can't ship (CC0-1.0, CC-BY-4.0 and MIT
with an author, own-work) and writes the source, author and sha256 to
`assets-src/scenery/licences/<id>.json`. The usual steps then take it:
compress (and its `.lod1`), AO bake, palette snap, manifest, and the id in
`SceneryModelId`. Flat colours keep it inside today's art direction; a
textured path still waits on the decision above. Checked on the scull
GLB (meshopt, 60 nodes): 8.0 × 5.5 × 0.67 m, on its base.

`kit-facades` (added to the plan, **experimental**, from `low`): the
`tier-d-osm` recipes glaze the street front only, and the river usually
sees a side or the back, so most riverside buildings were blank boxes. With
`SCENERY_FACADES=1`, `build_scenery.py` adds windows to the back and sides
(`facade_windows` in `scenery_kit/tier_d_osm.py`; the default build stays
byte-identical) and glazes the large church's nave and aisle walls, whose
lancets sat inside the aisle. The panes stand 20 cm proud of the wall: with
the 0.1 m near plane the depth buffer resolves about 5 cm at 300 m, and a
pane closer to its wall broke up into it. The set ships in
`public/assets/buildings/facades/` (LOD0 + HQ, compressed, AO-baked,
palette-snapped; 2.2 MB, kit colours only), outside the kit like the tree
cards, and loads while the flag is on. Apartments-large has no LOD1 that
meets the simplifier's bounds, so it reuses the kit's. GPU +0.02–0.03 ms on
three shots, +0.10 ms (4 %) on bow-crew-midday, which has the most buildings
in view (reports/gfx/facades3). Rebuild: run `build_scenery.py` for the
`d-osm-*` ids with `SCENERY_FACADES=1`, `--lod lod0` and `--lod hq`, then
compress, AO-bake and palette-snap them in a scratch copy of the kit
(the asset scripts walk `public/assets/scenery/` as a whole).

`water-detail` (added to the plan, **experimental**, from `low`): the twelve-
sine water read as regular horizontal bands edge-on, over most of every
frame. The same wave table is now fed a position warped by slow noise and
wave/chop scales that gust in drifting 34 m patches (cat's paws): bent
crests, calm and ruffled stretches. Colourfulness +4.8 %, GPU +1.1 %
(+0.02 ms on the phone shots). Retuned after a phone check: the gusts weighted
the short trains, but the bands come from the long ones, so the swell now
gusts 0.45–1.3× and the warp is ±5 m (reports/gfx/wd2). Lake polygon water now shares the strip's
pipeline, so it gets every water flag too (it had not compiled since #894).

`bank-detail` (added to the plan, phase 3, **experimental**, from `low`): the
bank and ground were one flat, saturated green. Dry straw patches (~20 m),
darker clumps (~2 m, near only) and a tone wander, then saturation × 0.7.
A modest gain: the bank is ~10 px tall in most shots. GPU +2 % (0.02–0.05 ms).
A stopgap until `bank-grass` (instanced kit grass clumps, GLB-first).
The same flag now carries that grass onto plain green kit ground
(`KIT_GRASS_WGSL`): bridge-ramp embankments (`c26`), sedge mats and lawns
were one flat colour per model, so a 100 m embankment read as a painted
wall. Untextured, non-leaf, non-building vertices that are clearly green
and ground-dark take the bank's three noise scales and saturation,
projected on the face's nearest plane so batters get them too. A/B twice
(grassoff/grasson 1-2): GPU within noise (+0.00 to +0.01 ms).

`scenery-pbr` now gives the scull hull a gelcoat. Every kit material
exports with glTF's default metallic 1 / roughness 1, and the shader used
roughness 0.7 for everything but glass, so the white shell read as paper.
The hull and its underside take `UV_GLOSS` (uv.z −1, which every other code
test reads as flat colour) at load. They get roughness 0.18 for the sun
highlight and a Schlick-Fresnel mirror of the sky, or of the dark river
below the horizon: the flanks now shade into the day's colours and the
shell reads as round. Subtle at the lab's distances; GPU within noise
(glossoff1/glosson1).

`sky-world` (added to the plan, phase 1, **experimental**, from `low`): the
sky dome was a screen-space gradient (bottom of the screen to the top, at
any camera pitch) and the clouds were noise over the screen, so they slid
with every camera turn. The fog, aerial perspective and water reflection all
use the world-space `skyColourToward`, so far hills fogged toward one colour
in front of a sky of another (a dark teal band at golden hour, a teal blotch
on the phone shot). Now the dome is `skyColourToward(viewRay)` and the clouds
lie on a 1200 m deck seen along each ray: they stay put, recede in
perspective, darken at thick cores, glow at thin edges toward the sun and
melt into the horizon colour. GPU +0.4 %.

`aerial-perspective`: largely in place already. `applyFog` in-scatters the
sky's horizon colour by distance, with wavelength-dependent extinction and a
Mie glow toward the sun at medium and up (#893 FR2). Not worth a second pass.

**The whole experimental stack** (2026-12-20, reports/gfx/stack1, Radeon VII):
`camera-framing, sky-ibl, scenery-pbr, foliage-cards, water-reflections,
water-shoreline, water-detail, bank-detail, sky-world` against every flag off.
Palette +9.1 %, colourfulness +3.7 %, contrast +5.4 %, 56 % of pixels changed.
GPU p50 1.71 → 2.03 ms (+19 %), most of it the card trees at high:

| Shot | Off (ms) | All (ms) |
|---|---|---|
| phone-chase-low | 0.80 | 0.84 |
| phone-chase-medium | 1.14 | 1.25 |
| high-water-dawn | 1.70 | 1.80 |
| side-bank-overcast | 2.03 | 2.37 |
| bow-crew-midday | 2.01 | 2.49 |
| chase-bank-golden | 2.09 | 2.71 |
| chase-bridge-midday | 2.18 | 2.75 |

Again later the same day (reports/gfx/stack2), with `taa, kit-facades,
boat-waterline` added and the window, reflection and calm-patch fixes in:
GPU p50 1.83 → 2.13 ms (+16 %; the baseline moved with the dev fixes),
palette +16 %, colourfulness +3 %, contrast +4 %. Detail −15 % is mostly
TAA's anti-aliasing. high-water-dawn had gone glassy (flat 61 → 79 %): from
above one calm gust patch fills the frame, so the calm floor is now 0.65 /
0.7 of the ripple (flat 70 % with `water-detail` alone, reports/gfx/hwd2).

| Shot | Off (ms) | All (ms) |
|---|---|---|
| phone-chase-low | 0.86 | 1.06 (TAA forced on; its tier starts at medium) |
| phone-chase-medium | 1.22 | 1.32 |
| high-water-dawn | 1.83 | 1.99 |
| side-bank-overcast | 2.19 | 2.46 |
| bow-crew-midday | 2.16 | 2.62 |
| chase-bank-golden | 2.24 | 2.73 |
| chase-bridge-midday | 2.35 | 2.76 |

Next: confirm on a real phone, then graduate flags to `ready` by `minTier`.

Where the stack's cost goes (reports/gfx/cost1, dropping one flag at a time
from the full stack on the three heavy shots): `foliage-cards` ≈ 0.25 ms,
`taa` saves 0.15–0.2 ms against the MSAA it replaces, `kit-facades` ≈ 0.05–0.1
ms, `water-reflections` ≈ 0. The cards were costly because a shader that may
`discard` and writes depth loses early depth rejection, so every overlapping
leaf layer was lit in full. With TAA (no MSAA, so no alpha-to-coverage) the
card meshes now get a depth-only pre-pass (`fs_cutout`, the same cut-out
as the lit shader through `cutAway`) and are then lit with depth `equal`,
once per pixel. A/B back to back, twice (reports/gfx/off1-2, on1-2): −0.07
to −0.17 ms per frame, the same image.

`water-body` (**ready**, from `low`): the water's body colour was a
bright pool cyan (linear 0.13, 0.35, 0.45). Seen from above, Fresnel gives
the body 95-98 % of the pixel, so it drowned the reflected sky that shows the
ripples, and the phone chase views were half flat turquoise. The flag swaps
it for a dark olive-teal river body (linear 0.048, 0.100, 0.095), keeping the
per-water-type tint. reports/gfx/body1, against the full stack: detail +36 %,
contrast +72 %, flat area −13 %, colourfulness −43 % (the cyan was most of
it), GPU unchanged. Reads as a river at every time of day in the lab shots.

Checked, kept: the phone low shot (golden hour, looking down) has a near-black
lower half. A per-flag bisect (reports/gfx/dark1) puts it all on
`water-body`: bottom-third luma 44 with it, 134 without (the cyan). Low and
medium have no auto-exposure; high meters only the lower 60 % of the frame
(no sky), so there it would lift this view by up to +0.7 EV. A murky river
seen from above in a low sun is that dark; the
patch behind the stern is the hull's long shadow (it stays with
`hull-contact` off). Left for art direction if a lighter golden river is
wanted: it is the preset's light, not the body colour, that sets it.

Tried and dropped, `auto-exposure` on every tier (reports/gfx/ae1): the
meter is 64 taps into a 1×1 target, +0.02–0.03 ms on the phone shots, and
the desktop shots (high, already metered) did not change. But the phone
views look down: the metered lower 60 % is all dark water, so the meter
adds its full +0.7 EV. Phone low went from mean luma 86 to 122, with the
bridge and the far water washed out; phone medium (midday) from 106 to 134,
with the sky blown to white. A phone would need metering that also weighs
the horizon, not simply the high tiers' meter.

Followed up with prototypes, nothing kept:
- Metering the whole frame, sky included, changed nothing: both phone views
  still hit the +0.7 EV cap (ae2). They are darker on average than the
  meter's key wherever it looks.
- Is high pinned at the cap since `water-body` darkened the river? No
  (ae3/ae4, high shots with the meter forced off): on horizon views the
  meter moves things moderately, even down (bow 138 → 124); only the
  looking-down high-water-dawn is lifted hard (70 → 110), as on a phone.
- Half the lift (+0.35 EV cap, ae5): phone low golden 86 → 104 with
  readable water and the bridge intact; phone medium midday 106 → 120,
  where the sky loses contrast that it had without any lift. So the lift
  a looking-down view wants depends on the light, and the per-condition
  bias (#730, a quarter stop per halving of the sun) gives golden only
  +0.04 EV since its sun is authored at 0.9. A condition-aware lift for
  low sun is the open option, for art direction.

Built as `low-sun-lift` (added to the plan, **experimental**, from
`basic`; `lowSunLiftEv` in `engine/postFxMath.ts`, applied with the
condition's bias in `engine/frameUniforms.ts`): +0.35 EV for a sun at
10° or lower, easing to none from 35°, only on tiers that do not meter
(basic to medium). Dawn, golden hour and dusk get the whole lift; midday
and overcast get none. Measured on the full stack (reports/gfx/lift1):
phone low golden mean 86 → 104, lower frame 52 → 68, sky 138 → 157, no
clipped pixels; the other six shots are identical, and the cost is zero.
Left off until art direction agrees with the brighter low sun.

#### `taa-sharpen` (2026-12-21)

The learned-IQA trial (below, phase 7) put the stack's whole score gap on
`taa`. The models were wrong about the aliasing, but right that a TAA frame
is a little soft: the history averages eight jittered samples a pixel.
Built as `taa-sharpen` (**ready**, from `basic`, acts only with
`taa`; `taaSharpen` in `engine/taa.ts`, the composite's spare uniform slot
now `sharpen`): an unsharp mask on a five-tap cross in `composite.wgsl`,
strength 0.5, clamped to the cross's own min and max so no edge gains a
halo and HDR values stay in range. It sits after the resolve, never in the
history, so it cannot feed back. On the nine catalogue shots
(reports/gfx/sharp1) the bridge edges, riggers and foliage are crisper
than plain TAA, with none of the stair-steps of no TAA; rowing live
(sharp2) adds no shimmer or ghosting. GPU +0.02–0.03 ms. Off until the eye
agrees: a blind page is in `reports/gfx/decide/sharpen/`.

Checked, not aliasing: the evenly spaced bright crests across the
golden-hour chase view's mid-distance water. Fading each of the twelve
wave trains by the pixel footprint (gone once a pixel covers a quarter of
its wavelength) leaves the frame almost unchanged (reports/gfx/alias1).
The stripes are resolved waves seen at a grazing angle, where only the
slope along the view matters. Breaking them up means a different
spectrum (a wind direction with spread and a steeper fall-off for short
trains), which changes every water view: a larger water item, not a fix.
Prototyped and dropped (reports/gfx/wind1, full stack): the twelve trains
spread ±70° around one wind direction, slope falling as the wavelength's
0.3 power (0.055 at 16 m, about 0.027 at 1.6 m). The water changes
character (longer diagonal swells, more texture in the bow view), but the
fine even stripes stay and no view is clearly better. Not worth a flag.

Checked, for art direction: dusk on high. The lab had no dusk shot; it
gains `chase-bridge-dusk` (the bridge, chase view). On high, auto-exposure
lifts the dark frame toward the daylight key (up to +0.7 EV), and dusk's
own bias (+0.25 EV, a quarter stop for its half-strength sun) is applied
after it on purpose (#730), so dusk meters as bright as midday: mean luma
131 with or without the overhaul's flags, 96 with auto-exposure off
(reports/gfx/dusk1-2), where the frame reads warmer and like evening. A
mood-keeping exposure (a lower key for a darker scene, or no bias where
the meter already lifts) is the option, but how dark dusk should be on
high is an art call, and `low-sun-lift` goes the other way on phones.

Tried and dropped, `tonemap-agx` (reports/gfx/agx1): the minimal AgX
fit (inset matrix, log2 over −12.47…+4.03 EV, sixth-order sigmoid, outset,
then `pow 2.2` since the swapchain is `bgra8unorm` and the ACES fit's
output is written as is), with an input gain of 1.333 so middle grey lands
where ACES puts it. No GPU cost, and it does what it promises: a bright
orange keeps its hue (ACES skews it toward yellow) and the shadows lift
(0.05 → 0.085). But the frames sit mostly above middle grey, where AgX's
shoulder is much lower (white 0.66 against 0.80): mean luma fell 7–25
points on every shot, the midday water lost its blue and the phone views
went muddy. Getting the look back means more gain and a punchy look
(saturation, contrast) on top, which amounts to re-tuning AgX into the
ACES look. The flag stays planned.

Checked, not a rendering defect: in the side view a pale, stair-stepped
shape stands behind the rower's back. It is there with only
`camera-framing` on (reports/gfx/halo4), with bloom off and with SSAO off
(halo2-3), and it stays white when every screen-space reflection miss is
painted red (halo5), so it is not the water. It is a solid part of the
boat or crew model behind the back: a question for the crew/boat GLBs, not
for the passes.

`sky-world` now also puts its cloud deck in the water: the deck moved into
a shared snippet (`WORLD_CLOUDS_WGSL`, `worldCloudsToward(ray, origin,
wind, time)`) that the clouds pass looks up from the camera and the water
along its reflected ray. Looking down, the reflected ray points where the
sky gradient is flat, so the ripples only show by the clouds they mirror.
With `water-body` the phone chase view gains drifting cloud-lit patches.
A/B twice (reports/gfx/cloff1-2, clon1-2): +0.03 ms on the phone shots,
+0.05-0.08 ms on desktop high.
Later a route survey (reports/gfx/survey2) showed oil-slick rings in the
near water: 1200 m up, a few degrees of ripple moved the deck sample
hundreds of metres, folding each cloud's cover edge into bands of cloud
tint and blue sky. Bisected to `sky-world` (reports/gfx/rings1-2). The deck
is now mirrored off the ripples' mean (`CLOUD_RIPPLE` 0.25, like the SSR's
`SSR_RIPPLE`): soft cloud shapes, no rings (reports/gfx/rings3), GPU
unchanged.

`wake-natural` (**ready**, from `low`): the lab's frozen frames never
showed the wake, but in motion (`GFX_MOTION=1`, reports/gfx/motion1) the
phone chase view was dominated by a broad white foam trail running all the
way to the camera, like a launch's, not a racing shell's. Each foam patch
lived 3 s at alpha 0.35, and their overlap saturated to white. The flag
gives the patches a 1.0 s life (the foam ends a few metres behind the stern)
at 45 % of the alpha: a faint turbulent patch off the stern, the oar puddles
and wake rings unchanged (reports/gfx/wake1-2). Fewer live patches, so it
can only cost less.

`wake-natural` also takes the blade puddles: in motion (reports/gfx/motion3)
each extraction left a crisp white annulus, a ruled ring no oar leaves.
With the flag a puddle is the swirl a blade really leaves, a slightly
darker smoothed patch with a faint rim broken round the circle
(`naturalPuddle` in `puddleDecals.wgsl`; reports/gfx/motion4). Same draw,
no new cost.

`water-caustics` (**ready**, from `low`): seen from above, the near
water was a flat sheet. At that angle only 2-3 % is reflected sky, and the
sky overhead is even, so neither the ripples nor the clouds show. Ripple
crests focus sunlight into the water: the body is lifted where the surface
curves down and a little darker under the troughs (`waterLaplacian`, the
closed-form Laplacian of the twelve trains, one sine each; the detail
octave is left out, its single direction drew stripes, reports/gfx/caus1),
fading out from 15 to 40 m. A finite-difference prototype cost +0.03 to
+0.07 ms; the analytic one costs +0.00 to +0.02 ms (reports/gfx/caus4).
The high camera gains dappled light, the phone chase soft patches near
the boat.

`water-capillary` (**ready**, from `low`): the foreground water read
as soft blobs in every survey frame (reports/gfx/survey4): the table's
shortest octave is 0.55 m. Three short trains (0.26-0.45 m, their lines
well apart) join the slope near the camera, fading out from 4 to 16 m and,
per train, as it shrinks under ~2.5 pixels a crest (`fwidth`), so they
cannot alias. Long crests from three trains drew a regular hatch in the
golden chase (cap2); the crests are now short, dying away over about five
wavelengths along their length, as a breeze's ripples do (cap3).
`capillarySlope` is the CPU twin, under property tests. +0.00 to +0.02 ms.

`water-capillary` in patches: a chase-route survey (640×360, close to a
phone's frame) showed a crosshatch in the near water that went away without
the flag (reports/gfx/survey5 vs survey6). Not aliasing: fading the trains
earlier by pixel footprint (gone under 4 px a wavelength) changed nothing,
so it was reverted. One 34 m gust patch covers the whole 16 m ripple zone,
so the three trains lay evenly over it. The ripples now show in cat's paws
about 3.5 m across that drift with the gusts (`CAPILLARY_PAW_M`). Measured as
Laplacian energy in the bottom third of the survey frames: 39.5 without the
ripples, 42.4 with them evenly, 41.0 in paws (reports/gfx/survey8), so about
half the hatch is gone. No cost.

Checked and kept: in the phone low shot (golden hour) the bridge turns
from grey to terracotta with `sky-ibl` (bisect, reports/gfx/brg1). The
piers face the low sun behind the camera and take its colour; off, the
kit ignored the time of day. Taking the shade's hue from the sky instead
of the preset's ambient colour changed almost nothing (brg2), so it was
dropped.

Checked, open for art direction: the golden chase's sky is a flat pale grey
with `sky-world` (reports/gfx/brg1 all vs noworld). Thinning the cloud
deck toward the horizon changed nothing (haze1): the grey is the golden
preset's own sky gradient in the lowest ~15° a rower sees; the blue-grey
band without the flag was the old screen-space cloud layer. A warmer
low golden sky is a change to the preset (`conditions.ts`), so it is left
for the art-direction owner (docs/art-direction.md).

`embankment-hedges` (**removed** 2026-12-25: `embankment-scrub` covers the embankments, its trees following the region): a bridge approach's
embankment is one kit wedge stretched over up to 300 m, and from the water
it read as a plain green slab (the bow shot's whole left bank). The kit
grass detail could not lift it: at that distance the haze flattens it
(reports/gfx/emb1, 2.5/255 mean difference). The flag plants a hedgerow
along each embankment's foot (`embankmentHedges`, `bridgeRamps.ts`): kit
alder scrub every ~8 m on both sides, from the toe up the lower slope,
climbing the slope where the foot stands in the water (an approach along
the bank). One plant in four is a birch, because scrub is ground detail
drawn only to 250 m and the trees carry the row further (reports/gfx/hedge1-4).
Cost +0.04 to +0.17 ms on the bridge shots, none elsewhere. Seasons: the
crowns take the season's tint like every kit leaf (`vegetationPalette.ts`).
Then clumped (reports/gfx/hedge9 vs hedge10): an even row on the far
embankment read as a fence of lollipops against the sky. Per 8 m slot about
one in five stays empty and about three in ten grow a second plant
1.2–2.4 m along; sizes vary more (scrub 0.6–1.2, birch 0.45–0.85). Same
plant count, same cost. The far birch is still the kit's lollipop far form.

Tried and dropped, `far-lobes` (reports/gfx/lobes1): the far rung past
400 m (`build-scenery-far.mjs`, one icosahedron fitted to the leaf
vertices) rebuilt as three octahedra fitted to k-means clusters of the leaf
vertices, the same 24 crown triangles and the same cost. Two problems. The
bow shot's "lollipop" birches are nearer than 400 m, drawn from the
leaf-card LOD1, so it did not touch them. And a tall crown split into three
stacked octahedra: the Lombardy poplars in the golden shot became a chain
of diamonds. At 10–30 px a small octahedron reads as a diamond, and the
budget leaves no room for rounder lobes. The birch's lollipop look is its
leaf-card crown, a model question for `build-tree-cards.mjs`.

Instead the hedgerow mixes its trees (reports/gfx/hedge11): field maple
40 %, oak 30 %, birch 30 %, as real hedgerow standards are, each with its
own scale range (the oak's lower, its model a quarter taller). The far row
now reads as broad, varied crowns rather than a planted avenue of birches.
No added cost (the run came out 0.08–0.11 ms lower, which is noise).

Fixed after a route survey (reports/gfx/surv11-12): far hedge trees hung
as flat green saucers above the embankment. The plants were placed by the
bridge end's cross-section all along the wedge, but the wedge falls to the
ground at its foot and its toe closes in to the crest (each batter of `c26`
is one plane), so down the ramp they stood metres above the slope. They now
sit on it: across from the local toe, at `up × (1 − down)` of the height.
Same plants, same cost; up to 2.6 % of pixels change on the survey.

Tried and dropped (2026-12-20): band-limiting each wave train to the pixel
(`water-filter`: fade a train as its phase step across the pixel footprint,
taken along its own direction, nears Nyquist), against the high-contrast
white streaks on overcast and golden views. With `taa` on it changed 1 % of
pixels (SSIM 0.993) for +0.02 ms (reports/gfx/filter1). The streaks are not
aliasing but the resolved 8-16 m trains, whose faces alternately mirror the
bright horizon and show the dark body at grazing Fresnel. A wave-spectrum
or shading change is the lever, not filtering. An earlier long-wave/chop
rebalance was marginal too.
Also tried for the featureless near water in the phone views: a darker river
body (auto-exposure lifts the frame back, the ripples stay invisible:
looking down, the reflected sky is flat) and sunlight into the body by each
facet's n·L (reports/gfx/ssson1-2): either imperceptible once capped, or
dark blotches from the 16 m swells at a low sun. In motion the near water
carries the oar puddles and wake rings, which frozen frames never show.

`taa` (**ready**, from `medium`): Halton (2, 3) sub-pixel jitter over
eight frames, a resolve that reprojects the history through the nearest
depth in 3×3 (camera motion only, one matrix: previous view-projection ×
inverse of the current one), variance-clips it in YCoCg to the frame's 3×3
neighbourhood, and blends a tenth of the new frame in, weighted by inverse
luminance. Runs ahead of post-FX in the same pass and copies the result
into the scene target, so nothing else changes. In frozen lab frames it
converges: the lattice moiré and stair-stepped reeds smooth out, textures
soften slightly. GPU +7 % on desktop high, phone-chase-medium 1.25 → 1.34 ms.
Checked in motion with the lab's `GFX_MOTION=1` (reports/gfx/taa-motion,
taa-motion2): with the colour clip alone the thin oar shafts faded to almost
nothing (the water sits in their own 3×3 box), so the history now carries
1 − depth in alpha and is dropped where last frame's depth does not match the
reprojected one. Oars and blades stay solid; thin shafts look slightly
dashed. The test searches last frame's depths one pixel around the spot, so a
jittering silhouette keeps its history (a single-pixel test dropped it there
and left the leaf edges stair-stepped). Still to watch on a phone.

`taa` made cheaper for phones: a per-flag cost bisect of the phone shots
(reports/gfx/cost1) put TAA first (+0.10 ms on phone low), then
`kit-facades` (+0.06) and `sky-world` (+0.03). The resolve read about 30
texels a pixel (3×3 colour, 3×3 depth, 3×3 last-frame depth); every
neighbourhood is now a five-tap cross, about 18 reads, and the centre is
read once. -0.03 to -0.07 ms per shot (reports/gfx/taaA vs taaB); edges a
touch sharper, the clip box tighter.

`taa` also moves the scenery's fade dither (the reveal, distance and
far-rung screen door) every frame, by the projection's sub-pixel jitter
(`ditherNoise` in `sceneryMesh.wgsl`). Fixed, the pattern was a
checkerboard on the far hills' edges that TAA could not soften
(reports/gfx/surv12); moving, the history averages it into a fade
(dith1). Without TAA the jitter is 0 and nothing flickers. GPU unchanged,
under 1 % of pixels change on the default shots (dith2).

Next on that list, `kit-facades` (+0.06 ms on phone low): each glazed pane
is a closed CadQuery box, 12 triangles, whose back face lies inside the
wall and whose 20 cm sides are slivers; apartments-large goes from 1,728 to
4,428 triangles. A pane as one outward quad would draw the same window for
2. Done without CadQuery: `scripts/strip-facade-panes.mjs` rewrites the
built set in `public/assets/buildings/facades/`, keeping the outward face of
each pane box (recognised by shape: a closed 12-triangle box 240 mm deep)
and leaving every other part, the 80 mm street-front panes included. Glaze
triangles 26,568 → 16,258 over the set, 4,104 → 1,854 on the large
apartment block; idempotent, so run it again after any
`SCENERY_FACADES=1` rebuild. −0.04 ms on phone low, up to −0.05 ms on the
desktop shots (reports/gfx/paneA vs paneB); the windows look the same.

TAA now **replaces** the tier's MSAA and FXAA (`antialiasWithTaa`): no 4×
targets, no FXAA. Against MSAA (reports/gfx/taa2, Radeon VII): GPU −3.3 % over
all shots (chase-bank-golden 2.87 → 2.70 ms, phone-chase-medium 1.32 → 1.30),
phone-chase-low +0.09 ms (FXAA → TAA). Leaf edges come out smoother than with
MSAA (reports/gfx/taa3). On a tile-based phone GPU MSAA is cheap on chip, so
the phone decides which way medium goes. Worth trying after that: TAA in place of 4× MSAA at
medium, which would save the MSAA bandwidth on a phone.

Note on `dynamic-resolution` (phase 6): the render-scale governor
(#1187 FR5, `renderBudget.ts`) already holds the frame budget by resolution
on integrated GPUs. What is left is tuning it on a phone.

`kit-ridges` (added to the plan, **experimental**, from `low`): the mid-row
backdrop hills two kilometres off (`f46-hill-ridge-far`, `f10-ridge-rolling-
meadow`, on most routes' horizons) were ellipsoids, so a rower saw smooth
grey domes. With `SCENERY_RIDGES=1`, `build_scenery.py` builds them as ruled
lofts through five jagged cross-sections: a seeded midpoint-displacement
crest over raised-cosine peaks, highest at the middle section. The GLBs then
get the kit's post-processing, one joined primitive, and smooth normals (the
loft's per-face normals shaded each facet in vertical stripes), and are
served from `public/assets/backdrop/ridges/` with every rung the kit has.
The default build is unchanged. reports/gfx/ridges5: the horizon is a ridgeline
instead of domes. 1 % of pixels change, +1,600 triangles, GPU unchanged.
Fixed after a route survey (reports/gfx/surv9-11): the crest stopped at
57-76 % of the ridge's height at both ends, so each ridge ended in a
vertical cliff. On the horizon that was a streaked grey slab, and the
smooth normals across its edge drew slanted grey beams. The crest now falls
to the ground over its outer 15 % (`CREST_TAPER`, a raised cosine), and
`scripts/__tests__/ridgeEnds.test.mjs` holds every shipped rung to under
15 % of its height near the ends. Up to 0.9 % of pixels change on the
default shots; GPU unchanged (reports/gfx/taper1). Rebuild: the
`SCENERY_RIDGES=1` build of `f46-hill-ridge-far` and
`f10-ridge-rolling-meadow` (`--lod lod0`, `--lod hq`), the kit's
post-processing in a scratch copy, then one joined primitive with smooth
normals.
Fixed after surveying more courses (reports/gfx/rt277, rt277c, ridgefit1):
the ridge builds stood half again as tall as the kit hills they replace
(`f46` 46 m on a 200 m base against the kit's 30 m on 260 m; `f10` 11 m
against 8 m). Where a route has no relief data the far row falls back to
these hills (#1181 FR6), so over a flat Dutch canal (course 277,
Heerenveen) they stood as an alpine range, and behind the golden shot's
town as peaks. They now keep the kit's envelope (`f46` 250 × 27 m, `f10`
66 × 7 m nominal; the loft's jitter adds up to 10 %), held by
`src/__tests__/ridgeBuildEnvelope.test.ts`: no rung taller than its kit
model, none under 90 % of its width. GPU unchanged.

### Phase 6: Android, 3–4 weeks, in parallel from phase 1

| Flag | What |
|---|---|
| `dynamic-resolution` | Render scale follows GPU time so a phone holds its budget when it heats up. Already in the engine outside the flag: the GPU governor (#1187, `plan/gpuGovernor.ts`) steps render scale 1 → 0.85 → 0.7, then cascades, then the tier |

- A TWA with Bubblewrap and Digital Asset Links on the Pages origin; Play
  Store listing.
  Readiness checked 2026-12-23, three gaps, none of them graphics:
  1. No web app manifest: `src/app.html` links only `vite.svg`; Bubblewrap
     needs a manifest (name, `start_url` `/virtualrow/app/`, `display:
     standalone`, theme colour) and 192 px and 512 px icons, which need an
     app icon the owner picks.
  2. Digital Asset Links must be served at the origin root,
     `https://maximum-trainer.github.io/.well-known/assetlinks.json`. A
     project site (`/virtualrow/`) cannot serve it, so it needs the org's
     `maximum-trainer.github.io` repository or a custom domain: the owner's
     call.
  3. The file names the release key's SHA-256 fingerprint, so the signing
     key (or Play App Signing) comes first.
  JDK is on the laptop; Bubblewrap and the Android SDK are not installed.
- A reference phone (mid-range, Adreno 6xx/7xx class) and a budget phone. A
  phone tier budget in `RENDER_BUDGET`, measured over 10 minutes for thermals.
- Download budget: KTX2 everywhere, streamed scenery, a cap per route.

Tried and dropped, a closer phone chase camera (near1): 5 m back instead
of 7 m, same angle, on the portrait phone shots. The rower grows from a
small figure to a readable one, but the hull then fills the lower third and
its stern runs off the bottom edge; the frame trades scenery for white
hull. The portrait chase framing (#1186) stays; a better fix would aim
lower rather than come closer, and that is an art call.

Surveyed: the phone (`GFX_SURVEY=phone`, chase view portrait at a phone's
pixel ratio, medium; reports/gfx/surv16). Ten points, no seams, floating
objects or framing faults. One finding: at 0.85 the boat heads toward the
high sun and the steep portrait view looks straight into its glint, a
soft bright blob with blocky inner cells some 300 px across. It is the
engine's own sun lobe and glitter (in the plain engine too, blot1: not
`sky-world`, `water-caustics` or `water-reflections`). Real glint there is
a field of fine sparkles, not a blob; a sparkle-field glint (many tiny
sun images from the ripple normals, fading with distance) is the
candidate, and an art call.

Built as `water-glint` (**ready**, from `basic`; `water.wgsl`):
within 12 m of the camera (fading out by 30 m) the broad lobe gives way to
facets, one in about half of the cells, each tilted at random by up to
0.2, lit by a lobe twice as tight, a round point at a random spot with a
random size; a quarter of the broad lobe stays under them as a sheen, so
the glint still reads as one region. A cell is at least 6 px across
(`fwidth`), so no facet can shimmer. The first try put a point in every
cell, centred: it read as an LED panel (glint1); points under a pixel lost
the glint (glint2). On glint3 the blob is a sheen with scattered sparkles;
at dusk the glare at the frame's edge breaks into fine sparkles too.
Rowing live (glint5) shows no flicker. GPU +0.01–0.03 ms on every shot
(glint4). Blind page: `reports/gfx/decide/glint/`.

Surveyed: the budget phone (`GFX_SURVEY=phone-low`; reports/gfx/surv17).
Every frame showed a tall white oval just above the horizon: the sky's
"cheap sun disc" on the tiers without the sky model (basic, low) is
placed on the screen at the sun's world x and y × 0.6, so it ignores where
the camera looks and the aspect ratio. A budget phone saw a sun at one
spot whatever its heading, stretched tall in portrait, near the horizon at
midday; in the plain engine too (oval1). Built as `sky-sun-world`
(**experimental**, from `basic`): those tiers draw the model path's disc
and halo along the pixel's world ray instead. At midday the oval is gone
(the sun is overhead, out of view); no GPU cost (sun1-2). It changes what
a budget phone has always seen, so it is a flag like the rest, but it is
a bug fix and the first candidate to graduate.

Surveyed: the budget phone at golden hour (`GFX_SURVEY_LIGHTING=golden`,
full stack with `sky-sun-world`; reports/gfx/surv18). Clean: the bank, the
bridge and the buildings read, no false sun, no seams.
At dusk (surv19) too: dark enough to read as evening, not black (with
`low-sun-lift`), the lit windows (#846) show, no seams.

#### `low-clouds` (2026-12-21)

With the lake's landscape landed, the weakest frames left were the low
phone's: a flat grey sky over a thin shore line, where medium has a cloud
deck. The deck is one full-screen triangle with two octaves of value noise;
`low-clouds` (**ready**, from `low`, never `basic`;
`cloudsDrawn` in `tierCaps.ts`) draws it on low too. On the low phone shot
it costs 0.05 ms (1.37 -> 1.41 ms, pass timing, cloud1); at midday on the
lake the low phone's sky now has the medium tier's clouds (cloud2).

#### A lake keeps its landscape (2026-12-21)

With its bundle served (the lab now does), course 1's landscape landed
and was then lost: the waterway walk traces the gate chain anew (108
points to 191), the landscape is asked for again for the new line, and
offline, or with the live services down, that answer has no layer at
all; it replaced the bundle's terrain, land cover and skyline, so the
lake drew invented alpine ridges and bare banks. A later load that gets
nothing now keeps the landed one, moved to the new line's origin (~10 m
away; `keepLandedLandscape`, `reoriginLandscape`). The lake shows its
real low hills, shore houses and wooded island (land3); cost unchanged.
The lab's route captures are also repeatable now: an imported course's
id is the import time and seeds the bank scenery, so the lab pins the
clock for the import.

#### The meadow hill's floating hedge (2026-12-21)

With the lake's real terrain on screen, the plain engine showed flat green
slabs hanging over the hills (slab1). The meadow ridge `f10` carried a
"hedge line on crest": one straight 60 m bar at 10.5 m over two domes
that peak at 8 m and dip between them, so it floated wherever the model
stood. `kit-ridges` hid it only by replacing the model. The bar is gone
from the recipe and both rungs are rebuilt (`f10` and `lod0_hq`; 1332 to
1324 triangles); a kit check now fails any tier-f model with a part
whose bottom is above every other part's top
(`sceneryNoFloatingParts.test.ts`).

#### `water-body` re-keys the auto-exposure (2026-12-21)

The lake survey (GFX_ROUTE=1) showed the full stack's lake as white haze:
sky, far bank and ridges washed out, top-band contrast 12.7 against the
plain engine's 21.9. Leave-one-out (haze1) puts it all on `water-body`. On
high the meter reads the lower 60 % of the frame against a key set on the
old bright water (#732); the natural body darkens that region to 0.39-0.45x
(key1), more than the ±0.7 EV clamp, so on every high frame the meter sat
at +0.7 EV, and a lake, all water below the horizon, read as haze. The
"dusk as bright as midday" note above is the same lift. With `water-body`
the key now scales by 0.75 (`exposureKeyFor`, `postFxMath.ts`; the
composite's `EXPOSURE_KEY` is set per pipeline): chosen on the frames, as
0.44 and 0.6 took the river frames darker than the plain engine. The lake
gets its blue sky, clouds and ridges back (contrast 20.8); river frames
come down 10-20 % from the milky lift, dusk reads warmer. Medium and below
do not meter and are unchanged.

## Risks

- **Download size on mobile.** Textures multiply bytes. KTX2/Basis, streaming
  and per-tier texture sizes are required from the first textured asset.
- **Fill rate on phones.** Alpha-tested foliage and TAA are the expensive
  parts. They need `dynamic-resolution` and per-tier density.
- **Art-direction drift.** Three looks in one frame was the problem #1132
  fixed. Graduate features biome by biome, not one object at a time.
- **Metric gaming.** More edges is not more realism. The contact sheet and a
  person's eye decide. The numbers catch regressions and confirm direction.

### Adaptive ground detail (`governor-detail`, 2026-12-25)

The owner asked whether `embankment-scrub` could be adaptive. The engine's
GPU governor (#1187, `plan/gpuGovernor.ts`) already steps a struggling
device down: render scale 0.85, 0.7, a shadow cascade, then a tier on the
next row. `governor-detail` (ready on every tier since 2026-12-25) puts one step before
the scale: small ground detail (`isGroundDetail`: scrub, reed margins,
garden boundaries, flower patches, boulders) is drawn to half its 250 m.
Its far rung, where it has one (`scrub-far`), takes over from there.

No hard removals (owner, 2026-12-25): the limit moves no faster than the
boat (`frameStats`, paced by `telemetry.pos`). Ahead, what is in view comes
nearer faster than the limit falls back, so it stays; only detail that
would come into view is held back, and what is passed leaves behind. A boat
at rest changes nothing. Between rows the steps are given back last-first,
one a row, when the last row had headroom.

Shedding a cascade removes nothing: the shadows keep `SHADOW_FAR_M`, split
over one fewer map, so they soften once. A gradual version would move the
cascade footprints every frame and redraw the static shadow caches each time
(the 120-170 ms spikes of #1149) on a device already over budget; kept as it
is (owner, 2026-12-25). The detail step's saving is in
docs/graphics-experiments.md ("`governor-detail` in a real ride").

The detail step takes no governor window of its own (review, 2026-12-25):
its saving shows only as fast as the boat moves (27 s for the 125 m, none
at rest), so a 5 s window could not judge it and only delayed the scale
step. Still over budget, the next step follows at the next evaluation;
between rows the scale is given back first, so a device the detail alone
holds keeps its full scale.

#### house-grounds, mapped-ways, field-trails, way-furniture (2026-12-28)

All four **ready**. With the three regional flags below they are the one exception to the overhaul's floor at
high (`belowHighFrom`), open for debate: low and medium draw all seven, basic only the ways, the trails and
their lamps, benches, bins and signs. Basic draws no houses, so `house-grounds` is off there, and a mapped car
park and its cars go with it. Below high the ground takes the
plain paint (`groundPaint`): one colour a surface, no joints, grain, kerbs or road lines, which from the boat are
finer than a pixel. The paint was nearly all the cost there, not the cars. On medium, in six normal rowing views,
all seven flags cost -0.03 to +0.07 ms with the full paint and -0.10 to +0.01 ms with the plain one on 6 m
cells; 0.10 ms remain right beside a full car park. Below high a parked car takes its light form (290 triangles for 920)
past 40 m, `parkedCarLodInput`. On basic and low the set costs
-0.03 to +0.03 ms in the same six views, about 1 % on average. GPU on the Boston course: 2.569 ms without, 2.568 ms with; 2.666 and 2.681 ms after
paths were widened far off, on a busy machine. Triangles fall by 3 to 7 %, for the plants cleared off
the ways. 90 s rows at low, medium and high: p95 16.8 ms with and without, longest stall 20.6 ms. Houses stood straight in the grass. `scenery/groundPlan.ts` now plans the ground between
the river and the buildings, one module a rule under `scenery/ground/`, each stage a step of the layout
(`layout-steps`): 55 to 110 ms of planning on the demo course on a desktop, no step over 60.
Known gap: with a landscape its buildings are boxes square to the map's axes while streets keep their angle, so
some streets run through a drawn house.


- **house-grounds**: a home gets a planted bed, a terrace ring and a deeper terrace to the water; a
  block paving, a works asphalt. A drive runs straight out from a wall to the nearest mapped way no
  other house blocks (60 m at most); homes without one share a lane laid behind them, which leaves
  inland; a home alone has a gravel drive. About two thirds of the buildings over 260 m² get a car
  park on a free side.
  Shrub borders run along the walls the river sees, some riverside blocks have a café terrace, homes
  a raised stone terrace to the water, planted along its edge, some with a parasol and table, and their
  `garden-boundaries` hedge or fence turns the corners and leaves a gate.
- **mapped-ways**: OSM footways, cycleways, tracks, streets and car parks within 110 m of the shore
  (`utils/groundWays.ts`, a new `groundWays` field in the enrichment, cache v10), moved onto the bank
  where the drawn water covers them and ended where they cross the river. The published bundles hold footpaths but few streets: the scenery query
  asks for streets and car parks now, so they appear when a bundle is baked again.
- **field-trails**: a pale, trodden line 3 to 8 m from the water on natural banks, by the bank's land (park
  most often, then verge, meadow, wood), with spurs to anglers' spots; none in towns, by built edges,
  within 24 m of a mapped way or 14 m of a house.
  Tall planting is left out in stretches of the verge beside a path and before every bench.
- **way-furniture**: parked cars, benches facing the river, bins, lamps in towns and parks,
  fingerposts where paths meet, road signs, poles along country lanes. Cars, signs and the fingerpost
  are a new kit tier, `tier-s` (`scripts/scenery_kit/tier_s.py`).

The surfaces are boxes painted by the bank shader (`plan/groundPatchGrid.ts`), found through a sparse
grid in two storage buffers; without a flag neither the code nor the buffers exist.

#### `regional-streets`, `regional-lamps`, `regional-cars` (2026-12-28)

Every course had one street: grey asphalt with a solid white line, grey slabs, an embankment
lantern and a European car mix. `src/lib/scenery/streetStyles.ts` now says per region what
pavements, small streets, terraces and drives are laid in, the colours of asphalt, stone, brick,
concrete, gravel and earth, the road lines, the lamps and the cars. The tables and the rules are in
[art-direction.md](art-direction.md#streets-by-region).

- **Streets.** The map's `surface` tag now travels with a way (`WaySurface` in `groundWays.ts`):
  in the published data 185 ways round Prague are setts and 423 round Hamburg paving stones. The
  ground shader draws setts in arcs, brick, slabs, poured concrete and asphalt, in the region's
  colours. A street with buildings within 22 m gets a pavement with a kerb, painted under the
  street's own box.
- **Lamps.** Five new kit models beside the lantern: a slim mast and a cobra head for streets, an
  acorn globe, twin globes and a flat hat for paths. Their glass lights at dusk as the lantern's.
- **Cars.** All parked cars are rebuilt from one lofted shell (tapered nose and tail, round arches,
  windows between pillars, bumpers, lamps, plates, mirrors), about 980 triangles, with an authored
  far form under 300. New: SUV, pickup, city car. The rebuild itself is not behind a flag.

Found on the way: no lamp had ever lit at dusk. The decoder marked the glass, and the stream then
dropped the marks of any model without window panes (`rungKeepsUvs`).

`ready` since 2026-12-28, on every tier (`regional-cars` from low). The surfaces cost 0.11 ms on
Boston at first; the ground is now painted from the top down and stops where it is covered, which
brought all three flags to 2.912 → 2.913 ms on Boston, 2.795 → 2.805 on Prague (both with other load
on the machine) and 3.360 → 3.364 on the demo course. Frame pacing on low, medium and high: p95
16.8 ms, longest stall 21 ms. From mid-river the joints are far too fine to see; lamps, cars and the
tone of the ground carry the difference.
