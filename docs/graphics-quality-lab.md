# Graphics quality lab

_Measures what the [graphics roadmap](graphics-roadmap.md) changes: it
photographs frozen frames on a real GPU, once per flag variant, and turns them
into numbers, diffs and one contact sheet. It is for people and for agents. An
agent reads `report.md`, then opens `contact-sheet.png` to look._

## Quick start

```bash
# Today's look vs every graphics flag forced on (the default variants):
PW_LOCAL_CHROME=/usr/bin/chromium GFX_HEADLESS=1 npm run gfx:measure

# A feature under work, against an earlier run:
GFX_VARIANTS="baseline=none;pbr=none,scenery-pbr" \
  PW_LOCAL_CHROME=/usr/bin/chromium GFX_HEADLESS=1 \
  npm run gfx:measure -- --against reports/gfx/<earlier-run>

# Just the report, on the newest run under reports/gfx:
npm run gfx:report
```

The capture builds the app and serves it at the deploy's base path, like
`test:e2e`. Set `BASE_URL` to use a server that is already running. Output goes
to `reports/gfx/<timestamp>/` (git-ignored).

It needs a **hardware WebGPU adapter**. The engine declines SwiftShader, and a
declined shot is recorded as `declined` in the report, not as a failure. On
the Radeon VII laptop, headless system Chromium works (`GFX_HEADLESS=1`). If a
machine's headless path returns blank frames, drop `GFX_HEADLESS` to run
headful. It is never run in CI: a baseline is a picture of one machine.

## Inputs

| Env | Default | |
|---|---|---|
| `GFX_VARIANTS` | `baseline=none;all=all` | `name=spec;…`. A spec is a `?gfx=` string ([graphicsFeatures.ts](../src/lib/scene/graphicsFeatures.ts)), pinned in localStorage before load. Start with `none,` to ignore the tier's defaults. The first variant is the baseline. |
| `GFX_SHOTS` | all | Comma-separated ids from [playwright/gfx/shots.ts](../playwright/gfx/shots.ts) |
| `GFX_SEASON` | each shot's own (summer) | `spring`, `summer`, `autumn` or `winter`: every shot of the run in that season, to check how a feature looks off summer |
| `GFX_TIER` | each shot's own | `basic`, `low`, `medium`, `high` or `extra-high`: every shot of the run on that tier. No catalogue shot is on extra-high |
| `GFX_SURVEY` | — | `chase,side,high,…`: ten points along the demo route per view, at 640×360, instead of the catalogue. `phone`: the chase view portrait at a phone's pixel ratio, medium tier; `phone-low` the same on low. Use it to choose shots |
| `GFX_SETTLE_MS` | 10000 | Forced-render settle time before the shutter |
| `GFX_ROUTE` | demo | A recorded rownative course id (`1` = Lake Quinsigamond): its course and OSM features from the unit-test fixtures, no network. Shots and surveys ride it instead of the demo river. See "Other routes" for its limits |
| `GFX_CLIMATE` | the map's | Ride the course as another `regional-trees` climate (`australia`, `east-asia`, `southern-africa`, ...): its trees and `ground-climate` dryness. A test seam (`__ROWER3D_CLIMATE`, `climateOverride`); no recorded course lies in those regions |
| `GFX_FOCUS` | none | A kit model id (`f25-bramble-scrub`): the ride loads once to find where the boat passes closest to one of its instances (`__ROWER3D_SCENERY.focus`), then every shot is taken frozen there, its own progress ignored. Each shot's JSON records the spot and `lateralM`, how far off the line that instance stands: past ~30 m the bank's planting usually hides it, so try `GFX_ROUTE` for another course |
| `GFX_AIM` | unset | With `GFX_FOCUS`: `150,30,2` stands the camera 150 m from the model's nearest instance, on the boat's side, 2 m above the water, looking at it 30 m up (`cameraAim.ts`, a test seam, `__ROWER3D_CAMERA_AIM`). For a landmark hundreds of metres inland that the rig's views leave at the frame's edge. The focus model must be placed in every variant of the run |
| `GFX_ORBIT` | 0 | Degrees (±60) to swing the view's camera round the boat, the #1609 nudge: `side` with ±60 looks well along the bank it faces, `chase` with ±60 looks across to one bank |
| `GFX_SURVEY_LIGHTING` | midday | `dawn`, `golden`, `overcast` or `dusk`: the survey at that time of day |
| `GFX_SURVEY_POINTS` | all | `85,95`: only those survey points (ids end in the point), to bisect one frame |
| `GFX_MOTION` | unset | `1`: no freeze, the demo ride rows live and the frame is caught mid-motion. For temporal effects (`taa`): judge ghosting and fading oars by eye; variants are not pixel-comparable |
| `GFX_MOTION_FRAMES` | `0` | With `GFX_MOTION=1`: that many more frames after the first, each forced ~50 ms of rowing later (`<shot>-m01.png`...), to measure flicker as frame-to-frame change in a band rather than judge one frame (`water-ssr-reach`, fl2) |
| `GFX_COST_FRAMES` | 60 | Frames sampled for GPU/CPU cost after the shot |
| `GFX_OUT` | `reports/gfx/<timestamp>` | Run folder |
| `GFX_HEADLESS` | off | `1` for headless |
| `GFX_CHANNEL` / `PW_LOCAL_CHROME` | Playwright Chromium | Browser: `chrome`, or a path such as `/usr/bin/chromium` |

