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

The flora and bank group (2026-12-27: `waterfront`, `bank-paths`,
`bank-planting`, `meadow-flowers`, `shore-wet`, `grass-hue`, `card-shade`,
`mixed-reeds`; 2026-12-28: `species-tone`, `card-edge`, `wood-drawn-ground`,
`bark-natural`, `mapped-houses`) is `ready` on its branch, for the owner's
review: 119 in all.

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
   `ramp-turf`.
4. **Experimental flags with a result but no decision.**
   `building-far` graduated 2027-01-02 from low, once every OSM building and row had a far
   rung: Hamburg, Prague and Boston GPU -1.8 to +0 % at ultra, medium and low, triangles -0.4 to -7.6 %.
   Candidates for deletion, each needing the owner's word: `ground-photo`
   (next to no visible change), `far-cards` (at the noise floor). `bank-detail`
   was on this list; the flora and bank work (2026-12-27) speaks for keeping
   it: it textures the steep embankments and removes the tile's camouflage
   blotches for about 0.01 ms.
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

`bark-natural` (`ready` from basic since 2026-12-28) decodes the hex to linear, halves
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

`boat-float`, `oar-water` and `ao-reach` are **ready**, from `high` like the
rest of the overhaul. `puppet-rower` is on at **every tier** (2026-12-29): what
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

#### `window-detail` (2026-12-26, **experimental**, from `low`)

Close up (`GFX_FOCUS=d-osm-residential-medium GFX_AIM=55,6,2`), a kit
window was a flat blue-grey rectangle: no frame, no glazing bars, nothing
behind the glass, and every building's alike. Now, with no extra triangle:

- **Pane coordinates.** `markWindowPanes` writes each pane's (u, v) from
  its own plane (u along the wall, v up it, the id in v's integer part,
  `scenery/windowDetail.ts`). The shader takes the pane's size in metres
  from the screen derivatives of (u, v) against the world position, exact
  on a flat quad whatever the kit's units or the instance's OSM stretch.
- **Frame and bars** in a style per building (plain, casement mullion,
  mullion + transom, sash panes; a pane wider than 2.4 m takes ribbon
  mullions every 1.35 m), painted white, dark grey, stained wood, cream or
  green per building. Each band fades to its average share once it shrinks
  below a pixel, so far facades do not shimmer.
- **Interior mapping.** A ray from the glass into a room box (wall colour,
  floor, ceiling, a low piece of furniture and sometimes a picture, all by
  a hash of the pane), darker with depth; curtains in three rooms in ten, a
  roller blind part way down where `glass-variety` drew a pale pane; the
  reveal shades the head and jambs. The dusk glow takes the room's colour.

Found on the way: `rungKeepsUvs` dropped the UVs of every flat building
rung, so the panes read the zero buffer and `glass-variety` (ready) never
varied a kit building (fixed, b76af374).

Cost (laptop, Radeon VII, wd2-wd6): typical shots within the run noise
(-0.07 to +0.04 ms, phone shots included); glass-filled desktop close-ups
+0.10 to +0.15 ms. That is registers, not arithmetic (bisected with
temporary switches in wdx: each part alone was +0.13 ms, all three +0.05).
Solving the pane and the room where the derivatives are taken took the
worst close-up from +0.24 to +0.15 ms (wd4, wd5).

#### `wall-variety` (2026-12-26, **experimental**, from `low`)

`regional-buildings` picks a home's wall and roof from its region, but
shops, works, churches and most flats keep the kit's colour, and two houses
of one palette entry matched exactly. `scenery/wallVariety.ts`, keyed by
the building's seed and its height above its own foot: a ±12 % lightness
and a warm/cool shift per building (the roof its own), a darker plinth
(0.6-1.2 m) on a third of them and a ground storey of its own tone on a
quarter, string courses at each floor on three in ten, grime rising 2.2 m
from the foot, and lichen patches on roofs. Bands fade to their average
below a pixel. Buildings only: a roof code, or a d-osm block's palette tint
(#942); a bridge has neither. Buildings sit 0.2-0.5 m into the bank, which
is why the plinth is taller than a real one.

Cost (wv4, wv5): +0.01 to +0.03 ms on the catalogue and phone shots, +0.09
ms on a close-up whose walls fill 40 % of the frame. One call with its
arguments picked by `select` instead of an if/else saved 0.01 ms.

Gotcha: a `let patch` compiled every parse-only test and failed the whole
scenery pipeline on the GPU ("'patch' is a reserved keyword"); no ride
could start. `src/lib/scenery/__tests__/wgslReserved.test.ts` now checks the
building snippets' names against WGSL's reserved words.

#### `industrial-cladding` (2026-12-26, experimental, minTier low)

A mapped works was one huge blank tan box from the water (Boston side survey). An industrial
kit building now carries `KIT_INDUSTRIAL_BIT` (1024) on its material code, and its walls show
a column at every 5-7.5 m bay, ribbed sheet panels of slightly different tones, a concrete base
course (70 % of works), a clerestory band of dark glass with mullions (65 %) and roller doors
in about a fifth of the bays. Every band fades to its average below a pixel. The shader works
it out at the top of the fragment as an affine map of the wall colour (`icAffine`, wall · w + rgb):
in the kit block itself it cost 0.26 ms in registers. Cost (Radeon VII): within noise on the
typical and phone shots; +0.15 ms on a close-up filled with a works' wall (reports/gfx/ic2, ic3).
Module: `src/lib/scenery/industrialCladding.ts`.

#### `terrace-units` (2026-12-26, experimental, minTier low)

A terrace GLB (`-x2`, `-x3`, `-d2`) is two or three kit houses in one mesh, so one instance and
one seed: every house of a row wore the same shade, window style and frame paint. A built
terrace now packs its houses into the material code (`TERRACE_UNIT_BIT` 2048 and up: count,
back row, pitch in tenths of a model unit; exact in an f32), and the shader finds the house
a point falls in from its position in the model's frame (`buildingSeed`). The walls, windows
and frames use that house's seed; the roof, one piece down the row, keeps the row's. The
industrial class became a bit test, not a threshold. Cost: +0.01-0.02 ms (reports/gfx/tu5).
Checked with a temporary unit-index paint on Boston (61): the brick blocks there are separate
OSM buildings, not one terrace — their sameness is wall-variety's narrow shade range.
Module: `src/lib/scenery/terraceUnits.ts`.

`wall-variety` tones (same flag, 2026-12-26): each building also takes one of four tones
(orange-red, purple-brown, neutral, cool) at a strength of its own, so pale render ranges from
cream to grey and brick from orange to purple-brown; the hue spread across buildings went from
1.21 to over 1.4 (`wallVariety.test.ts`). Small on deep red brick, clear on pale walls
(reports/gfx/tone1-prague). Roofs take a milder tone of their own (fresh terracotta, brown, as
laid, greyed; roof hue spread 1.0 -> over 1.2), so a town's roofs are not one red
(reports/gfx/roof1-prague).

#### `window-surrounds` (2026-12-26, experimental, minTier low, needs `window-detail`)

Historic masonry sets its windows in dressed stone; the kit's panes were bare holes, so old
town rows read as one modern block repeated. Half the buildings (not a works, not a ribbon
pane over 2.4 m) now draw stone on each pane's outer band: a sill and lintel, an architrave
all round with a sill, or a sill and lintel with a keystone, in sandstone, white, grey or red
sandstone. The frame sits inside the stone; its glazing bars are counted on the whole pane
(`windowFrame`'s `cW`, `cH`), so a 1 m sash window in an architrave keeps its bars. Stone is
opaque to the dusk glow and rough to the specular. Cost: +0.00-0.02 ms typical, +0.02-0.03 ms
on a flats close-up (reports/gfx/ws3, ws3c). Module: `src/lib/scenery/windowSurrounds.ts`.

#### `relief-clears-buildings` (2026-12-26, experimental, minTier low)

On Prague (rownative 14) a meadow dome from the horizon relief stood over a riverside terrace,
only its roof ridge showing: `planHorizonRelief` kept landforms off the water but never off
buildings, which stand at the bank footing or 0. With the flag, a candidate whose dome stands
more than `RELIEF_BUILDING_CLEAR_M` (0.5 m) over a building's middle (the layout's buildings
and the bundle's footprints) steps back along its bearing as from the water, or is dropped.
Prague's relief went from 16 placements to 10, the far ridges unchanged (reports/gfx/rcb1-prague).
No frame cost; planning +4 ms once with 3,000 buildings.

#### `eave-cornices` (2026-12-26, experimental, minTier low)

An old building's walls end in a cornice under the eaves or parapet; the kit's ran plain into
the roof. The decoder now marks each wall vertex of a building (a model with kit glass) with its
depth below its wall's eave (`markWallEaves`: `uv.x` -7, a value no GLB texcoord takes, and `uv.y` in model units). A wall is the
flat sideways faces of one plane, so an office facade's strips between window rows share one
eave (found with a temporary depth paint on Boston: per-strip grouping had drawn a band at every
floor), and a gable reads its eaves, not its ridge. Half the buildings (not a works) draw a
cornice in their window-surround stone, its shadow line under it, and on some a frieze. On
mansard models the wall runs up behind the roof's curb, so the band hides behind the roof.
Cost: +0.00-0.02 ms typical, +0.03-0.07 ms on close-ups (reports/gfx/ec2, ec2t).
Module: `src/lib/scenery/eaveCornice.ts`.

#### `ground-shops` (2026-12-26, experimental, minTier low)

A town building's ground storey was the same wall as the floors above. Commercial, apartment and
larger residential kit buildings now carry `KIT_SHOPS_BIT` (2^22) in their material code, and
about half of them open a shop storey: pilasters between 4.5-6.5 m bays, shopfront glass with a
mullion over a stall riser, a door in some bays, and a fascia sign over each shop in its own
colour with a line of lettering, under a ledge. It is an affine map of the wall's albedo
(`wall · w + rgb`) worked out at the top of the fragment in the slot `industrial-cladding` uses
(a works has no shops). The first version chose between the two with a WGSL `select`, which
runs both: +0.22 ms on a close-up; an `if`, and skipping walls above the storey, brought it to
+0.09 ms. Cost: +0.01-0.03 ms typical, +0.09 ms (2.2%) on a wall-filled close-up (reports/gfx/gs2,
gs2t). An office whose ground floor is a glass band shows no change: shops paint the wall only.
Module: `src/lib/scenery/groundShops.ts`.
The residential kit profile takes every OSM tag the kit does not know, so a tall barn, farmhouse
or school was eligible; farm, outbuilding and civic tags now never keep shops (`NO_SHOP_TAGS` in
`buildingKit.ts`), while `yes` and `residential`, which most town houses carry, still do.

#### `storey-bands` (2026-12-26, experimental, minTier low)

Masonry fronts mark their floors. Six in ten buildings now draw a stone string course (on every
floor line, or only over the ground floor) with a thin shadow under it, and stand on a plinth
(none under a shopfront). The kit lays a wall's windows on storeys of about 3.1 m from its foot
(`round(height / 3.1)`, `scripts/scenery_kit/core.py`), so the floor lines come from the wall's
height: the point's height plus its depth below the eave from `markWallEaves`, both in metres
through the instance matrix. A depth paint showed the decoded mesh's units are not metres
(Prague's walls read depths over 30, Boston's under 1); the first version read floors in model
units and put its bands nowhere near the floors. The same paint showed walls with leftover GLB
texcoords passing the old `uv.x > 0.5` mark test, so the mark is now `-7`
(`WALL_EAVE_MARK`), which also keeps `eave-cornices` off unmarked walls.
Cost: +0.01-0.06 ms typical, +0.04 ms close-up (reports/gfx/sb3, sb3t).
Module: `src/lib/scenery/storeyBands.ts`.

`ground-shops` fix (same day): the kit's own ground-floor windows were drawn over the shopfront,
white frames floating in the shop glass. In a shop storey the kit glass now takes the shopfront
paint, its wall parts in the building's stone, and is no longer treated as a window.

#### `masonry-palette` (2026-12-26, experimental, minTier low)

A street of one kit model wore one brick: `wall-variety`'s tones move it by about 10%, which
hardly shows on a dark red. Half the buildings now take another colour of their own material
from a muted palette: brick (red well over green and blue, dark) from brown, orange-red, buff,
brownstone and plum; anything else from cream, ochre, dusty pink, grey and pale green render. Half
of the texel's brightness against the palette colour is kept. The hue of a kit wall comes from
`regional-buildings`' multiplier (paint.z), applied late in the shader, so the first version, which
recoloured the authored colour, judged nearly every wall as render and changed little (seen with
a debug paint). The recolour now judges the final wall colour and applies early, as a factor on
the wall alone, so stone, cornices and shopfronts painted later keep their colours.
Cost: +0.01-0.03 ms (reports/gfx/mp2, mp2t). Module: `src/lib/scenery/masonryPalette.ts`.
Walls only (`abs(normal.y) < 0.25`): a mansard's steep slate faces sideways enough to pass the
shader's `!up` test, and took a brick colour in Boston (reports/gfx/mp2-boston vs mp3-boston).

#### `roof-palette` (2026-12-26, experimental, minTier low)

A district's roofs were one terracotta (or one slate), `wall-variety`'s roof tones moving them by
about 10%. Half the roofs now take another colour of their own material: tile (red over blue)
another tile (deep red, brown, orange, weathered), slate another slate (blue-grey, anthracite,
green-grey, pale). The material is kept, because `regional-buildings` already chooses it per
region (Prague is mostly red tile, and stays tile). Judged on the final roof colour (its regional
lane: a roof's paint.y, a mansard's steep slope the wall's paint.z, as the shader does) and
applied as a factor. Cost: +0.00-0.02 ms (reports/gfx/rp1t, rp1-prague-high). Both palettes now
run in the vertex shader (below), so a terrace instance takes one roof and one brick: a long wall
crosses several houses within one triangle, and its houses part only per pixel.

#### iron-balconies (2026-12-28, graduated)

The pitched seven-storey block split over bays, shops, turrets and plain, the shop front the largest
share (34 %). Prague's, Vienna's and Paris's period blocks as often carry wrought-iron balconies.
A quarter of those without bays (`scenery/ironBalconies.ts`, before the shops) draw `<id>-ironwork`:
a 6 m balcony across the three middle columns of the piano nobile, single 1.6 m ones over the second
column from each end on the two storeys above and one over the middle on the fourth, each a stone
slab on two corbels behind an iron railing (top and bottom rail, balusters every half metre). Bays
25 %, balconies 19 %, shops 25 %, turrets 19 %, plain 12 %. 2,620 / 2,992 triangles near, authored
LOD1s of 208 / 244 (slabs and the railings' silhouettes). Prague: 28 in the chase view, 82 models
over 884 buildings, GPU ±0, triangles +0.1 %. Pacing, flag built in: low p99 16.95 ms, stall 22 ms;
high first showed a frame over 50 ms, two rounds again held p99 16.9 ms, stall 21 ms. **Ready** from
`low`.

#### wide-aprons (2026-12-29, graduated)

A town building's apron (`town-aprons`) reached 2 m beyond its walls: a thin grey hem, lawn between
every two blocks. It now reaches 4.5 m (`WIDE_APRON_MARGIN_M` in `scenery/townAprons.ts`), so the
aprons of a street's neighbours meet and the ground in front of a Prague row reads as one pavement.
Nothing reaches the water on the Boston bank shot; GPU -0.1 %, pacing clean on low and high (p99
16.85 / 16.9 ms). **Ready** from `low`.

#### loft-fronts (2026-12-29, graduated)

The brick loft became Boston's commonest model (28 of 1,337). A third each now carry an eight-sided
timber water tank on a steel stand on the roof (`-loft-tank`) or a painted wall sign high on each end
wall with a blade sign at the corner (`-loft-sign`), `loftFrontId` in `scenery/commercialLofts.ts`.
Boston's commonest model 27 of 1,337 (2.0 %), 141 building models in view; GPU +0.2 %, pacing clean
on low and high (p99 16.9 ms). **Ready** from `low`.

#### mansard-towers (2026-12-29, graduated)

The two-storey mansard house took fewer variants than the gable (no dormers, framing or deckers) and
became Boston's commonest building, 31 of 1,337. A fifth now raise a Second Empire pavilion 0.8 m
proud of the front through the roof, under a taller mansard cap with cresting and a dormer, a hood
over the door (`-mansard-low-tower`, `scenery/mansardTowers.ts`). At a third, first in a chain of
four more variants, the tower became the commonest model itself (34); at a fifth Boston's commonest
model is 28 of 1,337 (2.1 %), 139 building models in view. GPU +-0 %, pacing clean on low and high
(p99 16.8 ms). **Ready** from `low`.

#### masonry-fronts (2026-12-29, graduated)

Once big footprints stood as rows (`small-perimeter`) the masonry commercial block became Boston's
commonest model, 35 of 1,337. A third each now take brick piers through the upper floors between deep
spandrels (`d-osm-commercial-medium-masonry-piers`) or a corbelled frieze under a heavy cornice
(`-masonry-arched`), `masonryFrontId` in `scenery/masonryCommercial.ts`. Boston's commonest model 35
-> 31 (2.3 %), 138 building models in view; GPU +-0 %, pacing clean on low and high. **Ready** from `low`.

#### low-verandas (2026-12-29, graduated)

In North America and Australia a quarter of the two-storey houses (`storey-fit`) carry a veranda
across the whole front before their other variants (`-low-veranda`, `scenery/lowVerandas.ts`): deck
and skirt, six posts, a railing each side of the steps, roof and fascia. 56 on the Boston course;
GPU +0.2 %, pacing clean on low and high (p99 17 / 16.9 ms). **Ready** from `low`.

#### house-arcades (2026-12-29, graduated)

On Prague's route the three-storey block's variants each stood near a sixth, the commonest four at
19 to 23 of 896 buildings. Before any of them 15 % of the blocks, under each of their roofs (hip,
gable, mansard), now stand behind a ground-floor arcade (`d-osm-residential-medium-*arcade`, the
podloubí of a Bohemian square): five piers 2.4 m out under a lintel with keystones, a roofed and
paved walk (`scenery/houseArcades.ts`). Prague's commonest model 2.6 % -> 2.2 %, 105 building models
in view; GPU -0.5 %, pacing clean on low and high (p99 16.9 ms). **Ready** from `low`.

#### small-perimeter (2026-12-29, graduated)

A repeated kit building below the large band (a shop, the three-storey block, a shed) stood at most
four by three in its footprint (`REPEAT_MAX_COUNT` / `REPEAT_MAX_ROWS`); past that it was stretched,
a 12 m shop drawn 30 m wide under a vast empty roof. On the Boston fixture 193 buildings stood more
than twice as wide and deep as their height allowed. They now stand up to seven by five, only round
the edge once the grid outgrows four by three (`SMALL_PERIMETER_*` in `scenery/largePerimeter.ts`):
stretched instances 528 -> 426, wider than twice 193 -> 139, 132 more copies. GPU +0.7 % over three
Boston shots; pacing clean on medium and high (p99 16.9 / 16.85 ms). **Ready** from `medium`.

#### block-facades (2026-12-29, graduated)

The flat seven-storey block and its variants (setbacks, roof gardens, shops, balconies, ribbons,
oriels) were a fifth of Boston's buildings and its three commonest models (33, 29, 28 of 1,178).
A quarter of the plain flat blocks now take one of three more fronts before any of those variants
(`scenery/blockFacades.ts`): pilasters under a heavy cornice over a rusticated plinth
(`d-osm-residential-large-pilasters`), loggia stacks (`-loggias`) or a ground-floor arcade on piers
(`-arcade`). Boston's commonest model 33 -> 27 (2.8 % -> 2.3 %), 129 building models in the chase
view; GPU +0.1 %, pacing clean on low and high (p99 16.9 ms). **Ready** from `low`.

A trial before it, `block-storeys` (a five-storey block for 17-22 m), was reverted: the height
sibling took the place of the whole variant chain, so 257 Prague blocks fell to four models.

#### one-storey-shops (2026-12-29, graduated)

The small-band shop is two storeys (5.5 m), and half of Boston's small shops (55 of 115) are one:
at 3 m or less they took it squashed to 0.6, a shopfront 1.6 m tall under upstairs windows at knee
height. The kit now has the one-storey shop (`d-osm-commercial-small-one`, 4.35 m to the parapet: a
full shopfront on a stall riser, mullions, a glazed door, fascia, sign, a roof unit) and the same
under an awning (`-one-awning`). A plain small shop below 4.9 m, the geometric mean of the two
heights, draws one of them scaled from its own height (`scenery/oneStoreyShops.ts`); 60 on the
Boston course. GPU -0.2 % (Boston), pacing clean on low and high (p99 16.9 / 16.85 ms). **Ready**
from `low`.

#### north-german-fronts (2026-12-31, graduated)

Hamburg falls in the `continental` climate, so `pastel-fronts` painted the Alster's banks in Prague's
Schönbrunn yellow, old rose and pale blue. North of 53 degrees from the Ems to the Oder's mouth
(`isNorthGermanPlain`: Bremen, Hamburg, Lübeck, Rostock, Szczecin) the homes now wear white and
cream render, the villas', and red and dark red-brown clinker, Winterhude's Jarrestadt and the
Kontorhäuser, under red pantile or anthracite glazed tile (`NORTH_GERMAN_STYLE`). A colour change
only: no model, instance or draw is added. Hamburg at high: GPU p50 1.476 ms with and without it,
the same triangles and draws. **Ready** from `high`. The flat-roofed blocks lean to clinker, half of them
(the 1920s blocks of Jarrestadt and Dulsberg, the Kontorhäuser; the other half the white Gründerzeit
Etagenhäuser whose low roofs hide behind the cornice), and the pitched homes a little whiter, about
two in five in clinker: the white villas by the Alster, and as well the dark clinker villas under a
slate hip of Eppendorf and Alsterdorf (street photos from the bridges there, 2026-12-31) (`flatWalls`,
`pitchedWalls`).

#### regional-architecture (2026-12-31, ready from high)

Graduated 2026-12-31 after a lab comparison, flag off against on, at ultra on courses 146 (Twente), 179 (Glasgow), 61 (Boston), 14 (Prague) and 243 (Rome): Twente turns from pastel render to dark brick under anthracite and pantile, Glasgow from red brick to sandstone and harl, the Charles campus from clapboard homes to brick blocks, Prague is unchanged. Triangles -0.2 to -0.8 %, draws -5.0 to +0.1 %, GPU p50 15.15 to 15.02 ms (Rome, noisy): no cost.

The climate boxes of `treeClimate.ts` are drawn for trees, and the buildings took them as they were:
Turin and Venice fell in `continental` and wore Prague's pastels, Cairo and the Maghreb's shore in
`mediterranean`, Twente in `continental` and Amsterdam in the English brick under slate, Glasgow in
the same English brick, New Zealand in no box at all (the kit's beige), and the Baltic brick stopped
at 55 degrees. With the flag a buildings-only resolver (`resolveBuildingRegion` in
`scenery/regionalBuildings.ts`) reads the course's midpoint against its own boxes and names a
sub-area: `north-italy` builds Mediterranean, `north-africa` and `levant` arid, `new-zealand` under
Australia's gates in its own weatherboard and coloured iron, `low-countries` in Dutch and Flemish
brick under pantile, `scotland` in sandstone, granite and harl under slate, and `baltic-brick`
widens the north German plain to Denmark, Skåne and Gdańsk. The resolved climate stands in for the
tree climate in the style, the roof forms and the module gates (the trees keep theirs), and the
refined climate table (`BUILDING_STYLES_REGIONAL`: rendered Nordic blocks, Boston's brick apart from
New England's clapboard, the south's render, the Pacific's dark stains, more roofs in Australia and
South Africa) applies only with the flag, so off it the output is byte-identical. Colour multipliers
and choices of existing kit models only: no new geometry, no added instance or draw, and the colours
are shader multipliers, outside the kit's 24-colour palette.

The flag also gates the variant modules by region (`scenery/regionalGates.ts`, from an audit of where
each is built; off the flag every module keeps its old climate gate). Shutters and porch shutters
only in central Europe, the Mediterranean, England, France and North America; no porches in east Asia
or the arid towns and porches at 0.15 not 0.4 in Europe; Second Empire towers only in North America;
no two-storey bow fronts in the southern hemisphere, the tropics, east Asia or the arid towns. No
oriels, cross-gables, dormers or block bays in east Asia and the arid towns, and no dormers or
cross-gables round the Mediterranean. House arcades only in central Europe and the tropics; no house
balconies, balcon filant or dormer balconies in North America. Brick mills only in Europe's north,
New England and the Pacific Northwest; loft water tanks only in North America; no commercial lofts in
east Asia or the arid towns. Half-timber in central Europe and the oceanic climate outside Britain,
the Low Countries and Scotland (Normandy); stepped gables on the Baltic plain, in the Low Countries
and Belgium, in Scandinavia at half the share, not in Scotland; courtyard galleries only from
Bohemia to Budapest (east of 12° E, south of 51° N); no rusticated bases in the Low Countries;
verandas also in the tropics and southern Africa. Roof forms: England gable 5, hip 3, steep 1 (no
gambrel), New England one gambrel in eight, the Pacific Northwest low eaves, New Zealand {hip 4,
gable 3, veranda 2, low 1}, the rest of South America low before hip, the Alps {low 4, gable 3, hip
2}, Italy {low 5, hip 3}. Gardens: New England's hedge before its picket, New Zealand's hedge and
paling. The porch, stepped and shutter shares, the shop fronts without the false front and the
one-storey shops without the stepped parapet outside North America and Australia, and the roof
weights are computed by the gates (`porchShare`, `steppedShare`, `shutterShare`, `shopFronts`,
`oneStoreyShops`, `roofWeights`) and passed by `buildingKit.ts` (`BuildingKitOptions.regional`) to
`housePorchId`, `steppedGableId`, `houseShutterId`, `shopFrontId`, `oneStoreyShopId` and
`roofFormFor`.

Two of the kit's models enter with it. The flat home (`d-osm-{house,residential}-small-flat`, the
`flat` roof form): a flat roof behind a parapet in the wall colour, the residential one with a stair
head. It is the arid towns' home (Cairo, Tunis, Marrakech: {flat 6, low 1}), the River Plate's
azotea house (Buenos Aires, Tigre, Montevideo: {flat 4, low 2, hip 1}), India's (midpoint 68-92° E,
6-30° N: {flat 5, low 2}), and one in nine round the Mediterranean's south (Andalusia south of
38.5° N and Greece: {low 6, hip 2, flat 1}). It stands at its own height (`FLAT_HOME_H`), not
against the 5.5 m pitched cottage, takes no porch, shutters, dormers or veranda, and no roof tint on
its deck (the flat blocks' `OSM_APT_JOINT`, a flat membrane); a row of flat homes takes the low hip
(the terrace set has no flat row), the three-storey block under the `flat` form its flat roof. The
house has a far rung, the residential one none (it draws at every distance). The low hip with board
shutters (`d-osm-{house,residential}-small-low-shutters`): with the flag the low hips join the
shutters' bases, so wherever shutters hang (Rome, Turin, Barcelona; not Japan, the arid towns or the
tropics), and round the Mediterranean, the Po plain included, the shutters hang on 0.6 of the
plain homes, not 0.45.

#### regional-architecture: institutions

On Boston's Charles 272 of 3,079 footprints are a `university`, `dormitory` or `school`, bunched on
the bank at Harvard, BU and MIT, and the kit's residential fold took them for homes: under 18 m
each drew pastel clapboard with a portico, shutters, a veranda or a two-decker's stacked porches,
and the 9 `boathouse` footprints went the same way. With the flag the OSM `building=*` tags
`university`, `college`, `dormitory`, `school`, `kindergarten`, `hospital`, `civic`, `public`,
`government`, `townhall`, `library` and `museum` (`INSTITUTION_TAGS` in
`scenery/osmBuildingKit.ts`) draw the masonry commercial blocks (the four-storey one plain, with
piers or with the arched frieze; the eight-storey one above 18 m), take none of the house
dressings, roof forms, storey fit or ground-floor shops, and, untagged by `building:material`, wear
the region's masonry (`institutionFacade` in `scenery/buildingKit.ts`): brick in North America,
otherwise the masonry finish the region's blocks wear most (brick in England and the Low Countries,
stone in Scotland, render in central Europe and round the Mediterranean), painted from its own
walls. A `boathouse` stands as the kit's boathouse through the outbuilding path: the clapboard
New England one in North America, Australasia and Scandinavia, the brick and timber Victorian
one elsewhere, and the shed below 100 m². Existing kit models only; off, the output is unchanged.

#### medium-buildings (2026-12-31, experimental)

Since the dev rule of 26 Dec every overhaul flag starts at `high`, so medium draws the plain kit:
on Prague's course 320 buildings from 7 models. Measured at medium on the phone view (ten points
each, Prague and Boston), GPU p50 against that plain set: all building flags +14 % / +11 %, the
model flags alone +8 % / +9 % (instances 320 -> 1,554 in Prague: row tiling, perimeter blocks, roof
clutter), the facade shading alone ±0 %, but on the new fronts another 6 %. `medium-buildings`
turns on `MEDIUM_BUILDING_FLAGS`: the 58 model flags that vary the forms without adding instances,
and six wall and roof colour flags. The same building count (320 / 581), 64-70 models instead of
7-8, triangles -9 % / +1 %, draws +6-8 %, GPU p50 -1 % / +1 %; the route layout takes 30-40 ms
longer once. Pacing at medium on the laptop: p95 16.8 ms unchanged, p99 16.95 ms (17.25 without),
longest stall 21.2 ms (25.25). Experimental until a phone has paced it at medium, where the auto tier drops after
10 s over 14 ms of CPU. On 1 Jan 2027 the set also takes `regional-architecture` (21 fewer models on
Boston at medium caps) and `lone-aprons` (drops aprons that stand alone). **Graduated** on 1 Jan 2027 (ready from `medium`): alone on
the GPU at medium, Prague / Boston / Hamburg, the chase shot 1.30 -> 1.31, 1.31 -> 1.33, 1.18 ->
1.18 ms, the start 1.54 -> 1.49, 1.22 -> 1.24, 1.22 -> 1.23 ms; pacing at medium unchanged (p95
16.8 ms, p99 16.9 ms).

