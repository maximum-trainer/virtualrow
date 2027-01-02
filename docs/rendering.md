# Graphics rendering

VirtualRow's 3D scene is drawn by a hand-written WebGPU engine under `src/lib/renderer/`. There is no three.js, no React Three Fiber, no Babylon, no PlayCanvas. The pre-#542 React + Three.js scene was retired on 2026-10-31; the historical note is in [agents.md §3D scene composition](../agents.md#3d-scene-composition).

## Stack

| Layer | Implementation |
|---|---|
| Device + adapter | `src/lib/renderer/engine/device.ts` — rejects software adapters unless `?review=1` + `__VIRTUALROW_ALLOW_SOFTWARE` seam is live (debug-only) |
| Shaders | WGSL co-located with each pass (`passes/*.wgsl`). No runtime GLSL cross-compile |
| Mesh assets | glTF/GLB via `plan/boatMeshLoader.ts` and `sceneryMeshPass`; meshopt-compressed |
| Textures | KTX2 UASTC → BC7 via `ktx2Decoder.ts` + `uploadBc7` (`engine/textures.ts`), with PNG fallback |
| Scene composition | `engine/rideScene.ts` — orchestrates per-frame passes |
| Route data → scene | `src/lib/ui/sceneryRoute.ts` — distance-along-polyline, segment profiles |
| Per-frame hot path | Framework-free; sits outside Svelte reactivity and outside Effect-TS (per [#892](https://github.com/maximum-trainer/virtualrow/issues/892)) |

## Scene composition

Passes under `src/lib/renderer/passes/` run in a fixed order each frame, composed by `rideScene.ts`:

1. **Shadow cascades** (`cascadedShadows.ts` + depth passes) — bind group 1 is reserved for shadow resources; see [agents.md §8](../agents.md#8-rendering-webgpu-on-the-linux-gpu-runner--the-three-traps).
2. **Opaque geometry** — `bank.ts`, `boat.ts`, `sceneryMesh.ts` (every authored GLB instance), `scenery.ts` (geographic strips only — see below), `clouds.ts`.
3. **Water** — `water.ts` (default) or `waterPolygon.ts` (OSM polygon water, [#641](https://github.com/maximum-trainer/virtualrow/issues/641)), with SSR capture at high and extra-high. At basic, low and medium (`tierCaps.leanPasses`) the far ground is a pass of its own after the water, and fills only the pixels nothing else drew.
4. **Translucents and particles** — `oarSplashParticles.ts`, `wakeParticles.ts`, `rainOverlay.ts`.
5. **Post** — luminance → bloom (down/up) → DOF (extra-high only) → SSAO (high and extra-high) → composite (ACES tone map, FXAA).

The WGSL `Frame` uniform is 272 bytes ([#657](https://github.com/maximum-trainer/virtualrow/issues/657)). Depth sampling uses `textureSampleLevel` with an integer mip (`0i`).

## Scene-object rule: authored GLBs, not runtime triangles

The default for any new scene object is an **authored 3D model committed to the repository** — a GLB under `public/assets/scenery/tier-*/*.glb` or `public/assets/boat/*.glb`, built from a reproducible CadQuery recipe under `scripts/` or an llm-cad export, and drawn by `sceneryMeshPass`. See [agents.md §3D scene composition](../agents.md#3d-scene-composition) for the full rule and its history ([#623](https://github.com/maximum-trainer/virtualrow/issues/623), [#627](https://github.com/maximum-trainer/virtualrow/issues/627), [#957](https://github.com/maximum-trainer/virtualrow/issues/957)).

The retained exceptions are:

- **Geographic strips** whose shape comes from the route itself: `bankStrip`, `waterStrip`, `skyDome`, `waterPolygon`/`islandLand`/`ringBankStrip`, and the per-terminus turning-basin disc in `basinFootprint.ts` (added for [#748](https://github.com/maximum-trainer/virtualrow/issues/748) D2-a).
- The **SSR/test-only boat fallback** in `boatMesh.ts` — never user-facing; a real load failure publishes `renderer-unavailable` on `__VIRTUALROW_WEBGPU_HEALTH` instead.

The rule is mechanically enforced by `src/__tests__/sceneObjectRule.test.ts`, which reads `GEOMETRY_ALLOWLIST` in `src/lib/renderer/sceneObjectRule.ts`. A renderer file that writes an index buffer and is not on the allowlist (with a role and a reason) fails the test.

## llm-cad scenery kit

Scene assets under `public/assets/scenery/` and `public/assets/boat/` are generated with the `llm-cad` repo and published as versioned releases of [maximum-trainer/virtualrow-assets](https://github.com/maximum-trainer/virtualrow-assets) (#1764 Phase 3). This app pins one in `assets.lock.json`; `npm ci` unpacks it (`scripts/fetch-assets.mjs`). The pipeline, in that repository:

1. `scripts/build_scenery.py` ([#449](https://github.com/maximum-trainer/virtualrow/issues/449)) and the HD rower `scripts/crew_body.py` ([#672](https://github.com/maximum-trainer/virtualrow/issues/672)) produce GLBs via CadQuery.
2. `.github/workflows/scenery-generation.yml` + `llm-cad-rowers.yml` + `mountain-kit-generation.yml` regenerate kits; the monthly runs open PRs with the diffs.
3. `plan/sceneryLod.ts` resolves `lod0_hq` (high / extra-high, within 40 m) → `lod0` → `lod1`.

OSM buildings are not extruded — they draw from the `tier-d-osm/` profile-and-size-band kit ([#890](https://github.com/maximum-trainer/virtualrow/issues/890) FR3).

## Wind and water state (#1146)

The rower picks a water state in Route config: **Flat** (the default, today's water with a light breeze), **Light chop** or **Headwind chop**. `src/lib/domain/waterState.ts` holds the presets; each sets:

| | Flat | Light chop | Headwind chop |
|---|---:|---:|---:|
| `windStrength` (crown, reed and flag sway, 0..1) | 0.25 | 0.55 | 1 |
| `waveSlopeScale` (every wave train) | 1 | 1.35 | 1.7 |
| `chopScale` (extra on the short trains and the detail octave) | 1 | 1.8 | 2.6 |
| `sprayScale` (oar-splash drops per burst) | 1 | 1.5 | 2.2 |
| `headwindMps` (wind against the boat) | 0 | 0 | 6 |

Flat is the identity for the water, so visual baselines recorded before #1146 still hold for the water surface.

- **Sway** (`plan/sceneryWind.ts`, FR1): the scenery-mesh vertex stage moves leaf-flagged vertices of tree crowns, whole reeds and grass, and flags (by distance from the pole). Each mesh's kind comes from its kit id (`swayKindFor`). Shadows come from the static cache and do not sway; the amplitudes (≤ 0.3 m on a 15 m crown) keep that invisible.
- **Waves** (`plan/waterWaves.ts`, FR5): `waterSlope(p, t, dist, wave, chop)` weighs train *i* by `wave · (1 + (chop − 1) · i / 11)`, longest first.
- **Erg mode is cosmetic.** Nothing here touches the boat's speed.
- **On-water mode (#1145)** applies `onWaterSpeedFactor(stillAirSpeedMps, headwindMps)`: at the rower's fixed power, `P = a·v³ + b·(v + w)²·v` with air drag `b` at `AIR_DRAG_SHARE` (10 %) of the still-air resistance. It is 1 in still air, below 1 into a headwind, above 1 with a tailwind, and never reverses the boat; a 6 m/s headwind costs a 4 m/s single about 16 % of its speed. #1146 states it, and #1145 wires it into the mode.

Test seams: `window.__ROWER3D_WATER_STATE` (the state in force) and, in test mode, `window.__ROWER3D_SET_WATER_STATE(state)`.

## Life on the water (#1146)

- **Ducks and swans** (FR2): `scenery/wildlife.ts` plans seeded groups per route (one to four mallards, or a pair of swans, about every 180 m, 2 to 13 m off the line) and steps a pure scatter sim. Once the boat is within 15 m, a bird swims away from the boat's line (a duck at 2.6 m/s, a swan at 1.3 m/s), stops at the water's edge, and settles 40 m after the boat has passed. `engine/wildlifeScene.ts` draws the birds from 220 m ahead to 80 m behind as dynamic `tier-w` kit meshes (`w01-mallard-duck`, `w02-mute-swan`). Telemetry is `__ROWER3D_WILDLIFE`; in test mode, `__ROWER3D_PLACE_BIRD(kind, aheadM, lateralM)` places a bird.
- **Coach launch** (FR4): during a structured workout (`RideFrame.structuredWorkout`), the `a08-umpire-launch` kit holds station 12 m off the stroke side and about 15–17 m ahead of the boat, where the chase view shows it whole (maintainer, 12 Dec). The stroke side is port (the negative `placeBoat` lateral; it flips on a turned-around row). It motors up from 35 m behind when the workout starts, follows on a speed-limited spring capped at 9 m/s, and drops back out of sight when the workout ends. A coach stands at the helm (#1324): a rigid-limb figure in a dark club jacket with a hi-vis band (`w12-figure-torso-coach`) on the shared head, arm and leg parts, holding a megaphone (`w13-megaphone`). `figuresScene` draws it as a *rider*: its root is composed from the launch's own frame every frame (`COACH_STATION_M`, behind the wheel, feet on the 0.45 m cockpit floor), it turns to face the boat (`coachYawToBoat`), raises the megaphone toward the crew once every 8 s (`figurePose` 'coach' gait), is drawn at every tier and never counts against the towpath cap. On a route with no towpath figures its parts load only when the launch first comes out. The launch moored at a club start stays empty (maintainer, 12 Dec). Telemetry is `__ROWER3D_COACH_LAUNCH` (`coach.drawn`, `coach.facingErrorDeg`).
- **Towpath figures** (FR3): the scenery Overpass query also asks for `highway=footway|path|cycleway` within 80 m of the route. `utils/towpaths.ts` reduces those ways to a strip with one character per 25 m per bank (`-` means no path; `a`..`z` is a footpath and `A`..`Z` a cycleway, in 3 m steps of offset from the route line). The strip is stored as `RouteEnrichmentData.towpaths` and reaches the engine as `towpathForProgress`. `scenery/towpathFigures.ts` seeds about one figure per 110 m of path: walkers, runners (club rowers on a land run, in rowing kit) and cyclists, mostly cyclists on a cycleway. Each figure walks its path and turns back where the path ends. The pose is in `scenery/figurePose.ts` (walk, jog, cycle, carry and stand gaits as joint angles). The maintainer chose multi-part rigid limbs, so `engine/figuresScene.ts` draws each figure from the `tier-w` parts `w03`..`w09` (three torsos, a head, an arm, a thigh and a shin, each with its origin at its joint), plus `w10-bicycle`, posed on the CPU every frame. Figures stand past the drawn water's edge, on the bank's relief. The nearest figures from 160 m ahead to 60 m behind are drawn: 12 at medium, 24 at high, 32 at extra-high, and none below medium. Telemetry is `__ROWER3D_FIGURES`.
- **Real names** (FR6): bridges are named from OSM `bridge:name` or `name` (`Crossing.name`). Rowing clubs come from the scenery query's `nwr["sport"~"rowing"]` within the 300 m corridor (`utils/rowingClubs.ts`, stored as `RouteEnrichmentData.rowingClubs`). `scenery/namedPlaces.ts` merges the two into one list. As the maintainer chose (12-11), the row page shows `PlaceCaption.svelte` from 150 m before a named place to 30 m after it, and `RouteMap` labels every name.
- **Boathouse activity** (FR7): the start is a club when the venue kit puts a boathouse or club building within 250 m of the start line, or when OSM has a named rowing club there (`scenery/startVenue.ts`). The landing stage then comes alive. Two scullers carry their boats along it, a coach waves the crews out and a member walks up from the boathouse; all four are anchored figures in `figuresScene` and are drawn at every tier. A pontoon (`a03`), a moored launch (`a08`) and a boat rack (`b04`) are added to the course furniture. `__ROWER3D_FIGURES.startVenue` names the club.

## Performance tiers

With graphics on Auto, the ride page measures the engine itself (#1187 FR6, #1629): behind the loading screen it builds the bundled Charles demo scene at a candidate tier, times its warm-up frames on the GPU (`__ROWER3D_FRAME_STATS.gpuMs`), and judges the warm-up median (a few upload frames set the p95) against Auto's target: 30 fps as drawn at full resolution (maintainer, 21 Dec), or the display's frame time when that is slower. No credit is given for drawing smaller: on an Intel gen-9 iGPU the cost barely falls with resolution. Every candidate is held to the same budget. Each tier's `RENDER_BUDGET.gpuMs` says what its scene costs against the others, so one measurement predicts the rest (`domain/tierProbeSearch.ts`): the check jumps to the highest tier predicted to fit, measures it, and stops without building a tier predicted over budget by more than 35%. The kept tier is then built on the rower's own route and stored for 30 days (`adapters/autoTierStore.ts`); "Check this device again" in Settings forgets it. A device that cannot hold basic keeps basic, and the render-scale governor (#1187 FR5) looks after its frames. In the row the governor still softens the picture to chase the display, but it only asks for a lower tier next row when the frame, at the scale it reached, still misses 30 fps. `window.__VIRTUALROW_TIER_PROBE` shows what the check measured whenever telemetry is published. The old WebGL micro-benchmark is gone.

#1691 sharpens the check:

- **Starting estimate (FR2).** Before building anything the page asks the browser about the GPU (`adapters/gpuProfile.ts`, at most 1.5 s, loading screen held). `domain/gpuStartTier.ts` maps the adapter's family (`GPUAdapter.info.architecture`, Dawn's `gpu_info.json` names such as `gen-9`, `turing`, `adreno-7xx`, `valhall`), its `maxTextureDimension2D`, the backing pixel count and phone/tablet (`(pointer: coarse)`) to the tier the check builds first. An unrecognised GPU starts at `medium`, as before. More pixels or a phone can only lower it; a GPU below WebGPU's 8192 texture floor starts at `low` at most.
- **No GPU timer (FR3).** Where the adapter has no `timestamp-query`, the warm-up is read from rAF frame intervals (`ProbeResult.source = 'frames'`). Intervals are whole vsyncs, so they say whether a tier holds 30 fps, not what another tier would cost: the search walks one tier at a time and allows 5% vsync jitter (`FRAMES_SLACK`). Before #1691 such a device kept `medium`, unmeasured.
- **GPU changes (FR4).** The stored tier carries the adapter fingerprint (vendor, family, device, description). Another GPU (Chrome moved from the iGPU to the dGPU, a new card) forgets it and the row checks again.
- **Phones and tablets (FR5).** A phone heats up over a row, so it keeps one tier below the check's pick, with the pick stored as the candidate. A row that holds 30 fps for 3 minutes without a governor step promotes the candidate for the next row (never mid-row, #1149). Settings show "Auto (now: Medium, High after a smooth row)".

### Browser support matrix (#1691 FR1)

What each browser gives the check. "Unverified" rows are from the browsers' published notes and are to be confirmed on a device; each confirmation goes here and in `src/__tests__/fixtures/gpuAdapterInfo.json`.

| Browser | WebGPU | `timestamp-query` | `GPUAdapter.info` | Check measures by | Status |
|---|---|---|---|---|---|
| Chrome / Edge 113+, Windows | yes | yes (with `--enable-unsafe-webgpu` or the feature granted) | vendor + family (`intel` / `gen-9`, `nvidia` / `turing`) | GPU time | verified on a test laptop's Intel and NVIDIA GPUs (#1629) |
| Chrome / Edge, macOS (Apple silicon) | yes | expected yes | `apple` + family | GPU time | unverified |
| Chrome / Edge, ChromeOS | yes | expected yes | vendor + family | GPU time | unverified |
| Chrome 121+, Android 12+ (Qualcomm, Arm GPUs) | yes | not guaranteed by the driver | `qualcomm` / `adreno-7xx`, `arm` / `valhall` | GPU time, else frame intervals | unverified |
| Chrome, Android with other GPUs (PowerVR, Xclipse) | not listed as supported | n/a | n/a | engine unavailable | unverified |
| Safari 26, macOS / iOS / iPadOS | yes | expected no | `apple`, family may be empty | frame intervals | unverified |
| Firefox 141+, Windows; 145+, macOS Apple silicon | yes | expected no | vendor, family may be empty | frame intervals | unverified |
| Firefox, Linux / Android / Intel Mac | in progress | n/a | n/a | engine unavailable | unverified |

Sources: [WebGPU is now supported in major browsers (web.dev)](https://web.dev/blog/webgpu-supported-major-browsers), [GPUAdapterInfo (MDN)](https://developer.mozilla.org/en-US/docs/Web/API/GPUAdapterInfo), [Dawn `gpu_info.json`](https://github.com/google/dawn/blob/main/src/dawn/gpu_info.json).


| Tier | Typical hardware | Post | Shadow cascades | GPU budget (ms/frame) |
|---|---|---|---|---|
| `basic` | Low-end integrated GPU, mobile | auto-exposure, bloom, FXAA | none | ≤ 6 |
| `low` | Integrated GPU | as basic | none | ≤ 8 |
| `medium` | Discrete GPU, older | MSAA in place of FXAA | 3 | ≤ 12 |
| `high` | Modern discrete, laptops | + SSAO, SSR water, HQ near scenery | 3 | ≤ 18 |
| `extra-high` | Modern discrete, desktop | + DOF, FXAA over MSAA | 4 | ≤ 24 |

The same at every tier: the sky model, auto-exposure, and up to three ghosts. `engine/tierCaps.ts` is the authority for each switch.

`RENDER_BUDGET[tier].p95Ms` is checked per-frame by `webgpu-frame-pacing.spec.ts` (needs a hardware GPU; declines elsewhere). Stalls over 100 ms and frames over 50 ms fail the gate.

## Device loss and surfacing failures

`engine/health.ts` publishes a snapshot on `window.__VIRTUALROW_WEBGPU_HEALTH`:

- First device-lost event — amber banner, auto-retry.
- Second event — red banner, engine stops ([#586](https://github.com/maximum-trainer/virtualrow/issues/586)).
- A `reason: 'software-adapter'` or `'renderer-unavailable'` snapshot is a non-crashing refusal, not an exception.

A test seam `__ROWER3D_FORCE_DEVICE_LOST` forces the path; the hidden marker `div.rower3d-gpu-backend[data-backend=stub|live|unavailable]` lets specs assert what the user actually sees.

Per-frame telemetry lives on `window.__FRAME_STATS` and `__RENDER_STATS` (counts, GPU timings, draw-call totals — see `engine/telemetry.ts`). The polygon water pipeline has its own counters in `engine/polygonWaterTelemetry.ts`. These are the inputs to `webgpu-frame-pacing.spec.ts` and `visual/*.spec.ts`.

## Tests

Three complementary tiers (see [agents.md §2 — engine tests](../agents.md#2-test-organisation)):

1. **Pure TS** — plan, pass-graph, texture, LOD logic that does not touch `navigator.gpu`. Runs in Vitest.
2. **WGSL compile checks** — Playwright chromium on SwiftShader, assembled via vite-node, calling `createShaderModule` + `getCompilationInfo`. Surfaces Dawn errors; no pixels in cloud CI.
3. **Real-GPU pixel tests** — Linux T4 GPU runner. The three traps (Chrome Stable, Vulkan + ANGLE, xvfb-run headful) are documented in [agents.md §8](../agents.md#8-rendering-webgpu-on-the-linux-gpu-runner--the-three-traps). SwiftShader can **not** present a WebGPU canvas; `?review=1` surfaces Dawn errors only.

### Visual baselines

- Live under `playwright/tests/visual/` with PNGs in `__snapshots__/`.
- Recorded only on the Linux/SwiftShader GPU runner. Never from a developer GPU, never from Windows or macOS.
- Flow: open a PR, add the `visual-baseline` label → the `visual` job re-records, commits "chore(visual): refresh baselines [skip ci]" back to the PR branch, then re-compares. Hold the merge until that commit lands.
- Freeze the scene with `window.__ROWER3D_FREEZE` (`src/lib/scene/sceneFreeze.ts`) — it pins the clock, the boat's progress along the route, and the stroke cycle. Anything new that animates must read its time through `useAnimationFrame` or `frozenClock`.
- Move the boat to a point on the route with `window.__ROWER3D_SEEK_METERS(m)` (test mode only; `null` hands the boat back to the erg). Do not fake a position with a PM5 distance jump: a frame whose time or distance goes backwards and then forwards is read as a device reset, and `ReadingNormaliser` (`src/lib/domain/rowReading.ts`, #1121) carries the totals forward, so the boat lands somewhere else (#1361).

## Known traps

- Dawn silently discards a `queue.writeTexture` whose BC7 mip is not 4-block-aligned. `uploadBc7` sends `blocksX * 4` × `blocksY * 4`, not the logical mip extent ([agents.md §8 — regression test](../agents.md#8-rendering-webgpu-on-the-linux-gpu-runner--the-three-traps); `src/lib/renderer/__tests__/textures.test.ts`).
- `meta` is reserved in WGSL. Name a uniform field anything else.
- Pipeline creation is async (`pipelineAsync.ts`, [#813](https://github.com/maximum-trainer/virtualrow/issues/813)) — do not read `.getBindGroupLayout` from a freshly-created pipeline synchronously.
- Capturing a WebGPU canvas via `drawImage` on Windows reads black. Use `readCanvasSamples` ([#808](https://github.com/maximum-trainer/virtualrow/issues/808)).
- `expectSceneAlive` is a retired three.js global — never use it.