Report flags: `--baseline <variant>`, `--reference <dir>`, `--against <runDir>`, `--no-assets`.

The `crew-*`, `boat-whole-midday` and `blade-close-midday` shots carry their
own close camera, set in metres from the player's boat (`boatCam` in
[shots.ts](../playwright/gfx/shots.ts), the same test seam as `GFX_AIM`): the
rig's views show the crew a few pixels tall. The four `crew-side-*` shots are
one stroke: catch, mid-drive, finish, mid-recovery.

## What each shot pins

Tier (`__VIRTUALROW_PERFORMANCE_MODE`), lighting and camera view
(localStorage), the scene clock and boat position (`__ROWER3D_FREEZE`), the
GPU governor at scale 1.0 (released after the shutter, before the cost
sample), and the flag set. Every DOM overlay is hidden, so the frame is the
canvas alone.

Each capture's JSON records the flags the app **actually applied**
(`window.__VIRTUALROW_GFX_FEATURES`, published by debug and test builds). The
capture fails if a variant names an unknown flag.

## Outputs

| File | |
|---|---|
| `report.md` | Findings, variant means with % change vs baseline, a table per shot, the kit table |
| `report.html` | The same next to every frame and diff |
| `report.json` | Everything; what `--against` reads |
| `contact-sheet.png` | Shots down, variant and diff ×4 across (a grid, for one-variant runs) |
| `diff/<variant>/<shot>.png` | Heat map of the change vs baseline: black is unchanged |
| `<variant>/<shot>.png/.json` | The frame, flags, adapter, render stats, cost |

## Metrics

All computed in [imageMetrics.mjs](../scripts/gfx-quality/imageMetrics.mjs) on
the whole frame, and per horizontal third in `report.json` (in a chase view the
top third is where the world shows).

| Metric | Meaning | Better |
|---|---|---|
| detail | Mean Sobel gradient of luminance | ↑ (to a point) |
| edgeDensity | Share of pixels on an edge | ↑ (to a point) |
| flatFraction | Share of pixels whose 5×5 neighbourhood has no texture: the flat-shaded "toy" signal | ↓ |
| paletteRichness | Colours (5 bits a channel) that each cover ≥0.01% of the frame | ↑ |
| colourfulness | Hasler–Süsstrunk | match the photos |
| contrastRms, entropy, clipLow/High | Tonal range, information, crushed blacks / blown whites | entropy ↑, clip ↓ |
| **realism** | RMS z-score of the metrics above against the reference photos | ↓ |
| SSIM, changed %, meanAbsDiff, PSNR | Difference vs the baseline variant | — |
| GPU / CPU ms p50, p95 | `__ROWER3D_FRAME_STATS` over forced frames | ↓ |
| tris, draws | `__ROWER3D_RENDER_STATS` | within `RENDER_BUDGET` |

The kit table comes from [assetStats.mjs](../scripts/gfx-quality/assetStats.mjs):
the GLB JSON chunks under `public/assets/scenery` (triangles, materials,
textured share, normal maps, bytes), per tier and LOD rung.

### Reference photos

`realism` needs real photographs in `reports/gfx-reference/` (or
`--reference <dir>`). Use your own photos of rowing water, or CC0 ones, framed
like the shots: from a few metres above the water, river and banks in view, in
different light. Twenty or more make the spread meaningful. They stay out of
git unless their licence is recorded.

### Reading the numbers

- **Two identical variants measure the noise floor.** With no flag wired,
  `baseline` and `all` differ by a few pixels at most (2026-12-20: 0.00%
  changed, SSIM 1.0000). A finding like "changed no pixels" on a real variant
  means the flag has no consumer or did not apply.
- **Numbers confirm direction; eyes decide.** More edges can be more noise. Look
  at the contact sheet before believing a delta.