#### high keeps its GPU time (2027-01-01)

Against dev, the building work cost nothing at basic to medium (GPU equal on Prague and Boston:
low 0.97 / 0.85 ms, medium 1.31 / 1.30 ms) but +13 % at high (3.17 -> 3.59 ms, 3.14 -> 3.56 ms,
chase-bridge-midday). Split over four high shots: without `osm-terraces` -14 / -15 % (the branch's
row tiling and perimeter blocks raised Prague from 1.17 to 1.63 M triangles); each other group 2-4
% (window shaders, roof clutter and aprons, the bank flags, the facade shaders). Dropping the
tiling flags alone left +13 % / +5 %. What matched dev: `MEDIUM_BUILDING_FLAGS` plus the row variety
(`HIGH_ROW_FLAGS`): mean of four shots 2.83 / 2.95 ms against dev's 2.84 / 2.93 ms, the facade
shaders on top +3 %. So high draws that, and the other 44 flags of the push (row tiling,
perimeter blocks, roof clutter, aprons, the window, cornice and shop shaders, the bank flags)
start at `extra-high`.

#### low-buildings (2027-01-01, experimental)

The same idea one tier down, smaller: `LOW_BUILDING_FLAGS` is the part of the medium set that swaps
in no detail model and adds no instance: the regional colours (`regional-buildings`,
`regional-architecture`, `pastel-fronts`, masonry, roof and brick tones, stone trim, all per-vertex
multipliers) and the placement fixes (`footprint-fit`, `fronts-to-water`, `mapped-houses`,
`eave-heights`, trees and relief clearing buildings). No shadows are drawn on low, so a model id
costs one or two colour draws; estimated on Boston at the plain caps: the same model count, about
4 % fewer triangles. It takes `bundle-tag-kinds` too: without the bundle's tags no
building reads as an institution, and Boston's campus stood in the plain kit's pale walls instead
of brick. Measured at low on Boston: triangles -3 %, draws -1 %, pacing unchanged (p99 16.85 ms
against 16.9 ms). Alone on the GPU at low it still cost 0.01-0.02 ms on Prague, Boston and Hamburg
(0.97 -> 1.00, 0.85 -> 0.87, 0.77 -> 0.79 ms); without the four per-vertex palettes (`masonry-palette`,
`roof-palette`, `brick-tones`, `stone-trim`) it matched the plain set exactly (0.98 / 0.85 / 0.78 ms),
so they stay out. **Graduated** on 1 Jan 2027, ready from `low`.

#### pitched-blocks (2026-12-30, graduated)

Prague's seven-storey Gründerzeit blocks are untagged in OSM and 18-21 m high, so they took a
pitched roof by `LARGE_BLOCK_PITCHED.share` (60 %): along the course they stood flat one in two (78
flat to 92 pitched within 250 m), a skyline of parapets where the city's historic blocks are nearly
all pitched. `pitched-blocks`: central Europe's untagged blocks are pitched 85 % of the time
(`PITCHED_BLOCKS_SHARE`), and four in ten of the rows take the hip rather than the mansard
(`PITCHED_BLOCKS_ROW_HIP`): every row had stood under the mansard, so the extra pitched blocks piled
into one family (effective model count 94.8 -> 87.6 without it). Within 250 m of Prague's course:
flat 78 -> 44, hips 3 -> 72; effective model count 94.8 -> 95.7. GPU -0.4 %, pacing low p99
16.95 ms, high 16.9 ms, longest stall 20.95 ms. **Ready** from `low`.

#### fronts-to-water (2026-12-30, graduated)

A kit building's street front (its doors, bays, balconies, shops, risalit, porches, dormers) faced
one way or the other along its long axis by a hash (`variety`'s end-for-end turn): one riverside
building in two showed the rower its back, and the variants built for the fronts stood out of sight
(much of why `turret-corners`, `block-risalit` and `more-dormers` barely showed from the boat).
Embankment houses face their quay. `fronts-to-water`: a building within 200 m of the course takes
whichever of its two turns puts its front toward the course's nearest point (`courseNearestWithin`,
`facesPoint`); further out the hash stays. Boston side 55: the row houses now show their doors,
porticoes, cornices and lucarnes to the river, where half had shown a bare back. GPU -0.2 / +0.5 %
on Prague / Boston; pacing low p99 16.9 ms, high 16.9 ms, longest stall 20.55 ms. **Ready** from
`low`.

#### block-risalit (2026-12-30, graduated)

