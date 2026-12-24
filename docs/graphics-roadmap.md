# Graphics roadmap

_Long-term plan for a large step up in VirtualRow's scene quality, with an
Android phone as the main target. Started 2026-12-20 on the
`claude/graphics-overhaul` branch. Companion: [graphics-quality-lab.md](graphics-quality-lab.md),
the tooling that measures every step._

## Next phase (state on 2026-12-24)

The flag-by-flag work has reached diminishing returns: surveys of 22 courses
in all seasons find no new faults, the regional tables cover every climate,
and all 123 flags together hold frame pacing on every tier (pace31, 5/5,
real 90 s rows). What lifts the shipped look from here, in order:

1. **Graduate.** Turn the proven flags on by default from their `minTier`
   (the list in `reports/FEATURES.md`, plus `water-skirt` + `bank-lip` as a
   pair). This is the largest step a rower sees, and the owner's decision;
   do it in groups, a visual baseline (CI) and a pacing run per group.
2. **Ship the app.** The TWA: icon set, Digital Asset Links on the Pages
   site, a signing key held by the owner, Play listing. Needs the owner's
   accounts.
3. **Models.** Paused at the owner's request. When it resumes, start with
   the worst offenders the surveys found: the spiky-topped tree on
   Cuyahoga, the bare V-trunked tree (Cambridge).
4. **Water.** Spectrum and glint tuning sits with #1600-#1602 on `dev`;
   agree it with their owner before touching the water passes.
5. **Test tooling.** `claude/pacing-vulkan-angle` (local, off `dev`) makes
   the documented pacing command measure, not decline, on Linux.