- **Cost numbers are relative**: forced frames on one machine. Pacing and
  stalls are the frame-pacing spec's job (`webgpu-frame-pacing.spec.ts`).
  It rows the demo river, which has no land data there; `GFX_ROUTE=<id>` rows a
  recorded course with its terrain instead.

## For agents

1. Run `gfx:measure` with the variant under work against the last baseline
   run.
2. Read `report.md` first: findings, then the variant table.
3. Open `contact-sheet.png` with the image reader, and individual frames or
   diffs from `report.md`'s links where a number moved.
4. Quote the variant table and attach the contact sheet in the PR.

## Blind A/B

For a look the numbers cannot settle, judge it blind:

```bash
npm run gfx:ab -- reports/gfx/<run> <variantA> <variantB> [--seed 7]
```

It writes `reports/gfx/<run>/ab-<seed>/index.html`. Every shot both variants
captured becomes a pair, on random sides and in random order, the frames
copied under neutral names. Click the better frame (or "No difference"), then
"Show the result" for the tally and which side was which. The same seed gives
the same page, so a set of picks can be scored again later.

## Phone pixel ratio

The phone shots (`phone-chase-*`) draw at a Pixel 7's device pixel ratio,
2.625, through the shot's `pixelRatio`; the engine then renders at the
tier's cap like the phone does (1.25× on low, 1.5× on medium). Each shot's
JSON records what the page really drew at: `pixels.devicePixelRatio` and
`pixels.backing` (the canvas's width and height). Phone runs from before
2026-12-21 drew at ratio 1, a third to a half of the pixels, and are not
comparable with later ones.

## Per-pass GPU time

`GFX_PASS_TIMING=1` times every pass of the frame graph on the GPU: the
timer stamps the clock after each pass (an empty render pass per stamp,
behind the `window.__ROWER3D_PASS_TIMING` test seam, never on for a
rower), and each capture records `cost.passMsP50`, every pass's median in
ms. The passes sum to the frame; the stamps themselves add a little, so
compare pass times with pass times, and quote `gpuMsP50` from runs without
it. First reading (pass1, 2026-12-21), full stack against the plain engine:
on desktop high `sceneryMesh` 0.42 -> 0.80 ms is most of the stack's cost
(cards, hedges, facades); on the phone at medium `water` 0.32 -> 0.45 ms
and `taa+postFx` 0.44 against `postfx` + `msaa-resolve` 0.34 ms.

## Other routes

`GFX_ROUTE=<id>` imports a recorded rownative course through the Routes
screen (`playwright/gfx/route.ts`) and rides the demo on it, offline: the
course from `src/__tests__/fixtures/rownative/`, Overpass answered from
`src/__tests__/fixtures/osm/<id>.json`, elevations a flat level. It rides
signed in as a placeholder rower: a guest gets map data from pre-baked
bundles only (#1574), so any other course would draw the fallback. Each
capture records `pixels.waterDetection` and `pixels.polygonWater`, so a run
says what the water really drew as. Course 1 (Lake Quinsigamond) draws as a
lake with 13 islands through the polygon-water pass.

An imported course's id is the time of its import, and the bank scenery's
seeds come from the id, so each import dresses the banks differently. The
lab pins `Date.now` for the import alone, so every capture of a course is
the same scene (three captures of one shot are pixel-identical); before,
one capture in eleven caught a stretch of skyline strips the others did
not have. A route rides its published landscape bundle (#1181: terrain,
land cover, built form), as a rower on the course gets it: the lab fetches
`<id>.json` and `index.json` from the deploy once into `reports/gfx/.cache/`
(ignored, 1-2 MB a course) and serves them, with the course's terrain file
(the published one, or the recorded one in `src/__tests__/fixtures/terrain/`; `GFX_TERRAIN=0` rides without);
`GFX_LANDSCAPE_DIR=<dir>` takes freshly baked `<id>.json` files from there first; `GFX_LANDSCAPE=0` rides
without, on the invented backdrop ring (#725). A variant run is a fresh
import each time, so it costs the import's minute.

## Shot changes

- 2026-12-21: `chase-bridge-midday` and `chase-bridge-dusk` moved from
  progress 0.25 to 0.29. Bridges are now placed by distance along the
  course rather than route point index (96c43002), which moved the demo's
  River Street Bridge from 0.26 to 0.311; at 0.25 the shots no longer
  framed it. Their frames from earlier runs are not comparable with later
  ones, and nor are the other demo shots that saw that bridge
  (`bow-crew-midday`, `cockpit-crews-midday`, `phone-chase-low`,
  `side-bank-overcast`).