The pitched seven-storey block still plain after its variants stood as a flat front of seven equal
window columns. `block-risalit`: half of those bring their middle forward, as the Gründerzeit block
more often than not does (`blockRisalits.ts`, `_risalit`): the three middle columns 600 mm proud
between quoins, hooded windows on the piano nobile, a portal at the foot, a cornice and a pediment
with an oculus rising into the roof. Mansard and hip, each with an authored LOD1 (500-536
triangles) and far rungs. Prague: 19 risalit blocks, effective model count 93.6 -> 94.8; none stood
in the side survey's frames. GPU -0.1 %, pacing low p99 16.9 ms, high 17.0 ms, longest stall
20.8 ms. **Ready** from `low`.

#### turret-corners (2026-12-30, graduated)

Under `row-variety` every copy of a tiled block drew its variant on its own, so the corner turret
stood on houses in the middle of a block front as often as on its corners: the Gründerzeit block
crowns its corner houses, not the ones between. `turret-corners`: a copy that is neither an end of
its row nor a corner of its block (`isRowCorner`) draws again, up to four times, to a variant
without the turret (`cornerlessCopy`). Turrets on Prague's course 116 -> 95, Boston 17 -> 5; the
others draw the block's oriels, shops and ironwork. A two-by-two block keeps all its turrets, every
copy a corner. GPU -0.3 %, pacing low p99 16.95 ms, high 16.85 ms, longest stall 21 ms. **Ready**
from `low`.

#### more-dormers (2026-12-30, graduated)

From the river a row of the small home's gabled roofs read as one long bare slab: under
`row-dormers` three rows in ten carried a dormer on each house. `more-dormers`: 55 % do, and half of
those carry the wide shed dormer with two windows (`_row_shed_dormer`, five `-sheds` terrace models)
instead of the gabled one. Raising the share alone made the three-by-two dormered row Boston's
commonest model (2.7 %); spread over two dormer forms the commonest stays at 2.3 %, and the town has
205 models for 202. The rows stand mostly behind the riverside fronts, so little of it shows from
the boat. GPU -0.1 %, pacing low and high p99 16.9 ms, longest stall 20.95 ms. **Ready** from `low`.

The same day the double rows (`-x1-d2` .. `-x3-d2`, 75 models) were rebuilt with the back row
turned round, so both outer faces are fronts with doors, porches, shutters and dormers instead of
one showing the back of the house to its street.

#### row-unique (2026-12-30, graduated)

Under `row-variety` each copy of a repeated row drew its variant on its own, so with half a dozen
variants one neighbour in six stood as its twin: Prague's course showed pairs of the same
gable-fronted house side by side. `row-unique`: a copy that would repeat the variant of the copy
before it in its row draws again, up to three times (`rowUniqueCopy`). Same-variant buildings within
22 m: Prague 370 -> 299, Boston 391 -> 315. Comparing with the copy in the row before it as well
(a block's perimeter runs deep as much as along) takes them to 203 and 245; the rest stand as
separate buildings. Nothing new drawn: GPU +0.3 %, pacing low p99 16.85 ms, high 16.85 ms, longest stall
21.7 ms. **Ready** from `low`.

#### shop-walls (2026-12-30, graduated)

Every small shop stood in the kit's one grey, so a row of one-storey shops read as the same box over
and over: the commonest pairs of identical neighbours on Boston's course. `shop-walls`: a small shop
wears the region's brick, render or stone plus the street's own shop tones (`SHOP_STREET_WALLS`:
dark and light brick, sandstone, painted render), so a region with a single brick, as north-eastern
North America, does not paint a row alike; a large shop keeps its glass. Boston's identical
neighbouring pairs 292 -> 167. A palette change, nothing drawn: GPU -0.3 %, pacing low p99 16.9 ms,
high 16.8 ms, longest stall 20.3 ms. On Boston's course the shops stand behind the bank's trees, so
the change shows in town views more than from the boat. **Ready** from `low`.

#### pastel-fronts (2026-12-30, graduated)

Seen side-on from the boat on Prague's course the town stood mostly white: central Europe's walls
(`BUILDING_STYLES.continental`) gave cream and white over half their weight. `pastel-fronts`: its
streets run through Schönbrunn yellow, ochre, apricot, old rose, pale green and pale blue render as
well (`CONTINENTAL_PASTEL_WALLS`), cream and white keeping about a quarter; the roofs are the
region's own. A palette change, nothing drawn. The riverside rows now alternate yellow, ochre,
rose and white. Colourfulness +0.9 %, GPU -0.6 % on ten side-on points; pacing low p99 16.9 ms,
high 16.8 ms, longest stall 20.0 ms. **Ready** from `low`.

#### narrow-rows (2026-12-30, graduated)

A row of the 14 m three-storey mansard house stood along Boston's river as double-wide barracks,
four windows a floor spread over a frontage that is two or three row houses there (most plainly
once `eave-heights` drew them full height). `narrow-rows`: in the north-east of North America 60 %
of those rows stand as the narrow row house of the South End and Back Bay (`narrowRows.ts`): 7 m, a
stoop to the door, under a mansard with two lucarnes or as an Italianate front with a bracketed
cornice, each plain or with the swell bowfront up its whole height, as many as fit along the row at
its own scale, each its own house under `row-variety`. Taking every row, the row houses had pushed
the mansard house's own variants (turret, cross-gable, oriels, cornice front) off the course and
become the town's two commonest models; at 60 % with four models none passes 2.2 %. Four models,
450-670 triangles; Boston 1,872 instances for 1,844. From the boat the riverside row now reads as a
street of row houses. GPU -0.4 % on ten side-on points; pacing low p99 16.8 ms, high 16.9 ms,
longest stall 21.4 ms. **Ready** from `low`.

#### window-reveals (2027-01-01, experimental, with window-detail)

The kit's panes lie flush with the wall (the facade set's stand 20 cm proud for the depth buffer),
and a window read as a dark sticker. `window-reveals` (`windowReveals.ts`): round the glass, inside
the stone surround where there is one, a reveal 0.1 m wide (at most 12 % of the pane's short side) in
the building's stone: the sill lit (×1.15), the head shaded (×0.55), the jamb facing the sun lit
(up to ×1.1) and the other shaded (×0.62); the frame and bars stand inside it.

Graduated 2027-01-01 from extra-high (where window-detail is): Hamburg GPU p50 2.585 → 2.586 ms.

#### roof-eaves (2027-01-01, experimental)

The kit's pitched roofs are sheets with no thickness, one colour to the lower edge, and from the water
a roof read as a paper cut-out on its walls. `roof-eaves`: the decoder marks each pitched slope (17-72
degrees, flat and unglazed, on a building with glass) with its height above its own eave line
(`markRoofEaves`, `uv.x` -9), and the shader draws a 0.1 m gutter 60 % darker and a 0.14 m edge course
22 % darker along it (`roofEaves.ts`), box-filtered so the band keeps its mean when a pixel is wider.

Graduated 2027-01-01 from high: Hamburg GPU p50 2.581 → 2.577 ms (noise), the gutter line reads on Turin's hip roofs.

#### house-footing (2027-01-01, experimental, with house-grounds)

From the water a riverside home stood straight in a flat lawn, and the same row of round shrubs sat
before almost every house (Turin). `house-grounds` did lay a 1.3 m paving or gravel ring in a 2.4 m
bed round each home, but seen edge-on from a rower's eye about 1 m over the water a flat 1.3 m strip
60 m off spans about a third of a pixel, the `s15-shrub-border` tiles (3 m of five round shrubs, one
model at 72 % of the 3 m slots along every wall the river sees) stood on it from 0.17 to 1.07 m off the
wall, and the dark bed past it reads as lawn. Every ring was laid and listed in its cells (Turin 179 of
182 homes at the full 1.3 m, none dropped by the cell cap), so the ground was there and hidden.
`house-footing` (`ground/houseFooting.ts`): a strip 0.5-0.9 m wide along each wall, one patch a wall
so the bank shader widens each far off as it does a path: gravel in Britain, France, central Europe,
the Nordic countries and the Pacific north-west, elsewhere paved in the region's terrace stone, in all
of Italy too (a marciapiede; Turin's streets are central Europe's). No paved square (`lone-aprons`).
At each wall the river sees: nothing (a quarter), a clipped hedge (`f51`, 0.7-1 m high, 40-85 % of the
wall, somewhere along it) or a bed of one to four plants of different kinds and sizes at uneven gaps
(`f25` shrub mounds 0.6-1.1 m, `f26` perennial clumps, now and then a short piece of `s15`), each on a
bed patch of its own beyond the strip; a terrace's edge the same way, with a gap at its steps; a
clipped cypress column (`e10` at 0.15-0.23, 2.3-3.5 m) at a corner the river sees of a quarter of the
homes, over half in the Mediterranean. All kit models. Ultra, unit probe: Turin (254) house planting
1,960 border tiles to 695 plants, all instances 11,768 to 10,547; Boston (61) 759 to 180, 7,384 to
6,806. Not yet measured on the GPU.

#### eave-shade (2027-01-01, graduated from high)

Seen from the water with the sun behind the rower, a kit house's wall was lit evenly from the foot to
the roof, which read as old computer graphics (Turin). The shadow map's texel is far coarser than a
0.5 m overhang, so the eave never cast anything. `eave-shade` (`eaveShade.ts`): on a wall the decoder
marked with its depth below the eave, the eave takes the sun to the depth its overhang casts
(0.45-0.8 m by building on a pitched roof, a 0.12 m lip on a flat one, times the sun's height over its
component into the wall, up to 2.5 m), and the soffit hides a third of the sky light over the top
1.3 m. A first pass with 0.3-0.6 m and a fifth over 0.9 m cost nothing (Hamburg 2.571 → 2.573 ms)
but showed only a line a few pixels high from mid-river. It scales the sun term like the shadow map, so the band keeps the sky's light.

#### Northern Italy's own walls and roofs (2027-01-01, under regional-architecture)

Turin and the Po valley took the Mediterranean table: whitewash and bright terracotta on every roof,
which read as artificial over the Po. `NORTH_ITALY_STYLE` gives the `north-italy` sub-area ochre,
cream and Turin-yellow render, some brick and grey stucco, under coppi weathered to brown-red and a
share of grey stone slabs; the roofs' mean chroma is held under 0.8 of the coast's by a test. Colour
multipliers only, no cost.

#### outbuilding-rows (2027-01-01, experimental)

A boathouse, garage or shed stood as one model stretched to its footprint. On a rowing river the
clubs' boathouses run 40 to 60 m along the bank, and the kit's boathouse drawn three times its
length kept its three bays and read as a long, nearly windowless barrack: the "artificial" cue in a
riverside picture of Turin. Measured on the fixtures with every ultra flag on, no home is stretched
past 1.5 times its proportion any more; the only stretched buildings left were two Boston boathouses
(2.8 and 3.4 times) and the churches. `outbuilding-rows` (`outbuildingRows.ts`): past 1.6 times its
length the model stands again along the footprint, up to four copies, all the same model (a row's
variety would have turned the copies into houses). About two instances more on Boston.

#### eave-heights (2026-12-30, graduated)

OSM gives a home's height as `building:levels` × 3 m far more often than as `height`, and that is
its walls: a one-storey cottage of 3 m was scaled against the kit's 5.5 m cottage, roof and all,
and drawn at 0.6 of its size (most of Boston's small homes near the course stood at 0.66, doll's
houses with 1.3 m doors). `eave-heights`: a pitched home's height below its model's full height is
read as its eaves (`eaveHeights.ts`), the walls that high, never past the model's own size, the
roof on top; the two-storey `-low` house the same against its 6.8 m of wall. Restricting it to the
cottage alone was tried and dropped: the row's copies are chosen at the band's scale, and a
two-storey house drawn at its eaves no longer fitted them (mild stretch 232 in Boston, 261 in
Prague). Homes only (house and residential profiles): with the small shops too, a row's copies
chosen at the eaves' scale stood squat under `one-storey-shops`' own height, and Boston's mild
stretch (1.4-1.8) rose 77 to 131. Homes only, it falls in both towns: Boston 77 to 70, Prague 116
to 70, and Boston draws 1,844 instances instead of 1,939. GPU +0.1 % on ten side-on points; pacing low p99 17.0 ms, high 16.8 ms, longest stall
20.9 ms. **Ready** from `low`.

#### tiling-reach (2026-12-30, graduated)

A terrace on a footprint more than three times its size (a block of rows mapped as one polygon)
stood three copies a side under `terrace-tiling`, each drawn two or three times its size: squat,
wide-windowed houses, Boston's commonest distortion near the course. `tiling-reach`: up to eight
copies a side, past three only round the edge (`perimeterCell`), the courtyard left open
(`terraceTilesReach`). Boston near-course distorted buildings 46 to 29 (stretch 1.8-2.5: 36 to 18)
for 33 more instances; Prague 59 to 44 for 18. GPU -0.1 % on ten side-on points; pacing low p99
17.2 ms, high 16.9 ms, longest stall 20.7 ms. **Ready** from `medium`, with `terrace-tiling`.

#### works-colours (2026-12-30, graduated)

Every steel-clad works drew the kit's one taupe (#9A8A7A), its per-building tint a few per cent
either way: side-on from the boat on Boston's course the riverside halls read as a row of the same
plywood crate. `works-colours`: a works paints its walls one of ten coil-coated sheet colours by its
seed (light, grey-white and goose grey, blue-grey and gentian, sage and moss green, oxide red,
anthracite, light ivory; `worksColours.ts`), the shading and the panels' tones kept through the
wall's luminance, before the cladding so the roller doors and base course keep theirs, the roof as
it was. One shader branch, no geometry. GPU +0.3 % on ten side-on points; pacing low p99 16.9 ms,
high 16.9 ms, longest stall 20.7 ms. **Ready** from `medium`, with `industrial-cladding` it needs.

#### cornice-fronts (2026-12-29, graduated)

Seen side-on from the boat on Boston's course, a row of the three-storey mansard house stood as one
roofline: the same four lucarnes at the same height on every house, only the paint changing.
`cornice-fronts`: 40 % of the plain and shop-fronted mansard houses still plain after every other
variant draw the Italianate front of the South End and Back Bay (and of Prague's classicist streets):
a fourth, shorter storey under a flat roof behind a deep bracketed cornice, a hood over every
window, stacks on the party walls (`_cornice_front`). About 630 triangles, as the mansard house.
17 of Boston's mansard houses; the riverside row now steps between lucarnes and cornices. GPU
-0.3 % on ten side-on points; pacing low p99 16.9 ms, high 16.8 ms, longest stall 19.9 ms.
**Ready** from `low`.

#### industrial-mills (2026-12-29, graduated)

Seen side-on from the boat on Boston's course (the side survey), a dozen of the same steel-clad
large works stood in a row by the water, one cladding and one colour, a wall of ribs; the large
works was the one industrial model without a variant. `industrial-mills`: half of them, building
by building and copy by copy, draw the five-storey brick mill of the New England rivers (rows of
tall windows in every bay, string courses, a corbelled cornice under a flat roof, a stair tower
under a hipped cap, the boiler-house chimney), drawn in brick rather than dressed in the works
cladding (`millMaterialCode`). 1,256 triangles, no LOD1. 6 of Boston's 12 large works; from the
boat the riverside wall of cladding now alternates with brick mills. GPU +0.2 %, draw +1.0 % on ten
side-on points; pacing low p99 17 ms, high 17 ms, longest stall 21.5 ms. **Ready** from `low`.

#### outbuildings (2026-12-29, graduated)

Counted as the game draws Boston from its landscape bundle, one footprint in thirteen is under
40 m² (garages, sheds, kiosks, most only tagged `yes`), and a small one among the homes took the
small home squeezed to half its width, a doll's house by the river. `outbuildings`: a home's lot
under 36 m², or one tagged a garage or a shed up to 60 m², draws the kit's new garage (3.4 m by 6 m,
an up-and-over door under a flat roof) or board shed (a mono-pitch roof, a plank door), turned
with the footprint's long side (the garage is deeper than wide) and kept within 0.85-1.25 of its
own height whatever height the footprint was given. 41 of them on Boston's course; distorted
buildings within 300 m of the course 56 -> 43, stretched 1.8-2.5 overall 46 -> 36. From the boat
they hardly show, small and behind the houses. GPU +0.0 %; pacing (repeated, the first run noisy)
low p99 16.9 ms, high 16.85 ms, longest stall 20.6 ms. **Ready** from `low`.

Hamburg (2026-12-31): Eppendorf's allotments on the Alster hold 255 garden houses (`allotment_house`,
20-40 m²), a tag the kit did not know, so half of them stood as garages, flat boxes with an up-and-over
door. A garden house draws the board shed now, up to 60 m², and never keeps a shop storey.

#### perimeter-reach (2026-12-29, graduated)

The perimeter grid stopped at seven by five for the smaller repeated buildings (`small-perimeter`)
and six a side for the large blocks (`large-perimeter`). On Boston's biggest footprints by the water
(a 127 m by 91 m block of three-storey houses, a 69 m by 64 m one of shops, a 144 m campus) every
copy still stood twice as deep or as wide as tall. `perimeter-reach` goes to ten by eight and eight
a side, round the edge only (32 and 28 copies at most). Counted as the game draws the courses from
their landscape bundles, buildings stretched 1.8-2.5 against their height: Boston 115 -> 46,
1.4-1.8 117 -> 68; Prague 83 -> 63. About 140 more instances on Boston's course. From the boat the
long blocks by the bridge and the campus read as several buildings in proportion. GPU -0.1 % on
ten rowing-view points; pacing took three runs (the first two noisy, the baseline stalling too),
the clean one medium p99 16.95 ms, high 16.8 ms, longest stall 28 ms. **Ready** from `medium`.