Each later section is the record of how a flag was built and measured.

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
   with no regressions, the old path and the flag are deleted.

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
| `low-sun-lift` | A third of a stop more exposure for a low sun where there is no auto-exposure (added) | Phones look down at dark water in golden light; no GPU cost |
| `taa-sharpen` | A clamped sharpen after the TAA resolve (added) | TAA's blend of jittered frames softens a still frame; +0.03 ms |
| `water-glint` | The near sun glint as sparkles from tilted facets (added) | A phone looking down into the glint saw one soft blob; +0.02 ms |
| `sky-sun-world` | The low tiers' sun disc where the sun is (added) | A screen-space disc: same spot at any heading, stretched tall in portrait, at the horizon at midday; no cost |
| `tonemap-agx` | AgX tone map, exposure per condition | Fixes saturated, plasticky highlights; almost free |
| `scenery-pbr` | GGX specular from kit roughness/metalness | The kit already carries the values (#1132 hygiene) |
| `sky-ibl` | Ambient and specular from the sky dome (SH + prefiltered cube) | Ties scenery to the sky; biggest single "grounding" win |
| `aerial-perspective` | In-scatter and extinction by distance from the sky model | Depth for hills and far banks. Already in the engine outside the flag: `applyFog` (`AERIAL_FOG_WGSL`, #893) fogs toward the sky's own colour in each direction, takes the blue first with distance and adds a warm Mie glow toward a low sun |
| `taa` | Jittered temporal AA, replacing FXAA from medium up | Kills foliage shimmer; prerequisite for alpha-tested leaves |

Exit: realism improves on every shot; `medium` stays inside its budget.

Status (2026-12-20, Radeon VII, lab runs in `reports/gfx/`):

- [x] `camera-framing` (experimental): chase horizon at NDC 0.3 with a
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
- [x] `sky-ibl` (experimental): the kit scenery takes the conditions' sun
      colour, ambient tint and shadow strength, plus the hue of the sky a
      side face looks at. A cheap analytic stand-in for SH lighting from the sky.
      Colourfulness +4.6 %, GPU +3 % (~0.06 ms).
- [x] `scenery-pbr` (experimental): GGX sun highlight (roughness 0.7 kit,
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
| `terrain-heightmap` | DEM relief for banks and hills (Copernicus 30 m where licensed; Open-Meteo 90 m today). Mostly in the engine outside the flag: the bank follows the route's elevation profile (#745, `plan/bankRelief.ts`) and the horizon hills are kit landforms placed from the #762 elevation grid (#763, `scenery/horizonRelief.ts`). Left: a true heightfield mesh for the land between, which the GLB-first rule would need to allow as a geographic strip |
| `terrain-splat` | Splat-textured ground (grass, soil, mud, rock) with a wet band at the shoreline |

**Decision needed (team):** the art direction bans textures on tier-f hills.
Splatting needs textured ground: relax the rule for the terrain path.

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

`hull-contact` (**experimental**, from `low`) is that better test: the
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
  palette gate, which was written for flat colours.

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

`water-body` (**experimental**, from `low`): the water's body colour was a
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
Built as `taa-sharpen` (**experimental**, from `basic`, acts only with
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

`wake-natural` (**experimental**, from `low`): the lab's frozen frames never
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

`water-caustics` (**experimental**, from `low`): seen from above, the near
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

`water-capillary` (**experimental**, from `low`): the foreground water read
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

`embankment-hedges` (**experimental**, from `low`): a bridge approach's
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

`taa` (**experimental**, from `medium`): Halton (2, 3) sub-pixel jitter over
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

Built as `water-glint` (**experimental**, from `basic`; `water.wgsl`):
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
`low-clouds` (**experimental**, from `low`, never `basic`;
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

### Found by surveying more courses (2026-12-21)

The lab rode courses 61, 179, 237, 257 and 277 with the whole stack
(reports/gfx/rt*). Fixed: the backdrop ridges stood as an alpine range on
flat land (`kit-ridges`, above), and a lake route drew only its lakes, so
Portage Bay and the Montlake Cut on course 237 were grass (ad871d70; the
enrichment cache moves to v8 so imported routes re-detect).

Open, course 61 (Head of the Charles), side survey at 85 %
(reports/gfx/sv61*): a bright green slope rises behind the shore houses,
above the camera's eye level. Not a relief landform (it stays with relief
placement off), not the elevation grid or the route's elevation profile
(both flattened), not the land-cover or building layers alone; it goes
with the whole landscape bundle (`GFX_LANDSCAPE=0`). Mount Auburn
Cemetery's hill is right there, so it may be real ground dressed as lawn.
Resolved (2026-12-21, reports/gfx/bs*, gs61*): it is no slope. With every
scenery GLB skipped the green still reaches the frame top, and the route's
relief there is 0-5 m: the side survey camera looks down, its horizon is
above the frame, and what reads as a rising slope is the flat ground
beyond the bank running away from it. With the bundle that ground is empty
lawn; without it, the invented ring's skylines and haze cover the same
area. The chase view there shows trees and pylons. Left as a candidate:
the land behind the bank is sparsely dressed where land cover says
cemetery/residential, which only views that look down at it show.

The one bridge span was the lab's doing: it answered Overpass with the
water-only fixture, so the ride had no crossings (the lab now adds the
bundle's scenery elements). With them, a real bug showed (96c43002):
crossings were placed by route point index, not distance, and a bridge's
sidewalks counted as bridges of their own, so River Street stood as three
14.5 m cantilevers 50 m apart with 240 m embankments on both banks.
Course 61 now has its six real bridges: 23 spans to 7, 46 embankments to
14. The demo route is the Charles too, so its frames change: the visual
baselines (frozen at progress 0.31, now right at River Street Bridge)
need re-recording with the `visual-baseline` label. Already failing
before this, and unchanged by it: `webgpu-bridge-traverse.spec.ts`
expects the two hand-authored Charles arches (`c01-bridge-arch-masonry`)
and finds none placed (run on the laptop's GPU; its CI job is gated off). Fixed 2026-12-22: the
spec now rows until the camera is first under a deck, whichever bridge
that is, and holds a modelled-as-built span (the Weeks Footbridge's real
~3.5 m side arches) to 2.5 m of headroom instead of the kit's 4.5 m.

Two more duplicates (083b14a7, 5c268ead): a course out and back
(CharlesSkiff, 153) drew River Street and Western Avenue twice, 13-14 m
apart, because a bridge's deck and sidewalk ways landed on different legs;
crossings now also merge by bridge position. And the curated Weeks
Footbridge model had a generic kit span 0-1 m from it; a generic span
within 80 m of an authored one is dropped, ramps included. Course 153:
8 spans to 6, 18 embankments to 12; course 61: 6 spans, 12 embankments. The lab records relief, grounding, spans, ramps and crossings per
shot.

Not a graphics fix, recorded for the backlog: a course given only as gate
points is rowed along straight legs between them, and where a leg cuts a
corner of the shore the boat rows over land. Share of the detection samples
on land, from the OSM fixtures: 237 14 % (5 points, through Montlake), 277
25 % (16 points), 257 12 % (69 points); the traced courses (61, 153, 179)
0 %. Course 1's fixture is 30 %, but the app replaces its gates with
rownative's traced path. A fix would route each leg through the water mask
(a shortest path on the water between gates), at import, where the mask is
already built.

### The lab's demo had no landscape (found 2026-12-21)

Playwright builds swap in `offlineLandscapeService`, which honoured a
course's bundle but dropped the Charles demo's baked record. So every lab
demo shot before 1e4cd281, and every visual baseline and marketing shot,
drew the demo with no terrain grid, land cover or real built form, and the
invented backdrop ring (grey hills behind Boston) instead. Rowers always
had the record. Read the demo-shot numbers above with that in mind: the
flag A/B pages, pass timings and costs on demo shots compared the stack on
a scene that is not the one rowers see. The real landscape adds 0.05-0.10
ms GPU per demo shot (reports/gfx/pkdemo vs pkdemo2). Worth re-running
before any flag graduates: the six blind A/B pages, the leave-one-out cost
table and the graduation proposal's numbers. Done for the cost table
(loo2, below) and for four of the six A/B pages: water, sharpen, glint and
low sun are re-shot on the landscaped demo in reports/gfx/decide2 (seeds
31-34). Dusk (a temporary meter-off build) and clouds (lake-course shots,
which had their landscape) stay in reports/gfx/decide.

Under test the demo now downloads 4.13 MB of scenery at medium against
`webgpu-scenery-kit-budgets`' 4.0 MB; the forest draw-call test there
(10 against 8 at basic and medium) fails on dev too. Both are the budget
spec meeting the real demo; which budget moves is a decision for #870/#885.
The forest's numbers: 535 trees in 86 pools (species × 150 m chunk), 10
pools drawn at the hero frame for 40 trees in sight, about four trees a
draw (the budget's 7 was measured on 102 pools on 2026-11-24). Cheap as
cost goes (instanced draws); the fix that keeps the budget is one draw per
species across chunks (GPU-culled, indirect), not fewer trees.

### Parkland (2026-12-21, flag `parkland`, experimental)

Parks and cemeteries were missing from the landscape's land cover, so a
city course's riverside parks drew as built-up ground or nothing. The
land-cover query now asks for `leisure=park|garden`, `landuse=cemetery`
and `amenity=grave_yard`; published bundles and the demo, baked before
that, take them from the scenery answer they ship (course 61: 49 parks
and a cemetery; the demo: 52 and 1). They paint pasture ground and plant
kit trees at three times a wood's spacing. Off, `landscapeForParkland`
takes them out before layout, so the default scene is unchanged.
Demo: 533 to 907 trees, +0.01-0.06 ms GPU; course 61: 492 to 818,
+0.01 ms. The low tier is unchanged: its woodland budget (100) is full.
Re-baking the bundles makes the scenery fallback unnecessary.

### Bundles lost their buildings first (2026-12-21)

Surveying course 179 (Castle to Crane, the Clyde to Glasgow) showed no
building on the whole course: its bundle baked at 1,985 kB against 400 kB,
and the bake's budget knew one thing to drop, buildings, farthest first.
It dropped all 10,642 and was still five times over; tree nodes (28,683,
also measured as standing on the route) and land use stayed. The same rule
cost course 61 2,581 buildings, 153 2,113 and 237 601, while their far land
use stayed. Since 6f85ff23 the bake drops the farthest of buildings, land
use, natural and leisure alike, nodes by their own position, and never
bridges, water, paths, roads, railways or rowing clubs. It takes a re-bake
(`landscape-bundles.yml`) to reach the published bundles.

Course 179 needs one more step: its water answer alone is 366 kB, almost
all one `natural=bay` relation (the Firth of Clyde, 33,399 points). The
bake now simplifies water beyond 1 km of the course to 40 m before
packing (exact within 1 km, where water detection reads it): on 179's
published water 366 kB to 86 kB gzipped. With that and the new trimming a
re-bake should leave room for Glasgow's riverside buildings.

**Glasgow baked without its river.** Course 179 in the lab is a 55 m
canal between fields, with half its line (225 of 446 samples) on land: its
published bundle carries no traced waterway, only the straight chain from
gate to gate across the Clyde's bends. The cause is its name. "CCRC -"
marked every course of that club as sea (#756 FR3, from its Aberdeenshire
coast series), and a sea course gets no waterway walk; Castle to Crane is
the club's row up the Clyde. The rule now needs one of the club's coastal
places (Stonehaven, Catterline) in the name. A first guess, that the walk's
180 s budget ran out on Scotland's 582 s Geofabrik download, was wrong for
179: a local re-bake with the area loaded first still gave a gate chain.
The bake does now load a course's area before its walk (harmless, and it
may be what left 230 and 231 on the Seekonk untraced; unconfirmed, that
needs the 1.8 GB us-northeast extract). Of the other courses that baked
untraced after a first download, 116, 180 and 238 are lakes by name and 177
is sea, as they should be.

**Lake courses on grass.** The same name rule skipped the walk for every
lake and reservoir: "a lake has no centreline". Course 237 (Tiber Upstream -
Head of the Lake, Seattle) runs through the Montlake Cut, and its straight
legs put the boat on grass at 45 % (32 of 232 samples off the recorded
water). Lake courses are now walked too, and the walked line is taken only
when the straight legs cross land, so regatta lanes on open water stay
straight. On the recorded answers the walked lines are all on water (237:
269/269; Quinsigamond, course 1: 293/293 against 126/268 for its chain);
in the lab 237 is 277 of 277 samples on water. A baked line is judged by
the bundle's own water.

The local re-bake of 179 with today's packer also checks the bundle fixes:
1,985 kB down to 400 kB gzipped, and the landmark coverage up from 2 typed
and 2 generic to 15 and 11. 179 then needs a dispatched re-bake once this
lands; the nightly run only re-bakes courses whose file changed.

### The pale box behind the hull was the bundler (2026-12-21, fixed)

In the side shot (`side-bank-overcast`) a flat, light-grey rectangle sat
behind the scull, square-cornered, a few decimetres past bow and stern
(reports/gfx/hull1): the boat looked like a plank on a card, at every tier,
with no flags. A lab switch that leaves passes out of the frame
(`GFX_SKIP_PASSES`, behind `testSeamsEnabled()`) put it on the boat pass,
whose placeholder hull (a slab and an upright box) drew alongside the
authored scull although `scullPosing` sets `boatVisible` false once the
scull loads. The source was right and so were the unit tests; the bundle
was not. `createBoatPass` returns `boatVisible = { value: true }`,
`rideScene` takes the pass out of `await Promise.all([...])`, and Rollup
4.53.2 lost track of writes to an object once it had passed through an
`await`: it took the flag for a constant and deleted `if
(boatVisible.value)`, and with it the placeholder-ghost branch. Any code
added to `createBoatPass` that let the object escape hid the bug, which is
why instrumenting it made the box vanish.

Rollup 4.71.1, within Vite 7's range (a lockfile change only), keeps both
checks; an unminified build diff between the two shows no other renderer
change. `bundlerKeepsAwaitedMutation.test.ts` bundles the reduced pattern
with the installed Rollup, so a toolchain that folds it again turns CI red.
This was in production too: every ride drew the box. Side shot after:
reports/gfx/hullfix.

### The lab raced the course's map data (2026-12-21, fixed)

The Rollup A/B showed the same course-237 shot at 150 k triangles in one
run and 800 k in the next, with one bridge or three, on either Rollup.
Not streaming and not a late swap: the scene was fixed from its first
frame. Test mode does not rebuild the scene when a route's enrichment
lands after the ride started (#753 FR5; production does, with a
cross-fade), so every lab shot on a recorded course kept whichever scene
won the race against its enrichment. `RoutesStore.mapDataPending()` now
counts what the selected route still waits on (the line being traced, the
enrichment, a long course's chunk streams), published under test seams as
`__ROUTE_MAP_DATA_PENDING`, and the lab starts the ride once it has read 0
for two seconds. Two runs of the 237 chase survey now match triangle for
triangle, every shot with its three bridges (reports/gfx/chk-mda,
chk-mdb). **`GFX_ROUTE` comparisons from before this (svc*, sw277*, the
237 and 257 sweeps) may differ between variants by that race alone**; the
default shots ride the demo course from its bundle and were not affected.
The full course costs about 0.25 ms more GPU than the sparse one did on
this laptop (1.39 against 1.14 ms p50 at high, 640×360).

### Candidate: the water right under the camera (2026-12-21)

In the bow and cockpit views the nearest water, half the frame, reads as
smooth metre-long swells mirroring soft cloud blobs, with no fine ripples
(reports/gfx/near1; TAA off changes nothing). `water-capillary`'s ripples
show only inside its drifting cat's-paw patches and scale with the gust
chop, so a calm patch under the camera has none. Doubling their slope and
fading them over 6-30 m instead of 4-16 m (reports/gfx/cap5, not kept)
adds texture in the middle distance and leaves the closest water as it
was. Two ways on, both after the river-surface A/B (`water-flat-strip`)
settles how calm the water should be: a low floor of ripples outside the
paws within ~8 m of the camera; and a reflection that loses its mirror
sharpness where ripples are filtered out (the reflection is one sharp sky
lookup today; `sky-ibl`'s prefiltered sky could give it a gloss by the
filtered slope variance).


**`water-scatter` (experimental, from `low`).** On the phone's chase view
the bottom 40 % of the frame was one flat dark teal (reports/gfx/look1):
not a lack of ripples but of anything that shows them. Looking steeply
down, Fresnel is near F0, the body is the whole pixel, and the body did not
depend on the normal; the reflected ray points into the flat overhead sky.
Leave-one-out (reports/gfx/look2): `water-body` makes it dark, and without
it the same water is blotchy pale blue, still without ripples. The flag
shades the body by the slope along the view (faces tilted away lighter,
toward darker, ±35 % at most, fading out over 12-30 m). Cost +0.003 to
+0.009 ms GPU on the laptop (reports/gfx/scat1). A stronger setting (gain 6,
±50 %, reports/gfx/scat2) drew the three capillary trains as a regular
hatch, so it was not kept. Wants the phone A/B before it graduates.

### Why the phone's near water reads out of focus (2026-12-21)

With the whole stack on, the lower half of both phone shots is a soft
smear (reports/gfx/look3). Four causes, three of them ruled out:

- **Not a blur pass.** DOF runs at extra-high only; TAA on, off or with
  `taa-sharpen` gives the same water at full resolution (reports/gfx/up2).
- **The browser's stretch, partly.** At medium the phone's canvas is
  552×1145 drawn into 1082×2402 device pixels: the browser stretches it 2×
  bilinearly. **`upscale-sharp`** (new, experimental, from `low`) gives the
  canvas the screen's pixels (dpr capped at 3, 4.2 Mpx) and keeps the scene
  at the tier's budget; post-FX finishes into a present texture and a last
  pass draws it up with a Catmull-Rom bicubic held inside the four nearest
  texels, plus a light unsharp step. Riggers, oars and the hull edge are
  crisper (reports/gfx/up1); +0.21 ms GPU on the phone shots on the laptop,
  nothing on desktop at dpr 1. The governor's render scale now changes the
  scene size, never the canvas.
- **No detail at that scale.** Even the capillaries (26-45 cm) span ~50
  pixels a crest close in. **`water-fine-ripples`** (new, experimental, from
  `low`) adds three short-crested trains of 7.5-14.5 cm within 7 m of the
  camera, everywhere rather than only in the gust patches; +0.01 ms.
  A ripple floor outside the patches (0.35, 0.6) changed nothing visible
  (reports/gfx/floor-*).
- **Rebuilt as noise (later the same day).** At slope 0.05 the trains were
  too gentle to show; at 0.15 three or five of them crossing drew a woven
  lattice, crest-bent or not (reports/gfx/rip1-3). `water-fine-ripples` is now
  the closed-form gradient of three rotated octaves of value noise (16, 9 and
  5 cm cells, drifting downwind) at slope 0.12, fading out from 6 to 22 m
  (`plan/waterRipples.ts`, in the water pipeline the strip and the lake polygons share). It reads as a
  ruffled surface on the phone and breaks up the banding close in on the
  desktop shots too; the white cloud smears beside the stern are gone
  (rip4, rip5). +0.03 to +0.05 ms GPU over the catalogue.
 Drawn as colour, the slope field is sharp
  (reports/gfx/slope1). Looking steeply down, the reflected rays all hit the
  flat overhead sky, so ripples of slope 0.05 barely change the colour:
  `water-scatter` was a first answer. Next: let the near reflection pick up
  the sky's brighter low band or a soft cloud texture at real slope, so a
  ripple shows as light and dark.

### The bright bands on far water are not aliasing (2026-12-21, tried, dropped)

On the golden and overcast bank shots the middle-distance water is banded
in regular light and dark stripes. Tried and dropped:

- **A footprint fade per train** (`water-wave-lod`): each of the twelve
  trains faded by its own pixel footprint along its direction of travel, at
  the Nyquist limit (0.25-0.5 wavelengths a pixel) and much earlier
  (0.1-0.3). Mean pixel change 0.8/255; the bands stay (reports/gfx/lod1-2).
  They are 3-4 pixels apart, resolved, not aliased.
- **Short-crested main trains**: the capillaries' crest envelope on every
  train. No visible change (crest1).

Drawing the slope as colour (slope2) shows the bands are in the surface:
several trains foreshortened edge-on. Near the horizon the sky's brightness
changes steeply with elevation, so the reflection turns those small slope
differences into strong streaks. That is largely what real water does at a
grazing angle; what would soften it is a continuous spectrum (an FFT ocean)
rather than twelve trains, a larger piece of work kept for later.

### Open water on course 237, checked (2026-12-22, tiber1-4)

A chase survey of course 237 (Montlake Cut into Union Bay, Seattle) shows
water to the horizon from 55 % on, which first read as islands drawn as
lake. It is not: the camera at 75 % stands at -122.281, east of Foster
Island and at the mouth of Lake Washington, whose far shore is 4 km off;
the north shore's tree line is where Laurelhurst is, and the same frame
with every flag off (tiber4 `bare`) looks the same. The lake pipeline
keeps OSM's inner rings (islands) through clipping, slimming and the
tier cap. What a viewer could miss is dressing: the far shores are a thin
strip with few trees or houses on them.

Tried and shelved (st-237, st-1; `git stash` "shore-treeline
experiment"): `planShoreTreelines` laid f45 treeline strips along each
lake's shore where it faces the course across the water, 250 m to 2 km
off, 8 m up the land, skipping shores where the other side is water, a
mapped wood, or a clip edge of the route's box (exactly axis-aligned on the
bounds of all the lakes). On course 1 at 95 % they fill the gap in the far
shore, but as flat-topped blocks on the waterline; on course 237 they
barely show. GPU +0.1 to +0.34 ms a frame on both courses, much of it
where nothing new is seen. A far shore wants a lighter, softer form (a
silhouette band, or the far-card trees) before it is worth that.

**Revived (2026-12-22, st2-1, st2-237).** That cost was measured without
`treeline-far`; with it the strips past 400 m draw as their row of
crowns. Same points again, with the full set: +0 to 3k triangles, GPU
within noise on both courses and tiers (it was +0.1 to +0.34 ms). Course
1 at 95 % gets a line of crowns in the gap in its far shore, course 237
at 75 % a row on the north shore. The rows are regular, so a little
toy-like near, but read as a wooded far shore at 1-2 km. Committed as
`shore-treeline` (experimental, from low); wants `treeline-far` with it.
Tried after: a per-strip height (0.8-1.3x by a hash of its position, st3-1)
barely shows; the regular look is the even spacing of like crowns inside
each strip, not in the placement. Reverted. Seeded uneven bins in
`stripCrowns` (st4-1) did not visibly change that frame either; reverted
too. Those rows are the far rung (st5, painted blue), and the lab rebuilds
the app each run, so the uneven bins were drawn: at 1-2 km a crown is
about 4 pixels wide and the spacing change does not show. Left there.

### A green ceiling over a sunken canal (2026-12-21, fixed)

A chase-and-side survey of the Heerenveen canal (course 277, the narrow
route phase 0 asked for) showed half its frames with the sky solid green
(reports/gfx/nl1). Bisecting (nl3-nl6, `GFX_SKIP_PASSES=bank`) found the
bank pass's ground plane, the land beyond the strips. It is lifted to the
route's relief at the boat (about 2.7 m there) and drawn with no depth test
over the sky. With `boat-waterline` the boat floats 0.28 m lower and the
chase camera with it, to 2.63 m: under the land, which then covered the
sky from below. Not the flag's bug: any course whose land rises above the
chase camera did it. From below, the top of the land cannot be seen, so
`vs_ground` now moves the plane off screen unless the eye is 5 cm above it
(`groundPlaneVisible`); the bank strips' slopes still show, with sky above
them (nl8). The lab now records the camera (`camera` in each shot's JSON).

### What the proposed stack costs, by pass (2026-12-21)

The whole stack against all flags off over the catalogue, back to back on
the laptop (reports/gfx/cost1): +0.46 to +0.72 ms GPU a frame, +0.52 ms
(+52 %) on phone-chase-low and +0.66 ms on phone-chase-medium. By pass on
the phone shots (cost2): TAA's resolve over post-FX +0.11 to +0.2 ms net
(at medium it replaces the MSAA resolve), `upscale-sharp` 0.22 ms, the
water flags together +0.15 ms, the scenery flags +0.02 to +0.16 ms.

The upscale pass runs at the screen's full pixel count (1.9 Mpx at
medium), so its fetches matter most on a phone. It now takes the five-tap
Catmull-Rom (the four corner taps of nine carry at most about 2 % of the
weight; renormalised) and the bilinear blend from the four texels its
clamp already loads: nine fetches a pixel, down from fourteen. 0.22 to
0.17 ms (-21 to -26 %), at most 2/255 difference in any pixel (cost3).

TAA used to copy its resolved frame back into the scene target for post-FX
to read: a full-screen copy every frame. Post-FX now reads the history TAA
has just written (`setSceneSource`, bind groups cached per history), and
the copy is gone: 0.05 to 0.07 ms off `taa+postFx` on the phone shots
(0.33 to 0.28, 0.42 to 0.36), the image identical (copy3 against cost3,
no pixel differs). One capture of phone-chase-low (copy2) differed on
edges only; a repeat matched exactly, so that shot's TAA history is not
fully repeatable from run to run.

Against the first full-stack run (cost1), the stack with both savings is
0.03-0.04 ms cheaper a phone frame (wcost2), less than the passes' own
timings add up to: part of each is run-to-run spread. By flag on the
phone's medium shot (wcost1), the water's largest is `water-fine-ripples`,
+0.08 ms; returning early past its fade and at the first faded octave did
not move it (0.075), so that was not kept.

### Mountains over a Dutch polder (`flat-horizon`, 2026-12-21)

The Heerenveen canal (course 277) rows through land with a few metres of
relief, yet its horizon was a grey alpine range. Recording what the
horizon is made of in the lab (`horizon` in each shot's JSON: the distant
rows and the terrain's hills) found two sources. The 2 and 4 km rows draw
low kit hills where the relief is under the mountain threshold, 50 m
high at that distance; and the backdrop ring (#725 VP-07 FR4), invented
where there is no terrain grid, stands 30 m `f46` ridges every 120 m at
300 m and every 300 m at 650 m. That ring is the range.

`flat-horizon` (off): where the relief the route knows
(`realReliefMeters`, now on the engine route as `horizonReliefM`) is under
40 m, the rows' hills become `f45` tree lines, and the ring's invented
ridges keep their place at a quarter of their height, a low rise. A tree
line in each ring slot would be 11k triangles against 2k, so the ring is
lowered, not swapped. Without relief data nothing changes (no data is not
flat), nor where the elevation grid placed a ridge (`ringRidgesInvented`).
Course 277 (reports/gfx/flat3): the range gone, a flat horizon of rises
and tree lines; GPU +0.00 to +0.01 ms.
Courses 61 (Boston), 179 (Glasgow) and 237 (Seattle) have a terrain grid
and more relief than that: unchanged with the flag (flat61, flat179,
flat237).

### Scull fittings: built, measured, dropped (2026-12-21)

The cockpit shot's hull reads as a plain white spike, and the LOD0 scull
the player rows has none of the fittings the HQ rung carries (bow ball,
breakwater, fin, stretcher shoes): `scripts/build_crew.py` adds them only
`if HQ`, and the HQ scull GLB is never loaded for the player, because its
export merges away the hair, hat and hand nodes the appearance picker
switches. Tried: a `boat-fittings` flag with a V breakwater and a 4.4 cm
bow ball built into LOD0 as `Fitting_*` nodes (+554 triangles, CadQuery
2.8 in a scratch venv), hidden unless the flag is on. Measured
(reports/gfx/fit1, fit2): nothing to see. The cockpit camera looks toward
the bow, so the breakwater is behind it, and from the chase, stern and bow
cameras a 4 cm fitting is a pixel. Reverted. What the cockpit view would
need is a foredeck that is not one flat colour (a deck panel or a ridge
line on the `Hull` itself), a change to the hull's own look rather than
to its fittings.

### A colonnade where a wood should be (`kit-treeline`, 2026-12-21)

Behind the golden shot's bank trees stood a row of identical pale
columns: the distant treeline strip (`f45-treeline-strip`) was twenty fused
ellipsoids, every one 6 m wide, every 5 m, 14 to 20 m tall, which from the
water is a row of cypresses or a palisade, not a wood's edge. With
`SCENERY_TREELINE=1`, `build_scenery.py` builds it as one (`_f45_natural`
in `tier_f.py`): crowns 5 to 9 m across, as tall as they are wide, at
uneven spacing and set back and forth in the strip's 6 m depth, reaching
down to a half-buried understorey of scrub in the hedge green, inside the
kit's envelope (100 m long, no taller than 15 m). Not fused. Post-processed
with the kit's steps in a scratch copy, then joined and simplified to the
kit rung's own triangle count (35,000 / 38,600 HQ / 11,000 LOD1;
`sceneryFolder.test.ts` holds every rung at or under its kit rung). Served
from `public/assets/backdrop/treeline/` behind `kit-treeline` (off).
reports/gfx/tl1: the columns become a wood's edge; 0.5-0.7 % of pixels
change on the shots that show it, GPU unchanged.

### The skyline strip: tried a roofline, kept the towers (2026-12-21)

On Seattle's horizon (course 237) the distant town skyline
(`f47-skyline-strip`, sixteen slim boxes 12 to 35 m tall) reads as a
castle's battlements. Tried a `kit-skyline` build in the treeline's way:
thirteen buildings 7 to 20 m wide, mostly mid-rise, two rows, three stone
tones, inside the kit's envelope and triangle count. Measured (reports/gfx/
sk237, skcat): worse. Seattle's became a few big blocks round a gap, a gate
more than a town, and in Boston's cockpit shot the slim towers read
correctly as a distant downtown and the roofline did not. Reverted. The
towers are right for a city's skyline; what reads wrong in Seattle is a
skyline standing alone in open land, which is a placement question
(`silhouetteFamilyFor` picks the built family from the route's dominant
profile), not the model's.

### Lime domes round a New England lake (`relief-wooded`, 2026-12-21)

A survey of Lake Quinsigamond (course 1, Worcester) showed its hills as
smooth, bright green domes, like mown meadow mountains; the real ones are
wooded. The relief planner (#763) dresses a hill as woods only where the
land cover says woodland or built, and the land cover reaches only so far
from the water: every hill past it took the meadow form. `relief-wooded`
(off): where most of the mapped land around the route is woodland or built
(`woodedShare` over 0.5), an unmapped hill takes the wooded form; in open
country, or with no land cover at all, the meadow stays. A layout flag:
the row page passes it to `toEngineRouteCached`, whose cache keys on it.
reports/gfx/rw1: from the chase camera the far shore is a wooded hill line
instead of lime domes; close up, beside the boat, `f11`'s crowns read as
large topiary, no more natural than the meadow they replace (the model's
limit, not the choice's). GPU unchanged (the same kit models).

### Topiary hills (`kit-woodhill`, 2026-12-21)

With `relief-wooded`, Lake Quinsigamond's hills take the wooded hillside
(`f11-hillside-wooded`), and beside the boat that model read as a row of
giant topiary: nine crowns 18 to 30 m across on a low slab. With
`SCENERY_WOODHILL=1` it is a hill under a wood (`_f11_natural`): a
hill-shaped mass in the shade green closed over by 55 crowns 8 to 13 m
across that follow its slope, in three greens, inside the envelope the
relief planner scales by (89 x 53 x 17 m, `RELIEF_MODELS`). Built like the
treeline: the kit's post-processing in a scratch copy, each rung joined and
simplified to the kit rung's triangle count (6,126 / 1,916 LOD1 / 32,000
HQ). Served from `public/assets/backdrop/woodhill/` behind `kit-woodhill`
(off). reports/gfx/wh2: a wooded slope instead of bushes; some of the
mass still shows between the crowns. GPU +0.00 to +0.01 ms.
Over the nine catalogue shots (reports/gfx/whcat) it changes at most 0.8 %
of pixels, with no hill different by eye (TAA's run-to-run spread), and no
shot's GPU time moves: the flag changes only the hills it was made for.

### Foam across open water (`water-open-edges`, 2026-12-21)

A survey of course 257 (an out-and-back on a 600 m river) showed a white
foam line running across open water, and beside the boat a curved wedge of
mirrored bank. The two legs' strips overlap, and each strip gives its edge
a shore distance of 0: one leg's bank edge lay in the middle of the other
leg's water, and the shore foam, the mirrored bank lip and the near-bank
SSR fade all treated it as a bank. `water-open-edges` (off):
`openStripSides` probes 3 m past each strip edge and, where the probe lands
on the route's water (strip and turning basins), gives that side the
lake's 1,000 m shore distance, so no bank is drawn there. A worry that a
strip folded round a hairpin would lose its inner bank does not hold: it
folds only where the river is wider than the turn's radius, and then the
two legs' water does join there. A probe from a row whose measured width
steps out to the next row's stays outside that wider quad too (it sits on
the row's own cross-line); a test with an along-course gap to guard it
showed nothing to guard. reports/gfx/oe1: the line and the
wedge are gone, with and without `water-flat-strip` (which had added a
second line beside the boat). Catalogue (oecat) changes at most 0.21 % of
pixels, course 1 (lake water) none; GPU unchanged. The lab's course 175
does not import (start and finish in one place, no traced path); the lab
now says so at once.

### Pasture parcels, measured and dropped (2026-12-21)

The new canal shot shows the land beyond the Heerenveen canal's banks as
one even green. A `pasture-parcels` probe dressed meadow ground as long
parcels (70 x 260-520 m), each mown, regrown or grazed, with ditches along
their long sides (reports/gfx/pp1, pp2). From the boat the land past the
bank is a strip a few pixels tall at a grazing angle: the parcels did not
read, and the one visible change was a pale ditch line slanting across the
near bank, which looked like a fault. Reverted. What fills that horizon in
Friesland is upright: farmsteads under their trees, tree rows, church
towers; that is the kit's and the placement's job, not the ground's.
The lab cannot judge that horizon on course 277 yet: the deploy publishes
no landscape bundle for it and its OSM recording holds only piers, so its
land cover, built form and relief are all invented (`landscape` in the
shot JSON reads `unavailable`), and the Dutch farmland kit (`d-nl-02`,
`-03`, `-05`) is never placed.

### A bridge, not a slab (`kit-bridge-detail`, 2026-12-21)

In both bridge shots the concrete road bridge (`c02`) was the frame's
biggest object and its plainest: the LOD0 rung was 360 triangles, a bare
slab on two wall piers, with the rail a hairline (the recipe built rail
posts and never added them). With `SCENERY_BRIDGE=1` (`_c02_natural`) the
rung has an edge beam under a cornice that casts a shadow line, four
girders in the shade under the deck, rounded piers under a cap with a
waterline stain, and a parapet of upstand, posts every 2.5 m and two
rails. Same deck top and span; the girders hang 0.7 m lower (7.8 m clear).
LOD0 360 → 1,564 triangles, HQ 3,968 → 6,920; a course has a handful.
Served from `public/assets/backdrop/bridge/` behind `kit-bridge-detail`
(off). reports/gfx/brd1: it reads as a road bridge; GPU +0.01-0.02 ms.
The plate-girder rail bridge (`c04`, 72 triangles at every rung) and the
timber footbridge (`g05`, 360) are as bare. A `c04` build with flanges,
stiffeners, ballast and a walkway rail was made and taken back out: no
recorded course in the lab shows one (course 61's Grand Junction crossing,
77 m, is dressed with the cantilever), so it could not be judged.

### A launch, not a crate (`kit-launch-hull`, 2026-12-21)

The umpire and coach launch (`a08`, moored on the course and out beside a
structured workout) was a 5.2 x 1.8 x 0.9 m box with rounded corners that
stopped at the waterline: in `cockpit-crews-midday` a pale crate on the
water with the coach standing in it. With `SCENERY_LAUNCH=1`
(`_a08_natural`) it is a lofted hull: a transom carrying the outboard, a V
bottom, sides that flare to the gunwale, the sheer and forefoot rising to
a raked stem, a rubbing strake in the trim colour, and 0.28 m of hull below
the waterline so it sits in the water. The cockpit floor stays 0.45 m up,
where the coach stands (`LAUNCH_COCKPIT_M`), and the seats, windscreen,
engine, flag and HQ fittings where they were. Cheaper than the box (its
fillets were the cost): LOD0 2,741 → 641 triangles, LOD1 945 → 327, HQ
32,006 → 10,124. Served from `public/assets/backdrop/launch/` behind
`kit-launch-hull` (off). reports/gfx/lh2: reads as a motor launch; GPU
unchanged.

### Boats, not crates, at the moorings (`kit-moored-hulls`, 2026-12-23)

The moored dinghy (`f31`) and cabin cruiser (`f32`), on the surface list
of six biomes, were rounded boxes like the launch before
`kit-launch-hull`. With `SCENERY_MOORED=1` they are lofted hulls on the
launch's stations scaled to each boat: an open dinghy with floorboards,
thwart and a shipped oar; a cruiser with a tumbled-home cabin, window
band, canopy and cylinder fenders (an ellipsoid fender was 25k triangles
on HQ). Served from `public/assets/backdrop/moored/` behind
`kit-moored-hulls` (off). Dinghy LOD0 1,309 / LOD1 443, cruiser 434 (its
LOD1 the same file). moor0/moor1: GPU level, up to -2k triangles; no lab
shot brings a moored boat close, so the look is judged on silhouettes.
The launch hull's windscreen (and the kit launch's) lay flat, a plank
over the cockpit: an `XZ`-plane box; both stand up now.

### A fern and a hedge (`kit-bank-plants`, 2026-12-23)

The fern clump (`f26`) was eight straight slabs in an X, half sunk below
the ground; the hedgerow (`f35`) a smooth filleted box. With
`SCENERY_PLANTS=1` the fern is eleven arching fronds (one ruled loft
each, broad mid-frond, tapering) and the hedge a chamfered block with a
lumpy crown kept inside its 6 m tile. Served from
`public/assets/backdrop/plants/` behind `kit-bank-plants` (off). Fern 308
triangles (was 96), hedge 518; ~8 KB a file against the kit's 55 and 23
KB, because the build joins LOD0's primitives per material. The bramble (`f25`), a smooth
ellipsoid sunk 0.4 m with upright sticks, joined the flag the same day: a
tangle of faceted lumps with fourteen arching canes, 666 triangles, 13 KB.
The boulder cluster (`f21`), three filleted boxes that read as crates at
7,708 triangles, followed: five faceted stones (a ruled loft through four
jittered polygons each) set 60 mm into the ground, with a lid of moss on
the largest, 364 triangles, 9.8 KB, shipped as every rung since flat
facets gain nothing from a finer mesh. The demo course plants no
boulders and route 1's nearest stands 170 m off the line, so its look is
checked by silhouette only; GPU level there (1.40 ms).
The lily-pad raft (`f27`), fused discs 80 mm thick with 0.4 m ellipsoid
buds (6,936 triangles), became eighteen 15 mm leaves each with its V
slit and two flat-star flowers, ~1,000 triangles, 16 KB. Its nearest
instance on route 1 is 185 m out, so again judged from the build alone.
A course with boulders or lilies near the line would let the lab show
both; none of the recorded fixtures has one.

The lab can now frame a named model (`GFX_FOCUS=<id>`, 2026-12-23): it
parks the boat where the route passes closest to one of the model's
instances. On the demo route the moored cruiser is 56 m off the line and
shows the rebuild plainly from the side view (a sheered hull and low
cabin in place of two stacked boxes). The nearest bramble (48 m) and
dinghy (49 m) stay hidden behind the bank's planting there.

That last point is kit-wide: CadQuery writes a primitive per B-rep face
and `compress-scenery.mjs` joins a LOD0 only above 256 primitives
(`LOD0_JOIN_PRIMITIVES`), so most kit files are mostly accessor
overhead (the fern 55 KB for 96 triangles). The engine merges per node
at load (#1187), so joining every LOD0 changes nothing drawn and would
cut the kit's download, which the TWA budget wants. Done the same day
without rebuilding the raw GLBs: `join-scenery-primitives.mjs` (in
`build:assets`, before the manifest) dequantises each shipped file, joins
within each mesh, quantises and meshopt-encodes again, and re-externalises
the tier-E bark. LOD0 12.87 -> 7.67 MB, LOD1 3.22 -> 1.84, HQ 35.39 ->
34.08 (51.6 -> 43.7 MB). join0/join1: triangles identical on all eleven
shots, frames within quantisation, GPU level.
`sceneryJoinedPrimitives.test` keeps it.

### Terraces, not stretched houses (`osm-terraces`, 2026-12-21)

An OSM building is a kit model stretched to its footprint, width and depth
apart from height (`buildingKit.ts`). Measured on the Charles demo (707
kit buildings): stretch along the long side against height, median 1.9,
p75 3.3, p90 3.7, so a 0.9 m window drew as a 2-3 m slot and the door as
a garage; past 4 the stretch was clamped and the building drawn short of
its outline. Four kit buildings take 597 of the 707 (residential-small
365, house-small 103, apartments-small 69, apartments-medium 60). With
`SCENERY_TERRACE=1` the build adds `-x2` and `-x3` models of those four:
two and three side by side, no glass on the party walls, and for the two
gabled houses one roof with its ridge along the row (side by side, their
front-to-back gables made a sawtooth). `osmTerraces.ts` picks the count,
and a quarter turn where the footprint is long in depth, that stretches
the building least (never more than the model alone, a property test);
the footprint lookup, the manifest's rungs and the folder rule resolve a
row by its kit building. Served from `public/assets/buildings/terraces/`
behind `osm-terraces` (off; built with the facades, so it assumes
`kit-facades`). 248 / 344 triangles near for a pair / three houses (one:
152). reports/gfx/ot1: the long bank house in `side-bank-overcast` is a
terrace of three at its full outline, a window per room and a chimney per
house; GPU +0.01-0.05 ms.

Rows alone left the depth: with them on, 108 buildings were still over 2x
across the row and 156 both ways (big, low footprints tagged as houses).
The build now also makes `-x1-d2` .. `-x3-d2`: two rows back to back, a
double-pile block, each gabled row under its own ridge with a valley
between. Median stretch 1.92 → 1.23, buildings past 2x 337 → 155 (most of
the rest are the medium and large kit buildings, which have no rows yet).
reports/gfx/ot2: GPU +0.12-0.18 ms in the bank shots, the deep blocks
doubling their buildings' triangles.
Frame pacing with every flag on, `osm-terraces` included: all five tiers
held (1.6 min of measured rowing each).

The flat-roofed and shed kit buildings (`REPEATED_KIT_IDS`: residential-
large, commercial, apartments-large, industrial) need no built row: the
kit building repeated is the same geometry (sheds in a row make a
northlight sawtooth). Under the same flag a footprint takes up to 4 copies
along and 3 deep, each stretched by what is left, placed on the model's own
axes as the engine turns them. Twelve copies of a slab for one footprint
cost 0.45 ms in `cockpit-crews-midday` (reports/gfx/ot3): the large band is
capped at 2 x 2. Copies overlap by 4 % (`REPEAT_OVERLAP`): spaced by the
footprint's extent, which counts the parapet's overhang, their walls left a
crack of sky (ot4). The chooser breaks a tie in the worse axis by the
other. reports/gfx/ot5: the riverside slab in `chase-bank-golden` is one
long block with window-sized windows. Cost with it (ot4): GPU +0.17-0.29
ms in the bank and cockpit shots, +0.04 ms on the phone.
Frame pacing with every flag on and the repeated buildings: all five
tiers held (1.6 min of measured rowing each).
The hipped three-storey block (`residential-medium`, 32 buildings on the
Charles demo at a median 4.3x) and the gabled `house-medium` repeat too: a
row of hipped houses where one giant hipped roof was stretched over a long
low footprint (reports/gfx/ot7, `cockpit-crews-midday` lower left). GPU
unchanged against ot4 within noise.
Frame pacing with them: all five tiers held.

Where its cost goes (ot7/ot8): all in `sceneryMesh`, +210-270 k triangles
in the bank and cockpit shots; HQ rungs play no part (terraces without
them: the same count). Over the Charles demo the kit buildings' LOD0
triangles go 228 k → 690 k, spread over every kit building
(apartments-large +83 k, apartments-medium +75 k, residential-medium +70 k,
residential-small +69 k, residential-large +63 k, commercial-small +49 k):
every copy is a whole house with its windows. Hence the proposal from
`high`.
A far rung would cut it: the six terraces over the LOD builder's 1,500
triangles (the apartment rows) have none. `build-scenery-lod.mjs` pointed
at `buildings/terraces/` declines all six: each window is its own box,
which the simplifier cannot reduce to 35 % with the outline held. Their
LOD1 has to be authored (`build_scenery.py --lod lod1` with a recipe
that draws the windows as bands), a next step for this flag.

Tried and shelved (2026-12-22, bb1; `git stash` "building-bands
experiment"): `banded()` in `tier_d_osm.py` built an LOD1 for all twenty
rows with each floor's windows on a wall merged into one band of glass,
its height scaled by the windows' fill so the facade keeps its average
colour: 45-78 % fewer triangles (apartments-medium-x3-d2 4,272 -> 1,200).
A single kit building gains too little for the 35 % LOD1 gate (552 -> 216),
so only the rows had one, behind a `building-bands` flag. GPU:
chase-bridge-midday 4.07 -> 3.92 ms, side-bank -0.035, the phone shots
0.001-0.03. But past 120 m on the phone a terrace's windows still read as
separate dots, and the bands turn them into ribbon windows, another
building. Not worth it for what the phone gains.

### Green walls beside the bridge, checked (2026-12-21)

On `phone-chase-low` both approaches to the road bridge read as flat green
walls. Tried: dressing the embankment wedge's bridge-end face (`c26`, the
model's -x, the only vertical face) in the abutment's stone under
`ramp-turf`. No change in the frames (reports/gfx/rw1): that face stands
behind the abutment. What reads as a wall is the 1:1.5 batter seen
head-on from the water, which is how a grass embankment looks from there.
Reverted.

### `shore-foam-soft` (2026-12-21)

On the canal a dashed pale line ran along the far bank. It is the shore
foam (#894 FR2, #1190 FR5): its width and speckle come from a hash of
20 cm cells, and past ~30 m the band (0.2-0.6 m) is under a pixel, so the
cells alias into dashes. With the flag the cell value is smooth noise on a
1.2 m scale, and the foam fades as the pixel footprint grows from 0.3 to
0.8 of the band. Lab sf1: the dashes are gone, the changes sit on the
shorelines, GPU within +0.01 ms. Pacing for the stack before it (pace13,
with the crown AO, the hash fixes and `water-crest-ripples`): all five
tiers pass.

### Crown AO on the leaf-card trees (2026-12-21)

(Correction, 2026-12-22: the decode dropped every `_AO`, so this AO never
reached the screen until `baked-ao`; see that entry below.)

The kit's CAD trees carry a ray-baked `_AO` (#1040); the `foliage-cards`
trees, built outside the kit, had none, so with that flag a near crown read
as one flat green. `build-tree-cards.mjs` now writes `_AO` per card from the
crown envelope it grew the tree in (`crownAo`): open on the skin, 0.45 a
quarter of the way in, and 0.65 of the top's light at the crown's foot. A
multi-stem clump shades as one crown. All 37 trees rebuilt (+0.2 MB). Lab
ca1-ca3: near crowns lighter on top and darker beneath (bow, side, bridge
shots), frames without a near card tree unchanged to the pixel, GPU within
noise. At a foot of 0.75 it barely showed; at 0.55 a poplar's foot went
near black, which #1185 had fought.

The `treeline-cards` strip takes the same AO, each card from the crown or
mound it sits on (`crownAo`): every crown lighter on top and darker at its
foot, so the strip reads as crowns rather than one green wall (ta1, side
shot by the strip). Same geometry, rungs +5 %, GPU within noise.

### Sine hashes at course coordinates (2026-12-21, fixed)

The crested ripples showed faint straight streaks and sawtooth crest edges
(cr1). Cause: the hash `fract(sin(dot(c, k)) × 43758.5)` at cells near
7,000 (16 cm ripple cells, a course 1 km from the origin) takes the sine of
a few million, and a GPU's f32 sine there turns correlated along lines.
Wrapping the cell to [0, 289) before the sine removed them (hs1, hs2): the
round ripples come out a little more even too, GPU within noise. The glint
and glitter hash (6 cm cells, indices near 20,000) had the same flaw and
is wrapped the same way; the gust noise, with metre cells and small
arguments, keeps the unwrapped hash under its own name, so the gusts do
not move (gh2 against dn1: 0-7 % of pixels, all ripple and glint detail).
Not behind a flag: a bug fix, but glitter draws from medium up, so the
visual baselines move with it; re-record them (`visual-baseline`) when the
GPU jobs come back. Other sine hashes checked: bank and clouds use a
sine-free hash; kit grass (`kitGrassHash`, cells from 1.8 m) sees indices
near 1,000, borderline, left as is.

### `water-crest-ripples` (2026-12-21)

The follow-up to the probe below. Each fine-ripple octave is ridged,
0.5 − |n − 0.5|, so its slope is the noise slope turned by
−sign(n − 0.5): creased along every n = 0.5 line, sharp crests between
broad troughs. One extra noise value per octave; the CPU twin
(`rippleSlope(…, crest)`, `rippleHeight`) is pinned against finite
differences of the height.

Lab cr1 (full stack, with and without): a few metres out on the phone and
on the canal the glints come finer and crisper; under the camera a sharp
relief replaces the blobs, if a little embossed up close, with a few faint
straight creases. GPU +0.006 to +0.014 ms. Stretched along the wind as a
probe (cr2, 1.6 : 0.6 before the octave turn) they read as diagonal
scratches: not kept. On the A/B list (`decide/ripples/ab-28`): a mixed gain
right under the camera, so the call is a look one. Pacing (pace12, full
stack with it and `depth-near`): all five tiers pass.
In motion (mo2, `GFX_MOTION=1`, after the hash fix): no shimmer; from the
cockpit the crested water reads as chop and the wake's arms astern stand
out more clearly; the phone frames look alike either way.

### Soft near water on the phone, probed (2026-12-21)

On `phone-chase-medium` the water under the boat reads as soft, dark
blobs. Taking flags out one at a time (nw1): TAA is not the cause (the frame
is frozen); without `water-scatter` the near water is a flat dark teal; so
the blobs are scatter shading the body by the slope along the view, and
that slope is mostly the metre-scale wave table. Tried, all as temporary
shader constants: a steeper response (`SCATTER_GAIN` 4 to 12, nw2) cuts the
same blobs into hard-edged camouflage; the capillary and fine-ripple
slope weighted on its own (gain 14, nw3; gain 7, nw4) lifts the water a
few metres out (livelier glints beside the hull) but leaves camouflage or
blobs under the camera. Not kept. The fix is the ripples' shape, not their
weight: value-noise slopes are round, and real ripples seen from above are
sharp-crested (narrow bright facets between broad troughs). A crest-shaped
ripple octave is the next thing to try there.

### `depth-near` (2026-12-21)

The cheap half of reversed-Z. Standard-Z depth resolves about
near × d² / 2²³ m at distance d, so precision scales with the near plane.
With `depth-near` every view but the cockpit draws with a 0.5 m near plane
instead of 0.1 m: five times finer at every distance (1 cm at 300 m, 4 cm
at 600 m). The chase, side, bow, stern and high cameras stand metres from
anything; the cockpit eye sits in the rower's head with the hands 0.3 m
off, so it keeps 0.1 m (`cameraNearFor`, keyed on the view the camera rig
shows). SSAO, its bilateral blur and DOF compare raw depth tuned at 0.1 m;
1 − depth runs as near / distance, so post-FX rewrites their uniforms for
each frame's near plane, read back from the projection, when it changes
(`depthTunedUniforms`). TAA's disocclusion test is a ratio of 1 − depth and
needs nothing.

Lab dn1 (full stack, with and without): the far bridge's railing, merged
into its deck at 0.1 m, stands out again in the bridge and bow shots;
0.1-0.6 % of pixels change, all on far silhouettes (tree edges, far boats);
GPU within ±0.04 ms on every shot. The runs repeat to the pixel without
the flag (dn2). The cockpit's blank far walls stay blank: that view keeps
0.1 m, and only reversed-Z would reach them. The cockpit frame still
changes by 0.4 % of pixels; its near plane reads 0.1 m at the capture, and
with the flag on but the near plane held (dn3) it does not change, so some
state the near plane touches earlier in the load carries into the frozen
frame. Not found yet; the changed pixels are far silhouettes, not visible
side by side. Pacing (pace11, full stack with it): all five tiers pass.

### `low-wake`, tried and not kept (2026-12-21)

The low tier's caps leave out the wake rings (`drawWaterWake`), so the
flag `low-wake` turned them on there, as `low-clouds` does the cloud deck.
In motion (lw1, `GFX_MOTION=1`) the low phone already trails a foam wake
behind the boat without it (`wake-natural`), and with it the frame looks
the same; GPU +0.012 ms (lw2, two runs each). Not kept: nothing to see.
The low tier's other gaps against medium are shadows of every kind, SSR,
the sky model, water glitter and MSAA, each measured before or a tier
choice.

### Blank walls on far blocks: depth precision, not the kit (2026-12-21)

In the cockpit shot the tan blocks across the basin show a wall without a
window (bd1). They are `d-osm-residential-large` and `-medium`, 570-700 m
off. The kit's own panes stand 50 mm off their walls in 80 mm slabs; the
facade build's added panes stand 200 mm off. Tried: every thin pane of the
facade build rebuilt 200 mm proud like the added ones (LOD0 only; HQ frames
them at recipe size). Lab pp1/pp2: no visible change on those blocks,
+0.03 to +0.18 ms (the deep panes no longer merge with the wall:
residential-large 1,476 to 2,316 triangles, apartments-large 2,178 to
4,428). Reverted. Standard-Z depth32float with the 0.1 m near plane
resolves about 5 cm at 300 m and 20 cm at 600 m, so no pane depth a
building can carry survives there.

The fix is reversed-Z (near at 1, far at 0 in a float buffer: nearly even
precision with distance), which `mat4Perspective`'s comment leaves for
later. It touches every pipeline's `depthCompare` (24 in 18 files), the 3
depth clears, the sky and clouds' fixed depth (0.9999), the MSAA depth
resolve, SSAO and its blur, DOF, water SSR, TAA's depth reads and the
frustum planes the GPU cull takes from view-projection; it would remove
distance z-fighting everywhere, not only these windows. A phase-4 item
behind a flag, measured per pass; at 2 px a window, not worth its risk
for these blocks alone.

### Lobed treeline crowns, tried and not kept (2026-12-21)

Near the start of the demo route the `kit-treeline` strip stands 50-70 m
from the side camera, close enough that each crown, one smooth ellipsoid
in one green, reads as topiary (leave-one-out bl1: the blobs are
`kit-treeline`; without it the strip is the kit's colonnade). Tried:
each crown as a body (two stacked for tall crowns) with two to four
lobes, in five tones from the palette, reaching into the understorey,
each rung simplified to the kit's triangle count (tlo1-tlo3). GPU and
triangles unchanged, 2.6 % of the side shot's pixels differ, but both
versions close the sky between crowns and read as a lumpy wall: one
look for another, not better. Reverted. A strip at that range wants
leaf cards (as `foliage-cards` gives the trees in front), not more
ellipsoids; the next try for it.

### `treeline-cards` (2026-12-21)

That next try. `scripts/build-treeline-cards.mjs` lays the strip out as
the kit recipe does (crowns of mixed size at uneven spacing over
half-buried mounds, one seed) and draws each shape as a low-poly core in
the kit's shade green (`leaf:core`) wrapped in alpha-tested broadleaf
cards from the shared atlas, in three kit greens, the cards sharing each
rung's budget by surface area. Every rung is within the kit rung's
triangle count (31,840 / 9,876 / 34,932 against 35,102 / 11,041 /
38,612), served from `backdrop/treeline-cards/`; the flag wins over
`kit-treeline`. The engine change: a rung keeps its UVs when it carries
the atlas (`rungKeepsUvs`), not only on tier-E, or the LOD1 and HQ cards
draw as squares.

Lab tc1 (full stack, with and without): the side shot at 1 % of the demo
route reads as a wood's edge of leaves against the sky instead of a row
of topiary (3.1 % of its pixels). GPU +0.06 to +0.09 ms where the strip
is in view (chase-bank-golden, chase-canal, phone-chase-medium), -0.16 ms
in the side shot; the shots that draw it show 60-80 k more triangles
than the strip's own, the cards' depth pass. phone-chase-low unchanged.
Frame pacing with the full stack plus `treeline-cards` (pace10): all five
tiers held.

### The start on a phone (`phone-start-medium`, 2026-12-21)

A catalogue shot for what every session opens on: the Charles demo at
0.4 % of the way, phone viewport, medium tier, which loads no HQ rungs
(`drawSceneryHq` is high and up). Looking for the kit boathouses, whose
LOD0 is 88-276 triangles (b03 / b02 / b01; HQ 1,480-6,344), the rung every
phone draws. The frame (reports/gfx/bh2) shows no boathouse: the long
brown block on the left is an OSM house stretched along its footprint
(`osm-terraces` was off in that stack), the green wedge on the right a
bridge ramp. Tried next (`landmark-detail`, not kept): serve the
three boathouses with their HQ build as LOD0 at every tier (a few
thousand triangles a course). Nine temporary shots at 0.2-2.5 % of the
demo route (side, stern, high; reports/gfx/ld3) and the phone start
differ from the stack without it by TAA noise only, though
the flag took effect (+396 KB resident; the side shots drew +6,216
triangles, b02's HQ less its LOD0, all of it hidden behind the bank): from the water no
catalogue camera sees the boathouse at 2 % left (`ROUTE_EXTRAS`) or the
OSM club's b02 at (-90, -55). A flag no frame shows is not kept; the
next step for the boathouses is placing them where the rower sees them,
then a camera on them.

Why they are out of sight (checked after): the demo route's
hand-authored extras (`ROUTE_EXTRAS['1']`: b01 at 2 % left, b03 at 93 %
left, a09, the pontoons) are never drawn. `composePlacementsForRoute`
returns the tier-r list alone when the course has one
(`placementsForRoute.ts:160`), and the Charles course has one; its only
boathouse is b02 at (-90, -55), 84 m off the line and outside the chase
and stern frames near the start. Meanwhile `toEngineRoute` clears trees
around the hand-authored list (`sceneryRoute.ts`, `placeFurniture` with
`routeExtras`), so it keeps a gap round b01's spot at (-86, 101), where
nothing stands, and none round the tier-r items. Two follow-ups, not
graphics flags: clear trees around what is drawn, and decide whether
hand-authored extras add to tier-r or yield to it. The CadQuery build lives again in
`reports/gfx/build/cqvenv` (git-ignored).

### Bright far water on the phone's low tier, checked (2026-12-21)

`phone-chase-low` (golden, low tier) shows the far third of the water as a
pale sheet brighter than the sky above the bridge. Leave-one-out
(reports/gfx/wb1): with every flag off it is bright too (178 against 203
grey), and no water flag changes it; `low-sun-lift`'s exposure lift adds
about 10 levels, as it is meant to. It is the hazy horizon sky reflected at
a grazing angle, where water reflects almost all of it: right in kind, so
left as is.

### Long bands on golden water, checked (2026-12-21)

`chase-bank-golden` shows the river crossed edge to edge by long light and
dark bands. Leave-one-out over the water flags (reports/gfx/str1:
`water-detail`, `water-fine-ripples`, `water-capillary`,
`water-reflections`, `water-glint`, and `water-flat-strip` added) leaves
them in every variant, and the plain engine has them too. They are the base
surface (`plan/waterWaves.ts`: twelve trains on golden-angle bearings over
1:10 in wavelength, built against stripes, #734) compressed by the chase
camera's grazing view, as calm water under a low sun looks in photographs.
No change.

### Glass variety (`glass-variety`, 2026-12-21)

From the water every pane of a riverside block is the same: seen
obliquely, the glass reflects the sky almost whole, so a facade reads as
a grid of identical pale stickers (`chase-bank-golden`). The HQ rung with
frames is drawn only within 40 m on extra-high. A `glass-variety` probe
varied each pane's share of reflected sky and drew blinds in about one in
five, keyed, like the dusk rooms, on a 3 m world cell (reports/gfx/gv1).
The facade broke up as hoped, but the cells do not line up with the
windows, and many panes came out split into a light and a dark half,
worse than uniform glass. Reverted, GPU was unchanged. Doing it cleanly
needs a per-window identity from the build: the `kit-facades` recipe
writing a value per pane (a UV, say) that the shader hashes instead of a
world cell. The dusk rooms share the flaw, less visibly in the dark.

Built that way as `glass-variety` (experimental, off, with `scenery-pbr`):
the decoder numbers each pane (`markWindowPanes`: the sentinel-glass
vertices joined through their triangles, the group's centre hashed into
`uv.x`, rung to rung the same), and the shader hashes that with the
building's seed (`treeSeed`, from where it stands), so a pane is never
split and no two copies of a model match. The facade kit's windows are
single boxes 0.9 m or more apart (measured in `d-osm-apartments-*`), so a
pane id is a window. reports/gfx/gv2: some panes darker, a few blinds;
subtle at the catalogue's distances, GPU unchanged. The two-tone look of
many windows in these frames is in the stack without the flag too.

### Graduation proposal (2026-12-21, awaiting review)

A flag graduates by becoming `ready`: it then turns on from its `minTier`
in the rower's Graphics quality setting, with no new switch. Proposed in
three groups. Costs are from loo1/dpr1-3 and pass timing (pass1-3);
"phone" is the laptop GPU at a phone's pixel ratio.

**1. Bug fixes: graduate at their `minTier`, no taste call needed.**

| Flag | minTier | What it fixes | Cost |
|---|---|---|---|
| `sky-sun-world` | basic | The low tiers drew the sun at a fixed spot on the screen | none measurable |
| `boat-waterline` | low | The boat sat on a flat plane under drawn swell | within noise |
| `water-detail` | low | Regular horizontal wave bands over most of every frame | +0.02-0.03 ms |
| `kit-ridges` | low | Smooth grey domes on the horizon | within noise |
| `sky-world` | low | Sky dome out of step with fog and water; clouds slid with the camera | +0.05-0.08 ms |
| `taa` | medium | Shimmering edges; cheaper than the multisampling it replaces | -0.41 ms high, -0.04 ms phone |
| `flat-horizon` | low | An invented alpine range round flat country (course 277) | ≤ +0.01 ms |
| `water-open-edges` | low | A line of shore foam across open water where an out-and-back's legs overlap (course 257) | none measurable |
| `depth-near` | low | Thin far detail (a bridge's railing) merging into what stands behind it: depth five times finer off the cockpit | within ±0.04 ms |
| `shore-foam-soft` | low | A dashed white line along a distant bank, the shore foam's cells aliasing | +0.01 ms |
| `water-flat-strip` | basic | The swell folded the river along the strip's long triangles: straight lines across the water, a hard seam through the reflections at the bow in the side view (seam-bow), the stern dipping under the water in the stern view. Moved here from group 3: the swell's roll was only those folds, and with them gone the chase views match (ss1) | GPU unchanged (flat2) |

**Prepared, not merged (2026-12-22, branch `claude/graphics-graduate-group1`,
local; reports/gfx/grad1).** Group 1 without `taa`, plus the 2a rungs
that change no pixel or none visibly (`lod-by-size`, `treeline-far`,
`treeline-far-near`, `bloom-quarter`, `life-lod`): 15 flags set `ready`,
so 14 turn on at low and 15 from medium up. `taa` stays out of this
step: it replaces multisampling from medium up, which changes the
pipeline (MSAA targets, canvas sizing) and deserves its own decision.
The tests that pinned "every flag off by default" now pin "the tier's
graduated flags". Shipped look against graduated, every default shot:
GPU +0.02 to +0.06 ms (phone low 0.96 -> 1.02 ms, phone medium 1.68 ->
1.72, desktop high +0.03 to +0.06). The low tiers lose the flat
dark-blue sky band; the regular water stripes break up. Needs, before
merging: a person's yes, and the visual baselines re-recorded.

`taa` as a second step (branch `claude/graphics-graduate-taa`, on top of
the first; reports/gfx/grad2): from medium up it replaces 4x MSAA. The
MSAA test keeps the MSAA path with `taa` pinned off and a new test holds
the single-sample default. Shipped look against both steps: high
-0.06 to -0.10 ms, medium -0.006 to -0.019, low +0.04 (low has no
`taa`). So with `taa` the graduation pays for itself from medium up.

**2. Look upgrades with a measured gain and a small cost: graduate after a person has looked at the contact sheets.**
`water-body`, `water-reflections`, `water-shoreline`, `water-caustics`,
`water-capillary`, `wake-natural`, `hull-contact`, `bank-detail`,
`kit-facades`, `scenery-pbr`, `sky-ibl`, `camera-framing`,
`embankment-hedges`, `kit-treeline`, `kit-woodhill`, `kit-bridge-detail`, `relief-wooded`,
`parkland`, `bark-natural`, `ramp-turf`, `upscale-sharp`, `water-scatter`,
`water-fine-ripples`, `water-diffuse-light`, `water-caustics-warp`, `water-ssr-reach`, `water-scatter-graze` and `foliage-cards` (`embankment-hedges` and
`foliage-cards` are the dearest:
+0.2 ms each on desktop high near a bridge, ≈0 on the phone). Together the
whole stack costs +0.22 ms on phone medium and +0.32 ms on phone low.
Added later the same day: `glass-variety` (GPU unchanged, gv2) and
`kit-launch-hull` (unchanged, fewer triangles than the box, lh2) join
this group as they are.

**2a. Added 2026-12-22: performance rungs and two water fixes.**

| Flag | minTier | What it does | Cost |
|---|---|---|---|
| `lod-by-size` | basic | Small card shrubs take their light rung sooner | -0.11 ms phone start, pixel-identical |
| `treeline-far` | basic | Treeline strips past 400 m draw as a row of crowns | -0.14 ms phone start, pixel-identical |
| `building-far` | basic | Far OSM buildings draw as walls and a roof where the outline fits | -18 % phone low, -5 to -15 % desktop; A/B ab-33 |
| `water-short-crests` | low | The river's parallel stripes of sky break into patches | +0.02 ms; A/B ab-32 |
| `water-ssr-low` | basic | The low tiers' water mirrors the bank, not the sky alone | +0.14 ms phone low; A/B ab-34 |
| `bloom-quarter` | basic | The bloom pyramid starts at a quarter of the frame | -0.035 to -0.046 ms, no visible change |
| `life-lod` | basic | Figures and birds past 45 m draw from their LOD1 | -0.014 to -0.022 ms, pixel-identical |
| `treeline-far-near` | basic | With `treeline-far`, strips take their crowns from 250 m | -0.058 ms phone medium, -0.074 golden |

The first two change no pixel and could go to group 1. `water-ssr-low`
spends half of what `building-far` saves on the low tier, so the two are
best decided together.

**2b. `osm-terraces`: a look fix with a real cost, proposed from `high`.**
It fixes the stretched OSM buildings (on the Charles demo the median
building drew 1.9x as wide as the model against its height; with it
1.2x), but the rows and repeated copies add geometry: +0.17-0.29 ms in
the bank and cockpit shots on desktop high (ot4/ot7), +0.04 ms on phone
medium. It is built from the facade houses, so it needs `kit-facades`
with it. Proposed `minTier: 'high'`, to come down a tier once the phone
check shows the room.

**3. Waiting on the blind A/B pages** (`reports/gfx/decide/`, rebuilt after
the exposure re-key): `taa-sharpen`, `water-glint`,
`low-sun-lift`, and the high tier's metering at dusk. `low-clouds` (+0.05 ms on
the low phone) has its page too (`decide/clouds/ab-26`). `treeline-cards` has
`decide/treeline/ab-27` (cards against `kit-treeline`'s ellipsoids, on
the phone, the side shot near the start and chase-bank-golden).
`water-crest-ripples` (+0.01 ms) has `decide/ripples/ab-28`: crisper
near water, a little embossed right under the camera.
`water-far-calm` (no cost) has `decide/farwater/ab-29`.
`water-flat-strip` moved to group 1 (ss1, seam-bow); its page `decide/water/ab-21` stays for a second opinion.
`water-clouds-coarse` and `water-ssr-cull` save time with no visible
change: group 1 once the phone check is done.

**Frame pacing on the laptop, done (2026-12-21):** `webgpu-frame-pacing.spec.ts`
(90 s of rowing per tier) built once as shipped and once with
`VITE_GFX_FEATURES` set to the whole stack B, on the laptop's GPU
(`PW_LOCAL_CHROME=/usr/bin/chromium PW_EXTRA_CHROME_ARGS=--use-angle=vulkan`;
without the Vulkan switch the spec declines in under a second and passes
without measuring). Both hold every tier at the display's 60 Hz: p95
16.8-16.9 ms, nothing over 25 ms in the 600-frame window. The worst single
frame in the row grows from 19-27 ms to 30-40 ms with the stack (likely
assets streaming in), still under the spec's 50 ms.

Re-run the same day with `relief-wooded`, `kit-woodhill` and
`water-open-edges` added to the stack: every tier passes again (1.6 min
of measured rowing each). And again with `kit-bridge-detail`: every tier
passes. And again with `glass-variety`, `kit-launch-hull` and
`osm-terraces` added (40 flags): all five tiers held (1.6 min of measured
rowing each). Again with the water savings (`water-clouds-coarse`,
`water-ssr-cull`, pace14) and then `water-far-calm` on top (48 flags,
pace15): all five tiers pass. And after the shadow-lift rework
(pace16): all five pass; the full unit suite passes but for the two known
timezone tests (verify21, fixed on `claude/fix-todays-workout-timezone`).

**Before any of them:** a check on a real phone (the reference
and budget phones of phase 6: frame pacing over 10 minutes, thermals), and
the visual baselines re-recorded with the `visual-baseline` label, which
needs CI's GPU jobs (gated off until 2027-01-01) or a recording from the
laptop that the team accepts.

The changes made on by default on this branch (the lake's island bridges,
the landscape kept on a reload, the meadow hill without its floating bar)
leave the plain engine's demo frames pixel-identical (base2 against key2,
all nine shots, mean difference 0.000), so they need no baseline
re-recorded; only a graduated flag does. One exception since: the glint
hash fix (ed26bdd7, "Sine hashes at course coordinates") changes the
water glitter drawn from medium up with no flag, so the medium-and-up
baselines move with it. The visual suite itself cannot
run on the laptop: its specs pin `channel: 'chrome'` (CI's SwiftShader
exposes WebGPU only in Google Chrome), which is not installed here.

### Cost of the stack, leave-one-out (2026-12-21)

Each flag's cost is the full stack's GPU time less the stack without it,
240 frames a shot (reports/gfx/loo1). Noise is about ±0.02 ms
(`low-sun-lift`, which does nothing on high, reads +0.016). The whole
stack: desktop high 2.35 → 2.87 ms, phone medium 1.21 → 1.30 ms.

| Flag | chase-bridge-midday (high, desktop) | phone-chase-medium |
|---|---|---|
| `foliage-cards` | +0.23 | ≈0 |
| `embankment-hedges` | +0.22 | ≈0 |
| `sky-world` | +0.08 | +0.05 |
| `bank-detail` | +0.05 | +0.02 |
| `kit-facades` | +0.05 | +0.02 |
| `water-capillary`, `water-detail`, `water-caustics`, `sky-ibl`, `scenery-pbr`, `hull-contact` | +0.02–0.03 each | ≤0.01 each |
| `water-shoreline`, `boat-waterline`, `wake-natural`, `water-body`, `kit-ridges`, `water-reflections`, `camera-framing` | within noise | within noise |
| `taa` | −0.41 (cheaper than the multisampling it replaces) | −0.04 |

The two biggest are vegetation on desktop high, where they cost the plant
count near a bridge (the hedges already take the scenery's LOD rungs and
draw distances: the ramp instances join `sceneryInstanceMats`). On the
phone the stack costs less than 0.1 ms in all.

**Correction (dpr1-3):** the lab drew its phone shots at a pixel ratio of 1;
a phone draws at its tier's cap (1.25× low, 1.5× medium), 1.6–2.3× the
pixels. At the real ratio the stack costs +0.22 ms on phone medium (1.65 →
1.87 ms, 552×1145) and +0.32 ms on phone low (0.95 → 1.27 ms, 460×954), on
the laptop's GPU; still small, but 2–3× the first figure. `taa-sharpen`
adds 0.02–0.03 ms there.

**Re-measured with the demo's landscape (loo2, 240 frames, 2026-12-21).**
The lab's demo now has the terrain, land cover and built form rowers see
(see "The lab's demo had no landscape"). The order holds; the totals rise:
desktop high 2.41 → 2.96 ms (+0.55), phone medium at its real pixel ratio
1.68 → 2.01 ms (+0.33, was +0.22). On the phone, `sky-world` (+0.08),
`foliage-cards` (+0.05) and `bank-detail` (+0.04) are now the largest;
the water flags are +0.02–0.03 each. `taa` saves 0.63 ms on desktop high.
`parkland` on top of the stack: +0.12 desktop high, +0.07 phone medium,
more than alone because `foliage-cards` dresses each extra tree.
Frame pacing with the whole stack plus `parkland`, the demo now carrying
its landscape: every tier passes (p95 16.8–16.9 ms, worst in-row frame
29–41 ms, none over 50 ms; laptop GPU, Vulkan).
Again with today's whole stack plus `upscale-sharp`, `water-fine-ripples`,
`bark-natural`, `ramp-turf`, `flat-horizon` and `kit-treeline`
(2026-12-21, after the upscale and TAA savings): all five tiers pass their
budget over 90 s of rowing each (laptop GPU, Vulkan).

### Where the phone's water pass goes (2026-12-21, wp1/wp2)

The water is the dearest pass on the phone (0.50 ms of 2.42 on phone
medium at its pixel ratio, the full stack). Switching one part of the
shader off at a time (two base runs alike to 0.001 ms):

| Part | phone medium | phone low |
|---|---|---|
| reflection march (SSR) | 0.12 | ≈0 (off below medium) |
| mirrored cloud deck (`sky-world`) | 0.06 | 0.045 |
| fine ripples (`water-fine-ripples`) | 0.05 | 0.033 |
| glint and glitter | 0.045 | 0.02 |
| capillary ripples | 0.025 | 0.018 |
| wake gradient | 0.02 | ≈0 |
| swell slope | 0.02 | 0.014 |
| caustics | 0.015 | 0.011 |

Two savings, both flagged and both changing nothing anyone can see:

- `water-clouds-coarse` (cc1): the water reads the cloud deck with its
  two coarse octaves only; the fine ones cannot show through ripples.
  Water −0.015 to −0.03 ms on every shot, at most 0.4 % of the phone's
  pixels change. `cloudFbm` also skips the fine octaves wherever their
  weight is 0 (no flag: pixel-identical).
- `water-ssr-cull` (sc1): no reflection march where the Fresnel term is
  under 0.03 (looking steeply down, the lower half of a phone frame);
  its hit fades back in to 0.05. Phone medium water 0.498 → 0.469 ms,
  no pixel past 8 levels; desktop shots unchanged (they see their water
  at grazing angles).

Together about −0.05 ms on phone medium, a tenth of its water pass. The
rest of the water is the look itself; the next room is in the march's
step count, not tried yet.

**The step count, tried (2026-12-22, st12/st20, not kept).** Twelve steps
growing by 1.47 reach as far as twenty by 1.22 (214 against 238 first
steps). Water −0.025 ms on phone low and −0.03 on phone medium, −0.055 on
the desktop shots, but 10-12 % of the desktop pixels change and on the
phone the near tree on the left loses its reflection: the coarser steps
overshoot thin near objects. Not worth it at any tier.

### Golden hour on a phone went grey (2026-12-21)

With the whole stack, a phone at golden hour drew a flat grey-white sky on
every tier (sky chroma 1.1 on phone medium, against 9-16 without the
stack); portrait frames are half sky, so it was the largest flaw on the
platform we target. Bisected over the stack in halves and quarters
(gl2-gl7, scored by the chroma of the top fifth of the frame):
`low-sun-lift`, the +0.35 stop bias for a low sun on the unmetered tiers.
Meant for the near-black water a phone looks down at, it also pushed the
bright sky into the tone curve's shoulder.

Reworked (b46a8f9d), no new flag: the lift is now a shadow lift, its own
composite uniform weighted by linear luminance before the tone curve
(whole under 0.08, none over 0.30; `shadowLiftScale` is the CPU twin,
property-tested monotonic). The conditions' own bias is unchanged. sl1:
the sky is exactly as with no lift (chroma 16.2 low golden, 9.2 medium
golden, 22.4 low dusk), the water keeps most of the lift (mean 31 → 41,
the flat lift gave 43), midday untouched. `decide/lowsun/ab-24` re-shot
with it (sl2).

The golden sky with `sky-world` is still paler than the plain engine's
(chroma 9 against a clearly blue sky): a separate question, open.

### Ruled bands on far water at a low sun (2026-12-21)

The golden and dusk chase shots had the middle distance of the water ruled
with regular bright and dark bands, about a third of the frame.

**Not aliasing.** `water-wave-aa` (tried, not kept, aa1) faded each of the
twelve wave trains as it shrank under 6 → 3 pixels a wavelength, as the
capillary trains already do. It removed the short trains and left the long
ones, and the bands grew more regular, not less.

**The long swell flipping the mirrored sky.** Near the horizon the sky's
brightness changes steeply with elevation, and the Fresnel term at grazing
angles swings hard with every 2° tilt; each long crest flips the
reflection between bright and dark. A pixel of real far water averages
many slopes: its reflection is a calmer surface's.

**`water-far-calm`** (experimental, low, fc1): the sky reflection and the
Fresnel term take the slope eased from whole at 12 m to 0.35 of it at
90 m; the shading, glint and SSR march keep their own normals. No cost on
any shot. The far water becomes an even sheen with soft streaks; the bands
under 30 m soften but stay. A taste call: `decide/farwater/ab-29`.

### The rower (2026-12-21)

**A bug, fixed on its own branch (`claude/fix-crew-palette-slots`, off
`dev`; cherry-picked here).** The appearance picker's colour slots matched
`<Node>_part` names, but the crew GLBs name their nodes bare (`Torso_Spine`,
`LeftThigh`, `Hair_Short_Cap`) and have since at least #1011: no node of any
shipped crew GLB found a slot, so every rower rowed in the default navy
whatever they picked (the hairstyle and hat *visibility* use other patterns
and worked). Fixing the match exposed a second fault: crew colours are sRGB
and were written into the linear vertex colours, which would have made the
default unisuit nine times too bright; `paintFor` now decodes them, as the
boat slots already were. A rower who never opened the picker draws exactly
as before (pal1, 0.008 % of the rower crop past 8 levels, run noise); one
who picked red now rows in red. A new test reads the real GLBs.
`GFX_APPEARANCE='{"top":"red"}'` sets the rower's preference for a lab run.

**A second bug: the eyes were inside the skull (2026-12-22, fixed on
its own branch `claude/fix-crew-eyes`, off `dev`; also here).** The chase
and stern cameras see the rower's face, and it was a blank oval on every
rower. `crew_body.py` set the eyes 81 mm in front of the head's centre;
the cranium's front at eye height is ~92 mm out, so a ray cast at the face
met the skull before 99 % of each eye. The eyes now stand 8 mm further
forward (`EYE_PROUD_M`), ~40 % of each showing in its socket under the
brow. Rebuilt with the CadQuery venv (both rungs) and compress-scenery;
`crewEyesVisible.test.ts` casts the ray at the shipped GLBs (2.5 % of an
eye in view before, over 20 % required). Lab ey2 (stern view): two eyes
where the face was blank; at phone size they are two faint marks, which is
what a face at that size shows.

**Tried, not kept: `crew-skin`.** Skin scattering a warm band into the
terminator (and a softer highlight), and a lycra sheen on the unisuit,
through surface codes on the crew's vertices. No cost (sk1), but at the size
the rower draws, on the phone or the bank shots, it barely shows; at more
than twice the strength the suit's edges lighten a little and the skin does
not change. What reads as plain is the body's shape and its single skin
colour, which are the crew GLB's (`scripts/build_crew.py`), not the light.

### Overcast water looked sunlit (`water-diffuse-light`, 2026-12-22)

Surveyed: the phone at dawn and at overcast, the two lightings no survey
had covered (`GFX_SURVEY=phone GFX_SURVEY_LIGHTING=dawn|overcast`, full
stack with `water-flat-strip`; reports/gfx/surv-dawn, surv-overcast).
Dawn is clean. Under overcast the near water was bright teal, embossed and
patched with light, as if a sun shone on it. Two terms need a sun and ran
at full strength without one (oc1): `water-caustics` (the light patches)
focuses direct light, and `water-scatter` (the embossing) assumes a sky
brighter at the horizon than overhead, the reverse of an overcast sky.
With both off the water is the flat dark teal `water-scatter` was built to
fix, so they are scaled, not removed.

Built as `water-diffuse-light` (**experimental**, from `low`): the share of
direct light is the shadow strength (`lighting.sun.w`: 0.35 overcast, 1
otherwise); the caustics scale by its square (0.12 overcast), the scatter
from a floor of 0.4 (0.61 overcast). Overcast frames lose the patches and
keep their texture (dl1: 15-23 % of pixels past 8 levels); every full-sun
shot is unchanged and the GPU too (dl2; the low phone's 0.44 % is the TAA
jitter phase, sub-pixel lines along the railing, dl3-4).
Surveyed: the desktop side and stern views at overcast (surv-oc-desk,
20 frames). Clean: no seams, floating objects or sunlit patches; the far
water's silver streaks are the grazing Fresnel under a bright even sky, as
on real overcast water. The side frames show the bank at their top edge:
at 640x360 the HUD insets leave a stage 18.7° tall, and the camera puts the
horizon 30 % up the stage as #733 asks; the lab draws no HUD over the
strip above it, so that is the capture, not the camera.
The stern frames show a dark strip on the water along the hull, toward
the camera. Chased (hb1-9): not `hull-contact`, the shadow (`lit` is
uniform under overcast), SSAO, the SSR march, the wake term, the overlay
passes, the body or the mirrored sky. It is the Fresnel term: right under
a camera 1 m up the view is steepest, the water mirrors least sky and
shows its dark body, and the hull lies along the middle of that zone. Real
water does the same; nothing to fix. Probe note: a probe of `lit` must be
scaled down (×0.15), or shadow and sun both clip to white after exposure.

Then the body's colour (dc1-3): the light patches gone, the overcast water
was still a saturated teal. The body's colour is sunlight scattered up
through the water, so `water-diffuse-light` also greys it as the direct
share falls, by up to half (`DIFFUSE_BODY_DESAT`; a third of its chroma
under overcast; 0.4 and 0.6 tried). The overcast frames read grey-green;
full sun unchanged.

Frame pacing with the whole stack (50 flags, `water-flat-strip` and
`water-diffuse-light` added; pace17): 5/5 tiers held.
Again after the body's greying (pace18): 5/5.

Also looked at, kept: golden-hour water at full resolution (gs1). Its
bright crests and dark troughs across the middle distance read as real
low-sun water, not bands. `sky-world`'s golden sky is hazier and paler
than the sky without it; a taste call, not a fault.

### A grid of blobs from the high camera (`water-caustics-warp`, 2026-12-22)

Surveyed: the high and bow views at midday (surv-hb, 20 frames, full
stack). The bow view is clean. From the high camera (9 m up) nearly every
frame showed a regular grid of light and dark blobs over the river;
dropping one water term at a time (hg1) traced it to `water-caustics`.
The caustic is the Laplacian of the wave trains weighted by slope × k, so
a few short trains dominate and interfere into a near-periodic lattice
3-4 m across. The chase camera's grazing angle hides it; looking down from
9 m, the whole 15-40 m caustic range fills the frame. `water-detail`'s warp
(34 m, 5 m) only slides the lattice along.

Built as `water-caustics-warp` (**experimental**, from `low`): the
Laplacian is sampled at a point warped by a value noise on the lattice's
own scale, 6 m, by up to 1.5 m, which bends the cells into an irregular
web (hg2; 4 m / 1 m tried, streakier). The high frames lose the grid, the
chase and phone frames keep their look (cw1/cw2). Water pass +0.02-0.035 ms:
two noise lookups, inside the caustic range only. It belongs with
`water-caustics` in the graduation proposal's group 2.
Frame pacing with the stack at 51 flags (pace19): 5/5 tiers held.

### Teal blotches at dusk (`water-diffuse-light`, 2026-12-22)

Surveyed: the desktop chase view at dusk (surv-dusk, 10 frames). No seams
or floating objects; but big teal blotches lay over the near water against
the gold reflections, traced to the caustics (dk1). At 2° a sun's light
glances off the surface, and almost none gets in to focus into caustics or
light the slopes from below.

`water-diffuse-light` now scales the caustics and the scatter by `inWater`:
the direct share times `smoothstep(0.03, 0.3)` of the sine of the sun's
elevation (dusk 0, dawn ~0.06, golden ~0.35, full from ~17°; overcast and
midday unchanged). The body's greying stays on the direct share alone.
Dusk and golden lose the blotches and read as dark water mirroring a gold
sky; from the high camera at dawn the water goes flatter, as it should with
no sun in it (el1/el2; water pass within noise).
Frame pacing after it (pace20): 5/5.

Surveyed after it: the cockpit and side views at golden hour (surv-gold,
20 frames). Clean: no seams, floating objects or blotches; the sun's glint
and the mirrored banks sit where they should.

### Banks that hardly mirrored (`water-ssr-reach`, 2026-12-22)

A close look at the side and bridge shots at full size: the water barely
mirrored the bank, its trees, the house or the bridge piers, though at
those grazing angles Fresnel sends half the light or more to the
reflection, and the sky's silver streaks showed through (rf1: the march
off, the frame hardly changes). Probing the march's weight (rf2): it hit,
but weakly. The tight march weighed a hit by `1 - i/SSR_STEPS`, so a bank
or a pier, which the reflected ray reaches only after many growing steps,
mirrored at a third to a half.

Built as `water-ssr-reach` (**experimental**, from `medium` like
`water-reflections`): a hit keeps full weight until the last quarter of the
march and fades to 0 at its last step (`ssrStepWeight`, the shader's twin;
property-tested never below the linear fade and never rising along the
march). The banks, trees, piers, launch and buildings mirror as on a real
river (rf3, sr1); the meter lifts the frame 4-8 % for the darker water, so
most pixels of the bridge and side shots move; no GPU cost on any shot;
the low tier has no SSR and is unchanged. Rowing live (sr2) the reflections
hold together; one frame cannot show flicker, so a phone check in motion is
still to do. Where the reflected ray leaves the top of the screen (a deck
overhead) the mirror ends at the edge fade; the linear fade had hidden that
by dimming everything.
Frame pacing with it, 52 flags (pace21): 5/5.
Flicker, measured (fl2, new lab option `GFX_MOTION_FRAMES=12` with
`GFX_MOTION=1`: twelve more frames ~50 ms of rowing apart): the share of
pixels in the band under the far bank that jump over 24 levels from frame
to frame rises from 18 to 27 % (bridge) and 10 to 14 % (side), phone
medium 5.0 to 5.0 %. Side by side the sequences show why: the mirrored
piers, trees and house hold their place and only their rippled edges move
with the waves; no hit/miss sparkle. The extra change is a higher-contrast
mirror moving, not flicker. A real phone in motion is still the last word.

### A rocky floor under the phone's boat (`water-scatter-graze`, 2026-12-22)

With the whole stack, the water right by the boat in the phone shots
read as a lumpy pool floor. Not the caustics (nc1: off, the lumps stay).
A leave-one-out over all 18 water flags, measuring the band-pass contrast
of the near water (lo1): `water-scatter` carried the largest share (4.86
to 3.05 without it), then `water-fine-ripples` (3.53) and `water-detail`
(3.83). The scatter shades a wave by its slope along the view: light
through a thin crest, which shows looking along the water. Looking
steeply down, as the phone's high chase camera does by the boat, the
path through a crest hardly changes, but the term embossed every wave.

Built as `water-scatter-graze` (**experimental**, from `low`): the
scatter fades out as the view steepens (view elevation sine 0.25 to 0.7,
about 15 to 45 degrees). Lab gz2: the phone start and chase water reads
deep with its sun glints (13-20 % of the frame moves); the desktop
chase, bow and cockpit views keep the term (3 %, the TAA jitter); no GPU
cost. This also answers part of the open question on `water-scatter`:
along the water it does what it should, and now nothing where it did not.
Frame pacing with it, 53 flags (pace22): 5/5.

### Grey lumps under the sun on a phone (`water-glint-smooth`, 2026-12-22)

A phone survey of the whole stack (sv9) had one frame unlike the rest: at
0.85 of the demo, on that heading, the midday sun's highlight falls just in
front of the phone's chase camera, and the water there was grey plastic
lumps under white polka dots. Leave-one-out over ten water flags (sp2): the
lumps go with `water-fine-ripples` off, the dots with `water-glint` off,
and with `water-glint` off the lumps turn silver. `water-glint` keeps a
quarter of the sun's broad lobe under its points so the glint reads as one
region, and took it on the fine-ripple normal, so it shaded each 16 cm
ripple.

The points stand for the small facets; the sheen under them is their
average, so behind `water-glint-smooth` it takes the normal before the fine
ripples. On that normal at full strength the long wave trains drew a
ruled, milky rectangle (gs1). An average of facets is a broader lobe with a
lower peak for the same light: exponent and peak ×0.25 (gs3, picked from
×0.3, ×0.12 and a half-peak variant) leave sparkles over dark, finely
rippled water.

Lab gs4: 18 % and 11 % of the two probe frames change, chase-bridge 3.6 %,
golden bank 1.9 %, the standard phone shots 0 %; GPU time unchanged. The
phone survey with it (sv10) has no frame like the old one.

Frame pacing with it, 53 flags (pace23): 5/5. (pace22's "53 flags" was 52.)

### A mottled river from the high camera (`water-caustics-shallow`, 2026-12-22)

A side and high survey of the full stack (sv11): the high camera saw
mid-river covered in a regular pale mottle of 2-4 m blobs. Leave-one-out
over ten water flags (hm1) put it all on `water-caustics`, which lifts the
body where the crests of the metre-scale waves focus sunlight, everywhere
within 40 m of the camera; `water-caustics-warp` had bent its lattice but
kept the blobs. Focused light shows on a bed you can see, and in a murky
river that is the shallows along the banks.

Behind `water-caustics-shallow` the caustics are whole within 4 m of a bank
(`in.shore`, already on every water vertex) and fade to a quarter of their
strength by 15 m, so mid-river keeps some life and is not a flat sheet. The
high view reads as deep water, and the pale blotches under the phone's boat
go too.

Lab cs1: high view 14 %, phone start 17 %, phone chase 14 %, bridge 6 %,
canal 2 %, bow 2 %, dawn and overcast 0 %; GPU time unchanged. Not checked
on a frame that looks straight down into the shallows by a bank: the survey
has none.

Frame pacing with it, 54 flags (pace24): 5/5.

The dark straight band seen from the high camera at 0.57 is the John F.
Kennedy Street bridge's shadow, overhead: right, not a seam.

### The kit's baked AO never reached the screen (`baked-ao`, 2026-12-22)

Looking at the merged stack side-on under overcast (sync1), the card trees'
branches showed as near-white sticks through their crowns. The card trees
baked AO into their leaves only, so `barkMesh` now writes `_AO` from the
crown envelope too (`barkAo`: the crown's AO from its base up, and down the
trunk opening from the crown's foot to 0.8 at the ground).

The lab (ba1) changed not one pixel. The loader read the bark AO fine; the
decode worker merged every primitive's `_AO` (`mergeSceneryPrimitives`) and
then left it out of its reply. 405 of the 412 GLBs carry a baked `_AO`
(#1040, the kit's ray bake, and the card trees' crown AO), and the shader
folds it in at 0.75, but every kit model has drawn fully open since #1040.
The crown-AO entry above (ca1-ca3) is wrong: what changed in those frames
was not the AO. This is a bug on `dev` too.

The decode now carries `ao` across (`decodeOkPayload`, in the transfer list)
and the pool rebuilds it. Behind `baked-ao` the loader hands it to the pass
for LOD0, LOD1 and HQ (`rungAo`); the far rung takes none. Off, the pass
gets none: exactly today's look.

Lab ao1 (the full stack ± `baked-ao`, 11 shots): 3.9 % of pixels on average,
side overcast 10.8 %, golden bank 7.4 %, cockpit 6.1 %, dusk bridge 5 %,
bridge 4 %, phones 0-2.4 %, high dawn 0 %. Crowns read deeper (darker inside,
lighter at the rim), the bridge's underside and the inner faces of its piers
sit in shade, trunks dim under their crowns. GPU time unchanged.

Frame pacing with it, 54 flags (pace25): 5/5. (The earlier "54 flags" of
pace24 was 53: the spec's count missed its last line.)

Strength: the shader's 0.75 (`AO_STRENGTH_DEFAULT`) was never seen, so 1.0
was probed (ao2): the near crowns at midday go nearly black inside. 0.75
kept.

Open: on `dev` the fix would turn #1040's AO on for everyone, a visible
change no one has reviewed; here it waits behind the flag.

### Green walls by the bridge, again (`embankment-scrub`, 2026-12-22)

The earlier check (Green walls beside the bridge) put the walls down to the
1:1.5 batter seen head-on. A probe painting kit grass magenta (kg1) showed
the batters do take the grass detail; it is about 5/255 from the water, and
the face is one tall plain plane. The hedgerow (`embankment-hedges`) keeps
to the toe, climbing only where its foot is wet, so the upper slope beside
the abutment, where the wedge stands 6-8 m, is bare.

Behind `embankment-scrub`, `embankmentScrub` grows two rows of alder scrub,
a birch one plant in seven, on the mid slope (0.3-0.6 of the way up) and the
upper slope (0.62-0.92, kept 0.6 m off the crest road), every 5 m with gaps,
over the half of each wedge by the bridge.

Lab es1 (one upper row, 6 m, the hedge's scrub sizes): two shrubs on the
crest edge of an 8 m face; not enough. es2 (two rows, larger scrub): the
right embankment at dusk reads as a planted bank, the left gets crowns along
its top; midday 7.6 %, dusk 4.3 % of pixels. +5 % GPU (0.15 ms) on the
desktop bridge shots, 137k triangles. The phones see no change: scrub draws
to 250 m and the phone shots' bridge is beyond it. Still bare there: the
low-tier phone's view of the far approaches.

Frame pacing with it, 55 flags (pace26): 5/5.

### Snow on the water under a high sun (`water-glint-crests`, 2026-12-22)

The lab's shots are all on the demo course, where the sun's mirror point is
never right under the camera. A phone survey of course 153 (svp153) found
it there at 0.05-0.45: the near water strewn with round white discs, like
snow. Leave-one-out (svp153b): without `water-glint` the same water is the
grey plastic lumps `water-glint-smooth` dealt with, so the discs are the
glint's points. It draws one dot a cell, cells from 6 cm (`GLINT_CELL_M`),
and the phone renders under its screen and scales up about 2.6x: a dot of
3-4 rendered pixels is a disc on the glass.

Close up the ripples (`water-fine-ripples`) are resolved, and their facets
catch the sun themselves, as crescents. Behind `water-glint-crests`, where a
glint cell grows past 3-6 rendered pixels (`GLINT_DOT_PX`) the dots give way
to a lobe six times sharper on the rippled normal (`GLINT_CREST_*`).

gc1 (switch at 10-20 px): no change, the cells are smaller than that. gc2
(3-6 px): a field of broken crescents, the far water unchanged. gc3, the 11
default shots: 0-1.7 % of pixels, GPU unchanged.

Frame pacing with it, 56 flags (pace27): 5/5.

### Frozen frames lacked every model streamed in late (2026-12-22)

A chase survey of course 61 (svc61) showed its road bridges as two
abutments with nothing between them, with and without any flag. A side view
at the crossing (br61c) showed the span's shadow on the water, so the mesh
drew in the shadow pass and not in colour. Telemetry: the model streamed in
at frame 2, `registeredAt` 12.5 s, `revealAlpha` 0. A model streamed in
after the first frame fades in from `frame.time` over four seconds, and
`__ROWER3D_FREEZE` pins that clock, so the fade never left 0. Every frozen
capture, the lab's and the visual baselines', lacked whatever streamed in
late; A/B pairs within one run are unaffected (both sides lacked the same).
Frozen, a model now registers revealed (`frozen` on the streaming deps); a
real ride is unchanged. On its own branch, `claude/fix-frozen-reveal`, off
`dev`. Visual baselines recorded after it will gain those models.

On the way, `embankment-scrub` was suspected of hiding the deck: shrunk to
5 % the plants gave the approach deck back. With the span drawn (sc61*),
the scrub covers the long land approach of a 12 m road embankment and
leaves the span and piers clear, as an overgrown embankment does. A cap of
crowns at 1 or 3 m over the deck changed that frame little and cost the
footbridges most of their scrub (28 plants at scale 1.07 to 11 at 0.43), so
it was not kept.

`GFX_SURVEY_AT=0.55,0.57` sets survey points of one's own.

### `crown-clumps`, tried and not kept (2026-12-22)

Course 237's wooded hill (`kit-woodhill`, svp237 0.05) still reads as a
pile of green balls on the phone. Tried: world-space value noise (integer
hash) at 4 m and 1.6 m darkening the gaps on every solid leaf surface,
each size fading out under 3 pixels. cc237: faint mottling, the domes
still domes; at a kilometre the cells are under the pixel limit. cc1, 11
catalogue shots: 0-2.1 % of pixels, nothing visible by eye (the near trees
are leaf cards, which it skips), GPU +1.3 %. What makes the far hill read
as balls is the domes' outline and smooth shade, not their surface: the
lever is the woodhill's crown count and size in `SCENERY_WOODHILL`, not a
shader.

### Woods, not green balls (`woodhill-cards`, 2026-12-22)

After `crown-clumps` (above), the woodhill gets what the treeline got:
`scripts/build-woodhill-cards.mjs` lays out the kit recipe's hill (the
mass, 55 crowns of 4-6.5 m radius, sunk into it, kept inside the 89 x 53 x
17 m envelope) and draws each crown as a low-poly core in the shade green
wrapped in broadleaf cards from the shared atlas; the mass stays a core.
Rungs of 16,000 / 5,200 / 32,000 triangles (the kit's solid rungs are
6,126 / 1,916 / 32,000; cards need more, and a woodhill stands a few times
a course). The treeline builder's rung writer is now shared
(`buildCardRung`); the treeline rebuilds byte-identical. Served from
`backdrop/woodhill-cards/`; the flag wins over `kit-woodhill`.

Lab wc237 (course 237, phone and desktop chase at 0.05 and 0.65): the hill
reads as the edge of a wood, not a heap of domes; a little lighter in tone.
GPU +0.01 ms on the phone, +0.04 ms on the desktop, 28-56 k more triangles
where a woodhill is in view. Frame pacing, 57 flags (pace28): 5/5.

### Canal water, not a lawn (water-canal-olive, 2026-12-22)

A phone survey of course 277 (a canal) showed the near water as an even,
saturated green that reads as grass. The #1134 canal tint (1.1, 1.05,
0.55) puts the body at (0.14, 0.37, 0.25). On `water-canal-olive` the
canal takes (1.85, 0.92, 0.44): a dull olive-brown green near (0.24,
0.32, 0.20), saturation 0.39 against 0.61, hue ~100° against ~148°, the
same brightness within 5 %, and still 15° or more from the lake and the
river. Lab co277 (phone, 15/55/85 %): it reads as muddy canal water. A
uniform resolved once per scene: no GPU cost. Graduation candidate.

### Trees in the sky (wood-drawn-ground, 2026-12-22)

A phone survey of course 1 at 25 % showed a row of park trees hanging in
the sky over the far shore. Leave-one-out over the tree flags pinned it on
`parkland` (wd: fl1b), but `parkland` only supplied the trees: #886 FR3
stands each woodland and park tree at max(DEM, kit landform), and nothing
draws the DEM past the 60 m bank. Where the map rises and no kit hill
stands, the tree floats at the DEM height over flat ground. On
`wood-drawn-ground` a tree (and a wood block) stands on what is drawn: the
kit landform where one stands, else the bank's relief at the nearest
point of the course. Lab wd1: the trees stand on the far shore. Layout
only, no GPU cost. Graduation candidate; it should graduate before or
with `parkland`.

Also seen there: the f40 electricity pylon read as scaffolding at range
(horizontal rings only, no X-braces despite the recipe's comment, thin
cross-arms). Fixed as a flagged kit variant, below.

### A transmission tower, not scaffolding (`kit-pylon`, 2026-12-22)

With `SCENERY_PYLON=1` (`_f40_braced`) the pylon's legs pull in to a waist
at 22 m and run on as a narrow body, every panel of every face carries an
X-brace, three tiers of truss cross-arms (top and bottom chords meeting at
the tip, the middle tier widest) hang insulator strings, and an earth-wire
peak tops it. Square bars, as steel angle is, not round struts: LOD0 6,328
→ 2,016 triangles, HQ 31,998 → 2,016, LOD1 1,998 → 1,944 (`SCENERY_PYLON=lod1`
drops the arms' centre ties; the simplifier finds nothing to cut in square
bars, so the far rung is built by hand). Served from
`public/assets/backdrop/pylon/` behind `kit-pylon` (off). Lab py1 (course 1,
phone, 25 %): tapered, braced towers with a peak; GPU p50 2.04 ms both.
The build rewrites `assets-src/scenery/tier-f/f40-pylon-lattice.step`:
restore it, the kit's own source is unchanged.

### The course laid out in stages (`layout-steps`, 2026-12-22)

With `ride-start-split` the click's task is small, but the layout's own task
was still 152-174 ms with every flag on. Profiled with 62 flags it has no
dominant stage: course index 26 ms, built form 21, land cover 20, grid 16,
skylines 16, placements 15, footprints 13, GC 13. So the layout became a
generator (`engineRouteSteps`) that yields between its big stages, and
`prepareEngineRouteCached` runs one stage per task into the layout cache;
`toEngineRoute` still runs it all at once for every other caller. On
`layout-steps` the Row page lays the course out that way before mounting
the scene host.

| ride start, longest task after the click | flags | result |
|---|---|---|
| default build | none | ~200 ms, fails |
| `ride-start-split` | 1 | 132-138 ms |
| every flag, split | 62 | 152-174 ms, fails |
| every flag, split + steps | 64 | 60, 64 ms |
| `ride-start-split,layout-steps` | 2 | 62 ms |

Frames are unchanged (ls1). Both flags change no pixels, so they are the
first candidates to turn on for every tier.

### What the stack costs, and `lod-by-size` (2026-12-22, cost1-3, lbs1-2)

No flags against the whole lab stack (`reports/gfx/logs/spec.txt`), GPU p50
on the laptop: phone-chase-medium 1.68 -> 2.07 ms (x1.23), phone-start-medium
1.47 -> 2.23 (x1.51), phone-chase-low 0.97 -> 1.48 (x1.52), chase-bridge-midday
2.43 -> 4.09 (x1.68). On the phone the growth is the scenery mesh (+0.35-0.54
ms), TAA + upscale (+0.45-0.53, replacing MSAA and postFx), and the water
(+0.18-0.22). Leaving one scenery flag out at a time on phone-start-medium
(cost3): `embankment-scrub` -0.20 ms, `foliage-cards` -0.20,
`embankment-hedges` -0.13, `treeline-cards` -0.13, `osm-terraces` -0.08, the
rest under 0.01.

The scrub and hedgerows are small card shrubs (radius ~3.4 m) that switched
to their LOD1 at 120 m like an 18 m oak. `lod-by-size` switches a card tree
where it is as small on screen as the oak at 120 m (`lod1MetresBySize`, kept
in [45, 120] off the HQ rung), with cull cells a third of that wide, as the
split is decided per cell (lbs1, with 120 m cells, changed nothing).
lbs2: phone-start-medium 2.33 -> 2.22 ms, chase-bridge-midday 4.19 -> 4.07
(pixel-identical), the rest level, no visible change on the phone.

Since then: `lod-by-size` widened to every kit model with an LOD1 (lbs3)
gains nothing over the card trees alone (phone-start 2.213 against 2.22 ms),
so it stays with the card trees. The water's +0.2 ms on the phone is spread
thin (wcost, leaving one water flag out at a time): `water-fine-ripples`
-0.054 ms, `water-caustics` -0.037, `water-detail` -0.036, `water-glint`
-0.031, the rest under 0.025. Early-outs in the fine ripples (no call past
22 m, no octave past the first faded one; wcost2) saved 0.008 ms and moved
glint pixels by float reordering, so they were not kept.

### Treeline strips with a far rung (`treeline-far`, 2026-12-22, tf1, stf-237)

A treeline strip (f45, 100 m of trees) is about 10,000 triangles even at its
LOD1, and the strips draw to 1.2 km. `build-scenery-far.mjs --strips` bakes
each strip a far rung as a row of round crowns, one per 8 m (`stripCrowns`,
`fitCrown` per bin, no trunks): 260 triangles, beside the strip in all three
folders it ships in. With the flag the mesh draws to 400 m and the crowns
dither in from 320 m out to 1.2 km (`treelineFarDistances`). tf1:
phone-start-medium 2.131 -> 1.990 ms GPU (scenery mesh 0.591 -> 0.449),
pixel-identical; chase-bank-golden -0.02 ms; the rest level.

It also takes the cost out of the shelved shore treelines (stf-237, course
237 chase survey): +0.000 / +0.005 / +0.035 / +0.008 ms at 25 / 55 / 75 /
95 %, against +0.115 / +0.287 / +0.195 / +0.087 before. They still barely
show at those distances, so they stay shelved; cost is no longer the reason.

### Treeline crowns from 250 m (`treeline-far-near`, 2026-12-22, tl250, tfn1)

The strips were still 17 % of the phone's kit triangles (tri5), all inside
`treeline-far`'s 400 m. Handing over at 250 m: phone medium -0.058 ms
(-2.8 %, 64k triangles), chase-bank-golden -0.074 ms; 0.21 % of the phone
pixels change, dots in the far tree band, nothing that shows side by side.
Its own flag, so `treeline-far` keeps its pixel-identical evidence.

### Figures and birds at a distance (`life-lod`, 2026-12-22, tri5, lifelod1)

The per-model triangle probe (tri5) put the bank's figures at 7-10 % of the
kit's triangles on the phone shots: a figure is ten parts and ~7,700
triangles, each part under the LOD builder's 1,500 threshold, and figures
and birds are dynamic instances that never meet the static cull grid that
picks an LOD1 anyway. Figure parts now get an LOD1 from 600 triangles, and
with the flag `sceneLife` splits each frame's instances at 45 m from the
boat (`splitByDistance`), the far ones drawn from the LOD1. 29-38k
triangles fewer, kit pass -0.014 to -0.022 ms, no visible change.

**A build hazard found on the way (fixed, `claude/fix-build-of-regex`).**
The minifier named `PIER_SPACING_METRES` `of`, and Vite's import scanner
read `for(let V=of/2;…)` as `for … of` followed by a regex, failing the
production build with a parse error far from the cause. Any change that
moves the minifier's names can set it off; the pier loop now halves with
`0.5 *`. Found by dumping the chunk and bisecting it with acorn and
es-module-lexer.

### Courses 153, 179 and 257, surveyed with the full spec (2026-12-22, sv153, sv179, sv257)

Both read coherently: banks, trees and their reflections, open water. Two
things checked and left: (1) a white foam line along both banks of a
narrow reach on course 179 is in a frame from 21 December, before
`shore-foam-soft`; the same spot today is open water without it. (2) On
course 257 the near water shows hard white flecks in clumps. They are
the overcast sky mirrored almost fully by steep fine-ripple facets
(197 at most against the sky's 182-190), not clipped foam; real near
water does that. (3) Course 153 (the Charles): the far tower blocks read
as plain grey boxes, but they are the full kit models softened by the
aerial haze; `building-far` leaves them unchanged (tow153).

### The water's features by cost on the phone (2026-12-22, wloo, rip1)

Leave-one-out of every water flag on phone medium (water pass 0.56 ms
with all on): `water-fine-ripples` 0.066 ms, `water-caustics` 0.042,
`water-detail` 0.040, `water-glint` 0.033, `water-ssr-contact` 0.027,
`water-short-crests` and `water-caustics-warp` 0.025, `water-capillary`
0.024; the rest under 0.015 each. `water-ssr-cull` (-0.042) and
`water-clouds-coarse` (-0.021) save.

The fine ripples' noise now stops where it adds nothing: past their near
fade (22 m) it returns at once, and its octave loop breaks at the first
octave faded out under the pixel (each octave is finer, so every later
one is faded too; a property test holds that). Exact: phone medium is
pixel-identical. Water pass -0.006 to -0.022 ms (golden -0.022, phone
medium -0.008). Small: most of the ripples' cost is in the near water,
where every octave counts.

### `bank-grass`, built (2026-12-22, bg7, bg8)

The shelved experiment, rebuilt on today's branch with the two fixes its
notes asked for. (1) Its own card texture: `grass-tuft.png` (256 px,
43 KB, `scripts/tree-cards/grassTuft.mjs`), a tuft near solid in its lower
half that splits into blade tips, in place of the atlas's reed tile. The
card material names it as its image, so the leaf atlas and every tree card
are unchanged. Cards are 0.7-0.96 of their height wide (`widthShare` 0.7), 20 a
strip (30 on HQ): at 1.1 and 14 the clumps read as separate low bushes,
narrower and more of them read as one line of tussocks (bg9). (2) The waterline: a strip laid along the bank keeps clear
by its half-depth (0.52 m), not its 1.95 m radius (`footprintReachFor`,
`ALONG_BANK_STRIP_IDS`), both in the margin placement and in the every-leg
corridor check. On a river narrower than the racing corridor the corridor
still holds it back (2 m on the canal).

On the canal the bank's foot now carries a line of darker, ragged clumps
over the wet earth, where bg4 had a row of solid blocks 3 m up and bg5 had
nothing. Close to, they read as low clumps more than as tall grass. GPU
flat to -0.02 ms; the kit-pass triangles fall on some shots, as the
density floor counts the strips as bank objects and thins its fill.
`experimental`, from `medium`. Pairs with `bank-fringe`, which paints the
band the clumps stand in.

Surveyed (sv277g): the canal at five points, with and without
`bank-fringe` + `bank-grass`. Every grassy reach now meets the water
through a band of darker, tufted long grass; no strips on the water,
across a built reach or floating, and none past the town walls.
The lake (237) and course 61 at three points each (svg237, svg61): the
banks there are far from the boat, so the pair barely differs, and no
strip reaches the water at the lake's far legs (the every-leg check
now measures the strip by its half-depth).

### `bank-fringe`: long grass painted at the waterline (2026-12-22, bf1, bf2)

The shader route the `bank-grass` note pointed to. `bank.wgsl` paints a
band of long grass from 0.15 m above the waterline to about 2.4 m up
the bank, over the wet-earth strip. Its top edge wanders on a 2.6 m
noise with a 20 cm jag near the camera, and about one stretch in seven
is left as a mown or trodden gap. Darker and more olive than the turf,
with a stalk grain and straw tips that fade out with the texture.
It is kept off shore materials (sand, reed, gravel, rock) and off built
ground.

On the canal (course 277) the near bank now meets the water through a
rough, darker band, not a smooth painted slope. It is no silhouette:
from the boat the bank is seen almost flat-on, so a painted band works
where blade cards could not. Cost: the bank pass +0.003 to 0.007 ms,
whole frame within noise. Phase 2, `basic`.

### The sky last, considered and not built (2026-12-22)

Sky and clouds cost 0.16 ms on phone medium and shade the whole frame
first, though water, banks and kit cover most of it. The reflection
capture never uses the sky (a ray only hits geometry), so they could draw
last against the depth buffer, after a bare clear pass. It fails on
`HORIZON_BLEND`: the water and the bank fade into the sky behind them
towards the horizon, and a sky drawn later would leave that fade over the
clear colour. Compositing the sky behind by destination alpha would shade
every pixel again. Not worth the reordering.

### The upscale's centre tap from its clamp texels, tried (2026-12-22, up8/up9, not kept)

The upscale's centre bilinear tap reads the same four texels it loads for
its clamp, so it can be computed instead of fetched (eight fetches, not
nine; the medium phone shots change by at most one level). No time saved:
0.175-0.182 ms either way. The fetch hits the cache; the pass is bound by
writing the phone's full-resolution pixels.

### Faint dark specks on the dawn water from above (2026-12-22, explained, smg1-5)

`high-water-dawn` shows two clusters of soft dark specks, and a scattered
trail between them, at the bottom of the frame, about 15 levels darker
than the water round them: faint at normal contrast. Ruled out, each
leaving the clusters unchanged: skipping the shadow, kit, sprite, bank,
ground, boat, wake, cloud, puddle, splash and reflection-capture passes;
dropping `water-body`, `water-reflections`, `water-ssr-reach`,
`water-ssr-contact`, both caustics flags, both scatter flags, `sky-world`,
`water-clouds-coarse`, `sky-ibl`, `water-diffuse-light`, `hull-contact`
and `water-shoreline`. With every flag off the pattern moves and turns into
dark ovals, so it is the water shader's own surface or sky term, not an
object. Not chased further: it does not show at the chase or phone
cameras.

**Explained (smg5).** Dropping the wave flags one at a time moves the
clusters (`water-short-crests`, `water-detail`, `water-fine-ripples`)
without removing them: they sit where wave trains add up to steep facets,
whose mirrored ray, clamped at the horizon, reads the dawn sky's darker
western horizon. Real water seen from above shows dark facets the same
way, so nothing is changed.

### Bloom from a quarter of the frame (`bloom-quarter`, 2026-12-22, pfx1-3, bq1)

Post-FX was the phone's second-largest pass (0.28 ms of 1.29 on phone low).
TAA is 0.07 of it; bloom 0.12-0.14 (with the pyramid skipped, pfx2), and
most of that is the largest levels: six levels down to four saved 0.03 ms
(pfx3). The flag starts the pyramid at a quarter of the frame, the first
pass's four taps a texel out so they average a 4x4 box, with one level
fewer and the strength scaled by 6/5 to keep the glow's energy and reach.
Post-FX -0.034 to -0.046 ms on every shot (phone low -3 % GPU); the frames
differ only by single dots along leaf and window edges.

### Reflections on the low tiers (`water-ssr-low`, 2026-12-22, ssrl1)

On basic and low the water reflected only the sky, and a reach read as a
pale smear with nothing of the bank in it. The flag turns the tier's
screen-space reflections on there (`withWaterSsr`): phone-chase-low shows
the piers, the bank line and the buildings' bases in the water, for +0.14 ms
GPU (1.30 -> 1.44; the capture 0.044 ms). The far water stays pale, which
is the sky reflection itself, not the missing bank.

### Short-crested waves (`water-short-crests`, 2026-12-22, sc1-sc2)

The twelve wave trains' crests ran on forever, and even warped and gusting
(`water-detail`) a long reach read as parallel bands of sky, worst in low
golden light. A wind sea is short-crested. Each train now takes the crest
envelope the capillary trains have, over two of its wavelengths, with a gain
of sqrt(8/3) that keeps the mean square slope, so the water is as bright and
rough as before, only patchy (`waterSlopeCrested`). Three wavelengths (sc1)
broke the bands less than two (sc2). +0.015-0.03 ms in the water pass; the
boat waterline, swell and caustics keep the plain trains.

### Far buildings as walls and a roof (`building-far`, 2026-12-22, tri1, osmcap, bf1-bf4)

Triangles per model (tri1, a lab-only probe, not committed) showed the OSM
buildings as the largest share on phone-chase-low: about a thousand in
view, 236k of 669k scenery triangles, drawn at every distance. Capping them
at 800 m (osmcap) cut phone-chase-low by 0.28 ms and chase-bridge-midday by
0.74 ms, so they were worth a far form.

`build-scenery-far.mjs --buildings` bakes one per OSM kit building in all
three builds (tier-d-osm, facades, terraces): walls to each long side's own
eaves, a roof profile up to the band where the building reaches its full
height, gable or hipped ends, in the mean wall and roof colours snapped to
the tier-d-osm palette. A far rung is kept only where its front and side
silhouettes overlap the building's by 85 % (`farFitsSilhouette`), whole or
as two halves (back-to-back terraces). The first pass (bf1, one bounding box
with a ridge along the longer side) was cheaper but wrong: ridges across
the gables, towers and steeples as pyramids, roofs paled by floors and
sills. The silhouette check caught those (bf2). The roof profile and the
halves (bf3) bring most models back; the churches and industrial-medium
keep their mesh.

The mesh draws to 150 x the building's radius, in [600, 1500] m; the box
from there to 20 km. bf3/bf4: phone-chase-low 1.512 -> 1.336 ms GPU,
chase-bridge-midday 4.073 -> 3.485, chase-bank-golden 2.935 -> 2.733,
side-bank-overcast 2.903 -> 2.806 (pixel-identical); the phone chase and
start are level. Far rows read the same; in golden light their rooflines are
a touch lighter.

The switch then took the View distance scale the trees use (x0.6 low, x1.4
high; bf5): phone-chase-low 1.564 -> 1.278 ms (-18 %); the high-tier shots
keep the mesh further out and save less (chase-bridge-midday -0.30 ms). Two
more probes found nothing worth a far form: the wooded hills (f11, 1,916
triangles at LOD1) cost 0.10 ms past 1 km on chase-bridge and none on the
phones (hillcap), and capping them would show.

### Photographed leaves (`leaf-photo`, 2026-12-22)

Single leaves from four ambientCG leaf sets (CC0; `assets-src/flora/
leaf-photos/README.md`), cut out by `scripts/tree-cards/extract_leaf_photos.py`
and stamped by `paintLeafAtlas` where the painted ellipses were, into a
second atlas, `leaf-cards-photo.png`. The flag swaps it in at load
(`withLeafPhotoAtlas`). Lab lp1: finer leaf texture on near crowns and
bushes, slightly less blotchy; past ~40 m a leaf is a few pixels and the
two atlases look alike. GPU and triangles unchanged. The first photo
sprays were flatter than the painted ones (tone std 28 against 32); each
leaf now takes its own tone and one lit half, at the painted tile's mean
(lp2).

### Trees out of the river (`trees-off-water`, 2026-12-22)

A route GLB was taken off the water only 3 m in (`GLB_WATER_MARGIN_METRES`,
for bank-edge kit that overhangs it); the flag holds kit trees to 0 m, so
no trunk stands on the water ribbon (tw1: 5 fewer trees on bow-crew and
cockpit-crews, GPU unchanged). Trees still seen "in" the water from afar
stand on the bank at the waterline, where the bank is level with it.

### The phone chase, looked over again (2026-12-22, sp1-sp5, sh1-sh7)

- **Floating far trees (`far-cards`).** The card far rung shed bark under
  0.3 m: the trunk where it tapered (all of it on multi-stem trees) and
  every limb, so the crown floated metres above a stub, or above nothing.
  The trunk now stays on every rung; the far rung thickens it to 0.45 m and
  its limbs to half that, so they read at 300 m (c920f0ff, +1.0% GPU for
  the flag instead of +0.7%). Other rungs rebuild byte for byte.
- **A dark blob past the stern (`hull-contact`).** The shade's round cap at
  the stern, unlifted by any hull reflection there and smeared by the
  phone's upscale. It now fades with the beam toward bow and stern, and
  follows the drawn hull (model matrix, with the stroke's surge) instead of
  the wake's mean path (e1d17f4c).
- **Speckled crown edges.** Single leaf cards a few pixels wide at the
  crown's rim, magnified by medium's 1.5 → 2.6 upscale. Not `far-cards`
  (same with it off) and not alpha-to-coverage (already sharpened to a
  pixel ramp). Not `LEAF_CARD_MIP_SHARPEN` either (spk1: at 0 the poplars
  stay speckled while a broad crown goes skeletal and the bank bushes
  vanish, so the boost stays). Left as it is.
- **Softness overall.** Measured with the new `GFX_DPR_CAP` lab knob: ratio
  2.0 instead of medium's 1.5 is only a little sharper for +33% GPU. Not
  worth it on a phone.
- **White flecks behind the boat at the start.** The glint flags' sparkles
  under a high sun, as designed.

### `bank-grass`, tried and shelved (2026-12-22)

The canal's near bank (course 277) runs as a smooth painted slope straight
into the water, where a real towpath keeps a ragged band of long grass.
Two tries, both GLB-first:

- Single kit tufts (`f18`, card build) every ~1.1 m of grassy waterline,
  grown ×1.6–2.8 (bg1–bg3). They read as a hedge of saturated green blocks.
- A new kit model, `f48-grass-margin` (a 4.2 m strip of 48 blades, CadQuery
  2.8 in a scratch venv, leaf-card build), laid end to end on the bare and
  wooded runs of the waterline margin, as the reed margin is (bg4). It
  stands ~3 m up the slope, because the bank-edge band adds the strip's
  2 m footprint radius, and at 20–60 m every blade card cuts out to a solid
  rectangle: a row of dark green blocks, no ragged edge.

Shelved in the stash "bank-grass experiment" (the model, its card build and
the placement). What it would need: a margin band measured from the strip's
half-depth, not its radius, and a blade tile that stays sparse when mipped,
or a bank-shader fringe at the waterline instead of geometry.

**The mip sharpen, tested (2026-12-22, bg5, bg6).** `sceneryMesh.wgsl`
sharpens every card's alpha by its mip level so a far crown keeps its
coverage. The stash was rebuilt on today's branch with a per-mesh scale
for that sharpen (in `MeshParams.motion.w`). At 0 the blades vanish
entirely past ~20 m, at 0.5 they leave faint green specks, at 1 they are
the solid blocks: a 16 mm blade on a card is sub-pixel at bank distance,
so its mipped alpha is either all over the cutoff or all under it. No
sharpen setting gives a ragged edge. The next attempt needs a different
source, not tuning: a tile drawn as a clump silhouette (a few wide,
overlapping blade shapes, as the tree crowns' cards are) rather than
individual blades, or a shader fringe on the bank strip. Cost was flat
(±0.02 ms). Rebuilt and reverted; the stash is unchanged.

It found a real bug on the way: every route model had 1024 instance slots
and drew only the first 1024 of a longer list. On a synthetic 20 km course
the reed margin places 2868 pieces, so the reeds stopped ~7 km in.
`routeModelSlots` gives each model a slot per instance (44fb9b40; on `dev`
as `claude/fix-route-model-slots`).

### Per-pass cost on the phone (`ground-late`, `sprite-trees-off`, 2026-12-22)

The lab's per-pass timing (`GFX_PASS_TIMING=1`, reports/gfx/pt1) on the
phone chase: water 0.53 ms, kit meshes 0.51, TAA + post 0.35, then two
passes that paid for nothing on screen.

- `bank` 0.21 ms where the bank is a sliver at the horizon: the land plane
  beyond the strips is drawn first with no depth test, so it shaded the
  whole river before the water covered it. `ground-late` (experimental,
  from `basic`) draws it in its own pass after the opaque draws, on the far
  plane with a less-equal test, so it fills only what nothing else drew.
  GPU −4.4 % (gl1); the phone shots are pixel-identical, the others differ
  only by TAA history at edges (0.026 % with TAA off), lake course 237 the
  same (gl3).
- `scenery` 0.16–0.2 ms, resolution-independent, for 45 sprites: the
  pre-kit sprite flora. Skipped, the only loss was the pale ghost lumps on
  the canal banks. One compute pass for all eight culls, or the cull at the
  start of the frame, saved nothing (sc3, ce1). `sprite-trees-off`
  (experimental, from `basic`) leaves the foliage pools out: GPU −6.1 %
  (st1), course 61 unchanged but for reflection noise (st2).

Together about −10 % on every shot, the phone chase 2.48 → ~2.15 ms.

### A card far rung (`far-cards`, 2026-12-22)

Phase 2 left "a card-based far rung" open. On the canal (course 277) the
leaf-card trees turned into round lollipops at the 400 m handover, the CAD
`.far` rung (26 triangles). `build-tree-cards.mjs` now writes a fourth
rung, `<id>.far-cards.glb`, from the same skeleton: 56 cards scaled to the
crown, the card size grown as the budget falls. A first build (fc1) turned
a distant Lombardy poplar into a round tree, the cards wider than its
column; capped at 0.8 of the narrower crown radius (fc2) it went sparse,
so the count rises where the cap bites (fc3), and columns (poplars,
cypress, the pollard) keep the CAD rung after all (fc4). The other rungs
build byte for byte as before. ~200 triangles a tree; GPU +0.6 % on the
four shots (+21 k triangles).

### The ride start on `dev` (2026-12-22)

On the dev sync branch the ride-start check passes with the two start
flags (56-62 ms), but shows a second task of 123-136 ms some 750 ms after
the click, which it does not count. Profiled, it is the engine's `connect`
baking the #1601 shore field: two exact distance transforms over 1024²
(~28 ms each), the seed fills and the canopy splat, ~110 ms in all. Reading
the columns through a blocked transpose gained nothing in V8 (47 against
48 ms), nor did hoisting loads in the 1D pass, so the bake is as cheap as
an exact one gets on the main thread. The ways out change behaviour and
belong to #1601's owner: bake in a worker (the inputs are typed arrays), or
after the first frames, the water drawing without the field until then.
Along the way the enrichment's towpath and shore strips were made cheaper
(`pointAlong` from running lengths, towpath rays on a grid; d04228ef,
`claude/perf-towpath-index` off `dev`), exact by laws against the old code.

### The hull's reflection (`water-ssr-contact`, 2026-12-22)

With every flag on, `side-bank-overcast` showed the rower and the oar in
the water but not the white hull just above it. Leaving flags out (hr2,
hr4) pinned it on `boat-waterline`: the hull then sits on the drawn water,
its side only 0-16 cm high, and from the side the reflected ray passes it
inside the tight march's first step (0.6 m + 2 cm per metre of distance:
0.84 m from 12 m), whose first sample already lies above the hull. The old
20 cm lift had put the hull where that sample landed. `water-ssr-contact`
samples the ray at 0.2-0.8 of the first step before marching (`ssrProbe`,
CPU twin tested against a hull with a deck), on water within 60 m.
Debug-painting the hits (sc3) shows them filling the band under the hull.
What they mirror is the hull's shaded lower side, a darker band that seats
the shell in the water rather than a white stripe (sc2); chase views do not
change. +1.0 % GPU p50. First guess was `hull-contact`'s shade over the
mirror image: it was not the cause, but the shade now gives way over a
mirror hit (`hullContactOverMirror`), since it stands for hidden sky.

### Ghost trees at 320-400 m (far-rung cells, 2026-12-22)

`chase-bank-golden` showed a tree crown as a screen door of dots and a
poplar as a loose column of them, in every variant down to
`camera-framing` alone (nw3), so in the engine itself. At 320-400 m the
near rung dithers out per pixel and the far rung dithers in on the
inverted noise (#1184 FR1); the far rung chose its cells by their
nearest point, so a 120 m cell starting before 320 m and reaching into the
band was left to the near rung alone and its trees faded to nothing. The
far rung now drops only cells wholly nearer than its start
(`NearLimit.minFromFarthest`). Lab fr1: whole crowns. A fix, not a flag
(f12fa225; `claude/fix-far-rung-cells` off `dev`): it restores what #1184
FR1 states, a handover that "neither doubles nor thins the crown".

### Scrub dissolving into dots (`scrub-far`, 2026-12-22)

`phone-start-medium` showed whole crowns on the hill across the lake as a
screen door of dots, with `taa` on or off. Painting the fading pixels by
their model's draw limit (dot5) put them all on the 250 m detail rung:
`e09-alder-scrub`, filed as detail by its name though it stands 7 m
across. It faded over 200-250 m with nothing to take over, and a capture
or a still frame catches it mid-fade. (`taa` cannot smooth it: where the
dots are sparse, the neighbourhood clamp pulls each background pixel's
history back to background.)

`scrub-far` gives it a far rung (`build-scenery-far.mjs` now bakes one,
26 triangles) that takes over from where its 250 m mesh starts to fade,
out to the tier's far-tree distance; the mesh and its shadow stay detail.
Drawn to 400 m as a full mesh instead (sf1) it cost up to +740k
triangles and +0.9 ms on the desktop shots. As a far rung (sf3): within
noise on every shot, at most +17k triangles; the hill reads as scrub
instead of dots. With `far-cards` the scrub's card crown is 800
triangles and the same flag costs up to +0.49 ms (sf2), so the two
together want a lighter scrub card rung first.

A survey of every lab shot for fading pixels with no far rung under them
(dot6): the rest are the intended cross-fades, and on low (no far rungs)
hedges a few pixels tall, with no dots visible in the frame.

The far card rung's stems are now capped at four sides (`maxSides` in
`FAR_CARDS_RUNG`): each main limb was thickened past 0.2 m and so drawn
with nine. Scrub card crown 800 -> 500 triangles, oak 398 -> 308; with
`far-cards` and `scrub-far` on, up to -242k triangles and -0.18 ms on
the desktop shots, -0.03 ms on phone start, no visible change (fcs1).

Found on the way: `db666fa0` had swapped the image line of the tree and
reed card builders, so `bank-grass` shipped sampling the leaf atlas and
the tree builder failed. Fixed in b543821b; the card test names the tuft.

### Bare far banks on low (`low-far-trees`, 2026-12-22)

Basic and low had no far tree rung (`farTreeMetres: 0`), so every tree
was gone past 240 m and the banks beyond the first bridge stood bare.
`low-far-trees` gives those tiers the far rung out to 900 m (540 m at
their View distance), handing over at 192 m as the other tiers do
(`farTreeCapFor`). phone-chase-low (lf2, twice): +4k triangles, +0.005
ms, and the far banks carry trees. With `far-cards` the far crowns are
card rungs: +78k triangles, +0.08 ms (lf1), so on low the CAD rung is
the one to keep.

### Reflections cut short at the sides (`water-ssr-sides`, 2026-12-22)

`side-bank-overcast` showed the water under the trees at the left edge
mirroring sky, with a vertical line where the reflection began. The
screen-space reflection faded every hit over the outer 8 % of each edge.
A mirror ray off flat water climbs its own column, so a hit near a side
edge is still on screen; only the top, where the rays leave, needs the
wide fade. `water-ssr-sides` narrows the left and right fade to 2 %
(`ssrEdgeWeight`, a property test holds it to the old fade with the flag
off and never weaker with it on). ss1: the bank reflections reach the
edges on every shot with banks at the side (0.4-4.8 % of pixels), no hard
cut where a ray does leave sideways, water pass within noise.

Surveyed on the lake (course 237, ten phone points, sv237n) with and
without the three (`scrub-far`, `low-far-trees`, `water-ssr-sides`): no
page errors, 0-0.8 % of pixels change, -0.01 to +0.06 ms; at 0.35 the
scrub fills the banks by the bridge where single trees stood.
On the low tier (sv237l, sv237l2): `low-far-trees` turns the bare banks
either side of the bridge at 0.35 into woods for +3.5k triangles, GPU
within noise. With `far-cards` pinned on low it is +65k and +0.065 ms,
but `far-cards` starts at medium, so only a pinned lab set meets that.

### The GPU specs, run on the laptop (2026-12-22)

The CI GPU jobs are gated off until 2027-01-01, so the 46 `webgpu-*`
specs were run on the laptop (Vulkan, system Chromium, no retries).
13 failures were the machine: those specs launch Playwright's own headless
shell, which is not installed here (`npx playwright install
chromium-headless-shell`; installed, all 13 pass, one skips). Of the rest, four were stale or flaky specs,
fixed on this branch: `webgpu-bridge-traverse` and `webgpu-water-shadow`
expected the invented Charles arches the real crossings superseded
(d3a0becc, 30315a95); `webgpu-ride-conditions` read the WebGPU canvas
with drawImage outside its frame, and `webgpu-ride-ghost-visibility`
screenshotted before the compositor showed the masked frame (62ed8854).

Failing on `dev` as well, so not this branch's, and each a call for its
owner rather than a test to loosen (worktree run, reports/gfx/logs/gpu-dev.log):
- `webgpu-scenery-cull`: the demo route is 4,921 m, the spec needs > 6 km
  (the demo became the real Charles course).
- `webgpu-scenery-kit-budgets`: a forest costs 10 draw calls, budget 8
  (basic and medium).
- `webgpu-route-placements` (#449 AC9): the demo no longer carries its
  hand-authored extras (`b01-boathouse-new-england`); placements with
  curated tier-r kits replace them (`composePlacementsForRoute`).
- `webgpu-ride-recovery-drips`: 62 drip pixels, needs 80.
- `webgpu-ride-start-jank`: six main-thread tasks over 150 ms between
  the click and ready.
- ~~`webgpu-route-rebuild` (#753 FR5): late enrichment rebuilds the scene
  twice, not once.~~ Fixed (81b9f4fa; `claude/fix-route-line-race` off
  `dev`): a course's line is replaced in place while its first map-data
  request is out, and the store's guard compared the route object with
  itself, so the gate chain's answer landed as the traced line's and the
  right one replaced it. Requests now carry the key of the line they were
  sent for.

### Phase 7: Measurement upgrades, when needed

- `webgpu-ride-start-jank` (#729 FR6): the click's one long task fell from
  450 ms to 223-239 ms, still over the 150 ms budget. Its CPU profile showed
  ~320 ms of route layout, most of it nearest-course scans (159k queries on
  the demo, each over every segment). `courseIndex.ts` (8bde67ad, f7ff2c4a;
  `claude/perf-course-index` off `dev`) visits only the runs of segments
  whose box could hold the nearest. Answers are the scans' exactly (law
  tests; engine routes hash the same), and `toEngineRoute` on the demo takes
  222 ms instead of 772 ms in jsdom. What is left is the Row page's mount
  (~95 ms) and the layout (~130 ms) sharing one task; splitting them means
  laying the course out one task after the mount, which leaves `route` null
  for that task. Open decision.
  **Profiled again (2026-12-22, CDP sampling in the spec, jank2):** three
  long runs around the start. The hover prefetch's route enrichment (~196
  ms, before the click, so not counted) lost two parts that needed no
  decision (95e479c2; `claude/perf-enrichment-start` off `dev`): a
  point-at-distance walk from the course's start per segment end (~44 ms,
  now summed once and binary-searched, the same answers bit for bit) and
  the cache write (~26 ms, now on idle). The counted task (198-212 ms) is
  the Row page's mount and the `route` layout (~140 ms of it): the course
  index 28 ms, built form 25, land cover 16, then a dozen steps of 5-14 ms.
  No one step brings it under 150 ms; the split stays the decision.
  **Split behind a flag (2026-12-22, `ride-start-split`, off):** the Row
  page mounts and paints, then one task lays the course out (filling the
  engine-route cache) and the next mounts the scene host
  (`afterFirstPaint`). The click's task drops under 50 ms; the layout's own
  task was 148-152 ms, then 132-138 ms once `planBuiltForm` stopped
  measuring each building's course distance twice (db29160b, also
  `claude/perf-built-form-distance` off `dev`). The spec passes twice
  running with the flag. Turning it on by default is the decision left
  (the scene appears a frame later); so is the spec's own default, which
  still measures the unsplit start.
  With all 61 flags on (pace30) the split start's layout task is 162-177
  ms: the layout flags (`relief-wooded`, `osm-terraces`, `parkland`,
  `flat-horizon`, `wood-drawn-ground`) add work of their own. Frame pacing
  holds 5/5 with the deferred mount. Per flag (split on, one layout
  flag each, base 132-138 ms): `relief-wooded` 142, `wood-drawn-ground`
  142, `flat-horizon` 147, `parkland` 150, `osm-terraces` 153. The woodland
  planner walked every wood's lattice on the map before dropping points
  past its 400 m reach; it now clips each wood to the course's box grown
  by the reach (17e9471e, the same trees; `claude/perf-woodland-reach`
  off `dev`). All flags then: 152-174 ms, still over. Tried and not
  kept: shorter course-index runs (√n/2, √n/3, 8 segments): the visit
  count falls but the box scans grow; √n stays the fastest.
- `webgpu-scenery-kit-budgets` forest (#870 FR3): 10 sprite draws at the
  hero frame against a budget of 8, at basic and medium. The budget (24 Nov)
  predates the atlas growing from three to eight species (#917, 28 Nov);
  pools are one species × chunk. At that frame four chunks of the common
  species are in view, plus single trees of five rare species near chunk 11;
  three of the ten pools cull to zero trees and draw nothing. Merging
  species into one pool per chunk would meet the budget (species is per
  instance in the metadata) but loses the per-species drawn count #1184 FR6
  reports. Open decision: the budget, or the merge.
  **Fixed without either (2026-12-22, 4395f9d4; `claude/fix-forest-pool-range`
  off `dev`):** the three empty pools were lone rare trees just past the draw
  distance. The CPU took a pool by its sphere (camera within the draw
  distance plus the radius, twice a lone tree's height), the GPU keeps a tree
  only when its centre is within the draw distance in xz. Each foliage pool
  now carries the xz box of its trees' centres, and the CPU's test is the
  distance to it (`poolInRange`): conservative against the GPU's (a property
  test), exact for one tree. The budget spec passes 8/8; the per-species
  counts stay.
- Learned image-quality scores (CLIP-IQA, MUSIQ via `pyiqa`) next to the
  statistics, for a second opinion that is not hand-picked. **Tried (2026-12-21),
  not adopted:** `pyiqa` 0.1.17 on CPU torch 2.16 (CLIP-IQA no longer loads:
  it needs `torch.jit.load`). On the nine catalogue shots (reports/gfx/iqa1)
  MUSIQ, TOPIQ-NR and MANIQA all score the plain engine above the full stack
  on 9 of 9 (MUSIQ 67 → 55); NIQE prefers the stack on 8 of 9. Leave-one-out
  (loo1) puts TOPIQ's whole gap on `taa` (0.155 of 0.163), and the frames
  show why: without TAA the oar reflections stair-step and the trees
  sparkle. Models trained on photographs read aliasing as sharpness, so they
  rank the cleaner frame lower. Not a second opinion this renderer can use;
  NIQE alone agreed with the eye, and only weakly. The blind A/B page is
  the judge instead.
- Another route in the lab. Every shot and survey rides the demo route, a
  river; a lake draws through `waterPolygon` (the same `water.wgsl`, fed
  the same flags, but its own geometry) and has never been measured. A
  `GFX_ROUTE` needs a mocked rownative course and the water polygons
  from enrichment, as `visual/rr-regatta-routes.spec.ts` does.
  **Built (2026-12-21):** `GFX_ROUTE` rides a recorded course offline,
  signed in (a guest gets bundles only, #1574, which is why the first
  try drew the fallback). Its first survey of Lake Quinsigamond found a
  bug in every build: from 0.35 to 0.55 the boat rowed on grass. The
  lake's islands are bridged into the outer ring before the ear-clip, to
  the nearest shore vertex with no visibility test; on this narrow lake
  it sat across a spit, the bridge crossed the shore, and the clip lost
  48 of 228 ha. Bridges now go to the nearest vertex they can see,
  crossing no edge and passing through no vertex of the ring or of an
  island still to merge (`plan/waterPolygon.ts`, a bug fix, not a flag).
  The lake is whole (lake8); tests pin the spit case, any scatter of
  islands (property) and the real lake.
- A blind A/B page: two frames side by side, the rower picks one. That's the
  final judge for features the numbers disagree on. **Built (2026-12-21):**
  `npm run gfx:ab -- <runDir> <variantA> <variantB> [--seed n]` writes
  `<runDir>/ab-<seed>/index.html`; the frames are copied under neutral names,
  sides and order are shuffled by the seed, and the variants show only after
  "Show the result". Pages for the open art calls (`water-flat-strip`,
  `low-sun-lift`, dusk metering) are in `reports/gfx/decide/`.

## Phase 7: after the survey (added 2026-12-22)

Every recorded course that imports (1, 61, 153, 179, 237, 257, 277)
surveys clean with the full spec. The planned flags are built, folded into
the engine or dropped. What is left, by what it needs:

**Needs a decision.**
- Graduation: which experimental flags join the Graphics quality setting
  (table "2a" above, plus `bank-fringe` and `bank-grass`). Until then a
  user sees none of this work. Group 1 and the pixel-neutral rungs are
  prepared as one commit on the local branch
  `claude/graphics-graduate-group1` (15 flags, verify green, +0.02 to
  +0.06 ms per shot, reports/gfx/grad1): merge it to graduate them.
  `taa` is a second commit on `claude/graphics-graduate-taa`, on top of
  it: with both, the default frame is 0.06-0.10 ms cheaper on high and
  level on medium (grad2).
  `scrub-far`, `low-far-trees` and `water-ssr-sides` are the third step,
  on `claude/graphics-graduate-fixes`, on top of that.
  Group 4 (`meter-horizon`, `regional-trees`, `wake-natural`,
  `kit-textured`, `kit-weathering`) is on `claude/graphics-graduate-group4`.
  `highlight-hue` alone, the strongest change for its cost, is on
  `claude/graphics-graduate-highlight-hue` (2026-12-23, verify green; if
  group 4 is merged too, the ready count in graphicsFeatures.test.ts
  becomes 25).
- `kit-textured`, `terrain-splat`: textures on kit models and ground break
  the art direction's palette and no-texture rules (#1132). The next
  visible jump in the scenery is here.

**Needs a phone.**
- `dynamic-resolution`: the governor exists; its steps and hold times want
  a real Adreno/Mali device and a 10-minute thermal run.
- A phone tier in `RENDER_BUDGET`, measured on that device.
- TWA packaging and the download budget (KTX2, a per-route cap).

**Buildable, larger than a flag.**
- The rower figure (`crew_body.py`): not worth it now. It is already an
  anatomical loft (biceps belly, tapering forearm, calves, jointed fingers
  round the handle, #672); on phone medium the figure is ~90 px tall and
  shades 155-193 across a forearm. The face and the suit's folds are the
  only coarse parts, and no camera comes close enough to see them (the
  chase sits 7 m back; the cockpit looks forward, away from the rower).
- Waterline grass as geometry: blade cards are sub-pixel at bank distance
  (`bank-grass`). It needs a clump-silhouette tile, as the tree cards are.
  `bank-fringe` paints the band meanwhile. The design: the f48 cards cut
  from the reed tile (`REED_TILE` 11, `reedGen.mjs`), whose thin blades
  average away. A grass tile would paint a tuft, near solid in its lower
  half and splitting into blade tips above, so the mipped alpha keeps the
  base and the tips go ragged. The 4 x 3 atlas (`leafAtlas.mjs`) has no
  free slot: it needs a fourth row, which moves every card's v and so
  rebuilds every card GLB (`build-tree-cards.mjs`, `build-treeline-cards.mjs`)
  and grows the atlas by a third. Built without that (below): a card's
  material reads its own model's albedo, so the strip has its own texture.

**Checked and not needed.** Drawing the sky last (fails on the horizon
blend), a shorter SSR march (loses near reflections), the eight-tap
upscale (bandwidth bound), the far tower blocks on the Charles (full
models in haze), the near-water specks on 257 and phone-start (ripples
mirroring the sky), the white hull (the gelcoat mirrors the sky evenly;
the bow ball is there).

### Next large step: a spectrum slope texture for the water (`water-spectrum`)

The grazing-angle streaks are the twelve analytic trains foreshortened
edge-on; a continuous spectrum would soften them (see the slope study
above). A full FFT is more than a lake needs. Design: a compute pass
sums ~128 waves, their wave vectors on the integer lattice of a 64 m
tile (so it tiles) and their amplitudes from a fetch-limited (JONSWAP)
spectrum at the frame's wind, with seeded phases, into a 256² rgba16f
slope texture each frame (~4 M multiply-adds, well under 0.1 ms on a
phone GPU). The water fragment, with the flag, takes its train slope from
two samples of it at different scales and rotations (hiding the tile)
instead of `waterSlope`/`waterSlopeCrested`, scaled by the gust
`waveScale`/`chopScale`; vertex displacement stays analytic. Pure parts
first (`plan/waterSpectrum.ts`: the wave set, a CPU twin of the sum, a
property test that the texture tiles and that its slope variance matches
the spectrum's), then the pass.

Build it on `dev`'s water pass (`waterProgram.ts`). (Since the December
merges this branch has `dev`'s split water program, so that is here too.)
Also: `dev` now has its own water-motion compute work (#1600 horizon
panorama, #1601 shore field, #1602 Kelvin wedge and blade-ripple field in
`engine/waterMotion.ts`). A spectrum texture would sit beside those
passes and bindings, so agree it with whoever owns #1600-#1602 first; it
is an issue to open, not a branch to start alone.

The pure layer is built (2026-12-23): `plan/waterSpectrum.ts`.
`spectrumWaves` gives ~128 waves on the 64 m tile's lattice (so the sum
tiles), JONSWAP amplitudes at the wind and fetch with a cos² spread and
nothing upwind, deep-water dispersion, seeded phases, any one wave held
to 7.5 % of the slope variance (#734; unclamped the sets stay under
6.5 %). `slopeAt` is the CPU twin of the sum, `slopeVariance` its
analytic variance; property tests cover tiling, dispersion, the cap, the
peak and the sampled variance. It touches no pass or binding, so it
ports to `dev` as it is; the compute pass and the water fragment's two
samples wait for the agreement above.

The pass is built too, behind `water-spectrum` (experimental, off;
2026-12-23), on the split program: `engine/waterSpectrum.ts` sums the
set into a 256² (high+) / 128² tile with a mip chain each frame, run by
`waterMotion`; group 2 bindings 7-8 and `setSpectrum` carry it to the
fragment, which takes two samples (turned and shrunk) instead of the
trains wherever the tile is bound. The set is scaled to the trains'
slope variance, peaks at 5 m over 1.25-12.5 m and keeps the waves with
the most slope: ranked by height, long waves crowded out the short ones
and the water by the boat read as smooth swells (lab spec1, spec2).
Lab spec3: GPU +0.02-0.07 ms, no errors; the trains' bands are gone and
reflections wobble instead of streaking. Mid-distance water reads a
little oily, so it stays experimental. A Toksvig-style gain is in (the
tile keeps |s|² in b; the fragment scales each sample by |mean s|² /
mean |s|², 1 up close), but lab spec4 shows it is not the cause: it moves
mid-distance water by 3-5 grey levels and the swirls stay. They are the
8-12 m waves themselves, fully resolved there with nothing finer on
top. The set now peaks at 4.5 m over 1.25-7.5 m (spec5): smaller swirls,
a little less oily. Not worth trying: carrying the capillary octaves
(`water-capillary`) further out. They already fade by their pixel
footprint, and at 30-100 m they are sub-pixel, so they would only
alias. What is left of the look at mid-distance is the reflection
itself being sharp; softening it needs a blurred reflection there, which
is a larger change to judge by eye. Calming the reflection normal harder at
distance with the spectrum on (`water-far-calm` to 0.2 instead of 0.35,
lab spec6) changed nothing visible, so it was not kept. Nor did calming the
mirrored scenery's rays (SSR and panorama, spec7) or the spectrum's own
slope past 12 m (spec8): about 1 grey level each. Looked at again, the
swirls sit 5-15 m from the chase camera, around the boat, where nothing
is filtered or calmed: they are the 4-7 m waves themselves mirroring a
smooth sky. Whether that reads better or worse than the trains is a
call to make by eye (gallery milestone 149, `reports/gfx/spec5/b/`
against `reports/gfx/spec1/a/`), not a defect to fix. Lakes get it too: the lake pass is the
`waterPass` that `waterMotion` connects (lab speclake, route 1: +0.08
ms). Not yet agreed with the
#1600-#1602 owners; raise it with them before it goes to `dev`.

### Regional trees (`regional-trees`, added 2026-12-23)

The owner allowed models that fit the region. The kit already held olive,
stone pine, live oak, palm, beech, lime, horse chestnut, birch, American
sycamore and red maple, and nothing chose them: every course planted the
same English oak, London plane and eastern white pine. `scenery/treeClimate.ts`
reads the course midpoint against coarse boxes (tropical, na-west, na-south,
na-east, boreal, mediterranean, continental, oceanic, other) and swaps each
generic tree for local ones, for the bank trees and the woods' trees.
Lab (rt-1, rt-277): +0.01-0.04 ms, +6-23k triangles (the new species are a
little heavier); the canal at 277 shows mixed crowns where it had a row of
like oaks. Recorded for the lab since: 72 (Benderson Park, Sarasota) and 243 (Tiber
above Rome). rt-72 and rt-243: live oaks and a palm in Florida, olive and
stone pine crowns on the Tiber, and cheaper there (-5k to -35k triangles,
-0.01 to -0.04 ms). Experimental, from basic. Tropical broadleaves came
with `e32-rain-tree`. The dry belt (`arid`, 2026-12-23): the Middle East,
Iran and Pakistan, and North Africa south of 30 degrees N (Aswan; Cairo
stays Mediterranean) plant palm, olive and umbrella thorn, no new model,
and its summer grass is the driest (0.8). Lab arid0/arid1 (277 as `arid`):
straw banks, olive and thorn crowns, GPU level. Then (same day) temperate South America
(`south-america`: the Rio de la Plata, southern Brazil, central Chile)
plants gums, planes and Lombardy poplars (sam1, GPU level), and the
Indo-Gangetic plain north of the tropic (Delhi, Lucknow) joins the
tropical set (rain tree, palm) instead of oaks. The palm itself was rebuilt the same day
(e15): it was a pole with nine stiff sticks, now a leaning faceted trunk
and twelve arching fronds of three blades each, at 924 triangles and 16 KB
(was 1,600 and 25 KB plus a 17 KB LOD1; the hq rung 230 KB to 94 KB).
Lab palm0/palm1: GPU level, the crown reads as a palm. The weeping willow
(e02, its autumn variant, the bare e22) followed: two ellipsoids became a
dome with a curtain of sixteen drapes hanging almost to the ground, at
1,000 triangles with no LOD1 needed (was 1,672 plus a 546-triangle LOD1;
the trunk is a twelve-sided prism, the round cone alone was 650). Lab wilc0/wilc1, the spec without foliage-cards (which draws its own
willow): GPU level, and the tree reads as a willow rather than a blob.
The pollarded willow (e12) was a tapered block with thin sticks standing
straight up; now a stout trunk, a knuckle head and 22 whips fanning out
(1,174 triangles, lab pol0/pol1 GPU level). `treeSpeciesModelHeight.test`
now holds every `modelHeightM` to its shipped GLB within 10 %: it caught
the pollard and the rebuilt palm, which had been planted 15 % too tall. The
reed-bed clump (e11), on every bank margin, was sixteen 20 mm upright
sticks; now a fan of leaning stems with arching blades and nodding buff
plumes, 672 triangles (was 396). Lab reed0/reed1: GPU level on all eleven
shots, scene triangles +0.3-0.8 %.

On 243 the Tiber looks very wide, with trees low on the far water. Not
the lab's flat 110 m elevation answer: serving the bundle's own water
level (16-21 m) changed nothing (rt2-243), so the terrain follows the
bundle. The near bank is a low grass bank with its trees reflected; whether
the far side is right needs a look from above. Open, unconfirmed.

### Textures where they show (`kit-weathering`, added 2026-12-23)

The owner allowed textures. A diagnostic (reports/gfx/mat-dbg, atlas
surfaces painted magenta) showed the Poly Haven material atlas (#1194) is
already on every kit building and concrete bridge in the shots, yet the
walls read flat: brick and render grain is below a pixel past ~50 m. So the
texture work that shows is metre-scale: `scenery/kitWeathering.ts` adds rain
streaks, patchy render and formwork joints on decks, each fading below a
pixel. Lab kw1: +0.00-0.04 ms; subtle, natural streaking on the walls.
Experimental, from low. Next for textures: near-field detail where the
camera is close (bank ground at the boat, the boat itself).

### A bank edge at the waterline (`bank-berm`, added 2026-12-23)

From the water every flat bank meets the river flush (BANK_LIFT_METRES is
0.1 m), so towns look flooded (bow-crew-midday). `bank-berm` lays a kit
tile end to end along the bare and wooded margin runs.

First try (lab bb1): the kit's f01 earth cut, squashed. It reads as an
orange wall: the axis swap (CAD -Y becomes +Z, which placement faces at
the water) turned its vertical back to the river.

Now (lab bb2): a new kit model, `f49-grassy-berm`, 48 triangles: toe
0.25 m under the water, a wet-earth band, a grass slope to a 0.6 m crest,
a long back slope under the ground. The toe sits at the waterline, the
clearance rules measure it by its water side (`WATER_FACING_STRIP_IDS`),
and the grass margin stands on its crest (`bermHeightAt`, tested against
the footprint). +0.00-0.04 ms, up to +30k triangles; a low grass rim along
the waterline, subtle past 100 m. Experimental, in the lab's standard set.
Kit note: CadQuery is not installed on the laptop; a throwaway venv
(`uv venv -p 3.12`, `uv pip install cadquery trimesh numpy`) builds it,
and `npm run build:assets` rewrites unrelated tier-e LOD1 files and the
palette, which must not be committed with a new model.
### A tropical broadleaf (`e32-rain-tree`, added 2026-12-23)

Under `regional-trees` the tropics had only the palm and the live oak. The
rain tree (*Samanea saman*) is the shade tree of tropical riverbanks: a
short trunk forking low into a domed crown ~26 m wide, 18 m high. Built
like every kit tree: CadQuery recipe (`tier_e.py` e32, all rungs) and a
leaf-card tree (`build-tree-cards.mjs`, broadleaf tiles). Every temperate
broadleaf becomes it, the palm or the live oak in the tropics. No
rownative course lies in the tropics (the nearest is Sarasota, 27 N), so
lab rain1 widened the tropical box to 28 degrees for the run only: wide
umbrella crowns along the bank, GPU unchanged. Adding a tree touches
`barkMaterials.ts`, `vegetationPalette.ts`, `treeSpeciesScale.ts`
(height via `scripts/measure-glb.mjs`), `core.py`'s bark maps and
`externalize-bark-textures.mjs`; regenerate `palette.json` from a clean
worktree, since `build:assets` rewrites unrelated files.

### The phone sky (`meter-horizon`, added 2026-12-23)

Every lab run since the first had the portrait phone sky flat grey
(reports/gfx/sky1-3; bisected to `water-body` and `sky-world`, each alone).
The auto-exposure meter skips the top 40% of the frame as sky; a portrait
frame puts the horizon 27% down, so it metered only the water under the
camera, and the darker `water-body` water pushed the exposure to its
+0.7 EV clamp. `meter-horizon` meters the band of view angles 1-35 degrees
below the horizon (`meterBand`), only where that band starts above the
fixed one, so landscape frames are unchanged. Lab mh3: phone skies blue,
the frames ~0.6 EV darker (the first band, +3 to -25 degrees, was 0.9 EV
darker, mh1), landscape shots identical, the high-camera dawn shot darker
and warmer. GPU unchanged. A candidate to graduate early: it fixes the
main use case's sky and costs nothing.

### The dawn mist reaches the GPU (2026-12-23, also `claude/fix-dawn-mist-upload` off dev)

Not a flag: two fixes to shipped code. `applyLighting` packed the
36-float lighting block into a 32-float scratch, so the mist lane
(#1133 FR3) never left the CPU and dawn never had its mist. Uploaded,
the mist hid the whole scene (mist1): `DAWN_MIST_DENSITY` 0.02/m is 86 %
at 100 m against its documented "about half-opaque by 100 m"; 0.007 is
that half (mist2: a veil on the water, the low bank fading into it, no
errors). Both commits are on their own branch off `dev` too, where two
`loadTodaysWorkoutButton` tests already fail without them.

### Where the full spec's cost sits (2026-12-23, abl1/perf1)

The full 93-flag spec against no flags, laptop GPU p50: phone-chase-low
0.99 to 1.68 ms, phone-chase-medium 1.47 to 2.43, phone-start-medium 1.31
to 2.49, chase-bridge-midday 2.71 to 4.21. Leaving one group out at a time
(phone-chase-low / -medium, ms saved):

| Group left out | low | medium |
|---|---|---|
| water (all `water-*` but SSR) | 0.19 | 0.28 |
| SSR (`water-ssr-*`, `water-reflections`) | 0.16 | 0.22 |
| sky (`sky-*`, `low-clouds`) | 0.14 | 0.16 |
| trees and cards | 0.04 | 0.14 |
| kit models | 0.07 | 0.10 |
| bank | 0.02 | 0.04 |
| post (`highlight-hue`, `meter-horizon`, ...) | -0.05 | -0.06 |
| TAA | 0.31 (lab forces it; its tier starts at medium) | -0.02 |

No single group dominates; the water and its reflections are about half
the added cost. A phone tier's budget should be cut there first (fewer
`water-*` layers below medium), measured on the device.

### `wake-world-noise` (2026-12-23, experimental, basic)

Seen in a live phone row (pm1): the stern wake was a string of round soft
blobs. Two causes. Each patch drew its own rotated noise layout, so every
patch showed its own outline; and at 4.5 m/s a pair every 0.07 s lands
0.32 m apart while a young natural patch's soft core is ~0.1 m, so they
never overlapped. With the flag the break-up noise is sampled on the
water (8 cells/m, one field the patches share), and with `wake-natural`
the spawn interval halves to 0.035 s (~115 live of the 256 pool; the 3 s
launch trail keeps the old rate, it would overflow). World noise alone
(ww1) changed little; with the denser spawn (ww2) the wake is one
continuous streak of foam. GPU +0.02 to +0.07 ms, 0 errors.

### `highlight-hue` (2026-12-23, experimental, low)

The real reason the skies read grey. The composite's grading LUT clamps
each channel to [0, 1] before the ACES curve, so any colour brighter than
1 (most skies) clipped channel by channel toward white and lost its hue;
ACES and the vignette then bring that white down to about 187/255. A red
debug paint of 4.0 came out as (187, 0, 0) (dbg-sc3). `highlightCompress`
eases the brightest channel under 1 above a 0.8 knee and scales the
others with it, so the colour keeps its ratios; everything under the knee
is untouched. A CPU twin in `postFxMath` carries the laws (identity under
the knee, at most 1, ratios kept, monotonic). Lab hh1: midday goes from a
pale cyan-white to a deep blue with white clouds (sky top 163,189,190 to
120,155,189), dusk gets its orange glow back, golden and dawn warm up a
little, the low phone sky gains a little colour; GPU level on every shot,
0 errors. The strongest single change in the series for its cost; a
candidate to graduate early.

### `sky-chroma` (2026-12-23, experimental, low)

At golden hour `sky-world`'s gradient ran from a peach horizon to a
zenith still 86 % night navy; the two are nearly opposite hues, so a
straight mix cancelled them to grey part-way up. `skyChromaMix` mixes
brightness and colour apart and keeps the colour's strength at the two
ends' blend (at most 4x, so the hue's hand-over stays soft); a CPU mirror
carries the laws (ends exact, brightness kept, never less colour than the
straight mix). It is shared by all nine `SKY_COLOUR_WGSL` users (sky,
clouds' haze, fog, water), so the switch rides in the lighting block's
free `mist.w` lane rather than a constant in each pass. Lab sc1:
chase-bank-golden goes from grey to a pale blue with its clouds standing
out; midday and dusk unchanged; GPU +0.05-0.08 ms (noise). The low phone
shot's sky stayed grey because of the LUT clamp below (`highlight-hue`),
not the gradient.

Re-measured with `highlight-hue` on (sc2): `sky-chroma` then changes
almost nothing on golden, dusk, midday or the low phone sky. Most of what
sc1 credited to it was the LUT clamp. Keep it experimental; do not
graduate it on sc1's evidence. `highlight-hue` is the one that matters.

### Any course as another climate (`GFX_CLIMATE`, 2026-12-23)

No recorded course lies in Australia, East Asia or southern Africa, so
the regional trees and `ground-climate` were checked by editing the
climate table for a run. `GFX_CLIMATE=<climate>` now does it through a
test seam (`climateOverride`, nothing in production): clim1 rode
Heerenveen's canal as `australia`, gums along the dike over dry grass.

### Dry-climate grass (`ground-climate`, 2026-12-23)

With the trees regional, the ground still read as an English lawn
everywhere. `groundDrynessFor` gives each climate a summer dryness
(Mediterranean 0.45, California 0.55, Australia 0.6, South Africa 0.65,
the Gulf 0.15, the rest 0), the engine route carries it, and with the flag
the bank, its long fringe and the kit's green turf mix toward straw at
the grass's own brightness. Lab: on the lake courses the bank is too far
to show through the haze (gc1/gc2 confirmed the shader path with a debug
paint); gc8 rode Heerenveen's canal with a borrowed 0.45: the dike turns
olive-straw, the reeds stay green, GPU level, no errors. The first pass
(a multiply by the dry tint) moved the dike by only +6 in red; a straw
target at the grass's own luminance is what made it read.

### Southern Africa's umbrella thorn (`regional-trees`, 2026-12-23)

`southern-africa` (35-23.5 S, 15-33 E: Roodeplaat, Misverstand) plants
`e36-umbrella-thorn` (10 m, one thin flat canopy 15 m across) with the
river red gum for height, as South Africa's planted gums give it;
willows and pines stay, and north of the tropic (Harare) stays tropical.
Lab aca1 (Seattle's course with the box moved over it for the run): the
low flat crowns replace the firs, GPU level, no errors. With it every
major rowing region has trees of its own.

### East Asia's zelkova (`regional-trees`, 2026-12-23)

`east-asia` (23.5-46 N, 100-146 E: Toda, the Huangpu, Chungju) plants
`e35-japanese-zelkova` (keyaki, 20 m: a vase of upswept limbs, narrow
below and broad on top) for the European and American broadleaves; the
plane stays beside it (Shanghai's avenues), with willows and pines. Lab
zel1 (Seattle's course with the box moved over it for the run): the vase
crowns stand where the firs did, GPU level, no errors. It has no autumn
kit variant; the seasonal crown tint still turns it. Southern Africa
followed (above).

### Australia's gums (`regional-trees`, 2026-12-23)

Australian courses (Penrith, the Yarra, the Swan) had no climate and drew
the English oak. `australia` (44-23.5 S, 112-154 E) plants
`e34-river-red-gum`, a new kit eucalypt (24 m, a pale trunk under an open
crown of separate grey-green clumps), for every European and American
broadleaf; willows and pines stay, New Zealand keeps the generic set. No
Australian course is recorded, so gum2 rode Seattle's with the box moved
over it for that run: the gum replaces the firs, no errors, GPU level.
East Asia followed (below); southern Africa is left.

### One streak behind the stern (`wake-natural`, 2026-12-23)

Live phone captures still showed two pale lines behind the shell. Pass
skips (pd-*) put them on the wake, not the puddles: the stern pair
spawned at +/-0.45 m, a hull's width four times over. With the flag it
spawns at +/-0.08 m, and the wash is one narrow streak (mo7).

### The sky's horizon, off centre (`sky-offcentre-ray`, 2026-12-23)

A live capture of every shot (mo6) showed a hard band of saturated
horizon glow over the land at dusk. Skipping passes (dk-*) traced it to
the sky: the HUD's insets shift the projection off centre, the lean sky
shader already built its model ray with that shift, and `sky.wgsl` on
high and up, and the cloud deck on every tier, did not, so their horizon
stood above the drawn one. `skyRayAt` adds the shift behind the flag;
the clouds take the same ray. Lab so1: the band is gone and the glow sits
on the horizon behind the trees, the clouds move down with it, GPU level,
no errors. A candidate for the next graduation group, from basic.

### Where the plan stands (2026-12-23)

The planned flags are spent: `aerial-perspective`, `terrain-heightmap`
and `terrain-splat` are in the engine outside their flags (`applyFog`;
bank relief and horizon landforms; `bank-detail`, the earthy shore band
and `ground-photo`), `tonemap-agx` and per-leaf `foliage-wind` were
measured and dropped, and `kit-textured` is built. What is left needs the
owner or a phone: graduation (group 4, below), `dynamic-resolution` and
a phone tier (a device run), TWA packaging, and `water-spectrum` (agree
it with #1600-#1602 first).

Group 4 is prepared on `claude/graphics-graduate-group4`, not merged:
`meter-horizon` and `regional-trees` from basic, `wake-natural`,
`kit-textured` and `kit-weathering` from low. Each measured +0.00 to
+0.04 ms (mh3, rain1/df1, mo3, kt1, kw1); verify green on the branch.

### The authored buildings in the photo atlas (`kit-textured`, 2026-12-23)

The OSM kit buildings and the masonry bridges took the material atlas
(#1194 FR5); the authored ones did not. `KIT_MODEL_MATERIAL` lists 30
boathouses, quays, regional tier-d houses and masonry landmarks with the
material each recipe paints (brick terrace: brick under slate; Dutch canal
house: brick under tile; panelák: concrete), packed into the paint lane
the bridges use. Lab kt1: GPU level, no errors, the walls in frame take a
grain; modest, since those buildings are small in every shot. The flag was
`planned`; it is now experimental from `low`.

### A shell's wake, seen rowing (`wake-natural`, 2026-12-23)

Frozen shots never show the wake: the boat stands still. A `GFX_MOTION=1`
capture of the demo row (mo1) did, and it was the most visible flaw in the
phone chase view: a 2.6 m band of white blots behind the single, drawn by
the wake particles (`GFX_SKIP_PASSES=wake` removed it). `wake-natural` had
only thinned their alpha; it now also takes 0.4 of their radius and 0.3
of the alpha, leaving two faint narrow traces (mo3). Judge wake and
puddle changes with GFX_MOTION from now on.

### The Pacific Northwest: Douglas fir (`regional-trees`, added 2026-12-23)

Of rownative's 169 courses with a position, four (all Seattle) fell in no
climate box and drew the generic oak and plane. `na-pacific` (42-60 N,
135-116 W) swaps them for `e33-douglas-fir`, a new kit conifer built with
`build_scenery.py` (36 m, a clear lower trunk, eight drooping tiers and a
leader; cards from `build-tree-cards.mjs`, coniferous bark), and the field
maple for bigleaf maple. Lab df1 on course 237 (Lake Washington): the far
shore stands in spires as a Northwest shore does, GPU level, no errors.
Every course with a position now has a climate.

### A masonry abutment (`kit-bridge-detail`, 2026-12-23)

Where a mapped span lands on the bank (#1323) the abutment (`c25`) was
one stone box: from the water, a flat brown wall under the deck. Under
`kit-bridge-detail` it is masonry, a pale plinth, dressed quoins, four
projecting courses, a string course and a coping, in the same envelope;
144 triangles. Lab abut1 at the Eliot Bridge: the quoins and plinth frame
the wall; GPU level. Head-on the courses first barely showed; in the
pale dressed stone, thinner and 50 mm prouder (abut3), they read as
faint course lines, not stripes.
A stone toe along the embankment's batters (0.7 m kerb, 32 triangles)
was tried the same day and dropped: at the bridge in abut2 it showed as
a faint line at most, hidden by the bank's grass margin, and it would
have needed `ramp-turf` to regrass by colour instead of the whole wedge.
What does show is the embankment's end face, either side of the
abutment: a bare green trapezoid 6 m tall. That got stone wing walls
instead (a slab 150 mm proud of the face, pale coping along the sloping
edges, 44 triangles), and `ramp-turf` now regrasses only the algae-green
vertices (`regrassColours`). Lab abut4: the bridge end reads as masonry,
GPU level.

### Dunster House rebuilt to the real building (2026-12-23)

The venue's `r-142-dunster-house-tower` was a windowless brick box with a
white cap. It is rebuilt by hand in `tier_r.py` under the same id: sash
windows on every face, a hipped slate roof with dormers, a white cornice,
and the river-front clock tower after Tom Tower with an octagonal lantern
and a red ogee dome; same envelope, tier R's own swatches, marked
`upAxis` Y so `scenery-upright.mjs` leaves it standing. 11k tris, 113 KB
(was 21.5 KB). It stands on the right bank 57 m back, where no survey view
looked: the lab JSON now records each venue placement (`scenery.composed`)
and `GFX_ORBIT` swings the camera, so chase with `GFX_ORBIT=60` at 0.469
frames it (dun8/dun9). GPU level (1.69 ms both).

### Newell Boat House, and venue landmarks facing the river (`venue-facing`, 2026-12-23)

Newell (r-153) was a pale box under a beige roof; it is built by hand
now: red brick, a steep slate roof with two cross-gables toward the river,
four boat-bay doors at water level, two chimneys, the dock. 3.8k tris,
46 KB.

The lab showed its back to the water, and the cause covers all of tier R:
the generator draws a venue model's water side on glTF -Z (the granite
seawall's stone at -Z, its grass at +Z), while `placeFurniture` turns a
bank model's +Z to the river. `venue-facing` (off by default) adds half a
turn to tier-r bank entries in `composeCourseExtras`; the hand-built
Newell, Dunster and Harvard house keep the generator's convention. Lab
vf1: Newell's gables and bays and Dunster's clock face the water, GPU
unchanged. Candidate for graduation with `landmark-clear`.
Course 1 (Lake Quinsigamond, vf2, GFX_ORBIT ±60): its tier-r models stand
120–204 m off the line (the round finish tower, the granite riprap); the
flag changes nothing visible there and nothing breaks, GPU level.

### Buildings out of the drawn lake (`lake-clear`, 2026-12-23)

Route models were rejected on water against the racing strip only; on a
lake course the drawn water is the lake polygon, much wider, and a block
of flats on Lake Quinsigamond stood with its front in the lake.
`lake-clear` (off by default) also tests the drawn lake: a model whose
centre is in it goes, and an OSM building any point of whose footprint
rim reaches into it. Shore trees stay. Lab lk1: the block is gone, the
shore trees behind it show, GPU level.

### Ten club boathouses from one recipe (2026-12-23)

The club boathouses of the 2026-11 generated run (courses 102, 104, 106,
109, 115, 117, 146, 149, 150, 168) were plain boxes under a roof, 120 to
1,224 triangles. `_club_boathouse` in `tier_r.py` rebuilds each from its
old envelope and colours: one or two storeys by height, white-framed boat
bays on the water side (glTF -Z, the convention `venue-facing` turns to
the river), windows round it, a hipped roof, the dock on posts with
finger piers where it runs long. Footprints within 0.24 m, tier R's
swatches unchanged, 1.1k-5.2k tris, 24-64 KB. Only course 1's Donahue
(179 m off the line) has a lab fixture; it shows its windows and, with
`venue-facing`, a bay to the water; GPU level. The small Cape Cod shed
(r-126) is left as it was.

The Harvard house towers of courses 125 and 166 (500-600 triangles) take
the r-153 recipe sized to their envelopes (40 x 14 x 39 m, 25.4 x 14.5 x
40 m); no lab fixture for either course. The next crudest of that run,
rebuilt the same day in their envelopes and colours: the Aarlanderveen
polder mill (r-140, lattice sails to the water), the white Alster villas
(r-123/124, portico to the water), the Saratoga monument (r-143) and the
Vysehrad basilica on its rock (r-14); 0.5-2.7k tris, 10-36 KB. No lab
fixture for those courses either: checked as models, not in a frame.

Open (2026-12-23): on the Seekonk courses the lab drew none of venue
v-90's landmarks. With course 104's OSM recorded (`record-osm-fixtures.ts
104`, kept untracked), `GFX_FOCUS=r-104-seekonk-boat-club-boathouse`
found no instance, nor r-109-narragansett-boat-club on 109. Yet
`resolveAnchorsOnRoute` on a curve through 104's gate centres places all
nine v-90 anchors (the boathouse left, 30 m, 2.4 km along). So the drop is
later, in the import or placement, not in the anchors. To find it:
record 104 again (Overpass answered 502 three times on the retry) and
capture it without `GFX_FOCUS`, then read `scenery.composed` and
`route.rejectedOnWater`.

Found (reports/gfx/r104c-e, temporary probes not committed): all nine are
composed, then `placeCourse` takes every one out on water, with the
course's own finish towers, gantry legs, flagpoles and distance posts: 26
items. Each stands 2 m past its own station's measured shore, yet 5-309 m
inside the water footprint. The measured widths are right (the Seekonk is
360-610 m wide there by OSM's coastline; the generated boathouse anchor
itself lies in the river, 117 m from the west shore), but the shore jumps
from station to station on that irregular river (306 m, then 476 m a
percent later), and a neighbour's wider water covers the item.

`bank-ashore` (off by default, `pushAshore.ts`) moves such a bank item
outward, away from the route, until its footprint stands on land (2 m
steps, up to 150 m) instead of dropping it; waterside and afloat pieces
are left alone. Lab ba1: the Seekonk boathouse is placed, GPU level.
Candidate for graduation with `venue-facing`.
Regression check (ba2, ba3): on the Charles demo and course 1 the flag
changes nothing (frames equal but for TAA noise, GPU level; one chase
capture's 2,392 -> 2,020 instances was streaming timing, four repeat
captures all draw 2,392).

### A landmark hidden by its own stand-in (`landmark-clear`, 2026-12-23)

A venue model is snapped onto the OSM feature it depicts, and the OSM
building there was drawn as well, from the generic `tier-d-osm` kit. On
the Charles a long generic block stood on Newell Boat House's footprint
at the waterline and hid the boathouse. Behind `landmark-clear`
(experimental, from basic) an OSM kit building whose centre lies inside a
placed tier-R bank model's footprint rectangle (turned with it, not its circle, so a long treeline or riprap keeps the houses beside it) is not drawn (`landmarkClear.ts`).
Lab lc1: the boathouse shows; one instance fewer, GPU level (2.84 ms).
Newell's own model (a plain brick box under a beige roof) is next.

### The Charles venue's Harvard house (2026-12-23)

`r-153-harvard-house-tower`, the venue's generic Harvard house (its name
too ambiguous for `snap-osm.mjs` to put on one building), was a windowless
salmon box with a white cap, large on the left of `bow-crew-midday`.
Dunster's recipe is now `_harvard_house` (width, tower position, cap):
this one is 30 m long, its tower rising from the roof under a blue cupola
as on Lowell House, so it does not read as a second Dunster. 9.1k tris,
97 KB (was 13.8 KB); `bow-crew-midday` 4.03 to 4.05 ms (ch1/ch2).

### Lamps lit at dusk (`town-furniture`, 2026-12-23)

The town lamp's lantern glass lights with the same hour glow as the
windows: the decoder codes the lamp post's `LANTERN` vertices uv.z −1
(`markLampGlass`) and the shader adds a warm light, dark at midday. At
the lab's dusk preset the lantern reads warm, (201, 175, 152), not cream;
GPU level. It lights no ground around it: there are no point lights, and
a light pool would need them or a decal.

### A deck you can see from under it (`kit-bridge-detail`, 2026-12-23)

Under the Eliot Bridge on the demo course (a mapped crossing that falls
back to the steel cantilever, `c08`) the deck overhead drew at RGB
(9, 11, 14). The model is all near-black painted steel (`CANT_STEEL`),
and a face turned down has only the ground ambient. A bounce term for
down-facing faces (`soffit-bounce`, tried) lifted it only to (15, 20,
26), since it scales by that colour. Under `kit-bridge-detail` the deck
is a concrete slab on four steel girders instead: a light soffit between
dark strips, (60, 54, 47); GPU level. Other near-black kit spans (the
cable colour on c09/c10 is only cables) are worth the same look.

### Street furniture on a town reach (`town-furniture`, added 2026-12-23)

The kit's lamp post, park bench and litter bin (f37-f39) were built for
#216 and never placed. Behind `town-furniture` (experimental, medium up)
each bank of a residential or commercial reach gets a lamp every 30 m, a
bench facing the water every ~90 m and a bin beside every other bench,
in the furniture band behind the bank edge's walls and steps
(`scenery/townFurniture.ts`, placed by `computePlacements` outside the
ceiling's thinning). 20 m along the course either side of a mapped
bridge stays clear; the engine's ramp cull covers mapped approaches. Lab
town1-3 on the demo course: lamps along the far bank and a bench by the
bridge, GPU unchanged (2.43 / 3.11 ms). The lamp and bench by the Eliot
Bridge stand between its approach embankment (54 m, running along the
bank, which the ramp cull keeps them off) and the water, where a towpath
passes a ramp.
The lamp itself was then rebuilt in place (only this flag places it): a
period embankment lamp with an octagonal plinth, tapered column, collar
and a four-sided lantern under a cap and finial, 204 triangles and
6.5 KB against the old cone-and-box's 1,955 and a 124 KB HQ rung.
The bin followed: a cast-iron street bin (tapered octagonal body, hoop
bands, a pointed lid raised on posts over the litter slot), 260
triangles and 5.6 KB against a cylinder-and-egg of 12 KB (HQ 65 KB).

### Spruce and bald cypress (`regional-trees`, added 2026-12-23)

Two climates lacked their characteristic tree. `e37-norway-spruce` (30 m,
thirteen drooping tiers from near the ground to a slim spire) goes to
boreal (with birch and Scots pine) and continental (beside the pine);
`e38-bald-cypress` (25 m, a buttressed foot under a flat crown of
feathery layers) to na-south, with the live oak, in place of the
Lombardy poplar. Lab clim-boreal / clim-na-south and `GFX_FOCUS` on
each: GPU level (3.05-3.31 ms), no errors. Neither needs an authored
autumn rung: the decode worker tints and thins every crown not on
`EVERGREEN_KIT_IDS` by season, so the cypress (a deciduous conifer, left
off it) turns in autumn and goes bare in winter, and the spruce (on it)
stays green.

### Photographed ground grain (`ground-photo`, added 2026-12-23)

The first photo texture on the land. `scripts/build_ground_detail.py` turns
Poly Haven's CC0 `leafy_grass` and `brown_mud_02` into a 512 px grey detail
map (luminance high-passed, centred on 0.5: R grass, G earth) that
multiplies the bank and ground colour at 2.4 m and, turned 0.83 rad, 8.9 m,
grass inland and wet earth at the water, so the biome palette keeps the
hue and the 24-colour rule holds. Mipmapped, bound with the bank atlas
standing in until it loads (`groundDetailLoader`). Lab gp1: GPU unchanged,
and next to no visible change: the land the chase and phone cameras see
is 20 m and more away, where the mips average the grain to 0.5 (gain x6,
gpdbg, proves it loads and lands). Left experimental and out of the lab
set; it is the base for close views (cockpit, a landing stage) and for
`terrain-splat`. The bank's diagonal bands in those shots are the mower
stripes and crop rows, not aliasing: a mipmapped bank atlas (tried, am1)
changed nothing and was dropped.

### Tried and dropped: an overcast deck with structure (2026-12-23)

Overcast's cover shift (0.47) saturates the deck's dark core everywhere, so
the deck is one shade. An `overcast-deck` branch in `WORLD_CLOUDS_WGSL` gave
heavy cover a core of its own (density window 0.45-0.85, measured with a
binary paint in reports/gfx/oddbg5, where the overcast density runs 0.3-0.9),
broad swathes, lighter rifts and a shorter haze fade. Labs od1-od6, +0.03 ms:
a uniformly darker deck is cancelled by auto-exposure, and the overcast
sky the shots see is the low band within ~15 degrees of the horizon, where
the haze and the deck's foreshortening leave one wisp of structure even at a
0.3 core shade. A lower deck (450 m, od7) did not change that either. The
reason is the tone curve: an overcast sky is 2-3 EV brighter than the land,
so with the land exposed right it sits in the shoulder (170-200 grey), where
a 2x change in the deck is a few levels. That is also what a camera does: a
well-exposed overcast scene has a near-white, featureless sky. Not a defect;
closed.

## Risks

- **Download size on mobile.** Textures multiply bytes. KTX2/Basis, streaming
  and per-tier texture sizes are required from the first textured asset.
- **Fill rate on phones.** Alpha-tested foliage and TAA are the expensive
  parts. They need `dynamic-resolution` and per-tier density.
- **Art-direction drift.** Three looks in one frame was the problem #1132
  fixed. Graduate features biome by biome, not one object at a time.
- **Metric gaming.** More edges is not more realism. The contact sheet and a
  person's eye decide. The numbers catch regressions and confirm direction.

### Realism against photographs, and `grade-contrast` (2026-12-23)

With the 24 reference photos in place, `gfx:report` scores every frame's
realism (RMS z-score over seven image metrics against the photos; 0 is
"statistically like them"). The plain engine against the stack of
2026-12-21 (reports/gfx/baseline-2026-12-21): **1.77 -> 1.00**. Today's
stack over the catalogue (fl1), per metric: colourfulness -0.09 (on the
photos), entropy -0.4, palette -0.5, contrast -1.1, detail -1.4, edge
density -1.5, flat area +2.2. The last three are partly the photos'
sensor noise and JPEG texture, which no render has; contrast is not.

`grade-contrast` (experimental, basic): a power curve on luminance about
middle grey before the LUT and the tone curve, the three channels scaled
together so hue and saturation stay. Lab gc1 (catalogue, against the
current stack): strength 0.12 moves realism 1.29 -> 1.26, 0.25 to 1.24;
contrast 0.188 -> 0.194, detail +8 %, flat area -4 %, colour unchanged,
GPU +0.01 ms. By eye the tree masses gain shade and the frames depth;
the sky is unchanged. Kept at 0.25. The tone curve compresses most of a
pre-tonemap curve and the frames' spread is mostly sky against water, so
this closes only a little of the gap: what the photos have and the frames
lack is deep shade inside tree masses and under banks.

`canopy-depth` (experimental, basic): a leaf squares its baked AO (the
kit's leaves bake 0.43-1.0, mean 0.87), so a crown keeps its lit shell and
its inside goes into shade; still under the #1185 floor's mix, so a crown
is never black. Lab cd1 (catalogue, on top of `grade-contrast`): realism
1.23 -> 1.22, contrast z -0.96 -> -0.91, GPU 3.20 -> 3.20 ms. Most visible
side-on (side-bank-overcast), where the near crowns gain depth.

Probed and not kept: the #1185 crown floor `FOLIAGE_MIN_SHADE` 0.62 ->
0.50 on top of both (lab mf1): realism 1.23 -> 1.22, no change to see in
the frames. Most crown fragments sit above the floor; it is not what
keeps the trees light.

**Reference photos are now measured through a 3x3 median** (`gfx:report`,
`REFERENCE_DENOISE`). A photo's sensor noise and JPEG texture read as
detail and break up its flat areas, which no render has: against the raw
photos the frames' flat area sat 2.1 sd off, against the denoised 0.9.
Rescored (realism, lower is closer): plain engine 1.47, the 21 Dec stack
0.85; today's stack 0.86, with `grade-contrast` 0.81, with `canopy-depth`
too 0.79. The numbers above this paragraph are against the raw photos.
What is left is even: detail -0.95, edge density -0.9, flat area +0.9,
contrast -0.76 sd; colour and entropy within 0.4.

Per shot (mf1, denoised photos): the landscape shots score 0.37-0.93, the
phone shots 1.08-1.29, almost all of it the bottom third, near water seen
steeply down (95 % flat). Not a target for tuning: none of the reference
photos looks steeply down at water, while a third of every portrait frame
does, and `water-scatter` / `water-glint-smooth` already balance that view
by eye (stronger ripple shading made grey lumps there). Score the phone
shots against portrait or steep-down photos, or crop them to their upper
two thirds, before reading anything into the gap.
Done: `gfx:report` scores a portrait frame's realism on its upper two
thirds (`realismMetrics`). Phone shots 1.08-1.29 -> 0.91-1.09; what is
left is composition, a thin band of scenery under a tall sky.

### Bridges over lakes were declined, not drawn (2026-12-23, i290)

Course 1 ends "past the Rt 290 bridge", and no bridge was there: a span
is fitted to the banks (`placeSpan`), at most 2.25x for a landmark, and
the 60 m I-290 model could not reach a lake 114 m and 78 m from the line,
so nothing was placed. A probe (`__SPAN_DECLINED`, not kept) listed it as
the only declined span there. The model is now the viaduct at its own
length, 260 m: twin decks on plate girders, round columns under cap beams,
a 48 m span over the line. Placed at scale 1, ceiling 9.2 m; lab i290
(course 1, 93-98.5 %) shows it from bank to bank, GPU 1.4-1.7 ms. The
Route 9 bridge on the same course never reached the span fit: its venue
anchor (42.27008, -71.75133) stood on the east shore, 254 m from the
course's water-following curve, past `SPAN_MAX_OFFSET_M` (80 m), so
`resolveAnchorsOnRoute` dropped it (probe `__ANCHORS`, not kept). The
OSM snap (`snap-osm.mjs`) never moved it: it matches a kit by the name
words of its slug, and `route-9` / `i290` are road numbers, which it
skipped as "no name to match". It now reads a road number from a span's
slug (`route-9` → 9, `i290` → 290) and matches a bridge whose `ref`
carries it (`MA 9`, `US 20;MA 9`, not `MA 90`), the one nearest the
course lines, so an overpass on the same road ashore loses; Overpass is
asked for numbered bridges inside the box only when a kit has a number.
Run live on venue v-1 (one query): Route 9 → way 582299603 (42.27434,
-71.75577), I-290 → way 73657893, 43 m from where it was. Both written
into the registry as the generator would; the next monthly run keeps them. A
numbered span whose place word names no bridge falls back to its number
(`route-29-schuylerville` is mapped as "State Highway 29 [NY 29]"; live,
22 m from its anchor, registry left as is). Ten other venue spans carry no
`osm` match yet (Vysehrad, Piestany, Charles arch, Cuyahoga, Krugkoppel,
Alster, Aarkanaal, Twentekanaal x2, Cam, Chesterton); the monthly run
will say why for each. Then declined like
I-290 (banks 116 m and 103 m from the line), so the model is now the Burns
Bridge at its own length, 250 m: three 50 m spans under paired steel
through-arches with hangers, 25 m approaches, rounded wall piers, 6 m
under the deck. Lab r9b (course 1, 49-53.5 %): placed at scale 1, the
boat rows under it; GPU 1.9-2.0 ms.

Span survey over every recorded course (probes, not kept): no other venue
span anchor is dropped where its course passes under it (course 61 drops
the Charles arch 216 m off and 622 m past its end, rightly), and the only
declined span is a generic crossing on course 237 with water 555 m to one
side. Course 153 places the rebuilt Charles brick arch bridge (scale
1.69); lab cb153 rows through its centre arch: brick barrel, granite
ring and pier footings.

Landmark bridges on three more recorded courses (2026-12-23, bq/spy/kk).
OSM recorded for courses 114 (Cuyahoga), 124 (Hamburg Alster) and 171
(Cam) so the lab can row them. Placed: Cuyahoga lift bridge (1.5x), Cam
railway girder (1.18x). Not placed: Chesterton railway bridge (anchor
95 m off the line; OSM's only "Chesterton" bridge is the foot/cycle
bridge, so the snap rightly finds nothing); the Alster brick arch (banks
22 m and 51 m, needs 2.39x, swapped for a generic c02; its anchor is
580 m from the Alsterdorfer Brücke, a beam bridge, so left ambiguous);
Krugkoppel (anchor at the Aussenalster mouth, water 199 m to one side).
OSM maps a bridge twice, the road on it ("Krugkoppel") and its outline
("Krugkoppelbrücke"), which the snap read as two candidates and gave up;
tied span candidates within `SAME_STRUCTURE_M` (120 m) are now one
crossing, drawn from the outline. Live: Krugkoppel moved 62 m onto the
bridge, now placed at 1.67x, the boat rows through its arch (lab kk).
The Krugkoppel kit itself was a plain 328-triangle arch; rebuilt as the
Krugkoppelbrücke (r-123, 2156 tris): a 30 m segmental arch over the Alster
and an 8 m path arch at each end, clinker spandrels (#956256), sandstone
rings, string course and coping (#E6E0D4), a clinker parapet with sandstone
posts, corner pylons and lamps; same 60 m envelope, existing swatches.
Lab kk2: placed at 1.54x, GPU 1.5-2.5 ms.
The Alster brick arch (r-124), swapped for a generic c02 because the 44 m
kit could not reach banks 22 m and 51 m away, is rebuilt at the river's
width, 70 m (3724 tris): three segmental arches (14/22/14 m) on
sandstone-footed piers with rounded cutwaters, clinker spandrels,
sandstone rings and string course, an iron railing on a sandstone plinth,
lamps over the piers. Its real identity is open (Rathenaubrücke 106 m,
Metzgerbrücke 179 m from the anchor). Lab aa: placed at 1.67x, course 124
now draws both its landmark bridges; GPU 2.9-3.2 ms in that dense frame.
The Cam venue (v-171) carried two railway-bridge kits 690 m apart for the
one railway crossing of the Cam there (OSM way 208455524, 52.22021,
0.15642, unnamed): the Cam girder kit (r-171) stood 590 m upstream where
only the Green Dragon footbridge crosses, and the Chesterton kit (r-174),
120 m off the crossing, was dropped at 95 m from the line. The Chesterton
anchor is moved onto the railway bridge (the name could not snap: OSM
gives the way no name) and the phantom r-171 anchor is removed from the
venue (the GLB stays in the kit). Lab ch: placed at 1x on course 171.

Prague, Piestany and Twente recorded (2026-12-23, spw/vy). OSM and the
rownative course files for courses 14, 17 and 146 (140 placed its
Aarkanaal lift bridge fine and its 1.6 MB OSM answer is not kept).
Twentekanaal bowstring placed (1.1x); the Twentekanaal girder (r-170) is
dropped 110 m off the line; the Piestany colonnade bridge is declined
(water 172 m and 102 m from the line; open). The Vysehrad railway bridge
was declined: the Vltava runs 97 m and 95 m from the line and the kit was
60 m. Rebuilt at 237 m (3380 tris): three 62 m steel bowstring trusses
with parabolic top chords, verticals, diagonals and overhead bracing, on
stone piers with cutwaters, girder approaches to stone abutments. Lab vy:
placed at 1x on course 14, GPU 2.0-2.9 ms.
Checked against OSM (bridges within 80 m of each course's gate line):
course 146 passes the Twekkelerbrug (suspension footbridge, gate 2) and the
Lonnekerbrug (tied arch, road). The Twentekanaal bowstring kit stood 500 m
upstream of the Lonnekerbrug where no bridge crosses (its name could not
snap: "Lonnekerbrug" has no "twentekanaal"); moved onto it (way
371652988), placed at 1x (lab lo). Nothing crosses within 300 m of the
Twentekanaal girder kit (r-170, dropped on 146 at 110 m, not drawn); the
Piestany colonnade kit is 2 km south of the Kolonadovy most (48.5877,
17.8411), off course 17's water, and declined, so nothing wrong is drawn;
both left as they are.

### The lab's landscape report followed the last load, not what draws (2026-12-23, bk/ld)

The lab read every landscape layer "unavailable" on courses 1, 13, 61, 171
and 179 although their published bundles are fetched. Probes (not kept):
the bundle lands for the imported line (course 1: 108 points), the
waterway walk then traces a new line (191 points) whose key no longer
matches the bundle, so the landscape is asked for again and that answer is
empty; `keepLandedLandscape` keeps the bundle's (it is what draws), but the
service had already reported the empty answer on `__ROWER3D_LANDSCAPE`.
The store now reports the landscape it keeps (`publishLandscapeTelemetry`);
course 1 reads bundle/bundle/bundle (3170 buildings). Lab runs on those
courses before today read their landscape wrongly; their frames were right.

Course 13 (Brno Prygl, now recorded) is different: its bundle (baked
14 Dec) carries elevation only, no land cover or built form, so a guest
(offline, bundle only) gets the invented backdrop: the `f47-skyline-strip`
ring of grey towers along a wooded reservoir. Needs a re-bake. The ring
also puts that high-rise skyline behind any residential or village shore
(building probability >= 0.25) whenever the built layer is missing; a
low townscape strip for those profiles is a candidate.

### `ring-townscape`: a low town behind built-up shores (2026-12-23, ts/tf/tg)

Where a course has no real built form, the far ring (#725 FR4) put the
`f47-skyline-strip` (12-35 m grey blocks) behind every built-up shore. On
Brno's Prygl reservoir (course 13) that was 41 strips, every one on a
`commercial` shore: the shore samples meet the boat depot's
`landuse=industrial` first, and the rest of the shore is holiday cabins, a
marina and allotments (Overpass, 400 m either side). New kit model
`f50-townscape-strip` (tier F, 920 triangles, 1320 at hq): two staggered
rows of two-storey houses under red-brown gable roofs, a third of the
ridges turned across the strip, tree crowns between and behind. Flag
`ring-townscape` (experimental, from basic): only a `small-city` shore
keeps the towers; residential, village, town and commercial shores get the
low town, in the skyline's slots (the same count). Like f47 it casts no
shadow and is dropped where real built form lands. Lab: course 13 focus on
the same ring piece (progress 0.85, 266 m out) with the skyline and with
the townscape; full-shot diffs under 1 % of pixels.

Cost (lab ts, course 13, 11 shots, flag off then on): GPU p50 within
±0.02 ms on every shot, frame triangle counts identical (the backdrop
strips sit outside the counted groups; f50 is 920 triangles against
f47's 192, 41 instances at most). A graduation candidate from basic,
with the other placement flags.

The "water right under the camera" candidate above (2026-12-21) is
covered since by `water-fine-ripples`, `water-short-crests` and
`water-crest-ripples` in the lab spec: the cockpit view on course 13
(ts/b/cockpit-crews-midday) shows ripples to the bow.

### `skyline-heights`: the settlement skylines from the map's heights (2026-12-23, sv14/sh14)

With real built form, #765 FR3 lines the course-facing edge of each
settlement beyond 600 m with the f47 tower strip, scaled 1.5 for a town
and 2.5 for a city: 30-87 m grey blocks. Behind Prague's railway bridges
(course 14) that read as a modern high-rise district; the bundle's 897
footprints with a height have a median of 12 m and a 90th percentile of
18 m. `skylineModelFor` (builtFormPlan.ts) takes the course's mapped
heights: with 20 or more and nine in ten under 30 m, the skylines are the
`f50` low town (from `ring-townscape`) at the same positions, scale and
spacing, so a city's roofs stand about 25 m. Otherwise, and with the flag
off, the towers stay. Flag `skyline-heights` (experimental, from basic).
Lab sh14, four shots: GPU p50 within ±0.015 ms, +5-11k triangles of
1.2-2.2 M.

### Defect survey, courses 146, 14, 17 (2026-12-23, sv146/sv14/sv17)

Every catalogue shot with every built flag on (spec + the placement flags
+ `ring-townscape` + `skyline-heights`). Course 14 (Prague): the twin-spired
church, the truss bridges and the river frontage read right; the city
skyline's grey towers led to `skyline-heights`. Course 146 (Twentekanaal):
canal and woods read right; at 0.65 the water opens out at the mouth of
the Industriehaven (a real 100-150 m harbour basin, OSM ways 52936653 and
176357226) with a building and poplars on its quay; not a defect as far
as the side and overhead views show. Course 17 (Piešťany): the terrain
layer placed 11 hills (up to 7°) but beside the river, so the along-river
shots show a flat horizon; no defect found.

### Graduation evidence: the eight waiting flags, one at a time (2026-12-23, grad1)

Course 1, each flag alone on top of the lab spec, GPU p50 and frame
triangles against the spec alone (1.410 ms / 121k phone-low, 2.377 ms /
820k phone-medium, 2.785 ms / 1.38 M chase-bank-golden high):

| flag | phone-chase-low | phone-chase-medium | chase-bank-golden |
|---|---|---|---|
| bank-ashore | +0.004 ms | -0.003 ms | +0.001 ms |
| venue-facing | +0.001 ms | +0.004 ms | +0.001 ms |
| lake-clear | +0.005 ms, -1.2k tris | +0.007 ms | -0.008 ms, -14.9k tris |
| landmark-clear | +0.001 ms | +0.007 ms, -36 tris | +0.002 ms, -36 tris |
| grade-contrast | +0.002 ms | +0.000 ms | +0.003 ms |
| canopy-depth | +0.001 ms | -0.001 ms | +0.004 ms |
| ring-townscape | +0.001 ms | -0.005 ms | +0.004 ms |
| skyline-heights | -0.003 ms | +0.003 ms | +0.002 ms |

All within noise (under 0.01 ms); none adds triangles to these frames.
Performance does not stand in the way of any of them; graduating them is
the owner's call.

### Defect survey, course 124, and buildings lost to the old packer (2026-12-23, sv124)

Hamburg's Alster: the bridges and banks read right, but grey tower strips
stood on the horizon with `skyline-heights` on, and no ordinary building
lined the water. The published bundle (baked 15 Dec) has no footprint at
all: the packer then dropped only buildings to meet the 400 kB budget,
so it took all 10,769 and kept 13,670 far tree nodes (265 kB). With no
mapped heights `skyline-heights` keeps the towers. The packer was fixed
on `dev` on 21 Dec (6f85ff23, far land use and trees go first), but the
daily refresh leaves an unchanged course for 150 days; branch
`claude/landscape-partial-rebake` now re-bakes any bundle with
`trimmed.buildings` and no `trimmed.scenery` (the old packer's mark).
Seven of the eighteen lab courses qualify: 61, 124, 140, 146, 153, 179
and 237. Their frames in the lab are short of buildings until then.

`skyline-heights` with too few heights (2026-12-23, sv72/sh72): Sarasota
(course 72) maps 25 footprints, 2 with a height, so the rule kept the
towers behind a low suburb. With fewer than 20 heights the map's
structures over 30 m (`tall` landmarks, mapped out to the landscape's
reach) now decide: 50 or more keep the towers. Of the lab courses only
Hamburg's trimmed bundle (399) keeps them; Sarasota (0), course 1 (0),
104 (2), 146 (1) and Glasgow (19) get the low town. Lab sh72: the towers
behind the park are a low line of houses and trees; GPU within 0.03 ms.

Survey, courses 72 and 243 (2026-12-23, sv72/sv243). Sarasota: the
lattice pylons in most frames are real (74 `power_tower` landmarks along
the line by the park); the tower skyline behind the suburb led to the
`skyline-heights` fallback above. Tiber above the Castel Giubileo dam:
the water reads wide because it is (116 m, backed up by the weir), with
riverside trees on low banks; no defect found.

### `landmark-kit`: a works chimney and a radio mast (2026-12-23, lk/lk2)

`builtFormPlan` drew a mapped `chimney` with the observation tower (a
viewing deck on top) and a `mast` with the power pylon (cross-arms): "no
chimney or mast in the kit yet". New tier-G models: `g13-industrial-chimney`
(16-sided tapered brick shaft, plinth, iron bands every 12 m, corbelled
cap; 60 m, 480 triangles) and `g14-radio-mast` (triangular lattice in
red and white 10 m bands, guyed at 25/50/75 m to three anchors 40 m out;
84 m to the antenna, 1316 triangles). Behind `landmark-kit`
(experimental, from basic) they stand in for the stand-ins at the mapped
height. Hamburg maps 8 chimneys and 80 masts; at most 6-30 landmarks are
drawn per tier, so the cost is a few thousand triangles at most.

A defect seen on the way (course 124 at 0.99, both variants): a
red-and-white checkered line across the sky ahead of the finish, its
reflection a red smear on the water. It was the finish gantry's beam
(#1183 D1), tiled bank to bank across the Außenalster, hundreds of
metres. `courseFurniture` now builds no gantry where its legs would stand
more than `GANTRY_MAX_SPAN_METRES` (160 m) apart (a regatta gantry spans
six lanes, ~80-130 m); the finish towers stay. Lab lk3: line and smear
gone. The tree beside it stands on the far shore.

### Lab: aimed shots (`GFX_AIM`, 2026-12-23)

`GFX_FOCUS` parks the boat beside a model, but the rig still looks along
the course, so a landmark 400 m inland stayed a few pixels at the frame's
edge (lk). `GFX_AIM=<distance>,<lookY>,<eyeY>` with `GFX_FOCUS` stands the
camera that far from the model's nearest instance, on the boat's side, and
looks at it (`src/lib/renderer/engine/cameraAim.ts`, read only behind
`testSeamsEnabled`; the focus telemetry now carries the instance's x/z).
Run `aim-*` on course 124: the chimney stand-in (observation tower) beside
`g13`, and `g14` with its guys. Both read as what they are.


### `regional-buildings`: the mapped houses in their region's walls and roofs (2026-12-23, rb)

Every OSM building was clad from one world-wide set in the kit's one beige,
so a Boston street, Brno and Rome looked alike. `scenery/regionalBuildings.ts`
gives each climate (`treeClimate.ts`) weighted walls (a finish and its
colour) and roofs: brick under slate or clay on the Thames, pastel render
under red tile in central Europe, painted timber in Scandinavia, whitewash
and ochre under terracotta round the Mediterranean, clapboard and brick
under grey shingle in New England, and so on. Each `house`, `residential`
and `apartments` building picks one wall and (pitched roofs only) one roof
by its id hash; shops, works and churches keep the kit's look, and an OSM
`building:colour` / `building:material` / flat `roof:shape` wins.

The colours reach the shader as packed multipliers on the authored colour
(8-bit log2 per channel, 1/32 to 8, `paint.y` roof and `paint.z` wall), so
walls and roofs take separate colours; the per-instance tint used to move
both together. No geometry and no new texture: lab rb (courses 1, 13, 243)
shows no GPU change (2.20 → 2.20, 2.32 → 2.32, 2.61 → 2.61 ms). Hamburg has
no `residential-small` to aim at.

### `building-variety` and the lab's variety count (2026-12-23, bv, vq2)

Every untagged small house of one kit model stood at the band's one height
and the same way round. `building-variety` turns about half end for end
(the footprint is symmetric; the chimney and door move to the other side)
and varies a height the map does not give by up to ±12 %, from a hash of
the building apart from the palette's and the region's. Lab bv (courses 1
and 13): the change is real but modest. The kit's gabled houses are
nearly symmetric, so the turn shows mostly in where the chimneys sit. More
would need model variants (hip roofs, dormers, porches), not placement.

The shot JSON now has `scenery.models`: instances per kit model on the
whole course (the focus telemetry's new `count`). For example, vq2: course
277 places 12 tree species (1421 trees), and the demo route places 11 (2127).
Per-tree crown colour already varies (`jitterCrown`, ±18 % value, ±14 %
hue), and bank trees vary in scale (`bankTreeScale`), so trees were not
where variety was missing.

### `regional-roofs` — roof forms for the commonest homes (2026-12-23, rr)

`building-variety` showed that placement alone could not make a street of
kit houses look different: every `d-osm-house-small` and
`d-osm-residential-small` in the world stood under the same 45° gable. The
generator now builds four more roofs on the same walls, door and windows
(`HOME_ROOF_VARIANTS` in `scenery_kit/tier_d_osm.py`, ids `<base>-<form>`):

| form | roof | triangles (base gable: 68) |
|---|---|---|
| `hip` | hipped, short ridge | 80 |
| `low` | low hip with 600 mm eaves, taller walls, no chimney | 68 |
| `steep` | gable half as steep again, two hipped dormers on one slope | 156 |
| `gambrel` | barn roof, steep lower and shallow upper slope | 76 |

Each has kit, HQ and (where the simplifier accepts one) far rungs, and a
copy in `buildings/facades/` with windows on every wall for `kit-facades`.
Terrace rows keep the base gable, so the copies in a row still line up.

`scenery/regionalRoofs.ts` weights the forms per climate. Oceanic is
mostly gable, with some hip, steep and gambrel. Continental Europe favours
steep roofs. The Mediterranean, arid and South American climates are
mostly low. New England mixes gable, gambrel and hip; Australia is mostly
hip. Each building picks by a hash of its id. An OSM `roof:shape` of
gabled, hipped, half-hipped, pyramidal, gambrel or mansard wins. Lab rr
(aimed at a `d-osm-residential-small`, courses 1, 13, 243): a New England
steep gable and a Rome low hip where both had the same gable. GPU p50
2.24 → 2.26, 2.35 → 2.34, 2.44 → 2.44 ms. On course 243, 98 single homes
split 77 low and 21 hip.

Also fixed in the kit itself, for every build: the chimneys of
`d-osm-residential-small`, `-house-small` and `-house-medium` floated above
the roof (their boxes started at the eaves line plus a margin). They now
run from the wall top through the roof. A variant's chimney stands on the
ridge: out at the base model's position, a steep slope sits so low that a
ridge-high stack stood 3.5 m clear of it.

#### Rows under the regional roofs too (rt, rta)

Rows outnumber single homes: across the lab's runs the terraces of
`d-osm-residential-small` placed about 1,850 instances against 860
singles, all under the kit's long gable. `terrace()` in
`scenery_kit/tier_d_osm.py` now takes a roof form, and the build makes each
gabled row (`-x2`, `-x3`, `-x1-d2` .. `-x3-d2`) under the other four:
`<row>-hip`, `-low`, `-steep`, `-gambrel` (40 models, LOD0 + HQ, far where
the simplifier gives one; 1.9 MB in all, 13–23 KB a model, in
`buildings/terraces/`). One roof runs the length of the row, so the houses
in it still match. With any form but the gable, each house gets its chimney
on the ridge (on a hip's short ridge where the row is short), and the steep
row gets a dormer a house on each slope that faces out of the block.
`terraceOf` reads the suffix, so footprints and far distances are the row's.

Lab rt (aimed at a two-row terrace, the same spot in both variants): Rome's
gabled pair becomes a low hipped row under terracotta, Brno's row a steep
one with dormers, and Boston gets a steep gable among the plain ones.
Course 1 places 2,638 kit buildings either way, now spread across all five
forms. GPU p50 on the aimed shots: 2.68 → 2.66 ms (243), 2.21 → 2.19 (1),
2.28 → 2.28 (13).

#### The three-storey block (rm)

`d-osm-residential-medium` is the next commonest kit building (about 200 in
the lab's runs), a block under a hip everywhere, and repeated side by side
along a long footprint it made a sawtooth of hips. It has three regional
roofs now (`<id>-gable`, `-flat`, `-mansard`; kit, HQ, far, facade copies).
`regionalRoofs.ts` maps the homes' forms onto them, so one climate pick
serves both: a low roof becomes a flat roof terrace behind a parapet, with
a stair head and balconies on the upper floors (Mediterranean, arid); a
steep or barn roof a mansard with lucarnes front and back (central Europe,
New England); a gable a gable with its ridge along the block (Britain).
212, 408 and 592 triangles against the hip's 200. Lab rm (aimed at a block):
Brno's hipped sawtooth becomes one mansard row with dormers, Boston's a
continuous gabled row. GPU p50 2.34 → 2.33, 1.85 → 1.88, 2.13 → 2.16 ms.

#### Verandas

A sixth home form, `veranda`: the hip with a lean-to roof on four posts
over a deck across the front, 2.2 m deep (168 triangles; `<home>-veranda`,
kit, HQ and facade copies). The climates that build them weight it: the
American South 3 in 11, Australia 4 in 11, the tropics 3 in 10, southern
Africa 2 in 8. A terrace row has no veranda (one porch down a whole row is
not a row of homes) and takes the hip; the block, which has no veranda
form, keeps its own hip. Not seen in the app yet: of the lab's recorded
courses only 72 (Sarasota) lies in such a climate, and it places no small
homes. Checked with the generator's previews and the route test (an
equatorial course now places hip, low and veranda homes).

### `regional-reeds` — the waterline fringe by climate (2026-12-24, rd)

After the grass margin, `f03-bank-reed-margin` is the most placed kit model
(about 6,200 pieces across the lab's runs), and it was a northern
Phragmites fringe on every course. The kit has four more on the same 8.4 m
sedge mat (`f03_*` in `scenery_kit/tier_f.py`), each with a leaf-card
build for `foliage-cards` (`REEDS` in `scripts/build-tree-cards.mjs`):

| fringe | climates | cards |
|---|---|---|
| `-cane`, giant cane | Mediterranean, arid | 4.4 m, narrow blades, buff plumes |
| `-cattail` | North America | 2 m, broad blades, brown heads |
| `-papyrus` | tropical, southern Africa | 3 m, its own umbel texture (`tree-cards/papyrus.mjs`) |
| `-tussock`, sedge | Australia, South America | 1.1 m, the grass tuft texture, no plumes |

Other climates keep the Phragmites. Placement is untouched: the fringe's
pieces are renamed when the course's scenery is grouped
(`scenery/regionalReeds.ts`, behind `regional-reeds`). The draw distance and
the evergreen list match the variants as they match the fringe.

The first build drew the variants' CAD stems, which read as a palisade (the
cane) and yellow stars (a tussock of solid fans); the fringe the rower sees
is the card build, so the variants got theirs. With them, lab rd (aimed at
a fringe piece; course 243 Rome, course 1 Boston, course 1 as Australia and
as the tropics): a 4 m wall of cane on the Tiber, low tussock and papyrus
umbels on the forced climates. Cattails differ least: the plume tile is
coloured brown, but at rowing distance it reads as a reed. GPU p50 equal on
all four shots (2.31, 3.10, 2.28, 2.36 ms).

### `treeline-ridge` — a wood edge on the horizon, not gumdrops (2026-12-24, tr)

Behind Cambridge's banks (course 171, chase-canal-midday) the horizon was a
row of identical rounded cones, evenly spaced: the treeline strip's far
rung, which `treeline-far` (ready, on by default) draws past 400 m.
`stripCrowns` fits a crown to the box of each 8 m bin of the strip, so every
crown came out the bin's width and about the strip's full height, whatever
the crowns in it did. The same row stood on every course with a treeline.

`stripRidge` (`scripts/build-scenery-far.mjs --strips`) builds the far rung
as one wood edge instead: 50 stations along the strip, each taking the
height of the tallest leaf near it and the depth the leaves fill there, a
rounded section (ground, shoulder, crest) lofted through them with smooth
normals and capped at the ends. 398 triangles a strip against the crowns' 260
(still a tiny share of a frame), the same in both treeline builds' folders (the rung test holds
each to the kit's). Written beside the old rung as `.far-ridge.glb`, chosen
by `ownFarSuffix` with `treeline-ridge` on, so the default is unchanged.
Only the treeline builds in `backdrop/` (`kit-treeline`, `treeline-cards`)
have it: the kit folder's rungs are the manifest's, and the plain kit strip
keeps its crowns.

Lab tr (courses 171, 1, 13; three shots each): Cambridge's gumdrops become a
continuous wood edge whose top rises and falls; Boston and Brno change
little (their far strips sit mostly behind nearer trees). GPU p50 within
0.02 ms on all nine shots.

### `garden-boundaries` — a hedge, fence or wall between a riverside home and the water (2026-12-24, gb)

The map's homes stood on open grass running straight down to the bank. A
riverside garden ends at a boundary on the water side, and its kind says
where you are. Four new 6 m kit tiles in tier F's own swatches
(`scripts/scenery_kit/tier_f.py`): `f51-garden-hedge` (clipped, chamfered),
`f52-garden-picket` (white pickets with pointed tops), `f53-garden-wall`
(rendered, stone coping and piers), `f54-garden-paling` (1.8 m timber).

`planGardenBoundaries` (`src/lib/scenery/gardenBoundaries.ts`) takes every
single small home (`isGardenHome`, any `regional-roofs` form) whose wall is
within 70 m of the water, and stands a boundary 4 m in front of it towards
the water, along the bank, as long as the house is wide (one to four tiles,
stretched to fit). None stands within 4 m of the water's edge
(`waterEdgesForProgress`) or over a neighbour's. The kind comes from the
region's mix (`GARDEN_BOUNDARY_WEIGHTS`): mostly hedges in Britain, pickets in
New England and the South, walls round the Mediterranean, in the arid belt
and South America, palings in Australia and the North American west. It
stands on the drawn bank (`relief × bankReliefRamp`), as the bank props do;
at y = 0 the first pass sank them into the bank's rise. Drawn to 250 m like
other ground detail.

Lab gb (course 1; its own climate, forced Australia, forced Mediterranean;
focused on a boundary): about 245 tiles on Boston (hedge 106, picket 118,
wall 21). GPU p50 within 0.02 ms on all six shots.

### `bank-footing` — riverside buildings stand on the bank, not in it (2026-12-24, bf)

The bank strip runs 60 m in from the water and climbs to the route's relief
height over its first 10 m (`bankReliefAt`); the kit buildings were placed
at 0. On Boston (course 1) the banks rise about two metres, so every
riverside house stood that deep in the grass: no doors, the ground-floor
windows under the turf, only roofs over a green wall (seen while placing
`garden-boundaries`).

`bankFootingAt` (`src/lib/scenery/bankFooting.ts`) gives the drawn bank's
height under a point, as the strip builds it: 0.1 m lift plus the relief
through the ramp, taken at the building's water-side edge (its footprint
radius towards the water), so its front stands on the ground and its back
sits a little into the rise rather than over air. Nothing on the water or
past the strip moves. The garden boundaries use the same helper.

Lab bf (courses 1, 13): Boston's houses rise out of the bank with doors and
windows; Brno's flat lake shore is unchanged. GPU p50 within 0.01 ms.

### `bank-atlas-soft` — the bank's grass without a checkerboard (2026-12-24, sa)

On Boston's 2 m bank (course 1, now in view with `bank-footing`), the grass
read as a diagonal checkerboard of hard squares with small dark rectangles
set in a grid. Both come from the hand-painted bank atlas
(`src/lib/scenery/bankAtlas.ts`): the grass tile's patch noise was one
random tone per 6-pixel block with no interpolation (1.2 m hard squares at
the bank's 12.5 m tile), and its "clumps" were a dark 3-px stamp every
32 px (a 0.6 m rectangle every 6 m). Nothing past them (biome tints,
`bank-detail`, `ground-photo`) hid the edges; the lab confirmed the pattern
with each of those off and on.

With the flag the atlas paints smooth tiles instead: two octaves of value
noise that wraps inside each half (so the tile has no seam), the per-texel
grain kept, and dark tufts where a third noise peaks, at irregular places.
Same mean tone and hue, so `grassMean` and the far ground are unchanged; the
earth half loses its ruled cracks the same way. Tested: block edges step no
more than the texels between them (the old tile's step 1.3× more), and the
wrap column steps like any other.

Lab sa (courses 1, 171): Boston's slope reads as soft patches and clumps;
Cambridge's flatter banks change little. GPU p50 identical (a one-off
128 × 128 texture).

### `regional-hedgerows` — the bridge embankments' trees by region (2026-12-24, rh)

`embankment-hedges` and `embankment-scrub` (`src/lib/scenery/bridgeRamps.ts`)
plant their own trees in the engine (`courseRamps.ts`): always English
field maple, oak and birch among the alder scrub, so a Mediterranean or
Nordic bridge approach grew an English hedgerow beside banks of olive or
birch. With the flag each standard tree goes through the same swaps the
banks use (`regionalTreeIds`), picked per plant by hash: same places, same
count, same scrub. The route now carries its `treeClimate` to the engine for
this.

Lab rh (course 1 as the Mediterranean and as boreal; chase-bridge-dusk,
phone-chase-low): the hedgerow oaks become olives and stone pines (22 oaks
→ 9 left, olives 4 → 11, stone pines 6 → 12) and birch and spruce (the 18
oaks all swapped). Field maple has no swap in those climates and stays. GPU
p50 within 0.02 ms. The embankments are small in these frames; the counts
are the evidence.

### `margin-variants` — the grass margin in three lies (2026-12-24, mv)

`bank-grass` lays one 4.2 m strip of 48 blades (`f48-grass-margin`) square
every 3.6 m at one size, so along a bare bank the same clump pattern
repeated every few metres (Cambridge has 502 of them). Two more lies of the
same strip join the kit (`tier_f.py`, `_grass_margin_variant`): `-b`
gathered round six uneven tussocks with gaps between, `-c` low (0.2-0.4 m)
with a tall stalk in nine. Both are leaf-card strips like the original
(`build-tree-cards.mjs`, the grass-tuft texture). `marginVariantId`
(`src/lib/scenery/marginVariants.ts`) picks one per piece by where it stands.

Lab mv (course 171): 502 identical pieces become 191 / 158 / 153; GPU p50
within 0.01 ms. Honest result: the pattern no longer repeats, but each piece
is still a band of flat-topped blade cards, so from the water the margin
still reads as a row of green clumps. The next step there is the card
silhouette (ragged tops, thinner bases), not more variants.

### Phone cost check of the generator flags, and a roof-form cap (2026-12-24, pf)

All of today's flags against the set before them (`spec-all3`) on the phone
shots of courses 1, 171 and 13: Boston and Brno within 0.05 ms everywhere.
Cambridge's phone-chase-medium rose 2.81 → 2.98 ms. Taking each flag out in
turn (pf2, pf3) put all of it on `regional-roofs` (+0.18 ms): every roof
form is more kit models (single homes, both small kinds, every terrace size),
18 more distinct models on that course, each its own draws. The desktop
shots had not shown it.

The tier caps now hold `maxRoofForms` (`tierCaps.ts`): basic 1, low and
medium 2, high and extra-high all. `roofFormFor` keeps to the climate's most-
weighted forms under a cap (a tagged roof outside them takes the hashed
pick; uncapped, tags are honoured as before). Lab pf4 (171): medium phone
+0.10 ms with 6 extra models instead of 18, low phone +0.00, high desktop
the full mix at no measurable cost.

### Investigated, not shipped: card shadows (2026-12-24, cs)

Dark flat bars on Cambridge's reed bank (chase-canal-midday) looked like
reed and grass cards casting solid rectangles: the shadow cut-out
(`sceneryMeshDepth.wgsl` `fs_cutout`) sharpens alpha by the mip, and the
shadow map's mip is coarse. A trial flag read a capped mip (2) unsharpened
instead. Lab cs (171, three shots): no visible change, GPU equal; the bars
are the soft shadows of the trees overhead, not the cards'. The trial was
reverted. The waterline's tan line there is the bank's wet-earth band
(0-2.5 m) and reads as intended.

### `regional-reeds`, a mix per climate (2026-12-24, rm)

On Rome (course 243, its own Mediterranean climate) every reed-fringe piece
became giant cane: 1205 pieces of a 2-3 m strip in one unbroken run, a wall
of identical green blocks along the whole bank (survey sv-243). Real stands
are patchy, and Phragmites grows beside the regional species almost
everywhere (Australia included). `regionalReedAt` gives each piece one of
its climate's mix by where it stands (`FRINGE_MIX`: e.g. Mediterranean cane
4 / Phragmites 3 / tussock 2, tropical papyrus 5 / Phragmites 3, Australia
tussock 5 / Phragmites 3); the climate's own fringe stays the most common,
and climates whose native fringe is Phragmites keep it alone. The rename
moved from the grouped id to the piece, beside `margin-variants`.

Lab rm-243 against sv-243 (same flags): 1205 cane → cane 539, Phragmites
401, tussock 265; the bank's fringe now rises and falls (plumed reed, low
tussock, tall cane) instead of standing as one wall. GPU p50 equal (four
shots, within 0.01 ms).

### `card-ground` (2026-12-24, cg)

A saturated lime strip ran along every bank the reed fringe lines, most
plainly on dry courses (Rome, 243). Dropping models from a capture found
it: not the berm, but the fringe's own sedge mat, the CAD ground
`scripts/build-tree-cards.mjs` keeps under the cards as `ground-<n>`
materials. Untagged, its green read as leaves (`isLeafColour`), so the
tier-F look lifted it to crown brightness and coded it a leaf: seasonal
jitter and rim light, and none of the bank's grass detail or
`ground-climate` straw. The loader now tags a `ground-<n>` primitive
(`cardGround`, role `LEAF_ROLE_CARD_GROUND`, behaviour unchanged); under the
flag the look `tier-f-ground` treats it as ground (`TIER_F_ROCK_GAIN`,
uv.z 0), so `bank-detail` and `ground-climate` reach it.

Lab cg (243, 171; three shots each, all flags): Rome's strip becomes the
bank's dry olive; Cambridge's green bank is barely changed. GPU p50 equal
(within 0.02 ms).

### `woodland-stands` (2026-12-24, ws)

`planWoodlandTrees` picked each tree's species alone, so a mapped wood was
one of each species in turn (salt and pepper), and a park's trees stood on
an even jittered grid. Under the flag a wood grows in stands: each 64 m
patch has a leading species that 75 % of its trees take (`STAND_M`,
`STAND_LEAD`), every species of the climate still present. A park's or
cemetery's trees are drawn 55 % of the way towards a point of their 3 x 3
cell block (`PARK_GROUP_PULL`), so they stand in groups with lawn between;
a tree within 6 m of one already in its group is left out. Same trees in
the same place every session.

Tests: nearest-neighbour same-species share rises from under 0.4 to over
0.55; park mean nearest-neighbour distance falls below 0.75 of the grid's,
count within 10 %. Lab ws (124 Hamburg, 171 Cambridge; three shots): tree
counts within 1 % (3762 → 3760, 1103 → 1112), GPU p50 equal (±0.03 ms).
Visible in the middle distance: Cambridge's woods in stands of one crown
shape, Hamburg's far parks in clumps instead of a row of single trees.
The near bank trees are another planner and unchanged.

`woodland-stands` on the bank (bs): the bank's kit trees (station trees
and the leaning waterline trees) were also one of each in turn. They stand
20-60 m apart in a line, so a 64 m stand held one or two; the bank's
stands are 240 m (`BANK_STAND_M`, through the shared `standSpecies`).
Test: the next tree along the bank is its own species 38 % of the time
instead of 19 %, as many trees. Lab bs (171, 13): tree counts within 1 %,
GPU p50 equal (±0.03 ms); Cambridge's banks read as runs of one crown
shape.

### Tried, not shipped: `treeline-variety` (2026-12-24, tv)

Seattle's far shore (237) shows the near `f45-treeline-strip` pieces as one
100 m run of identical domes repeated. A trial gave each strip its own
height (0.72-1.3), length (1-1.15) and an end-for-end turn by position.
Lab tv (237, 171): the roofline rises and falls a little, but each strip is
still its domes, so the gain is slight; and Cambridge's side-bank-overcast
cost +0.13 ms GPU p50, repeatably (two runs each), where taller strips
stand near the camera. Reverted. The domes themselves are the strip's
recipe (`f45` in scripts/scenery_kit/tier_f.py); a second and third strip
recipe, picked by position as `margin-variants` does, would vary the
silhouette at no draw cost and is the better route if this is taken up.

### `treeline-variants` (2026-12-24, tvr)

The better route the `treeline-variety` trial pointed to. The card
treeline builder (`scripts/build-treeline-cards.mjs`) now builds two more
strips from the same recipe with other seeds and shape settings
(`STRIP_VARIANTS`): `-b` a taller, raggeder wood edge (a third of its
crowns emergent, to 15.5 m), `-c` a lower edge (6.5-10.5 m) with gaps down
to the understorey. Same extent, rungs (base, LOD1, HQ) and greens;
`build-scenery-far.mjs --strips` gives each its far rung and ridge. They
ship only in `backdrop/treeline-cards/`, so the route picks them
(`treelineVariantAt`, a third each by position) only with `treeline-cards`
on. `treelineBaseId` lets each stand in for the first for its footprint,
manifest rungs, far distances and backdrop draw distance.

Lab tvr (237 Seattle, 171 Cambridge; three shots): 238 identical strips →
76 / 78 / 84; Seattle's far shore rises to a ragged stretch and drops to a
low, gapped one instead of one even run of domes. GPU p50 equal (±0.01 ms):
the same instance count over three meshes of the same size. Download: six
card rungs (~1.6 MB) and four far rungs, fetched only where the flag is on.

### `townscape-variants` (2026-12-24, tsv)

The low town across the water (`f50-townscape-strip`, the ring's and the
low skylines' strip) was one 100 m street repeated every 90 m on both
banks. The recipe is now `_townscape(seed, rows, width, wall, crowns)` in
scripts/scenery_kit/tier_f.py (f50 builds identical, checked with
compare_scenery_builds.py), and the kit has two more:
`f50-townscape-strip-b`, a leafy suburb (11 wider houses, 24 crowns), and
`-c`, a close terrace (20 narrow three-storey houses, 8 crowns). Same
extent, palette and colours (no swatch added). Each piece takes one of the
three by position (`townscapeVariantId`), the ring's pieces in the route's
grouping and the map skylines where they are added.

Lab tsv (243 Rome, 237 Seattle; four shots): 60 identical strips → 22 / 18
/ 20 and 21 / 18 / 21; GPU p50 equal (±0.02 ms). Honest note: on both
courses the strips stand behind the bank's trees and in haze, so the change
is rarely seen in the lab's shots; it shows on open shores where the low
town is the skyline. Download: two kit models of ~28 KB each.

### `card-core-shade` (2026-12-24, cc)

Seen from 50-150 m, the card treeline (and the card wooded hillside, which
shares the build) read as camouflage: smooth light-green domes under dark
blotches. The strip's solid core (`leaf:core`, authored #26402A, the
canopy's dark inside) is a leaf, and the tier-F look lifts every leaf to
crown brightness (`crownColour`), so the core came out as bright as the
cards, which their baked AO then darkened: a canopy lit from inside. The
loader now tags that material (`cardCore`, role `LEAF_ROLE_CARD_CORE`, no
change by itself); under the flag the look keeps it at `CARD_CORE_SHADE`
(0.45) of a crown's brightness. Looks are `tier-f[-ground][-core]`.

Lab cc (243 focused on a ring strip; 237, 171 three shots): the near strip
reads as leaves over shade, not blotches on domes; far treelines a little
darker, which separates them from the land. GPU p50 equal (±0.02 ms).

### Finding for the water work (#1600-#1602): a sky band at the shore (2026-12-24, wl)

Cambridge bow-crew-midday shows a pale, kerb-like band along both banks at
the waterline. Bisecting the flags (wl, wl0: none, either half, and
without `shore-foam-soft`, `water-shoreline`, `bank-berm`) found it in the
base scene, every flag off. Its colour (~158,173,184) is the sky's: it is
the water's first metre or so off the bank reflecting sky, where the
reflected ray should meet the bank (lifted 0.1 m, then rising) but the
screen-space reflection misses that low edge and falls back to the sky
colour. A real bank darkens the water beside it. Left for the water owners
(it is in the water pass): an occlusion term that pulls the reflection
toward the bank's colour within ~1-2 m of the shore, or a sky-fallback
that knows the bank is there, would remove it. Not changed here.

### Lab: `GFX_SEASON` and a season check (2026-12-24, se)

The lab pinned every shot to summer. `GFX_SEASON` now sets one season for a
whole run. Cambridge with every flag on, autumn and winter: the autumn
crowns, the woodland stands and the treeline variants all turn together, and
`card-core-shade` keeps the treeline strips' dark core in both seasons. Two
things for a later pass: winter crowns keep dry brown leaves rather than
going bare, and the bank grass stays summer-green in winter.

### `kit-ground-season` (2026-12-24, kgs)

The bank's ground follows the season (#1185 FR6, `seasonalGround`), but the
kit's grass (grass margins, berms, tufts, the ramp turf) was drawn by the
mesh pass with no season, so in winter a bright summer strip ran along a
grey-green bank, and in autumn the margins stayed lush beside a dry bank.
Under the flag the mesh pass applies the same `seasonalGround` to kit grass
(not leaves, not painted or atlas-clad pieces). Summer is the identity.
Lab kgs (Cambridge, every flag, winter and autumn, three shots): the margins
and berms now match the bank; GPU equal (3.92/3.93, 2.82/2.83, 2.48/2.48 ms).

### `winter-bare` (2026-12-24, wb)

In winter a deciduous kit crown kept 30 % of its leaf cells (#1185), coloured
a light tan: near the camera, with several card layers overlapping, that read
as a full crown of dry leaves, not a bare tree. Under the flag the lit pass
and its cut-out pre-pass (one `winterCrownKept` for both, so they still agree)
keep 12 % near the camera, and the kept cells are shaded ×0.55 to dark twig
clusters, so the modelled branches show through. The fill back to a solid
twig haze from 160 m to 450 m is unchanged, so a far wood does not vanish to
sticks. Shadows still cast the full crown (as before). Lab wb (Cambridge,
winter, every flag + `kit-ground-season`): bare trees with their limbs
visible; GPU equal (3.94/3.93, 2.65/2.66, 2.49/2.49 ms).

Rome (243) in winter, with and without `winter-bare` (lab wb-243): the stone
pines and other evergreens keep their full green crowns; only the deciduous
broadleaves thin to branches. Boston (61, sv-61) with every flag on: no new
regional gaps found.

### `water-skirt` (2026-12-24, ws) — the pale kerb was a gap, not a reflection

Correction to the finding above: skipping the water pass (`GFX_SKIP_PASSES=water`)
shows the band is the clear colour, not a sky reflection. The bank stands
`BANK_LIFT_METRES` (0.1 m) above the water and the water strip stopped at
the bank's inner edge, so a low camera saw through the gap under the bank's
lip. Under the flag the water pass's strip reaches `WATER_SKIRT_M` (2 m)
under each bank (`skirtStrip`, after `openStripSides`); the shore distances
move with it, so shore effects still read 0 at the real waterline. Lab ws
(Cambridge bow-crew-midday): the kerb is gone from the middle distance
outward; GPU equal (2.81/2.82, 2.48/2.48, phone-low 1.54/1.52 ms).
Open: a short stretch nearest the camera keeps a thinner band even with a
6 m skirt, so something else (bank and water edges sampled at different
rows on a bend, or the bank set back there) leaves a gap; not found yet.
The lake polygon's shore (`lakeShore.ts`) has the same lift and is not
changed. A 2 m skirt keeps the waterline within 2 m where a falling
relief takes the bank's first metres below the water.

### `bank-lip` (2026-12-24, bl) — the near stretch of the kerb

The stretch `water-skirt` left near the camera is not a gap: with the bank
skipped it sits on the water, in front of the bank. It is the water beside
the bank mirroring sky, because its reflected ray passes under the lifted
bank's lip, where a real bank has a face down into the water. Under the flag
the bank strip gets one more column per row (`lipMetres`, `BANK_LIP_METRES`
0.5 m): a face from the bank's edge down below the water, 5 cm into the land
so its triangles stand off the water footprint, shore distance 0 (wet
earth). The water now mirrors it; it also closes the direct-view gap on its
own. The shadow-depth bank is unchanged. Lab bl (Cambridge, none / skirt /
lip / both): the kerb becomes a thin earth edge; both flags together leave
only a hairline nearest the camera. GPU equal (bow 2.81/2.83/2.82/2.82,
canal 2.48/2.46/2.49/2.47, phone-low 1.53/1.53/1.51/1.53 ms). Proposed with
`water-skirt` as a pair.

### What the whole experimental set costs (2026-12-24, perf-*)

Cambridge, tier defaults vs every experimental flag forced on (121 flags,
spec-all16), GPU p50: phone-chase-low 0.86 → 1.51 ms, phone-start-medium
1.47 → 2.20, chase-canal-midday 2.24 → 2.47, side-bank-overcast 2.24 → 2.45.
Bisected on phone-chase-low (quarters, then fours, then single flags):

| Flag | phone-low GPU | Note |
|---|---|---|
| `upscale-sharp` | +0.20 ms | the full-resolution bicubic pass; minTier low, the price of a sharp phone frame |
| `osm-terraces` | +0.17 ms | ~900 more kit houses; minTier high, so never on a low phone when graduated |
| `taa` | +0.07 ms | |
| every flag of this session's generator work (last quarter) | +0.00 ms | regional reeds to bank-lip |

The rest is spread thin (≤0.04 ms a group of four). Graduated by `minTier`,
a low phone pays roughly the `upscale-sharp` and `taa` share, not the forced
total.

### For the water work (#1600-#1602): near-boat glitter on the phone (2026-12-24, gl)

Cambridge phone-start-medium, every flag on, one glint flag off at a time:
`water-glint-crests` draws the near glitter as crest-shaped flakes, dense and
white enough to read as snow in the lower third of a portrait frame; without
it the points are round dots, sparser; without `water-glint` at all a broad
smeared sheen returns (worse); `water-glint-smooth` and `water-capillary` move
it little. The crest shape is the more physical one, so the proposal is a
tuning pass, not a removal: fewer and dimmer crest flakes near the camera
(their density or brightness falling with the pixel footprint), not changed
here.

### `shore-fill-edge` (2026-12-24, sfe) — Thyro's slabs on the grass

Surveying the Dutch courses (Thyro 146, Heerenveen 277): the Twentekanaal's
gravel shore had pale flat slabs scattered on the grass up to ~20 m from the
water (seen from above with `GFX_FOCUS=r-147-twentekanaal-bowstring-bridge
GFX_AIM=220,0,160`, and at golden hour as rafts along the shore). They are
`f02-bank-shingle-shelf`: the density floor's shore fill places half its
items as `scatter` (anywhere on the bank) and took any of the shore's
objects, waterline shelves included. Under the flag (`shoreFillIds`,
`WATERLINE_ONLY_IDS`: the shingle, sand and boulder shelves and the reed
margin) a scattered item takes only the shore's loose objects (boulders,
driftwood, reed stands); the bank edge keeps them all. Lab sfe: shelves
131 → 65, all along the waterline; the rest boulder clusters; GPU equal
(golden 2.73/2.73, overcast 2.56/2.56, phone-low 2.09/2.08 ms).

### `regional-trees`: the Italian cypress outside the Mediterranean (2026-12-24, cy)

LaSalle (257, Quebec) planted 16 Italian cypresses: the `cypress` and `palm`
species' model, which no temperate climate swapped. `SWAPS` now turns it into
the region's columnar or evergreen tree: oceanic Lombardy poplar,
continental poplar or Norway spruce, boreal spruce, na-east eastern white
pine, na-pacific Douglas fir, east-asia the zelkova (tropical and na-south
already gave the palm). It stays where it is planted: the Mediterranean,
California (na-west), Australia, southern Africa, the arid and South
American climates. Lab cy (LaSalle, every flag): cypresses 16 → 0, GPU equal
(2.71/2.71, 2.22/2.21 ms). Surveyed this round too: Cuyahoga (114) and
Seekonk (104), nothing new; Stonehaven (175) is declined by the importer
(no traced path).

### `regional-trees`: the pollarded willow outside Europe (2026-12-24, pw)

An audit of every kit tree the profiles plant through `regionalTreeIds`, per
climate, found one more European habit left everywhere: the pollarded willow
(e12), pruned to a knuckled stump, a European practice. Outside Europe it now
becomes the unpruned weeping willow (the Americas, East Asia), the rain tree
(tropical), the river red gum (Australia) or the umbrella thorn (southern
Africa, arid). The rest of the audit reads plausibly (weeping willows and
Lombardy poplars are planted worldwide; alder scrub is generic). Lab pw
(LaSalle): pollarded 111 → 0, weeping 120 → 161; GPU equal.

### Trial, not shipped: `regional-field-hedges` (2026-12-24, fh)

Idea: the bank's invented field hedges (bank.wgsl `fieldPattern`) are a
British pattern, so scale them per climate (`fieldHedgeShareFor`: oceanic 1,
continental 0.5, na-east 0.35, australia 0.1, arid 0 ...), carried in the
grass uniform's spare float. Measured on Cambridge as na-east (high-water-
dawn), Seekonk (104) and Piešťany (17) as arid (ten high survey points): the
switch changed nothing beyond TAA noise, at most ~1000 pixels in one frame.
The invented grid seldom shows: where the map knows the land cover near the
river (most courses), it decides the ground, and real map hedges switch the
invented ones off. Not worth a flag; reverted. The patch is kept in the job's
temp folder, not in the tree.

### `osm-terraces` from medium (2026-12-24, ot)

Measured on the phones with `kit-facades` (Cambridge, Boston): +0.03-0.07 ms
GPU on phone-start-medium (it draws fewer buildings than desktop high, where
it cost 0.17-0.29 ms), +0.12-0.22 ms on phone-chase-low. `minTier` moves from
high to medium; the low tier stays without it. (Boston's windowed blocks
across the river are `kit-facades`, already from low and free: 1.46/1.47 ms.)

### `foliage-cards` from medium (2026-12-24, fc)

The one flag still held to the high tier. On the phones (Cambridge, fc-171)
it costs nothing measurable (phone-start-medium 1.48/1.48 ms, phone-chase-low
0.86/0.86), as the leave-one-out found (0-0.05 ms on phone medium against
+0.23 on desktop high). The medium phone's trees get leafy outlines instead of
solid blobs, and the reed bank loses its pale stalk cards. `minTier` moves to
medium; the low tier stays without the card atlas download.

### `sky-ibl` and `scenery-pbr` from low (2026-12-24, mt/si)

The medium flags measured on phone-chase-low: `sky-ibl` 0.86 vs 0.87 ms and
`scenery-pbr` 0.87 (Cambridge, mt-171); together on Boston 0.98/0.98 ms
(si-61). `bank-grass`, `far-cards` and `town-furniture` change almost nothing
on that shot. With the pair the low phone's facades read brick and terracotta
instead of purple-grey (the sky-lit ambient). Both move to `minTier: 'low'`;
the medium tier was the plan's first guess, never a measured limit.

### Frame pacing headless is a false green (2026-12-24, pace31)

`webgpu-frame-pacing.spec.ts` run headless (with `PW_LOCAL_CHROME`, through
either the default or the CI config) "passes" all five tiers in under a
second each: the ride falls back (`waitForRideOutcome` → 'fallback'), and a
well-formed decline counts as a pass. A pacing result is real only when each
tier takes its ~90 s; check the durations before quoting one. The cause is
the missing `--use-angle=vulkan` (the lab passes it, the spec does not):

    VITE_GFX_FEATURES=<flags> PW_LOCAL_CHROME=/usr/bin/chromium \
      PW_EXTRA_CHROME_ARGS="--use-angle=vulkan" npx playwright test \
      --config=playwright/playwright.config.ci.ts --workers=1 \
      playwright/tests/webgpu-frame-pacing.spec.ts

(a headed run does not launch from a background session). With it, all 123
flags (spec-all17, after today's tier moves), pace31: 5/5, each tier rowing
its full 1.6 min.

### Graduated: 20 flags (2026-12-24, pace32)

The owner's decision: the regional group (building-variety, regional-roofs,
regional-reeds, regional-trees, regional-hedgerows, garden-boundaries),
landscape variety (treeline-ridge, treeline-variants, townscape-variants,
woodland-stands, margin-variants, card-core-shade, card-ground), the bank
and water edge (bank-footing, bank-atlas-soft, shore-fill-edge, water-skirt,
bank-lip) and seasons (kit-ground-season, winter-bare) are `ready`: 39 ready
flags in all. Frame pacing with the new defaults, real 90 s rows: 5/5.
treeline-variants, card-core-shade and card-ground act only where
treeline-cards / foliage-cards are on, which are not yet ready.

### OSM look tags are rare (2026-12-24)

Share of buildings carrying each tag near two courses (Boston's baked
Charles bundle, 799 buildings; Overpass count around Rome's Tiber, 7889):
roof:colour 3% / 0%, roof:material 0 / 0, building:colour 0.3% / 0,
building:material 0.9% / 0, roof:shape 37% / 1%, building:levels 35% / 7%.
(Prague, Hamburg, Cambridge: the public Overpass server was at capacity.)
Reading roof:colour/roof:material would change about one roof in thirty at
best, so it is not built. The look of a mapped town comes from the regional
fallbacks: `regional-buildings`, `kit-facades`, `kit-textured`,
`kit-weathering` (all measured, not yet ready) carry it.

### Graduated: 15 more (2026-12-24, pace33)

The owner's decision: the building look (regional-buildings, kit-facades,
kit-textured, kit-weathering), the card trees (foliage-cards from medium,
treeline-cards from low; with them treeline-variants, card-core-shade and
card-ground now show) and the older measured candidates (bank-ashore,
venue-facing, lake-clear, landmark-clear, grade-contrast, canopy-depth,
ring-townscape, skyline-heights, landmark-kit). 54 ready flags. Frame pacing
with the new defaults, real 90 s rows: 5/5 (a first run lost its preview
server mid-way, connection refused; the rerun was clean).

### Graduated: light and sky, water (2026-12-24, fam/pace34)

With 54 ready flags the default golden shot on Cambridge still had a white
sky, pale water and blue window squares; the experimental families added
one at a time (fam-171, desktop / medium phone): light and sky +0.10 / +0.27
ms (the sky, the golden light, the brick), water +0.14 / +0.38 (reflections,
darker water), the remaining scenery +0.83 / +0.47 (little visible there).
The owner's decision: light and sky (12: camera-framing, sky-ibl, scenery-pbr, low-sun-lift, taa-sharpen, upscale-sharp, low-clouds, meter-horizon, sky-offcentre-ray, sky-chroma, highlight-hue, ground-climate) and
water (25) are ready, the water group on this branch ahead of the #1600-#1602
owners' word, any clash settled at the merge. 91 ready flags. Frame pacing,
real 90 s rows: 5/5. The 30 scenery flags left need a flag-by-flag look.

### The 30 scenery flags, one at a time on the 91-flag defaults (2026-12-24, sc1)

Cambridge, chase-bank-golden (desktop) / phone-chase-medium: GPU delta and
share of pixels changed (noise floor about 1%, TAA). Lab served on port 5180
through BASE_URL (5173 stays free for the owner's dev server).

| Flag | Desktop ms | px % | Phone ms | px % |
|---|---|---|---|---|
| `baked-ao` | -0.01 | 7.9 | 0.00 | 0.5 |
| `osm-terraces` | +0.63 | 6.3 | +0.39 | 1.1 |
| `embankment-scrub` | +0.32 | 2.9 | +0.35 | 1.9 |
| `bank-fringe` | +0.03 | 2.0 | +0.01 | 0.8 |
| `embankment-hedges` | +0.15 | 2.0 | +0.10 | 0.5 |
| `leaf-photo` | -0.01 | 1.9 | +0.01 | 0.0 |
| `bank-grass` | -0.04 | 1.5 | 0.00 | 0.4 |
| `sprite-trees-off` | -0.26 | 1.2 | -0.25 | 0.3 |
| the other 22 | within ±0.04 | ≤1.4 (noise) | | |

Free and visible: `baked-ao` (shaded crown interiors), `bank-fringe`,
`leaf-photo`, `bank-grass`; `sprite-trees-off` saves 0.25 ms with no loss in
view. `osm-terraces`, `embankment-scrub` and `embankment-hedges` buy their
change dearly here.

Graduated from that table (owner's decision): `baked-ao`, `bank-fringe`,
`leaf-photo`, `bank-grass`, `sprite-trees-off`. 96 ready flags. Frame pacing
against an own preview on port 5180 (BASE_URL), real 90 s rows: 5/5 (pace35).

### `terraces-near`: osm-terraces at less than half the price (2026-12-24, tn)

`osm-terraces` repeats a flat-roofed or shed kit block up to 4 x 3 times in a
long footprint, a draw a copy, wherever the building stands. Far off a row
and one stretched block look alike. `terraces-near` (experimental, medium)
keeps the copies only within `REPEAT_NEAR_METRES` (250 m) of the course
(`courseDistance`, factored out of `rankBuildingsByVisibility`); true
terraces are one model anyway and stay. Lab tn-171 / tn-61 (default, +terraces,
+terraces +near), GPU ms and models drawn:

| Shot | defaults | osm-terraces | + terraces-near |
|---|---|---|---|
| Cambridge chase-bank-golden | 2.67 (3756) | 3.27 (4916) | 2.92 (3911) |
| Cambridge phone-chase-medium | 2.03 (2669) | 2.41 (3751) | 2.19 (2826) |
| Boston chase-bank-golden | 2.76 (3598) | 2.86 (4116) | 2.86 (4062) |
| Boston phone-chase-medium | 2.13 (3286) | 2.17 (3804) | 2.17 (3750) |

The near rows are unchanged (0.7 % of pixels, noise; the terraces themselves
change 6 %). Boston's buildings stand by the river, so nothing is cut there.

Graduated (owner's decision): `osm-terraces` with `terraces-near`, from
medium. 98 ready flags. Frame pacing against a worktree build served on 5181
(BASE_URL; 5173 is the owner's dev server, and a build in the main tree
rewrites the `build/` and `.svelte-kit/` a running preview serves): 5/5,
real 90 s rows.

### `embankment-scrub`'s cost is not its cards (2026-12-24, es)

On the 98-flag defaults, Cambridge (GPU ms; defaults / +scrub / no
foliage-cards / no foliage-cards +scrub): chase-bank-golden 2.92 / 3.24 /
2.97 / 3.35, chase-bridge-midday 2.76 / 2.78 / 2.80 / 2.81. The ~300 plants
(237 alder scrub, 61 birch) cost +0.32-0.38 ms where the bridge is far off
and tiny on screen, and almost nothing at the bridge itself; the leaf cards
make no difference. The far scrub already hands over to its far rung
(`scrub-far`). Next: a per-pass GPU breakdown of that frame (shadow cascade
or the far rung's overdraw are the suspects) before trimming placements.
Stays experimental, as does `embankment-hedges`.

Follow-up (renderStats, same frames): the scrub adds 240k triangles to the
colour pass (880k -> 1.12M) and none to shadows (69k both): it is geometry,
not shadow or cards. About 900 triangles a plant, a mix of the LOD1 rung
(alder 1576, birch 2170) inside the detail distance and the 26-triangle far
rung past it. The cheap fix is to hand the embankment's plants to the far
rung sooner (their own, shorter detail distance), since by the bridge they
are a band of texture, not plants: a change to the LOD schedule, left for a
measured pass of its own.

`embankment-scrub` at 8 m spacing, plants 1.3x (es2-171): +0.23 ms desktop
golden (was +0.32), +0.20 ms medium phone (was +0.35), +158k triangles (was
+240k); bridge-midday unchanged. Still the dearest scenery flag; the LOD
schedule change above is the rest. Experimental.