#### mansard-gables (2026-12-29, graduated)

Counted as the game draws Prague from its landscape bundle, the seven-storey mansard block with
shops was the commonest building (83 of 2,069, 4.0 %), every one under the same unbroken roof.
`mansard-gables`: a third of the plain and the shop-fronted mansard blocks carry the middle three
bays of the street front up through the roof into a shouldered gable (upright 2.6 m, pitched to
4.8 m, an arched window under a hood), two pilasters framing those bays from the first floor
(`_attic_gable`; two models and an authored LOD1 without the pilasters). The shop-fronted block
falls to 2.6 %, models 124 -> 126. On Prague's course these blocks stand far from the water, so
from the boat the gables barely show; the gain is in repetition. GPU -0.1 % on ten rowing-view
points; pacing low p99 17.15 ms, high 16.9 ms, no stall over 38 ms. **Ready** from `low`.

#### terrace-turn-fit (2026-12-29, graduated)

`chooseTerrace` weighed a row turned down a footprint's depth as if the model were square, so a
12 m by 8 m shop on a 44 m by 35 m lot stood seven copies down the 35 m side, each at 0.4 of its
width and 1.6 of its depth against its height. It now takes the model's aspect (its width over its
depth) and measures the turned row truly; a fast-check law holds that the true worse axis is never
worse than before. Counted as the game draws the courses from their landscape bundles (with the
instance's `scaleY`; an earlier probe divided by `scale` and overstated the stretch), buildings
whose plan is distorted (one axis 1.8 times the other, or under 0.55 against height): Boston's
shops 76 -> 20, its three-storey blocks 60 -> 2, Prague's 32 -> 10; stretched 1.4-1.8, Boston
193 -> 117, Prague 179 -> 107. From the boat the long low strips read as houses in proportion.
GPU +0.3 % on twenty rowing-view points; pacing (repeated, the first run noisy) low p99 17.05 ms,
high 17.05 ms, no stall over 34 ms. **Ready** from `low`.

#### repeat-far (2026-12-29, graduated)

`terraces-near` repeats a kit block's copies along a long footprint only within 250 m of the
course; beyond, one model stretches over the whole block. Counted as the game draws Prague from
its landscape bundle, 152 of the 499 buildings 300-600 m off (30 %) were stretched 1.8 times or
more, the city across the river a run of two-to-four-times-wide slabs. `repeat-far` keeps the
copies to 500 m (`REPEAT_FAR_METRES`): the stretched share there falls to 13 %, and the far bank
reads as separate houses under their own roofs. The price is instances, 1,172 -> 2,111 on that
course; on ten Prague rowing-view points GPU +0.5 %, draw +1.1 %; pacing on high p99 16.85 ms,
longest stall 20 ms. **Ready** from `high`.

#### row-dormers, tiled-roofs (2026-12-29, graduated)

Counted as the game draws Boston from its landscape bundle (a unit probe through `toEngineRoute`
with the bundle's footprints, 1,520 instances against the lab's 1,522), the small home's porched
three-by-two row was the commonest building: 75, 4.9 %, every gabled row under the same bare roof.
`row-dormers`: three in ten of the small home's gabled rows set a gabled dormer on each house's
front slope, its cheeks in the trim (`_row_dormer`, five terrace models in `buildings/terraces/`);
seen from the river, a broken roofline. `tiled-roofs`: each copy of a tiled row (`terrace-tiling`)
wears its own region's roof form, not one form down the block. Together the commonest model falls
to 3.0 %, models 171 -> 176. GPU -0.3 % on three Boston shots; pacing, two rounds, low and high p99
16.9 ms. **Ready**: `row-dormers` from `low`, `tiled-roofs` from `medium`.

#### bundle-tag-kinds (2026-12-29, graduated)

Where a course has a published landscape bundle, as every rower's does, the buildings near the course
come from the bundle's footprints (`builtFormPlan.ts`), and those reached the kit with a coarse profile
only: no `building=*` tag, roof shape, colour or material. Every apartment block, house and church
drew from the residential models; no lab frame on any course had ever shown an apartment, house or
church kit model. Now the footprint's tag rides on the spec (a bare `yes` keeps the old pick), and the
footprint keeps the roof shape, colour and material for courses fetched live and for bundles once
they are baked again. Boston: models 144 -> 189, with 130 apartment blocks, 89 houses and 2
churches where there were none; Prague gains 7 churches and 14 apartment blocks. GPU -0.5 % on
three Boston shots. Pacing, two rounds: low p99 16.9 ms, high 16.95 ms. **Ready** from `low`.
Seen from the boat, the bank then showed tall windowless brick walls: a 55 x 63 m church footprint
drew the chapel model stretched into a hall, 58 x 70 m apartment footprints one slab four times
deep. A church, house or apartment tag is now kept only where the footprint is within about twice
its models' size (`tagFits`); the apartment variants also gained windows on every wall.

#### apartment-variants (2026-12-29, graduated)

The post-war apartment blocks had one model a size: counted by the model each instance draws, the
large slab was Boston's commonest building (87 of 1,780, 4.9 %), the two-storey walk-up third (57).
A quarter each of the slabs now wear ribbon windows over a glazed ground floor behind piers, or
balconies stacked in five bays; a quarter each of the walk-ups a low pitched roof, or an open access
deck along the front with its stair (`scenery/apartmentVariants.ts`; 236 to 1,272 triangles, no LOD1
needed). The slab leaves Boston's top four; models 185 -> 189. GPU +0.1 % over three Boston shots.
Pacing, two rounds: low p99 16.95 ms, high 16.9 ms. **Ready** from `low`. The same commit set the
stepped gabled block (`stepped-gables`) to 8 %: first in its chain at 15 % it had become Prague's
second commonest model.

#### lone-aprons (2026-12-29, graduated)

The town apron followed the model alone: a close-up of a lone two-storey house with a veranda in an
open Boston field showed it on a paved square in the lawn. An apron is now kept only where another
building stands within 12 m of its own, wall to wall (`hasNeighbour` in `scenery/townAprons.ts`, a grid
so it stays near linear). Boston 211 -> 203 aprons, the rural course 179 3 -> 0; the house stands on
its lawn. GPU -0.7 %. Pacing, two rounds: low p99 16.9 ms, high 16.95 ms. **Ready** from `low`.

#### terrace-tiling (2026-12-29, graduated)

A built terrace (three by two houses under one roof, one model) stood alone in its footprint however
big: on Boston's long blocks by the river a row of three was drawn up to four times its width, doors
and windows with it. A row stretched past half again on an axis now stands two or three times along
it, each copy its own building (`scenery/terraceTiling.ts`); a row that fits keeps one model (the
earlier attempt tiled every row: +22 % instances and more stretch). Boston: stretched kit buildings
386 -> 345, within 150 m of the course 23 -> 20, the rural course 179's 6 -> 2; instances +23 %, GPU
+1.5 % over three Boston shots. From the water one long white row becomes two rows in their own
colours. Pacing, two rounds: low p99 16.9 ms, high 16.9 ms, longest stall 21 ms. **Ready** from
`medium`, as `small-perimeter` (the cost of the extra copies on the smallest phones).

#### stepped-gables (2026-12-29, graduated)

The narrow town house with its gable to the street stood under a plain triangle, where Hamburg,
Luebeck or Amsterdam raise the gable wall in steps past the roof. In northern and central Europe 40 %
of them now step both gables, three steps a side under light copings (`scenery/steppedGables.ts`,
756 triangles). Rare: two on the Hamburg course, none on Prague's; GPU +0.0 / +0.4 %. Pacing, two
rounds: low p99 16.9 ms, high 16.85 ms, longest stall 21 ms. **Ready** from `low`. The same day the
three-storey gabled block took it too: 15 % of them step both end gables, with attic windows on the
stepped walls (564 triangles). 33 on the Prague course; pacing against the commit before, low p99
16.85 ms, high 16.85 ms. From the front the steps show as posts past the roof ends, the whole stair
from the side and at an angle, as on a Luebeck eaves house.

#### house-turrets (2026-12-29, graduated)

A street of three-storey blocks stood to one even roofline, from the water a band of one height.
12 % of the gabled and mansard ones now raise an eight-sided corner oriel from the first floor past
the eave under a pointed helm, glazed at each floor (`scenery/houseTurrets.ts`, before their other
variants; 460 and 774 triangles). On Prague 27 such blocks; GPU -0.3 % (noise) over two shots.
Pacing, two rounds: low p99 17.05 ms, high 16.9 ms, longest stall 21 ms. **Ready** from `low`.

#### large-perimeter (2026-12-29, graduated)

A large block (a slab, a seven-storey city block) stands at most two by two in its footprint
(`REPEAT_MAX_LARGE`, for cost). On Boston's city-block and campus footprints, 60 to 90 m a side,
its copies were stretched four or five times wider than tall: a 1.4 m window drawn 6 m wide. It now
stands up to four a side, only round the edge (`scenery/largePerimeter.ts`): a perimeter block about
an open courtyard, twelve copies at most, each with `row-variety`'s own colours and variant, so a
stretched slab reads as a row of separate buildings. Large-model instances on the Boston course
111 -> 215, triangles +4 % in the chase view; GPU +2.1 % over three Boston shots (+3.7 % on the
bridge). Pacing, two rounds: medium p99 16.85 ms, high 16.8 ms, longest stall 22 ms. **Ready** from
`high` first; on the two phone shots the same day GPU +1.0 % and pacing clean on low and medium (p99
16.9 ms), so it now turns on from `medium`. Later that day up to six a side (twenty copies at most): at
four, the copies round Boston's biggest campus footprints by the water still stood twice as wide as
tall. Stretched kit buildings within 150 m of the course 31 -> 23 of 165, over the map 426 -> 386;
large-block instances 116 -> 151, GPU +0.4 % over three Boston shots, pacing clean (medium and high
p99 16.9 ms).

#### narrow-fronts (2026-12-28, graduated)

A six- or seven-metre town plot took the 14 m three-storey block squeezed to its width: near the
water on the Stonehaven and Clyde fixtures every such block stood at 0.46 of its width against its
height, its 0.9 m windows drawn as slots (a grey house on Hamburg's banks showed five of them a
floor). The kit now has the plot's own building, a 7 x 10 m town house of three storeys, two
windows a floor and three down each side, with its gable (`d-osm-residential-narrow`, attic window,
eaves over the sides only) or its eaves and a dormer (`-narrow-eaves`) to the street. A footprint
takes it where its worse axis fits clearly better than the block's (`scenery/narrowFronts.ts`),
never turned: where a street runs is unknown, and turned it showed the water a party wall. Near
the course (150 m), buildings stretched past 1.43 on an axis: Stonehaven 6 -> 3, Clyde 2 -> 0,
Boston 42 -> 39. GPU +0.3 % (Hamburg), +0.1 % (Prague). Pacing, two rounds: low p99 16.85 ms, high
16.8 ms, the longest stall 21 ms. **Ready** from `low`.

#### sash-rails (2026-12-28, graduated)

`window-detail` gives each building one of four window styles, and a quarter kept a plain sheet of
glass: on Boston's brick blocks and Prague's rendered houses that read modern and empty. A plain
window at least 0.9 m tall, not a ribbon or shop window, is now a one-over-one sash: a 6 cm meeting
rail at half height (`windowFrame`, `SASH_RAILS`). GPU +0.0 % (Boston street), +0.1 % (Prague).
Pacing, two rounds, marked noisy by other load but clean: medium p99 16.9 ms, high 16.85 ms, the
longest stall 28 ms. **Ready** from `medium`, with `window-detail`.

#### block-shops (2026-12-28, graduated)

The flat seven-storey block with balcony stacks was Prague's commonest model (24 of 884), the plain
one close behind, both with the same windows on the ground floor as on every floor above. 40 % of
those (`scenery/blockShops.ts`) draw `<id>-shop`: the pitched blocks' `_block_shop`, shop windows each
side of the entrance between pilasters on a stall riser, under a sign band (1,440 and 1,036
triangles). Prague on today's defaults: 20 so drawn, the commonest model 2.7 % → 2.6 %, 94 → 96
models, GPU −0.3 %, triangles +0.1 %. Pacing, two rounds: low p99 16.9 ms, high 16.95 ms. **Ready**
from `low`.

#### shop-fronts (2026-12-28, graduated)

With the homes varied, the small shop's three looks (`shop-variants`) each held about 2.8 % of
Boston's buildings, its commonest models. 40 % of every one (`scenery/shopFronts.ts`) now draw one of
two more fronts: `-twin`, two shopfronts on stall risers with a street door between, signs in red and
green, four windows upstairs under a dentil course (552 triangles); `-false-front`, a parapet stepped
up to a name panel over the shop door, two tall hooded windows (264). Boston on today's defaults: the
cornice shop 2.8 % → 1.5 %, the commonest model now 2.6 %, 117 → 119 models, GPU −0.1 %. Pacing, two
rounds: low p99 17.05 ms, high 16.85 ms, stalls under 23 ms. **Ready** from `low`.

#### timber-trim (2026-12-28, graduated)

`storey-bands` and `eave-cornices` are meant for masonry, but drew in the building's stone on every
marked wall: New England's clapboard homes wore a salmon stone stripe under the eave. A wall in the
`timber` material (atlas code 11) now paints them as boards, white or, three in ten, cream. Boston on
today's defaults: GPU −0.2 %. Pacing, two rounds: medium p99 16.85 ms, high 16.9 ms. **Ready** from
`medium`, with the bands.

#### porch-shutters (2026-12-28, graduated)

With the bow fronts in, the small home with a porch shared Boston's top spot (29 of 1,053), its
front windows bare beside the portico. 40 % of the single homes with a porch, in all four roof forms
(`scenery/porchShutters.ts`), draw `<base>-porch-shutters`: the portico and `house-shutters`' boards
together. Boston on today's defaults: 34 so drawn, the small home with a porch out of the top four,
113 → 117 models, GPU +0.6 %, triangles +0.1 %. Pacing, two rounds: low p99 16.9 ms, high 16.85 ms.
**Ready** from `low`.

The close-up showed stone string courses across the shutters, posts and door, on the older
`-shutters` homes too: `markWallEaves` took each flat vertical face for a wall, and the boards, the
window frames and the door, all a few centimetres proud, shared one plane across the facade. It now
joins the faces into connected pieces and leaves a piece under 1.2 m wide and 3 m tall unmarked (in
the mesh's units: the kit decodes in millimetres). The median facade loses 1.2 % of its marked area.

#### low-bow-fronts (2026-12-28, graduated)

Boston's commonest model was the two-storey mansard house (`storey-fit`), 31 of 1,053, and no
two-storey house took bays, though the South End's and Back Bay's row houses are bow fronts under a
mansard. 30 % of the two-storey houses, hip, gable and mansard (`scenery/lowBowFronts.ts`, first in
their chain, so a bowed house takes no balconies or dormers), draw `<id>-oriel`: the three-storey
block's two bows (`oriel-fronts`, `_oriels` now taking the window rows), glazed at both floors, up to
the eave. 220 / 300 / 616 triangles. Boston on today's defaults: 61 bowed, the commonest model 2.9 % →
2.8 %, 110 → 113 models, GPU −0.2 %, triangles −0.2 %. Pacing, flag built in, two rounds: low p99
16.85 ms, high 16.8 ms, stalls 21 ms. **Ready** from `low`.

#### dormer-balconies (2026-12-28, graduated)

After the continuous balconies, the three-storey hip block with dormers (`house-dormers`) led Prague
at 25 of 884, a bare front under its two dormers. 40 % of the hip and gable ones
(`scenery/dormerBalconies.ts`, straight after the dormers; not the two-storey houses) draw
`<base>-dormers-balconies`: the dormers and `house-balconies`' two pairs together. 624 / 700
triangles. Prague on today's defaults: dormers 15 + 8 plain, 10 + 7 with balconies, 89 → 91 models,
the commonest model 2.8 % → 2.7 %, GPU +0.1 %, triangles +0.2 %. Pacing, flag built in, two rounds:
low and high p99 16.9 ms, stall 21 ms. **Ready** from `low`.

Its first street view showed what the older balconies had all along: their closed railing panel in
the frame grey (`FRAME_STL`) drew as a deep blue box. All eleven balconied three-storey models now
have the continuous balconies' open iron railing (top and bottom rail, four balusters at the front, a
rail down each side), and their doors stand on the slab instead of 0.45 m below it;
`sceneryBalconyDoors.test.ts` holds both.

#### balcon-filant (2026-12-28, graduated)

With the set-back blocks planted, the three-storey block with balconies (`house-balconies`) shared
Prague's top spot, gable and hip each 26 of 884, two pairs of balconies the same on every one. Paris's
and Vienna's town houses as often run one balcony across the whole second storey. 40 % of the
balconied three-storey blocks (`scenery/balconFilant.ts`, straight after the balconies; not the
two-storey houses) draw `<base>-filant`: a 0.6 m stone slab with a moulded edge from end to end on a
bracket under each window column, a wrought-iron railing (top and bottom rail, balusters every half
metre, returned at the ends), a door in every bay, and the two short balconies over the middle on the
top floor. 868 / 948 / 1,264 triangles, under the LOD1 line. Prague on today's defaults: balconies 34
paired, 24 continuous, 85 → 88 models, GPU −0.1 %, triangles +0.3 %; the top model is now the large
block with bays at 2.9 %. Pacing, flag built in, two rounds: low p99 16.95 ms, stall 21 ms; high p99
17.35 ms, stall 22 ms; no frame over 50 ms. **Ready** from `low`.

#### roof-gardens (2026-12-28, graduated)

With the pitched blocks split five ways, the flat block with its top storey stepped back
(`block-setbacks`) was Prague's commonest model: 27 of 884, every terrace bare behind its rail.
45 % of them (`scenery/roofGardens.ts`, straight after the setbacks) draw `<id>-garden`: shrubs in
concrete planters inside the rail, front and back, standing up to 0.65 m over it so the green reads
from the street, two potted ones and a timber pergola over the front terrace's left half, posts on
the rail line, slats back to the top storey's wall. All of it stays below the top storey's roof edge,
so the stretch to the OSM height leaves the storeys' scale alone. The generic blocks take one leaf
green (`OSM_PLANT`), their 24th colour. 1,020 triangles, under the LOD1 line. Prague, on today's
defaults: set-backs 16 plain and 11 planted, the commonest model 3.1 % → 2.9 %, 85 models, GPU
+0.1 %, triangles +0.4 %. Pacing, flag built in, two rounds: low p99 16.9 ms, stall 20 ms; high p99
16.95 ms, stall 29 ms; no frame over 50 ms. **Ready** from `low`.

#### stone-trim (2026-12-28, graduated)

The glazed bays still read as wall: on a pink Prague block they were pale pink. The regional
colours (`regional-buildings`, fragment) and `masonry-palette` (vertex) multiplied every surface of
a kit house that was not glass, so its stone (`OSM_RES_TRIM`: cornices, string courses, bays,
surrounds, dormer cheeks) took the wall's pink, ochre or brick. Behind `stone-trim` a surface whose
authored colour is lighter than 0.66 on every linear channel keeps its colour: the kit's stone is
0.89 0.84 0.72, and no wall of a recoloured profile passes 0.58. Prague, off against on: GPU −0.3 %
in the chase view, +0.2 % head-on, triangles ±0; the bays and bands stand out stone against the
wall, as stucco trim does on a Prague or Vienna facade. Pacing, flag built in, two rounds (the lab
busy with other builds): low p99 17.15 ms, stall 22 ms; high p99 16.9 ms, stall 31 ms; no frame
over 50 ms. **Ready** from `basic`.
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
dropped the marks of any model without window panes (`rungKeepsUvs`). A quay's promenade is paved
in the region's stone too: it is the paving a rower sees best.

`ready` since 2026-12-28 (streets from basic, lamps and cars from low). Since the merge with `dev` they
start at high like the rest of the overhaul (`OVERHAUL_MIN_TIER`); the tiers named here are the
ones they were measured for. The surfaces cost 0.11 ms on
Boston at first; the ground is now painted from the top down and stops where it is covered, which
brought all three flags to 2.912 → 2.913 ms on Boston, 2.795 → 2.805 on Prague (both with other load
on the machine) and 3.360 → 3.364 on the demo course. Frame pacing on low, medium and high: p95
16.8 ms, longest stall 21 ms. From mid-river the joints are far too fine to see; lamps, cars and the
tone of the ground carry the difference.

#### Bay fronts glazed (2026-12-28, fix)

Lab front views (`GFX_FRONT`) of Prague's mansard block showed its bays blind from the street,
glass only on the slanted sides. The bow's front pane (`_oriels`, `_block_oriels`) and the
cross gable's attic windows (`_cross_gable`) are single faces (`_pane`), and they were wound into
the building (+z; the street is −z), so the renderer culled them, on every `-oriel` and `-cross`
model since `oriel-fronts` shipped. Rewound; `sceneryStreetPanes.test.ts` holds those models to
it. Prague: GPU +0.3 % (noise), triangles ±0. The large blocks' bows are also dressed stone
under a dark metal cap now, not the wall's own colour (no triangles added).

#### house-shutters on the rows (2026-12-28)

Once the single homes varied, Boston 61's commonest models were the New England home's rows
(`residential-small-x2` 34, `-x3-d2` 33), which took porches but never shutters. `hasShutterVariant`
now takes them too (x2, x3, x1-d2, x2-d2, x3-d2, under gable, hip, steep and gambrel; not the
`house-small` rows), and the terrace recipe's `shutters` hangs boards beside each front window of
the front row: twenty models in `buildings/terraces/`. Boston against the commit before: GPU
−0.3 %, triangles +0.1 %; 78 shuttered rows in the chase view, 104 models over 1053 buildings, the
commonest now 2.9 % (`residential-medium-mansard-low`), the two rows out of the top five.

#### courtyard-galleries (2026-12-28, graduated)

The Prague counterpart of the fire escape: the courtyard side of Prague's and Vienna's town houses
is the pavlač, an open gallery along the back on every upper floor. In `continental` climates a
quarter of the pitched three-storey houses and seven-storey blocks, in any street-front variant, get
`d-osm-pavlac-medium` or `-large` (`scenery/courtyardGalleries.ts`): a stone walkway 1.3 m deep on
iron brackets behind an iron railing, a downpipe at one end, against the back wall and stretched
with the copy along and up. At 40 % Prague's chase view drew 164 (GPU +1.8 %, triangles +6 %);
at 25 % and brackets under every other post, 100: GPU +0.7 %, triangles +2.8 %. Pacing, flag built
in: low p99 16.9 ms, stall 20 ms; high first showed one 70 ms frame, two rounds again held p99
16.95 ms, stall 20 ms. **Ready** from `low`.

#### fire-escapes (2026-12-28, graduated)

What the rower sees of a town is mostly backs and sides, and Boston 61's flat seven-storey brick
blocks showed the river a back wall of windows and nothing else. In `na-east` 60 % of the flat block
and its balcony, ribbon and oriel variants (not the setback) get the kit piece `d-osm-fire-escape`
(`scenery/fireEscapes.ts`, placed in `buildingKit.ts` like the roof clutter): against the back
wall (the model's local +z) at a spot along it the hash picks, stretched with the block so its six
landings meet the floors; railings, flights turning back and forth, a drop ladder, in the palette's
darkest grey. One piece serves every variant, so the model count does not grow; a row copy takes one
only where its back is the row's. 18 in Boston's chase view; GPU ±0, triangles +0.6 %. Pacing, flag
built in, low and high: p50 16.7 ms, p99 16.9 ms, longest stall 20–21 ms. **Ready** from `low`.

#### rusticated-bases (2026-12-28, graduated)

With the blocks balanced, the plain three-storey mansard house led Prague 14 (31 of 884), its street
front a flat grid of windows. Half of the plain mansard and gabled houses in `continental` and
`oceanic` climates now draw `-rustic` (`scenery/rusticBases.ts`, `tier_d_osm.py` `_rustic`): banded
rustication on the ground floor's piers over a plinth, a lintel band and cornice, long-and-short
quoins up the upper floors' corners, a pediment over each first-floor window, all within 200 mm of
the wall so the bounds and labels hold. 22 in Prague's chase view; the commonest model fell to
3.3 % over 75 models. GPU +0.9 %, triangles +0.5 %. Pacing, flag built in, low and high: p50
16.7 ms, p99 16.9 ms, longest stall 20–22 ms. **Ready** from `low`. The focus camera first missed the
street front four times: the focus spot did not say which way a model faces. It now carries the
nearest instance's `front`, and `GFX_FRONT=1` stands the aimed camera before it; the gabled rustic
house's front then shows quoins, pediments and banded piers in game. Open: in Prague's narrow
streets a wider aim stands inside the house opposite, and Boston's bowed flat block has no clear
in-game view yet. Later the same day: a building is stretched to its OSM footprint, so a deep
block's front wall can stand further from the spot than the aim's distance, and the camera stood
inside the building. The spot now also carries `frontM` (the model's extent toward its front times
the instance's stretch), and with `GFX_FRONT` the distance counts from that wall. In Prague, an aim
of 10–14 m with the eye at 4–5 m stands in the street and frames a front (the iron balconies).

#### Prague's house and block balance (2026-12-28)

After the flat block's bow fronts Prague 14's chase view had them as its commonest model (40 of
110 flat blocks): bays come first in the chain. Three changes: the flat block takes bays at a fifth
(`FLAT_ORIEL_SHARE`), so its five forms run 21–27; the hipped three-storey house
(`d-osm-residential-medium`) joins `ORIEL_BASES` and `CROSS_BASES` (`-oriel`, `-cross`, a
Zwerchhaus out of the hipped roof's front slope), so its family splits seven ways, 9–26 each; and
the pitched seven-storey block takes bays at a quarter and turrets at 0.6 of what the shops leave,
about 25 / 34 / 25 / 16 % oriels, shops, turrets, plain. Prague's commonest model went from 4.3 %
to 3.5 % (`residential-medium-mansard`), 73 models over 884 buildings; GPU and triangles within
±1 % at each step.

#### block-oriels on the flat block (2026-12-28)

Boston 61's commonest building was the flat-roofed seven-storey block (`residential-large-setback`
3.3 %), which had setbacks, balconies and ribbons but never the bow front of Back Bay and the South
End. `d-osm-residential-large` joins `BLOCK_ORIEL_BASES`: `-oriel` puts the pitched blocks' two
bays up its street front, with an authored LOD1 (walls, cornice, the bays' prisms, 48 triangles).
Boston against the commit before: GPU −0.5 %, triangles −0.7 %; 28 bowed blocks in the chase view,
the setback block out of the top three, the commonest model now 3.2 % (`residential-small-x2`).

#### corner-turrets (2026-12-28, graduated)

The pitched seven-storey block (Prague's and Vienna's perimeter block, among Prague 14's commonest
families) stood with its corners square, though the Gründerzeit city crowns many of its corner
houses. 40 % of the plain `residential-large-hip` and `-mansard` blocks now draw `-turret`
(`scenery/cornerTurrets.ts`, `tier_d_osm.py` `_turret`): an octagonal bay half into the front
corner from the second floor up 3 m past the eave, a corbel and cornice, an eight-sided spire, a
pane on each outer face every floor. The turret first stood three-quarters outside the corner and
read as a detached tower. The LOD1 is authored (`assets-src/scenery/lod1/<id>.glb`, the block's
plain walls plus the turret without panes), so the turret does not pop at the switch;
`build-scenery-lod.mjs` bakes its occlusion. 20 turret blocks in Prague 14's chase view; GPU ±0,
triangles +0.1 %. Pacing, flag built in, low and high: p50 16.7 ms, p99 16.8–16.9 ms, longest
stall 20–26 ms (one run). **Ready** from `low`.

#### triple-deckers (2026-12-28, graduated)

Boston's two- and three-storey blocks stood as plain boxes, though New England builds its two- and
three-family houses as deckers. In the `na-east` climate (the placement gates it) half of
`residential-medium`, `-gable`, `-low` and `-gable-low` still plain after the other variants (both
`variantFor` and `lowVariant` end in it) now draw `-decker` (`scenery/tripleDeckers.ts`,
`tier_d_osm.py` `_decker_porches`): an open porch across the front on every floor, a deck, a
handrail round it, four posts up to the next deck and a porch roof under the eave. Solid rails
first hid each porch's depth and the stack read as bands on the wall; open handrails and thicker
posts let its shadow show. The facade shader still tints the trim in the wall's clapboard. 30
deckers in Boston 61's chase view; GPU −0.2 %, triangles +0.1 %. Pacing, flag built in, low and
high: p50 16.7 ms, p99 16.8–16.9 ms, longest stall about 22 ms. **Ready** from `low`.

#### half-timber (2026-12-28, graduated)

The gabled three-storey block stood in Prague or an English market town in the same plain render
or brick, though both frame their upper storeys in oak. In the `continental` and `oceanic`
climates (the placement gates it) half the plain `d-osm-residential-medium-gable` blocks now draw
`-timber` (`scenery/halfTimber.ts`, `tier_d_osm.py` `_half_timber`): the ground floor in the
region's wall, the upper storeys cream infill between dark oak sill, storey and eave rails, posts
through both storeys at the corners, the middle and between the window pairs, and K-braces beside
the outer windows; rails round the gable ends. Braces are flat boxes turned in the wall's plane (a
rod would cost a cylinder's triangles). The first frame (posts beside every window, a St Andrew's
cross) drew 1,548 triangles against the plain block's 336 and broke the Charles shadow-cost bound
(#727); the lean one draws 852. Its copies carry a render-under-tile material code, so no brick
shows between the timbers. Prague 14: GPU +0.1 %, triangles +0.2 %; Boston 61 (another climate)
unchanged.
Pacing, flag built in, low and high: p50 16.7 ms, p99 16.8–16.9 ms, longest stall about 22 ms.
**Ready** from `low`.

Later the same day `storey-fit`'s two-storey gabled block (`-gable-low`) took it too, its upper
storey framed (`lowVariant`'s chain ends in it): 15 framed houses in Prague 14's chase view
(8 three-storey, 7 two-storey), GPU −0.1 %, triangles ±0.
Then the plain hipped blocks (`residential-medium`, `-low`, same window bays) too: 37 framed houses
in that view, GPU +0.7 %, triangles +0.3 %.

#### industrial-variants (2026-12-28, graduated)

Every works was the same steel-clad shed in three sizes; the small one stood a dozen times on
Prague 14 and on Boston 61. Half the small sheds now draw `-sawtooth` (a workshop under three
north-light teeth, their glazed faces to the front) and half the medium halls `-warehouse` (a
riverside warehouse in brick: loading doors stacked up the gable under a hoist beam, an oculus,
punched windows in two rows, a slate roof), `scenery/industrialVariants.ts`, `tier_d_osm.py`. The
warehouse's copies carry their own material code (brick under slate, without the works bit), so
the facade shader leaves its brick bare; the shed and the sawtooth keep the cladding. Prague 14: GPU p50 2.329 → 2.323 ms, triangles ±0. Pacing, flag built in, low
and high: p50 16.7 ms, p99 16.8–16.9 ms, longest stall 21 ms. **Ready** from `low`.

#### Commercial balance (2026-12-28)

At half masonry (and `commercial-lofts` taking half the rest) the four-storey masonry block was the
commonest building on Boston 61 (3.8 % of the buildings in view). `MASONRY_MEDIUM_SHARE = 1/3`
splits `d-osm-commercial-medium` about evenly over masonry, lofts and plain (`variantBalance.test.ts`);
the eight-storey block keeps its half. Boston's commonest is now 3.3 %; GPU +0.1 %, triangles +0.2 %.

#### house-shutters (2026-12-28, graduated)

The small homes without a porch kept a bare front. About a quarter of all small homes (0.45 of
those `house-porches` leaves plain) now draw `-shutters` (`scenery/houseShutters.ts`,
`tier_d_osm.py`): a pair of boards beside each front window in the door's paint, as a New England
or French cottage hangs them. Geometry, since the facade shader knows only a window's own pane,
not the wall beside it (the reason shutters were dropped before). Eight kit models; a shuttered
home is still a garden home. Boston 61: GPU p50 2.332 → 2.337 ms, triangles +0.2 %. Pacing, flag
built in, low and high: p50 16.7 ms, p99 16.8–16.9 ms, longest stall about 21 ms. **Ready** from
`low`. (The aimed shot's new `turnDeg` found the fronts: the capture's camera stands only on the
boat's side or opposite it, and a home's front mostly faces the street.)

#### Variant balance (2026-12-28)

The three- and seven-storey blocks' variants apply one after the other, each to the buildings
still plain, so the first in the chain took most: a gabled three-storey block drew bay windows
40 %, a cross-gable 21 %, balconies 14 %, dormers 10 %, a shop 5 %, and the pitched seven-storey
block bay windows 40 %. The shares now rise down the chain (`ORIEL_SHARE` 0.18, `CROSS_SHARE`
0.22, `HOUSE_BALCONY_SHARE` 0.27, `HOUSE_DORMER_SHARE` 0.33, `HOUSE_SHOP_SHARE` 0.45,
`BLOCK_ORIEL_SHARE` 0.33), so each variant ends near an even share
(`__tests__/variantBalance.test.ts` holds it). That left `storey-fit`'s two-storey houses, with only balconies and dormers, three-quarters plain, and on Boston 61 the mansard one rose to the commonest model (3.7 % → 4.3 %); they now take `house-shops` too (three kit models), and Boston's commonest is back to 3.8 % across 80 models in view (GPU unchanged, triangles +0.1 %). Prague 14: the commonest model 5.3 % → 4.3 % of
the 884 buildings in view, the top four now 4.0–4.3 %; GPU p50 2.341 → 2.335 ms, triangles −0.4 %.

#### Session catalogue (2026-12-28)

All eleven catalogue shots, today's defaults against the session's start (storey-fit, two-storey
dormers and balconies, the church tower, trees-clear-buildings, gable ends, church naves, the
roof mix, shop-variants, commercial-lofts, house-porches and their rows, tall windows,
eight-storey masonry and house-shops): GPU p50 +1.0 % (per shot +0.3 % to +2.4 %; phone-chase-low
1.44 → 1.47 ms), triangles +2.8 %. On Boston 61 the commonest building model fell from 6.5 % to
3.8 % of the buildings in view and the models in view rose from 55 to 74.

#### house-shops (2026-12-28, graduated)

The three-storey block (`d-osm-residential-medium`) is a European town's commonest building, the
leader on Prague 14 at about 5 %, and in a town's streets many keep a shop on the ground floor.
About a third of the hip, gable and mansard blocks still plain (no bay windows, cross-gable,
balconies or dormers) now draw `-shop` (`scenery/houseShops.ts`, `tier_d_osm.py`): a shop window
each side of the door between pilasters, on a stall riser, under a sign band across the front.
Three kit models, and two more for the pitched seven-storey blocks (`d-osm-residential-large-hip`, `-mansard`), a city's perimeter blocks, which take shop windows each side of their entrance under a sign band below the first floor band; from afar they share the plain block's LOD1 (Prague 14 with those: GPU p50 2.328 → 2.322 ms, triangles unchanged). A repeated row's copies pick their own. Prague 14: GPU p50 2.328 → 2.325 ms,
triangles +0.2 %. Pacing, flag built in, low and high: p50 16.7 ms, p99 16.8–16.9 ms, longest
stall about 20 ms. **Ready** from `low`.

#### masonry-commercial on the eight-storey block (2026-12-28)

`masonry-commercial` covered only the four-storey commercial block; the eight-storey one
(`d-osm-commercial-large`) stood as the glass-banded tower everywhere, beside Prague's old town houses
too. Half now draw `-masonry`: an inter-war block with punched windows front, back and sides, a
tall glazed shop floor between piers under a string course, a cornice, a parapet and the plant on
the roof, walls in the region's colour. One kit model; the flag was already ready, so the share
applies at once. Prague 14: GPU p50 2.358 → 2.328 ms, triangles +0.1 %.

#### Tall windows on the pitched city blocks (2026-12-28)

The seven-storey block's windows were near square (1.4 × 1.6 m) whatever its roof, which on Prague's
mansard and hip blocks read as an office grid. The pitched forms, the perimeter blocks of Prague,
Vienna and Hamburg, now take tall windows (1.2 × 2.0 m) front, back and sides (`LARGE_WINDOW` in
`tier_d_osm.py`); the flat post-war slab keeps its squarer one, so the two eras read apart. Four
models (`-hip`, `-mansard` and their `-oriel`s). Prague 14: GPU p50 2.404 → 2.391 ms, triangles
unchanged.

#### house-porches (2026-12-28, graduated)

The small single home is the commonest building on suburban courses (Boston 61), and every one
of a roof form had the same bare front, a door between two windows. Two in five of the gable,
hip, gambrel and steep small homes (`d-osm-residential-small*`, `d-osm-house-small*`) now draw
`-porch` (`scenery/housePorches.ts`, `tier_d_osm.py`): a portico in front of the door, a deck and a
step, two posts and a beam, a small gable roof with its pediment to the street. Eight kit models.
A porched home is still a garden home (`isGardenHome`). The rows of those homes (`-x2` … `-x3-d2`, gable, hip, steep, gambrel) pick a porch the same way, and then each house of the front row has one before its door: forty row models. With the rows, Boston 61 shows 74 building models where it showed 59, the commonest at 3.8 % of the 1,053 buildings in view (the plain small home was 6.5 % before the porches); the rows cost GPU +0.1 %, triangles +0.5 %. Boston 61: GPU p50 2.324 → 2.328 ms,
triangles +0.5 %. Pacing, flag built in, low and high, quiet machine: p50 16.7 ms, p99 16.8–16.9
ms, longest stall about 21 ms. **Ready** from `low`.

#### commercial-lofts (2026-12-28, graduated)

The four-storey commercial block (`d-osm-commercial-medium`) was the glass-band office or, with
`masonry-commercial`, a punched-window masonry block; three glass-band ones side by side on Boston
61 read as one building printed thrice. Half of those still glass-band now draw `-loft`
(`scenery/commercialLofts.ts`, `tier_d_osm.py`): an old warehouse loft with piers proud of the
wall between five bays, a wide three-light window per bay and floor, a sill under each, a shopfront
band under a fascia and a stepped cornice, its wall in the region's colour. The block now splits
about a quarter glass band, half masonry, a quarter loft. Boston 61: GPU p50 2.019 → 1.934 ms
(the glass bands it replaces cost more), triangles +0.6 %. Pacing, flag built in, low and high,
quiet machine: p50 16.7 ms, p99 16.8–16.9 ms, longest stall about 21 ms. **Ready** from `low`.

#### shop-variants (2026-12-28, graduated)

`d-osm-commercial-small`, the small shop, is Boston 61's commonest building (some 70 in one view)
and had one look. A third now draw `-cornice`, a main-street front with a heavy cornice on
corbels, corner pilasters and window hoods and sills; a third `-awning`, a canvas awning over the
shopfront with a valance and a blade sign (`scenery/shopVariants.ts`, `tier_d_osm.py`). Both stay
under the base's parapet top, so the height fit is unchanged. A row's copies pick their own.
Boston 61: GPU p50 2.323 → 2.323 ms, triangles +0.1 %. Pacing, flag built in, low and high, quiet
machine: p50 16.7 ms, p99 16.9 ms, longest stall about 21 ms. **Ready** from `low`.

#### Central Europe's roof mix (2026-12-28)

`regional-roofs`' continental weights put the steep form first (`steep 4, gable 3, hip 2`), and
the three- and seven-storey blocks draw `steep` as a mansard, so Prague's homes were mansards
nearly one in two and seven of its eight commonest models were mansard ones. Now `gable 4, hip 3,
steep 3`. Prague 14: the mansard share of buildings in view 26.9 %, the commonest model 5.3 % (was
7.4 %), 45 models over 884 buildings; GPU p50 2.356 → 2.355 ms, triangles −0.2 %.

#### OSM church naves (2026-12-28)

`gable()` runs its ridge along y, across the churches' footprints, so `d-osm-church-small`,
`-medium` and `-large` had their naves roofed crosswise and read squat; the chapel's ridge belfry
stood in the air beside the ridge. `_nave_roof` now runs the ridge down the nave, clads the east
gable (and the chapel's west one, where no tower stands) in the wall's stone with a lancet, and the
large church's aisles take lean-to roofs against the nave. 3 kit models, bounds unchanged. **Not
seen in a render:** none of the test routes (Prague 14, Boston 61, rural 179 and 13) places these
models (Boston's two church-tagged buildings draw as the landmark church), so the change is
checked by the kit tests only.

#### Industrial sheds' gable ends (2026-12-28)

The three industrial sheds' gable ends (the front over the roller door included) are clad in the
wall's colour under a strip of roof verge too, with no window (`_gable_skin`). 3 kit models.
Prague 14 (22 sheds in reach): GPU p50 2.359 → 2.357 ms, triangles unchanged at this precision.

#### Medium houses' and gable blocks' gable ends (2026-12-28)

The same roof-coloured gable on the larger homes: `d-osm-house-medium`'s front gable and the
three-storey gable block's two end gables (`_residential_medium("gable")`, which its balcony,
dormer, oriel, cross-gable and two-storey variants follow). Each is now clad in the wall's colour
under the roof's 300 mm verge, with a trimmed attic window. 9 kit models. Prague 14: GPU p50
2.358 → 2.360 ms, triangles +0.3 %.

#### Small houses' gable ends (2026-12-28)

The gable, steep and gambrel small houses (about a quarter of Boston's buildings, with their rows)
showed a blank triangle over the front door and the back wall, and that triangle was the roof's own
end face: a house wore its roof down to the front eaves. Each gable now carries a thin skin of the
wall's cladding, inset 250 mm so the roof's verge still frames it, and a trimmed attic window low in
the triangle (`_gable_skin`, `_gable_attic` in `tier_d_osm.py`). A row (`-x2` .. `-x3-d2`, served
from `buildings/terraces/`) has both on its two end gables; the single home's sit in gables the row
roof turns away and are left out. 36 kit models. Boston 61, against the commit before both: GPU p50
2.321 → 2.322 ms, triangles +0.9 %.

#### trees-clear-buildings (2026-12-28, graduated)

Bank, park, woodland and floor trees were placed without looking at the map's buildings (a
10 m clearance in `foliagePlan` was never fed), so a tree could stand inside a block and grow
through its roof, more often since `footprint-fit` draws each block over its real outline.
`trees-clear-buildings` drops every tier-e plant (every region's species, woodland blocks, reeds)
whose trunk stands inside a building's fitted box or within 1 m of its wall, once the buildings
are placed (`scenery/treesClearBuildings.ts`). A crown may still reach over the eaves.

Boston 61: 46 plants dropped, GPU p50 2.353 → 2.318 ms, triangles −2.9 %. Prague 14: 9 dropped,
−0.7 %. (The two crowns seen over a Prague block from the street stand behind it: an elevated view
shows its roof clear.) Pacing, flag built in, low and high: p50 16.7 ms, p99 16.8–16.9 ms, longest
stall about 21 ms (run flagged noisy at 27 % CPU; the noise fell on the base side). **Ready** from
`basic`.

#### Baroque onion church tower (2026-12-27)

`d-ce-01-baroque-church-onion`, Prague's landmark church, showed 2 m of blank tower over the nave
ridge under an onion wider than the shaft. The tower now rises a belfry storey (27 m) with cornice
bands, corner pilasters, a clock and an arched louvred opening on each face, and a drum, onion,
lantern and spike sized to the shaft. 4,228 triangles (was 2,004), far rung 1,332. Prague 14: GPU
p50 3.476 → 3.478 ms, triangles +0.2 %.

#### block-oriels and house-dormers re-paced (2026-12-27)

Both had graduated on pacing runs taken under other load. A joint re-run (both built in, low and
high) was again flagged noisy (31 % CPU) but its side with the flags held a quiet-run profile:
p50 16.7 ms, p99 16.8–17.4 ms, longest stall about 21 ms; the noise fell on the base side.

Note on `storey-fit` reach: an untagged `residential` building takes 9 m (`builtFormPlan`'s
`DEFAULT_HEIGHT_M`), under the 11.4 m threshold, so it already draws two storeys; an untagged
`building=yes` takes 6 m and is a small house. Only tagged or `apartments`/`commercial` heights
keep the three-storey house.

#### house-balconies on the two-storey houses (2026-12-27)

The two-storey mansard houses (Boston's commonest of them) still took no variant. All three
two-storey forms now take `house-balconies` on their one upper floor at the three-storey share
(three kit models, `*-low-balconies`); those without may still take dormers. Boston 61's 191
two-storey homes now spread over eight models. GPU p50 3.324 → 3.332 ms, triangles +0.1 %.

#### house-dormers on the two-storey houses (2026-12-27)

`storey-fit`'s two-storey houses skipped every variant, so a Boston row of them repeated one house.
The hip and gable ones now take `house-dormers` at the same share (two kit models,
`*-low-dormers`): 38 of Boston 61's 191 two-storey homes. GPU p50 3.328 → 3.322 ms, triangles
+0.1 %.

#### storey-fit on row copies (2026-12-27)

A long low footprint repeats the three-storey house, each copy its own model, and those copies now
take the two-storey house too (a built terrace, one model for its row, keeps its own). On Boston 61
that is 191 two-storey homes where it was 19: GPU p50 2.368 → 2.351 ms, triangles −1.1 %.

#### storey-fit (2026-12-27, graduated)

`storey-fit` is **ready** from `low` (owner's standing go-ahead). The medium band runs from 7 to 18 m
and drew every home with the 13 m three-storey model, so a two-storey house of 8-10 m stood squashed
to 0.6: floors of 2 m, windows half their height. A single (not repeated) plain hip, gable or mansard
home lower than `STOREY_LOW_MAX_M` (11.4 m, the geometric mean of 10 and 13) now draws `<id>-low`,
the same house two storeys high, scaled from its own 10 m (`scenery/storeyFit.ts`, `_house_low_hip`
and `_residential_medium(..., wall=6800, zs=...)` in `tier_d_osm.py`). The variant chains (oriels,
cross-gables, balconies, dormers) do not reach it. Three kit models.

On Boston 61 it reaches 19 of about 400 three-storey homes: most homes are untagged (their height
is the band's) or stand in rows. GPU p50 2.384 → 2.367 ms, triangles −0.3 %. Frame pacing with the
flag built in, low and high, quiet machine: p50 16.7 ms, p99 16.8 ms, longest stall about 21 ms.

#### house-dormers graduated (2026-12-27)

`house-dormers` is **ready** from `low` (owner's standing go-ahead), after the dormers were widened
from 1.4 to 2 m with a larger cap and window: from the Prague bridge they now read as hip-capped
dormers, not boxes. Prague 14 bridge, flag off → on: GPU p50 3.213 → 3.224 ms, triangles +0.4 %.
Frame pacing with the flag built in, low and high, under other load (52 % CPU): p50 16.7 ms, longest
stall 45.9 ms against 56.7 ms in the same run without it.

#### house-dormers (2026-12-27, experimental)

`house-dormers` (**experimental**, from `low`): four in ten of the plain three-storey houses with a
hip or gable roof, still plain after oriels, cross-gables and balconies (`HOUSE_DORMER_SHARE`,
`scenery/houseDormers.ts`), draw `<id>-dormers`: two dormers on the street side of the roof over the
middle bays (`_house_dormers` in `tier_d_osm.py`). Prague 14, flag off → on: GPU p50 2.229 → 2.230
ms, triangles +0.4 %. Not graduated: no street-level view yet (the aimed shots caught a house's back
or were blocked), and from the bridge the 1.4 m dormers read as small boxes on the roof; they may
want to be wider before they turn on.

#### Hip house eaves (fix, 2026-12-27)

The plain three-storey house (`d-osm-residential-medium`, the commonest single model on Prague 14
and the plain house on Boston 61) wore a pyramid rising to a point from flush walls: a box with a
hat. It is now a hip with 400 mm eaves and a short ridge, 3.3 m high, as the seven-storey block's;
its balcony variant shares the body. Boston 61, before → after: GPU p50 1.649 → 1.647 ms, triangles
unchanged.

#### block-oriels (2026-12-27, graduated)

`block-oriels` is **ready** from `low` (owner's standing go-ahead). The seven-storey block with a
hip or mansard roof (about 150 on Prague 14: 102 mansard, 51 hip) had no variant of its front; the
flat block's balconies, setbacks and ribbons never reached it. Four in ten (`BLOCK_ORIEL_SHARE`, by
id hash, `scenery/blockOriels.ts`) now draw `<id>-oriel`: two three-sided bay windows over the second
bays out, from a corbel over the ground floor to 0.6 m under the eave (clear of the hip's overhang),
glazed on all three faces at each upper floor (`_block_oriels` in `tier_d_osm.py`). Two kit models.

Prague 14 bridge and phone shots, flag off → on: GPU p50 2.232 → 2.243 ms, triangles +1.0 %, 1.5
draws more. Frame pacing with the flag built in, low and high, three runs all taken while other work
loaded the machine (14–41 % CPU): p50 16.7 ms every time, longest stall at most 37.5 ms, p99 at or
below the run without the flag in five of six readings.

#### White house doors (fix, 2026-12-27)

The three-storey house's and seven-storey block's front doors, and two church doors, shared their
front plane with the light entrance surround (a 300 mm trim box and a 200 mm door box ending at the
same depth), so the trim won and the door drew as a flat white panel, flickering where the depth
test tied. The leaf now stands 40 mm proud (`tier_d_osm.py`); 18 kit models rebuilt. No cost.

#### house-balconies graduated (2026-12-27)

`house-balconies` is **ready** from `low` (owner's standing go-ahead). Frame pacing with the flag
built in held at low and high: p50 16.7 ms and p99 16.8–16.9 ms both sides, longest stall 21–22 ms.

#### house-balconies (2026-12-27)

`house-balconies` (**experimental**, from `low`): the three-storey block is still half the buildings
on the city courses (about 520 of Prague 14's 960), and its hip, gable and mansard forms without bay
windows or a cross-gable kept one flat four-bay front. A third of those (`HOUSE_BALCONY_SHARE`, by
id hash, `scenery/houseBalconies.ts`) now draw `<id>-balconies`: in front of each middle bay on the
two upper floors a slab on two brackets with a dark iron railing, a door behind it. Three kit models
(`_house_balconies` in `scripts/scenery_kit/tier_d_osm.py`). Prague 14 bridge and phone shots, flag
off → on: GPU p50 2.239 → 2.236 ms, triangles +0.3 %, 2.5 draws more.

#### curtain-wall graduated (2026-12-27)

`curtain-wall` is **ready** from `low` (owner's standing go-ahead). Frame pacing with the flag built
in held at low and high: p50 16.7 ms and p99 16.8–16.9 ms both sides, longest stall about 20 ms.

#### curtain-wall (2026-12-27)

`curtain-wall` (**experimental**, from `low`): glass towers drew as slabs of flat dark glass. Two
kinds of face, one grid (`scenery/curtainWall.ts`, WGSL twin):

- A glazing quad taller than 4.8 m (`window-detail` gave up over 60 by 30 m) is cut into cells of
  about 1.6 m by a 3.6 m storey (`curtainCell`), and each cell runs the pane path as a pane of its
  own (frame, room, curtains, reflection), with an opaque spandrel at each floor.
- A `glass-office` wall (atlas code 7), which is a wall, not glazing, takes the grid in the cladding
  slot (`curtainFacade`): mullions, a spandrel at each storey, each light dark glass, sky-lit, a
  blind or a lit room, keeping 30 % of the wall's own colour so an authored band still reads.

The near-field landmark tower `g01-skyscraper-tower` (five on Prague 14) had no material at all and
stood black; `kit-textured` now clads it as `glass-office` (grey glass without this flag, its grid
with it). GPU p50 flag off → on, Prague 14 bridge and phone shots: 2.218 → 2.239 ms.

#### Roof pieces left in the air (fix, 2026-12-27)

`roof-clutter`'s plants and `town-aprons`' slabs are their own instances, so the route's clearances
judged them on their own: `lake-clear` (centre plus a rim at the instance's footprint), the bridge
ramps and regatta lanes (by footprint) and `landmark-clear` (centre) could drop a building and keep
the small plant on its roof, which then hung in the air (seen in Prague, reports/gfx/sd-*). Each such
piece now carries `anchorAt`, its building's centre and reach (m), and every one of those tests
judges it by that, so a building and its pieces go together. Tests in `coursePlacement`,
`landmarkClear` and `osmBuildingPlacement`.

#### street-doors graduated (2026-12-27)

`street-doors` is **ready** from `low` (owner's standing go-ahead). A real-GPU frame-pacing run
passed every tier's 90 s row, with the yaw fix in; the full unit suite passed.

#### street-doors (2026-12-27)

`street-doors` (**experimental**, from `low`): `ground-shops` opens shops in about half the buildings
that may keep them; the rest showed a ground floor of the same windows as every storey, no way in.
Under the flag those buildings get a street door in each cell of 14–24 m along the wall (per
building, 85 % of cells): a stone step, a frame, a coloured leaf (oak, green, black, oxblood, slate
blue, pale grey) under a glazed fanlight, a small canopy with its shadow (`scenery/streetDoors.ts`,
WGSL twin). It shares `ground-shops`' slot, so the kit's own ground-floor window gives way where a door
falls on it, and runs `ground-shops`' own shop test so a shop building never gets one. GPU p50 flag
off → on: Prague 14 3.36 → 3.38, 3.20 → 3.22, 1.34 → 1.34 ms; Boston 61 3.34 → 3.36, 3.01 → 3.01,
1.38 → 1.38 ms. reports/gfx/sd-*, sdsh-*.

#### Turned buildings stood at their mirror angle (fix, 2026-12-27)

A `BuildingSpec`'s long axis runs along (cos yaw, sin yaw) in x/z (`osmBuildingToSpec`,
`longAxisYaw`, `fitFootprint`), but `buildingSpecToKitInstances` set `rotationY = yaw`, and the
instance matrix (`mat4FromRotationY`) turns the model's +X to (cos r, -sin r): every turned building
stood at the mirror of its angle, crossing its street instead of lining it. It had hidden on the
enrichment path (few turned buildings) and showed once `footprint-fit` turned the landscape path's
too. Now `rotationY = -yaw`; a test lays the model's long side on the footprint's for several
yaws. Prague's blocks now close into rows along their streets (reports/gfx/yaw-air, yaw-boston).

#### brick-tones graduated (2026-12-27)

`brick-tones` is **ready** from `basic` (owner's standing go-ahead). A real-GPU frame-pacing run
passed every tier's 90 s row.

#### brick-tones (2026-12-27)

`brick-tones` (**experimental**, from `basic`): `masonry-palette` recolours half the buildings; the
other half kept the kit's one saturated red, so Boston's riverside blocks still stood in a row of the
same red (reports/gfx/mp3-61). Under the flag those keep-red brick walls take one of five reds
by the same hash (deep, orange-red, purple-brown, weathered pink-red, dark), brightness kept as the
palette keeps it; renders the palette leaves alone stay as they are. GPU p50 flag off → on: Boston
61 3.22 → 3.22, 2.90 → 2.90, 1.33 → 1.33 ms; Hamburg 124 2.52 → 2.52, 2.14 → 2.14, 1.29 → 1.29 ms.
reports/gfx/bt-*, bt2-61.

#### footprint-fit graduated (2026-12-27)

`footprint-fit` is **ready** from `basic` (owner's standing go-ahead). A real-GPU frame-pacing run
passed every tier's 90 s row; the full unit suite passed with it on.

#### footprint-fit (2026-12-27)

`footprint-fit` (**experimental**, from `basic`), from the owner's question about a Prague block a
smaller house stood half inside. Two causes, both fixed under the flag (`scenery/footprintFit.ts`):

- The landscape path (`builtFormPlan.footprintToSpec`, the usual one) drew every map footprint as its
  **axis-aligned** box, unturned: on a tilted street grid a building came out up to twice its size,
  square to north, overlapping its neighbours. Now each outline gets its least-area box over its own
  edge directions (`fitFootprint`: exact for a rectangle, a wall's line for an L), long side as
  `halfWidth`, turned to `yaw`.
- The enrichment path (`sceneryRoute.osmBuildingToSpec`) turned the box but centred it on the
  axis-aligned box's centre, half sizes the farthest vertex either way, so it was mirrored out past
  the near side. Now it uses the same fitted box.

Then `trimOverlaps`, largest first: a smaller box cutting into a larger trims the larger back to it on
the side that keeps most (no less than 60 % of it); failing that the smaller goes where it stands half
inside; a shed (< 25 m²) goes wherever it overlaps. Streets now read as rows along their own grid
(reports/gfx/ff3-air, ff-boston). OSM kit instances: Prague 14 1542 → 1502, Boston 61 1331 → 1300.
GPU p50 flag off → on: Prague 14 3.29 → 3.29, 3.10 → 3.12, 1.37 → 1.37 ms; Hamburg 124 unchanged
(12 buildings); Boston 61 3.36 → 3.26, 2.95 → 2.94, 1.43 → 1.41 ms. reports/gfx/ffsh-*.

#### window-curtains graduated (2026-12-27)

`window-curtains` is **ready** from `low` (owner's standing go-ahead). A real-GPU frame-pacing run
(Radeon VII, Vulkan) passed every tier's 90 s row.

#### window-curtains (2026-12-27)

`window-curtains` (**experimental**, from `low`): a long block's panes all read the same pale blue
from across the water. At a distance a pane is mostly the sky it reflects, and `window-detail`'s
curtained rooms (30 %) reflected as strongly as bare glass. Under the flag each pane is dressed by
its hash (`scenery/windowCurtains.ts`, WGSL twin): bare 36 %, curtains to the sides 26 %
(16–32 % of the width each, six cloths), sheer nets 16 %, a blind 25–90 % down 14 %, curtains drawn
8 %. Cloth covers the room in proportion and keeps only 30 % of the reflection under full cover, so
the panes read apart even a few pixels across. Replaces `window-detail`'s curtains and
`glass-variety`'s blinds on that path. GPU p50 flag off → on: Prague 14 3.25 → 3.25, 3.22 → 3.22,
1.43 → 1.43 ms; Boston 61 3.11 → 3.11, 3.08 → 3.08, 1.47 → 1.47 ms. reports/gfx/wc-prague, wcsh-*.

#### Ground and frontages graduated (2026-12-27)

`town-aprons` (from `low`) and `bank-clusters` (from `basic`) are **ready**, on the owner's standing
go-ahead. A real-GPU frame-pacing run (Radeon VII, Vulkan) passed every tier's 90 s row.

#### bank-clusters (2026-12-27)

`bank-clusters` (**experimental**, from `basic`): with `bank-mix` the regional bank buildings were
spaced one per 250–1875 m of a bank (by profile), each alone in open lawn, which read as objects
set in a field rather than a hamlet or a street end. Under the flag a stretch places its buildings
in frontages of three, a third as often, so the rate holds: each placed building gets a neighbour
each side along the bank, the same way round and as far from the water, its footprint and a 3–9 m
lane apart (`clusterStep`), picked by `bank-mix`'s rules when that is on. Bank buildings on rural
179: 52 → 51; Hamburg 124: 14 → 10 (few to start with). GPU p50 flag off → on: rural 179 2.18 →
2.18, 2.79 → 2.81, 1.39 → 1.38 ms; Hamburg 124 2.80 → 2.85, 2.31 → 2.29, 1.43 → 1.43 ms.
On the inside of a bend a neighbour stands nearer the water than its frontage (the tangent is
straight); the shore filter still keeps it off the water. reports/gfx/bc-179, bcsh-*.

#### town-aprons (2026-12-27)

`town-aprons` (**experimental**, from `low`): shop rows and city blocks stood straight on the lawn,
grass up to the shopfront. A kit apron (`d-osm-apron`, 60 triangles: a concrete slab with a darker
gutter and kerb, its top 60 mm up and its body 0.5 m down) is stretched under each town building's
footprint plus 2 m (commercial, apartments, residential medium and large; not houses, works or
churches), one per footprint so a repeated row shares one, on the building's own footing
(`extraAnchorOf`). Touching neighbours' aprons sit 2–6 cm apart in height so they never share a
plane. GPU p50 flag off → on: Prague 14 3.20 → 3.24, 3.18 → 3.20, 1.42 → 1.43 ms; Boston 61
3.13 → 3.13, 3.05 → 3.05, 1.47 → 1.47 ms. reports/gfx/ap*-prague, apsh-*.

`flat-roofs` fix: a mansard's shallow top (normal y 0.98) took a deck; flat now means y > 0.995.

#### Roofs graduated (2026-12-27)

`roof-clutter` and `flat-roofs` are **ready** from `low`, on the owner's standing go-ahead to
graduate measured features. A real-GPU frame-pacing run (Radeon VII, Vulkan) passed every tier's
90 s row, 7.8 minutes in all.

#### flat-roofs (2026-12-27)

`flat-roofs` (**experimental**, from `low`): every flat block's deck was its authored grey. Under
the flag a kit building's flat top (normal y above 0.97; not glass, not a works' shed) is covered
by its seed (`flatRoofs.ts`): dark bitumen with a few rectangular strips of newer felt (36 %),
pale gravel ballast with coarse patches (28 %), a light membrane with seams every 1.05 m (22 %),
or a sedum roof gone rust-red in patches (14 %). Coarse value noise on world x/z lays the patches;
a fine grain and the seams fade out with distance. Applied after the regional multiplier, so the
colours land as they are. Boston 61 GPU p50 flag off → on: 3.12 → 3.12 (bow-crew-midday),
3.06 → 3.08 (chase-bank-golden), 1.46 → 1.46 ms (phone-chase-low). reports/gfx/fr*-boston, frsh.

#### roof-clutter (2026-12-27)

`roof-clutter` (**experimental**, from `low`): the flat blocks' roofs were bare decks behind a
parapet, the same on every block, and from a bridge or the far bank a city is roofs. Three small
kit pieces (`d-osm-roof-plant-a/b/c`, 156, 132 and 252 triangles): a plant room with louvres, vent
stacks, condensers and a duct; a stair head beside a water tank on legs; six condensers on a frame
with roof lights and an antenna mast. `roofClutter.ts` stands one on 85 % of the flat blocks with
a bare deck (residential large and its balcony variant, apartments and commercial large and
medium) that are at least 12 × 9 m, off centre and turned by the building's hash, at real size on
the deck (deck height × the block's `scaleY`). With `bank-footing` a piece takes its building's
footing, not its own spot's (`roofAnchorOf`). Boston 61 GPU p50 flag off → on: 3.13 → 3.14
(bow-crew-midday), 3.07/3.06 → 3.06/3.06 (chase-bank-golden, two runs each), 1.47 → 1.46 ms
(phone-chase-low); Prague 14 3.20 → 3.21, 3.18 → 3.18, 1.42 → 1.42 ms. reports/gfx/rc2-*, rcsh*.

#### Building fixes graduated (2026-12-27)

`shop-fit`, `surround-fit` and `row-variety` are **ready** from `low`, `bank-mix` from `basic`
(owner's decision). A real-GPU frame-pacing run (Radeon VII, Vulkan) passed basic to high; the
extra-high row first showed three frames over 50 ms while a kit build and a unit-test run shared
the machine, and passed on its own re-run.

#### bank-mix (2026-12-27)

`bank-mix` (**experimental**, from `basic`): where OSM has no buildings, `computePlacements` dresses a
town or farm stretch from the region's short list of authored models (`REGIONAL_MODELS`), each
building a uniform pick. A gb town stretch was a church one building in four: rural 179 stood 11
square-tower churches and 18 copies of one pub along its banks, Hamburg 124 six onion-domed churches.
Under the flag (`bankBuildingMix.ts`) a landmark (church, dome, castle, tower) stands at most once
per 6 km of a bank, no model follows itself on a bank, and a regional town building (not a
landmark, mill, lock or tent) wears a per-building wall tint as the OSM kit's houses do (#942).

| Route | Off | On |
|---|---|---|
| Rural 179 | pub 18, church 11, shop 11, terrace 10 | shop 19, terrace 13, pub 12, church 6 |
| Hamburg 124 | onion church 6, villa 4, panelák 2 | villa 6, panelák 4, onion church 2 |

Rural 179 GPU p50 flag off → on: 2.18 → 2.18 (bow-crew-midday), 2.79 → 2.80
(chase-bank-golden), 1.38 → 1.38 ms (phone-chase-low). reports/gfx/bm-*, bm2-*, bmsh.

#### surround-fit (2026-12-27)

`surround-fit` (**experimental**, from `low`): `window-surrounds` draws its stone inside the pane,
up to 40 % of it, with a 0.22 × 0.12 m keystone. On a house drawn squat, a 0.9 m pane under a
white lintel and keystone and over a white sill read as a face (Prague 14's shop row). Under the
flag the stone takes at most 22 % of a pane, the keystone is 0.14 × 0.07 m and only on panes
1.2 m wide or more, and the white stone is toned to 0.72, 0.71, 0.67 to sit with plaster.
Prague 14 GPU p50 3.18 → 3.18 (bow-crew-midday), 3.16 → 3.17 ms (chase-bank-golden).
reports/gfx/su-*, sush.

#### shop-fit (2026-12-27)

`shop-fit` (added to the plan, **experimental**, from `low`), after the owner pointed at Prague's
shop row as unrealistic. The shop storey was laid out in world metres (fascia ledge to 3.62 m),
but a three-storey house drawn at 0.7 of its authored height put that ledge across its first-floor
windows: half-covered windows with stone caps, like eyes. The lettering was a row of equal white
blocks, and the glass a flat grey void. Under the flag:

- the shop storey is laid out in the model's own height (scale clamped to 0.85–1.2, so a door
  stays a door), and u runs to the viewer's right on every face, so signs do not read mirrored;
- the fascia's lettering is block-alphabet strokes, 4–12 glyphs with word spaces, fading to its
  mean coverage far off (`shopLetters` / `gsLetters`);
- behind the glass each shop has a kind: shelves of goods with gaps and shelf shadows,
  a boutique's few tall items on rails, or a café's tables low down in a warm room. The interior
  is lit at 0.32 plus a little daylight, darker than the street, as in a daytime photograph.

Prague 14 flag off → on: GPU p50 3.18 → 3.20 (bow-crew-midday), 3.17 → 3.20 (chase-bank-golden),
1.42 → 1.41 ms (phone-chase-low). reports/gfx/sf4-*, sfsh.

#### row-variety (2026-12-27)

`row-variety` (**experimental**, from `low`): a long footprint drawn as a row of kit copies
(`osm-terraces`) gave every copy the same height, colours and variant. Under the flag each copy
past the first has its own id: its own height within ±8 %, its regional colours and its variant.
Boston 61's riverside row (chase-bank-golden) turns from one slab of equal copies into a ribbon
slab, balcony blocks and plain ones at their own heights. Flag off → on, GPU p50: Boston 61
3.15 → 3.11 (bow-crew-midday), 3.04 → 3.07 (chase-bank-golden); Prague 14 3.18 → 3.17,
3.17 → 3.15 ms. reports/gfx/rv-*.

#### glass-occlusion graduated (2026-12-27)

Owner's decision: `glass-occlusion` is **ready** from `medium`. A real-GPU frame-pacing run
(Radeon VII, Vulkan) passed every tier's 90 s row, 7.8 minutes in all.

#### glass-occlusion (2026-12-27)

`glass-occlusion` (added to the plan, **experimental**, from `medium`): a before/after sheet of the
building work (reports/gfx/before-after-buildings.png) showed the framed windows reading as white
grids on pale walls (Hamburg's villa). A pane's reflection took open sky for any ray above the
horizon, with a 0.3 floor, over a room lit at 0.32 of the daylight, so glass came out lighter than
the wall. Under the flag a ray near level sees the street, trees and facades opposite
(`GLASS_STREET`, 0.11, 0.12, 0.11), fading to sky by r.y 0.45, and the room takes 0.2 of the
daylight. Shopfronts (`shop-glass`) take the same street. Windows now read darker than their walls,
as in daytime photographs. Prague 14 flag off → on: GPU p50 3.17 → 3.19 (bow-crew-midday),
3.16 → 3.19 (chase-bank-golden), 1.42 → 1.43 ms (phone-chase-low). reports/gfx/go-*.

#### Building variants II graduated (2026-12-27)

Owner's decision: `block-ribbons` and `house-crossgables` are **ready** from `low`, `shop-glass`
from `medium`. A real-GPU frame-pacing run (Radeon VII, Vulkan) passed every tier's 90 s row,
7.8 minutes in all.

#### shop-glass (2026-12-27)

`shop-glass` (added to the plan, **experimental**, from `medium`): `ground-shops` painted shopfront
glass a flat near-black (0.05, 0.06, 0.07), so every shop storey read as a row of black voids under
the lit, reflecting windows above (reports/gfx/sg4, off). `shopGlassMask` / `gsGlass`
(`groundShops.ts`) give the glass coverage of a point, without the mullion, the frame band or a
door, and the shop's hash. Over it the shader lays the sky's reflection (Schlick, floor 0.12, cap
0.6) and a lit interior: warm or cool, brighter or dimmer per shop, a display zone low in the
window, racks as soft stripes, its own light (0.45) plus a little daylight, and the dusk glow.
Prague 14 flag off → on, two runs: GPU p50 3.22 → 3.25 and 3.26 → 3.25 (bow-crew-midday),
3.16 → 3.18 twice (chase-bank-golden), 1.43 → 1.43 and 1.43 → 1.42 ms (phone-chase-low).

#### The mid-rise office's glazing (2026-12-27)

An audit of the hand-authored tier-D models, window-blue pixels in each kit render's front view,
put `d-us-07-mid-rise-office` last at 1.8%; the next lowest building with windows had 6.6%. Its
storeys were dark `GLAZE_MOD` bands, which the shader reads as plain wall (no glass, no frames, no
rooms), and the LOD0 window pass glazed only the storey above them. The recipe now lays a pane in
every 3 m bay between the mullions on all ten storeys of all four faces, 260 flat panes in the
window sentinel blue, so `window-detail` frames and furnishes each one, and the light cladding
reads as spandrels. 352 → 712 triangles. A test holds the count. reports/gfx/of1-801548.

#### The panel slab's windows (2026-12-26)

Prague's panel slab (`d-ce-02-panelak-block`, 60 m long, eight floors) stood by the river as a tan
wall with one row of windows under its roof. The LOD0 window pass (`_bare_wall_windows`) assumes
3.25 m storeys, so on the slab's 3.1 m floor joints every window but the top row collided with a
joint or the balcony band and was dropped. The recipe now lays its own glazing: two windows in
every 6 m panel on every floor of both long faces, one in each 3 m end panel, 320 flat panes in
the window sentinel blue. A thin cladding skin keeps the gable ends blank, as on the real slabs.
378 → 988 triangles; GPU p50 on Prague 14 3.22 → 3.21 (bow-crew-midday), 3.16 → 3.16 ms
(chase-bank-golden). A test holds the count. reports/gfx/cg4074 (before), pk1 (after).

#### house-crossgables (2026-12-26)

`house-crossgables` (added to the plan, **experimental**, from `low`): the three-storey block,
Prague's commonest building, was one front of four bays under an even roof. A third of the gable-
and mansard-roofed ones without bay windows (`houseCrossgables.ts`, by id hash, after
`oriel-fronts`) draw `<id>-cross`. The middle bays rise through the eave into a street-facing gable
with two windows under a 300 mm verge, the Zwerchhaus of Hamburg and Prague, with a balcony across
them on the first floor. The mansard version leaves out the two lucarnes the gable replaces. 268
and 552 triangles against the plain 212 and 592. Prague 14 flag off → on: GPU p50 3.22 → 3.20
(bow-crew-midday), 3.16 → 3.17 (chase-bank-golden), 1.43 → 1.43 ms (phone-chase-low), scenery
triangles −1 to −2%, +1 to +5 draws. reports/gfx/cgm61, from a build where every eligible house
takes it.

#### block-ribbons (2026-12-26)

`block-ribbons` (added to the plan, **experimental**, from `low`): every flat seven-storey block
had the same punched window grid, so a street of them repeated even in different bricks. A third of
the plain flat ones left by `block-setbacks` and `block-balconies` (`blockRibbons.ts`, by id hash)
draw `<id>-ribbons`, a 1960s slab. Each floor of the long faces has a ribbon of glazing between
concrete spandrels, the ends are solid but for four windows a floor, and a plant room and a lift
overrun break the roofline. Flat panes: 564 triangles against the plain block's 1,308, with a far
rung of its own. The regional wall tint takes in the spandrels too, so in Boston they read as a
lighter brick. Boston 61 flag off → on: GPU p50 3.18 → 3.19 (bow-crew-midday), 3.05 → 3.05
(chase-bank-golden), 1.47 → 1.46 ms (phone-chase-low), +0–1 draw. Every Boston instance near the
river turns an end to the water, so reports/gfx/rib7 was shot from a build where every plain flat
block takes ribbons.

#### Building variants graduated (2026-12-26)

Owner's decision: `oriel-fronts`, `masonry-commercial`, `block-setbacks`, `block-balconies` and
`wall-bounce` are **ready** from `low`. Each measured within ±0.02 ms GPU when added (see their
sections), and together they raise Boston 61 from 18.0 to 25.5 effective building models and
Prague 14 from 8.6 to 13.3 (below). A real-GPU frame-pacing run (Radeon VII, Vulkan) passed every
tier's 90 s row, 7.8 minutes in all.

#### Repetition, measured (2026-12-26)

How repetitive the buildings are, from the route surveys' model counts (`scenery.models`, `d-*`
ids): the effective number of distinct models, exp(Shannon entropy), and the most common model's
share. "Variants" is the defaults plus oriel-fronts, masonry-commercial, block-setbacks,
block-balconies and wall-bounce. This counts geometry only: the palettes and wall shaders vary
colour and detail on top. reports/gfx/rep-61, rep-14, rep-124.

| Route | Buildings | Defaults | Variants |
|---|---|---|---|
| Boston 61 | 1,115 | 18.0 effective of 34, top 16% | 25.5 of 39, top 9% |
| Prague 14 | 938 | 8.6 of 23, top 26% | 13.3 of 28, top 14% |
| Hamburg 124 | 20 | 6.7 of 8, top 30% | unchanged (few blocks) |

With block-ribbons and house-crossgables also on by default (2026-12-27, reports/gfx/rep3-*):
Boston 61 28.7 effective of 42 models, top 9%; Prague 14 16.1 of 31, top 14%.

#### Shaded brick, and wall-bounce (2026-12-26)

A shaded brick wall read black. Unpicked with `-flag` shots on Boston 61: with `regional-buildings`
off the same wall is grey (56 sRGB), with it on near black (6). Two causes. The regional bricks
were darker than real masonry (luminance down to 0.065; real brick is 0.12 to 0.25), and below
about 0.15 the ACES toe flattens a shaded wall to nothing. The fixes:

- **Brick floor.** The seven darkest regional walls are lifted to luminance 0.13 to 0.18, same hue,
  and a test holds every regional wall at 0.12 or more. The masonry palette's clinker is lifted to
  match (0.19, 0.115, 0.095). Sunlit red walls go 49 → 89 in red, which matches photographs.
- **`wall-bounce`** (added to the plan, **experimental**, from `low`). The hemisphere ambient
  ignores what the sunlit street and the facades opposite throw back onto a wall in shade. A kit
  building's wall now takes `0.24 × sun height × (1 − direct sun)`, tinted by the sun. That is
  near zero at golden hour, where the ambient already carries the scene. The shaded balcony wall
  goes 8 → 18 sRGB, enough to show brick and balconies. GPU p50 on Boston: 3.30 → 3.31
  (bow-crew-midday), 3.10 → 3.10 (chase-bank-golden), 1.49 → 1.49 ms (phone-chase-low).
  reports/gfx/wb1, wb2.

#### block-balconies (2026-12-26)

`block-balconies` (added to the plan, **experimental**, from `low`): the flat seven-storey block was
one flat window grid up close. Four in ten of the plain flat ones (`blockBalconies.ts`, by id hash,
after `block-setbacks`, so never a set-back one) draw `<id>-balconies`: two stacks of balconies up
each long side, a 1.3 m slab and a solid front on every floor but the ground, a door behind each.
Flat panes: 904 triangles against the plain block's 1,308. No far rung (the far builder takes only
a box with a roof; the mesh draws at every distance, as other kit models without one do). Boston 61
with the other model variants on, flag off → on: GPU p50 3.19 → 3.18 (bow-crew-midday), 1.48 →
1.47 (phone-chase-low), 3.04 → 3.05 and 3.05 → 3.06 ms (chase-bank-golden, two runs; a first run's
+0.14 was noise), +0–1 draw. reports/gfx/bal1.

#### The building group graduated (2026-12-26)

By the standing decision of 2026-12-24 (proven flags turn on by default, in groups, each checked
with a pacing run), the building shader flags are **ready**: `masonry-palette`, `roof-palette`
(both per vertex, about 0 ms) and `relief-clears-buildings` (placement only) from **basic**;
`window-detail`, `wall-variety`, `window-surrounds`, `industrial-cladding`, `terrace-units`,
`eave-cornices`, `storey-bands` and `ground-shops` from **medium**. Together they measured +0.20–0.34
ms on typical desktop shots and up to +0.77 ms on building close-ups (Radeon VII), too much to hand
the low and basic tiers, as with `embankment-scrub`. Pacing: `webgpu-frame-pacing.spec.ts` on the
laptop GPU, all five tiers held their p95 budget over 90 s rows, no frame over 50 ms, no stall of
100 ms (run with `PW_LOCAL_CHROME=/usr/bin/chromium PW_EXTRA_CHROME_ARGS=--use-angle=vulkan` and a
config without the default's SwiftShader flags; with the default config the engine declines and the
spec passes on the decline in seconds, which proves nothing). 117 ready flags. The kit-model
variants (`oriel-fronts`, `masonry-commercial`, `block-setbacks`) stay experimental: kit swaps wait
on the model decision.

#### Tall blocks in masonry, a wider brick range (2026-12-26)

Boston's seven-storey blocks were one wine red, or clapboard: `regionalLookFor` let the
`residential` profile take any of the region's finishes, and New England's are mostly timber, so a
tall block could be drawn in siding, and every brick one took the region's single brick. A `tall`
block (the large size band) now takes the apartments' finishes (brick, render, concrete), and the
seven-storey block under a hip or mansard takes the region's roof colours like the homes (it had
none). `masonry-palette` gains a dark clinker and a cream brick (and white and salmon renders, the
two lists share an index), so recoloured bricks span a lightness range over 2× and neighbouring
blocks read apart. Constants only; no cost. reports/gfx/br1 (against sb1), br2 (against rl3).

#### block-setbacks (2026-12-26)

`block-setbacks` (added to the plan, **experimental**, from `low`): the flat seven-storey block
(every large block in North America, the south and Asia, and Europe's slabs) stood to one roofline,
so a skyline of them was one box repeated. A third of the flat ones (`blockSetbacks.ts`, by id
hash; never a pitched one) draw `<id>-setback`: six storeys, then the top storey stepped back 2 m
behind a terrace rail, with terrace doors. Flat panes: 384 triangles against the flat block's
1,308 (it has no LOD1), so the variant is cheaper. Boston 61, flag off → on: GPU p50 1.95 → 1.93,
1.75 → 1.75, 1.82 → 1.82 (surveys), 3.26 → 3.19 (bow-crew-midday), 1.52 → 1.51 ms
(phone-chase-low); scenery triangles −0–4 %, +0–3 draws. From the water the step is subtle; it
reads in the skyline from the bridges. reports/gfx/sb1.

#### masonry-commercial (2026-12-26)

`masonry-commercial` (added to the plan, **experimental**, from `low`): `d-osm-commercial-medium`
(about as common on Boston 61 as the large residential block) was one glass-banded box with steel
mullions everywhere, though an old city's commercial streets are mostly masonry. Half of them
(`masonryCommercial.ts`, by id hash) draw `<id>-masonry`: punched windows on three upper floors
front and back (the facade build adds the sides), a glazed ground floor between piers, a cornice,
a parapet with coping; walls in the kit's residential wall colour, so the region's brick or
render and `masonry-palette` reach them, and no colour is added to the biome. Flat panes: 160
triangles against the glass box's 228. Boston, flag off → on: GPU p50 1.96 → 1.95, 1.75 → 1.75,
1.82 → 1.83 (surveys), 3.28 → 3.26 (bow-crew-midday), 1.53 → 1.52 ms (phone-chase-low), +1 draw.
reports/gfx/mc3-80.

#### oriel-fronts (2026-12-26)

`oriel-fronts` (added to the plan, **experimental**, from `low`): the three-storey block is the
commonest kit building on the lab's city courses (its gable and mansard variants top the counts on
Boston 61 and Prague 14), and every one had the same flat four-bay front. Four in ten of the gabled
and mansard ones (`orielFronts.ts`, by id hash) now draw `<id>-oriel`: two three-sided bay windows
up the street front over the outer bays, plinth to eave, with a cap, glazed on all three faces at
each floor (`_oriels` in `scripts/scenery_kit/tier_d_osm.py`): Boston's bow fronts, the Erker of
Prague and Hamburg. 212 → 296 triangles (gable), 592 → 676 (mansard); kit, HQ, facade copies, far
rungs. Cost on six survey frames (Boston 61, Prague 14, flag off → on): GPU p50 within ±0.02 ms,
+0–3 draws. The street front faces the river only where the footprint or `building-variety` turns
it so, so it shows on about half the blocks a rower passes. The lab's `GFX_AIM` takes a negative
distance now, to stand on the far side of the focus model (its street front). reports/gfx/or5-90.

#### The seven-storey block's pitched roofs (2026-12-26)

`d-osm-residential-large` was a flat box behind a parapet everywhere, so Prague's and Hamburg's
perimeter blocks, which stand under hips and mansards, read as post-war slabs. It gets two
`regional-roofs` variants on the same walls: `-hip` (dormers, chimneys) and `-mansard`
(lucarnes); kit, HQ, facade copies, far rungs, and an authored LOD1 each
(`assets-src/scenery/lod1/`, 100 triangles; the simplifier declines them). `largeBlockForm`
(`regionalRoofs.ts`) pitches 60 % of them in oceanic, continental and boreal climates, keeps the
rest flat (the slabs), keeps every block flat in North America, the south and Asia, and above
32 m; an OSM `roof:shape` wins either way, and a row of the block takes the mansard (hips side by
side make a sawtooth). LOD0 1,308 → 1,576 / 1,948 triangles, but the flat block has no LOD1, so
in the distance a pitched one is cheaper: on Prague's survey scenery triangles fell 4–6 %, GPU p50
1.66 → 1.65, 1.74 → 1.71, 1.78 → 1.75 ms (+2–4 draws). Hamburg 124 has none near its course
(unchanged). Note: the facade copies are built without `join-scenery-primitives` (it hides the
pane boxes from `strip-facade-panes.mjs`), and that script, run on the whole folder, rewrites
committed files on this laptop: run it on a folder of the new files only. reports/gfx/rl3-*.

#### Windows on the hand-authored buildings (2026-12-26)

Hamburg's riverside villa was a windowless white box under its roof (reports/gfx/hh2): the
tier-D heroes (`d-ce-*`, `d-gb-*`, `d-it-*`, `d-us-*`) drew windows only in their HQ rung, and the
LOD0 the renderer draws everywhere else had none, so none of the window flags reached them.
`_lod0_fenestrate` (`scripts/scenery_kit/core.py`) now lays the same bays as the HQ pass on their
bare walls at LOD0, but only a flat pane in the window sentinel blue: the shader draws frames,
bars, sills and surrounds on it. A first try with box panes took the brick mill from 74 to 4,208
triangles; flat panes keep it at 768 and the villa at 676, all 19 under the 1,500 at which a model
needs an LOD1. The existing LOD1s stay as they were (windowless, for the distance). Rebuilt with
the CadQuery venv; `build:assets` also rewrote other tiers on this laptop (stale output, kept
out), and `palette.json` takes only its tier-D section. `src/__tests__/tierDWindows.test.ts`
holds it. reports/gfx/hh3-villa.

#### Mansard cornices and absolute colours (2026-12-26)

- A mansard's wall runs up behind its roof, so its eave (the wall's top) was hidden and its
  cornice with it. `markWallEaves` now takes a wall's eave at the lowest edge of a roof face near
  its plane, along it, in its upper third (a porch roof lower down does not count): the curb.
  Boston's blocks show a stone cornice there, and their dormers one under their own roofs.
- `roof-palette` told tile from slate on the final colour; a mansard's steep slope is painted in
  the wall's regional lane (red in a brick region), and the authored roof colours are a neutral
  dark brown, so Boston's slate mansards came out tile. It now asks the roof's own region colour
  (authored colour by paint.y).
- Cornice and band stone, shopfronts and industrial cladding were painted before the regional wall
  multiplier, which then reddened them in a brick region (Boston's stone came out dark red). They
  are now divided by that multiplier (`regionalWallMul`) where painted, so they land as painted.

#### Building flags together, twelve (2026-12-26)

With `eave-cornices`, `ground-shops`, `storey-bands`, `masonry-palette` and `roof-palette` added
(baseline: the tier defaults, an empty spec; `none` also turns off the ready flags and doubles the
apparent cost): +0.20-0.34 ms typical (6-9%), +0.07-0.12 ms phone, +0.50-0.79 ms on a close
wall-filled frame (reports/gfx/opt1, opt1t). A leave-one-out on the close-up (reports/gfx/loo)
gave each flag's share: window-detail 0.21, wall-variety 0.16, eave-cornices 0.10, ground-shops
0.10, storey-bands 0.09, masonry-palette 0.09, terrace-units 0.07 ms, the rest about 0. Two cuts
followed: the palettes read only per-vertex values, so they moved to the vertex shader and cost
nothing measurable; cornices and bands share one block (depth, pixel size, stone once). The
close-ups went from 4.10 to 3.97 ms and 3.23 to 3.15 ms, the frames unchanged.

#### Building flags together (2026-12-26)

`window-detail`, `wall-variety`, `industrial-cladding`, `terrace-units`, `window-surrounds` and
`relief-clears-buildings` all on against the tier defaults (Radeon VII, reports/gfx/tot1, tot1c):
+0.10-0.13 ms on the typical high shots (3-4 %), +0.04-0.07 ms on the phone shots, +0.25 ms
(+9 %) on a close-up filled with flats.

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
