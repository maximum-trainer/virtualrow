# VirtualRow — Architecture & Implementation Rules

This document defines the codebase architecture and the implementation discipline every contributor (human or agent) follows. Read it before writing code.

## What this is

A browser-based rowing simulator. A rower connects a Concept2 PM5, a WaterRower SmartRow pulley or an FTMS-compatible ergometer and a heart-rate strap via Web Bluetooth, picks a water course, and rows it in a real-time 3D scene. Courses come from rownative.icu via its public GitHub mirror (the generic GPX/KML/GeoJSON file picker was removed in #1202).

Stack: Svelte 5 + SvelteKit 2 (adapter-static), TypeScript (full strict set in `tsconfig.app.json`, #892), Vite 7, a hand-written WebGPU engine (WGSL compute + render, no third-party 3D framework) under `src/lib/renderer/`, Effect-TS 3 at the adapter boundary, MapLibre GL, Chart.js, Cloudflare Workers + D1 for persistence ([maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api), see [docs/d1.md](docs/d1.md)), intervals.icu OAuth 2.0 PKCE via a CORS proxy Worker, Vitest 3 (jsdom, + `fast-check` property tests), Playwright. The pre-#542 React + Three.js / React Three Fiber scene was retired on 2026-10-31 (§3D scene composition below) — the engine is now the live renderer.

## Architecture

### Layers

```
src/
  lib/
    domain/       ← pure layer (#892 Phase 1): total, framework-free TS;
                    no Effect, no async; property-tested
    ports/        ← port interfaces (Pick<ConcreteService, ...>)
    adapters/     ← adapters: BLE, HTTP, storage, FIT (was services/, renamed in #892 Phase 2)
    utils/        ← pure functions (parsers, coordinate math, exporters)
    types/        ← shared type definitions
    renderer/     ← WebGPU engine (framework-free, per-frame hot path)
    ui/           ← Svelte UI
    vendor/       ← vendored third-party code (pm5-base.js)
```

Dependencies flow inward: components depend on hooks and ports, hooks depend on ports, ports are structural types satisfied by services. Services depend on nothing inside the app except types and utils.

### Ports and services

The app uses hexagonal-style ports (`src/lib/ports/index.ts`). Each port is a `Pick<ConcreteService, ...>` — a structural type listing only the methods the app actually calls. Svelte components and the engine depend on port types, never on concrete service classes.

A `Services` aggregate interface gathers all ports. Real service instances are injected at the composition root; tests supply plain object stubs that satisfy the same structural types without casts.

**Adapters** (under `src/lib/adapters/`; called services before #892 Phase 2):

| Concern | Service | What it owns |
|---|---|---|
| PM5 BLE | `bluetoothService` | Wraps vendored `pm5-base.js`; parses general/additional/multiplexed status into `PM5Data` |
| FTMS BLE | `ftmsBluetoothService` | Standard FTMS 0x1826 rower; parses bitfield Rower Data into the same `PM5Data` shape |
| SmartRow BLE | `smartRowBluetoothService` + `smartRowClient` | WaterRower SmartRow pulley through vendored Rowing Bridge (`vendor/rowing-bridge.js`, MIT); maps measurements into `PM5Data`, baselines the warm-up so the clock starts on the first new stroke, publishes a relative (uncalibrated) force curve for display only |
| Heart rate BLE | `heartRateBluetoothService` | HR Service 0x180D; ring buffer of 1200 samples; exposes `simulateSample()` for test injection |
| Route catalogue | `routeService` | In-memory `WaterRoute[]`; imports from rownative.icu; calculates polyline distance |
| Route enrichment | `routeEnrichmentService` | Fetches elevations (Open-Meteo) and land-use (Overpass), each settled on its own (#741 FR1); builds 50m segment profiles; caches in localStorage with 7-day TTL |
| Rownative courses | `rownativeService` + `rownativeGeometry` | Fetches from GitHub mirror; resolves geometry via precedence chain (track → path → polygon-path → osm-derived → gate-chain); validates against gate centroids. `track` is a rower-attached track, held to the strict 40 m gate rule. `path` is the course file's own `path` field (rownative/courses#23, in the mirror since 2026-09-14), held to upstream's rule (within 250 m of each gate, or the gate's extent if larger) and rowed whole; when it is refused, the route card says "Course path ignored" and names the gate (#747). `osm-derived` walks OSM waterway centrelines between the gates (`osmWaterwayPathProvider`, on by default since #743, skipped for lakes); the gate chain has its turns rounded by `utils/courseCorners` |
| Workout sessions | `workoutService` + `activitySampler` | Session lifecycle, PM5 data accumulation, 500m splits, HR samples, the 1 Hz activity stream, CSV/JSON export |
| FIT encoding | `fitEncoderService` | Hand-written binary FIT Activity encoder; pure `encodeSession(session)`, reached by dynamic `import()` so it stays out of the main chunk |
| Activity upload | `intervalsIcuActivityService` | Multipart `POST` of the encoded FIT to intervals.icu via the CORS proxy; 401-refresh-retry, duplicate suppression |
| Workout generator | `workoutGeneratorService` | Structured workout templates, intervals.icu import, segment-level progress tracking |
| Auth | `authService` | OAuth 2.0 PKCE with intervals.icu via CORS proxy |

BLE services communicate via EventEmitter-style `on`/`off`/`emit`. Non-BLE services use direct method calls.

### Data flow: BLE → UI → 3D

```
BLE characteristic notification
  → adapter parser (PM5Data; src/lib/adapters/)
    → EventEmitter on/off subscription set up in a Svelte $effect
      → workoutService.updateSessionWithPM5Data()  [sync]
      → requestAnimationFrame → $state write (pm5Data, currentSession)
        → engine reads route position from sceneryRoute.ts each frame
          → distanceToProgress() → boat position along the route polyline
```

### 3D scene composition

Since the #542 cutover the live app is a hand-written WebGPU engine on SvelteKit; the React/three.js scene described below is retained as historical reference but no longer ships. The engine composes passes in `src/lib/renderer/engine/rideScene.ts` and reads route data from `src/lib/ui/sceneryRoute.ts`.

`rideScene.ts` is the wiring: it builds the passes and calls its modules once a frame, in a fixed order (#1141). Keep it under 1,500 lines (`src/__tests__/rideSceneSplit.test.ts`) and put new logic in the module it belongs to, each with its own tests under `engine/__tests__/`:

- `scullPosing.ts`: the player's stroke, the race ghosts, the fleet and remote rowers, and the scull primitives' per-instance transforms.
- `crewDriver.ts`: which rig poses the crews, behind one interface.
- `frameUniforms.ts`: the frame, lighting, sky, water-effect, sprout and shadow-cascade uniforms and their writers.
- `assetStreaming.ts`: the scull and scenery GLB loaders, the stream plan, the per-frame registration budget and the start set.
- `coursePlacement.ts`: furniture, buoys and route GLB groups placed into instance matrices, and the bridge ceilings.
- `renderTargets.ts`: the canvas's CSS and backing size and the HDR/depth/MSAA targets.
- `frameStats.ts`: the GPU-time governor, pacing, render stats and the row's frame record.
- `ghostOverlays.ts`: the boats' screen boxes, the ghost marker and the ghost labels.
- `rideSceneTypes.ts`: `RideSceneOpts`, `RideSceneHandle` and `SceneryRoute`.

Modules take their dependencies as one object at creation and plain arguments per frame, so a frame allocates nothing (`frameAllocations.test.ts`).

#### Prefer real-world 3D models in source control over procedural geometry (#623, #627, #957)

The models, their recipes and the asset build live in [maximum-trainer/virtualrow-assets](https://github.com/maximum-trainer/virtualrow-assets) since #1764 Phase 3; this app pins one release in `assets.lock.json` and `npm ci` unpacks it to the paths below. The script paths in this section are that repository's.

The default for any new scene object is an **authored 3D model committed to the repository** — a GLB under `public/assets/scenery/tier-*/*.glb` or `public/assets/boat/*.glb`, built from a reproducible CadQuery recipe under `scripts/` (see `scripts/build_scenery.py`, #449: the command line over the `scripts/scenery_kit/` package, one module per kit tier, #1141 FR2) or an llm-cad export, and drawn by `sceneryMeshPass`. Reach for a real model before writing WGSL or TypeScript that assembles triangles at runtime: a committed GLB is versioned, shadowed, LOD-managed, meshopt-compressed and visually reviewable in isolation, while procedural geometry is none of those things and has repeatedly been the source of visual regressions.

Concretely:

- Every scene object with an authored counterpart in `public/assets/scenery/tier-*/*.glb` or `public/assets/boat/*.glb` **must** be drawn from that GLB via `sceneryMeshPass`. No module under `src/lib/renderer/plan` or `src/lib/renderer/passes` may synthesise triangles at runtime for a model that has, or could have, a kit entry — add the model through `scripts/build_scenery.py` (#449) instead.
- **GLB-first (#957 FR6):** where an authored GLB in `public/assets/scenery/**` covers an object, the renderer draws from that GLB and MUST NOT fall back to a procedural stand-in. No sky-shader ridge for mountains, no billboard cards for trees, no shader prisms for buildings: if the kit is not yet authored, file it in the next llm-cad run (#449) rather than adding a procedural fallback.
- When a feature needs a new scenery object (tree, building fixture, buoy, dock, boathouse, sign, bridge detail, crew kit, …), the first step is a kit recipe, not a shader or a mesh builder. If the model does not yet exist, author it with CadQuery or llm-cad, commit the GLB, and reference it from a plan module — do not stub it in with runtime cylinders, boxes or extrusions "for now". A procedural placeholder tends to outlive the ticket.
- The retained exceptions, and only these, remain procedural: **geographic strips** (`bankStrip`, `waterStrip`, `skyDome`, `waterPolygon`/`islandLand`/`ringBankStrip`, and the per-terminus turning-basin disc in `basinFootprint.ts` added for #748 D2-a) whose shape comes from the route itself; and the **SSR/test-only boat fallback** in `boatMesh.ts`, which is never user-facing — a real load failure publishes `renderer-unavailable` on `__VIRTUALROW_WEBGPU_HEALTH` instead of a procedural stand-in. OSM buildings, once extruded in `plan/buildings.ts` (#623 D3-a), now draw from the `tier-d-osm/` kit by profile and size band (#890 FR3).
- The same rule governs the crew: the HD rower body (`scripts/crew_body.py`, #672/#673) is authored and exported to GLB; new crew parts (hair, kit, hats) go through that pipeline rather than runtime geometry.

If a PR introduces runtime-synthesised triangles for anything that is not on the exceptions list above, the review will ask for a committed model instead. Mirror this rule where it already appears in `CLAUDE.md` ("ENGINE SCENE-OBJECT RULE") so both documents stay in step.

#### Rower and boat appearance (#474, #578, #650)

The Profile page's picker (`src/lib/ui/RowerAppearancePicker.svelte`) has two groups. **Rower**: top, shorts, shoes, hair, hairstyle, hat, hat colour. **Boat**: `hull` (deck), `hullUnderside`, `riggers` (the rigger stays, not the gates), `oarShaft` and `oarBlade`. Each colour slot is a curated palette in `src/lib/scene/rowerAppearance.ts`, not a free hex picker. The first option of every boat palette is the colour `scripts/build_crew.py` authors, so an untouched picker draws the shipped scull.

With `puppet-rower`, on at every tier, the picker starts with **who rows**: `look` (Style: a person, the default, or a carved puppet), `figure` (Build: neutral, female, male) and a skin or wood tone, then the matching kits (`src/lib/scene/appearanceKits.ts`). The rower group adds sleeves, legs and trim, the boat group the deck and blades that match the hat. Code says "puppet" for the jointed rig of both looks; `figure` and `look` are the choices.

- **Models:** `scripts/build_puppet.py` (crew and scull) and `scripts/build_coach.py` (coach and launch), then `npm run build:assets`; see [public/assets/boat/README.md](public/assets/boat/README.md). `crewGlbFor` / `coachGlbFor` in `assetStreaming.ts` pick the full or the light rung by tier.
- **Node names are the contract** between the Python, `build-light-boats.mjs` (tolerances), `crewPalette.ts` (paint slot, visibility), `scullSurfaceUvs.ts` (surface) and `puppetRig.ts` / `coachCrew.ts` (movement). A new node needs a look at each: an unknown name fails silently.
- **Pose:** `crewDriver.ts` puts the first rig (`plan/crewStroke.ts`) and the jointed one (`plan/puppetRig.ts`) behind one interface. `scullPosing.ts` asks the driver.
- **Mid-row changes:** colours and clothes go through `setAppearance`; `figure` and `look` are in the models, so the host builds a new scene (`rowerSceneKey`).
- **A new appearance field** needs a default and a sanitiser in `rowerAppearanceService.ts`. A synced copy without it keeps this device's own choice (`storedAppearance`).

The engine recolours authored GLB primitives only (`plan/crewPalette.ts`: `classifyPaintSlot`, `tintPrimitiveColors`); boat colours are decoded from sRGB to linear to match the GLB. A boat option that would need new geometry (a stripe, a two-tone hull) goes into `scripts/build_crew.py` first. The fleet keeps the authored riggers and oars and its own hull colours. The preference is stored under `virtualrow:appearance:v2` (a v1 choice is lifted on first read) and syncs across devices through the Worker for signed-in athletes ([docs/d1.md](docs/d1.md)).

#### Direction convention (#748)

`characterPlacement.ts` carries a signed `direction: +1 | −1` on each `PlacementState`. `+1` is the route's own forward direction (progress 0 → 1); `−1` is a reverse leg after the boat has swung through a turning basin at either terminus. Yaw, lateral offset side (where the ghost sits), and the curvature-driven roll all flip under `direction = −1`. The flag is driven by `basinTraversalAt(distance, routeLength, basinRadius)` — a pure state machine over the four phases: forward route → finish basin half-arc → reverse route → start basin half-arc → repeat — and reads only when `placeBoat`'s `reversible` option is on. `holdBoat`, `finished` and `loop` still override it. Fleet members stay forward-only.

#### Historical: React scene (pre-#542)

`Rower3D.tsx` lazy-loads a React Three Fiber `<Canvas>` with Rapier physics. The scene graph includes: water surface (Gerstner waves), curved water channel and riverbanks following the route curve, procedural terrain with elevation-driven relief, instanced vegetation (PineTrees, GroundCover) offset by terrain Y, the rowing scull model, wake/splash particle effects, and post-processing (bloom, color grading, vignette). There is one route theme since #361; `themeConfig` is still the scene's art direction, read by the bank, sky, clouds, horizon, water, vegetation, colour grading and exposure alike.

Route coordinates → `createRouteCurve()` → Three.js CatmullRomCurve3. Enrichment segment profiles drive scenery placement, water width, and terrain relief per 50m segment.

### State management

No external state library. State lives in:
- **Svelte 5 runes** (`$state`, `$derived`, `$effect`) in `+page.svelte` / `+layout.svelte` and co-located `.svelte.ts` modules — the row page, route selection, session, BLE connection status, PM5 data, HR samples and enrichments.
- **Context (`setContext` / `getContext`)** — auth state and the `Services` DI aggregate, set at the root layout and read by components.
- **Plain modules with closed-over state** — the engine's per-frame caches, re-entrancy guards and timer handles live outside Svelte's reactivity so they do not trigger re-renders.

### External integrations

| Service | Access | Notes |
|---|---|---|
| rownative.icu courses | GitHub mirror (`raw.githubusercontent.com/rownative/courses/`) | CORS-locked live API; mirror is the sole data path. Mirror, `/api/courses` and `/courses` all serve the same courses with identical ids (169 when measured on 2026-09-03; read `index.json` for today's count). Ids run to 277 with gaps — that maximum is where the old "277 live courses, ~60% mirror coverage" figure came from |
| intervals.icu | OAuth PKCE via CORS proxy | Token exchange, profile, planned workout calendar, and activity upload (`POST /api/v1/athlete/0/activities`, multipart FIT). The proxy forwards multipart `POST` unchanged — verified, see MaximumTrainer_Redux#359 |
| Open-Meteo elevation | `api.open-meteo.com/v1/elevation` | #741 D1: chosen because it sends CORS headers (the public OpenTopoData API did not, and failed from every browser). `latitude`/`longitude` lists, batched in groups of 100 coordinates. Copernicus DEM, 90 m. A failure keeps the OSM data (`enrichmentSource: 'osm-no-elevation'`) |
| Overpass API | `overpass-api.de/api/interpreter`, retried once on `overpass.kumi.systems/api/interpreter` | Two queries, one at a time (#741): water, waterways, coast and islands in the 650 m shore box first; then buildings and bridges within 300 m of the route (an `around` polyline) and land use in the 200 m box. `out geom qt`, 20 s / 40 s client timeouts. A scenery failure keeps the water and is not cached |

---

## Implementation rules

### 1. Outside-in TDD

Write tests first, from the outside in. Start at the boundary the user or caller touches, then work inward to the detail.

**The cycle:**

1. **Write a failing acceptance test** that describes the behaviour from the caller's perspective. For a service method, this is a unit test exercising the public API against stubs. For a UI feature, this is a Playwright E2E test or a React Testing Library integration test. This test names what the feature does, not how.

2. **Write a failing unit test** for the next piece of internal logic needed to make the acceptance test pass. This is the inner loop — classic red-green-refactor at the function or class level.

3. **Make it pass** with the simplest code that works. No speculative generality.

4. **Refactor** while all tests stay green. Extract, rename, reshape. This is where clean code happens — after the behaviour is locked in, not before.

5. **Repeat** the inner loop until the outer acceptance test goes green.

**What this means in practice:**

- A PR that adds behaviour ships with tests that preceded the implementation. The commit history shows test-first when it matters; the review shows coverage that matches the change.
- Do not write infrastructure (helpers, abstractions, utilities) before the test that needs them. Let the test pull the design into existence.
- Do not mock what you own unless the real thing is slow or has side effects. Prefer stubs (plain objects satisfying a port type) over mock libraries.
- When fixing a bug, first write a test that reproduces it. Then fix.
- Commit red-to-green in one commit. The test and the code that satisfies it are the same logical change (§5); the point is that the test existed first, not that it was pushed first.

**This is enforced, not merely encouraged.** The `pre-commit` hook runs `scripts/tdd-guard.mjs` over the git index and blocks a commit when:

| Situation | Verdict |
|---|---|
| A **new** module under `src/` with no staged test naming it | blocked |
| A **changed** module that no test anywhere names | blocked |
| A changed module covered by an existing test, with no test change staged | warning — the refactor path |
| A staged spec containing `it.only` / `describe.only` / `test.only` | blocked |
| A coverage threshold in `vitest.config.ts` edited downward or deleted | blocked |
| A threshold lowered in the same change that removes a `coverage.exclude` entry | allowed — the denominator grew |

"Names it" means a test file under `src/__tests__/` or `playwright/tests/` mentions the module's basename — `routeService.ts` is covered by any spec that references `routeService`. Exemptions are not a second list to maintain: the guard reads `test.coverage.exclude` from `vitest.config.ts`, so anything that counts toward the coverage gate needs a test, and anything excluded there (per-frame WebGPU code that can only run on a real adapter, vendored code, generated bindings, `src/data/`) does not.

See §6 for the full gate and its escape hatches.

### 2. Test organisation

**Unit tests (Vitest):**
- Live in `src/__tests__/`, mirroring the source structure by name.
- Environment: jsdom. Globals enabled (no explicit `describe`/`it`/`expect` imports).
- Use `@testing-library/svelte` + `@testing-library/user-event` for component tests.
- Fixtures in `src/__tests__/fixtures/`.
- Coverage thresholds are enforced in `vitest.config.ts` and ratchet upward — never lower them.

**E2E tests (Playwright):**
- Live in `playwright/tests/`.
- BLE is mocked via `playwright/mock-bluetooth.js` (injected as init script).
- PM5/HR data is simulated via `playwright/simulators/sim-server.js` over WebSocket.
- PM5 frame helpers (`dispatchGeneralStatus`, `dispatchAdditionalStatus`) live at file scope in the spec and match the wire format parsed by `src/vendor/pm5-base.js` exactly. When writing BLE test frames, verify byte layout against the parser — the PM5 general status has elapsedTime (24-bit LE, ×0.01s) at offset 0 and distance (24-bit LE, ×0.1m) at offset 3.
- Type-checked via `tsconfig.playwright.json`.

**Engine tests (Vitest):**
- The WebGPU engine itself is covered by three complementary tiers:
  pure-TypeScript unit tests under `src/lib/renderer/__tests__/` for plan,
  texture and pass-graph logic that does not touch `navigator.gpu`; WGSL
  compile checks via `wgsl_reflect` (type-check only) and a Playwright
  chromium harness that calls `createShaderModule` + `getCompilationInfo`
  on SwiftShader (surfaces Dawn errors — no pixels) assembled with
  `vite-node`; and real-GPU Playwright specs on the Linux T4 runner
  (`next-branch-ci.yml`, see §8) for the pixel-level invariants.
- Framework-free scene configuration under `src/lib/scene/`
  (`sceneryConfig`, `rowerAppearance`, `conditions`, …) is covered as
  plain Vitest, since it imports no WebGPU and no Svelte.

**Visual baselines (Playwright, #340):**
- Live in `playwright/tests/visual/`, with their PNGs in `playwright/tests/visual/__snapshots__/`.
- The exception is `docs-screenshots.spec.ts` (#362): its baselines are the published
  hero, activity and route-selection PNGs under `docs/`, via the `docs` project's snapshot
  path, so the published pictures change only by the label workflow below.
- Excluded from every other config, so the verification matrix does not run them.
- Recording and committing are one step. The labelled job re-records, then fails
  if that changed a committed baseline — because the comparison after it runs
  against what was just recorded, so a branch can go green while still carrying
  the old shots, and main then goes red on a change that passed. Commit the
  artifact the job uploads.
- A shot is only meaningful on the rasteriser that drew it. They are recorded on
  one Linux/SwiftShader CI job and nowhere else — never from a developer GPU,
  never on the Windows or macOS legs. Put the `visual-baseline` label on the pull
  request, let the `visual` job re-record and then re-compare, and commit the
  PNGs it uploads as an artifact.
- The scene holds still for the camera via `window.__ROWER3D_FREEZE`
  (`src/lib/renderer/engine/sceneFreeze.ts`), which pins the clock, the boat's
  progress along the route and the stroke cycle. Anything new that animates
  should read its time through `useAnimationFrame` or `frozenClock`, or it will
  be the one thing in a frozen frame that still moves.

### 3. Clean, fluent code

**Naming is the design.** A well-named function doesn't need a comment. Name functions for what they return or what effect they have. Name variables for what they hold. Name types for what they represent. If you can't name it clearly, the abstraction is wrong.

**Small functions, each doing one thing.** A function should be short enough to hold in your head. If it needs a section comment, it needs extraction. Prefer pure functions — given the same input, same output, no side effects. Concretely (see the [`small-functions`](.claude/skills/small-functions/SKILL.md) skill):

- **Aim for under 30 lines; 60 is the hard limit.** `scripts/function-length-ratchet.mjs` (in `npm run verify`, pre-push and the unit suite) fails a new function over 60 lines and a listed one that grew. The functions already over it are in `ratchet/function-length.json`, which may only shrink; after splitting one, `npm run ratchet:functions -- --write` lowers or drops its entry. Never add an entry.
- **Compose, don't nest.** A long function becomes a short one that names its steps (`readLines → validateHeader → validateStructure → buildPlan`), each step a function of its inputs. Lift closures that capture nothing mutable to module level; pass a small context object (`DetectionContext`, `LineSearch`) rather than closing over a dozen locals.
- **Pure core, thin shell.** Rules (judging a target, parsing a frame, building an enrichment) go in pure functions — in `src/lib/domain/` when they are framework-free domain rules — and the adapter or class keeps only I/O, state and ordering. A pure function is tested with plain inputs and `fast-check` laws, no mocks.
- **Tables over branches.** When a function is a list of `if (type === …)` or `copy(field)` lines, make it a lookup table or a field table (`pm5MessageMap.ts`, `ftmsBluetoothService.ts`).
- **One question per function.** A function either answers a question (returns a value) or does one thing (changes state); a helper that does both is two helpers.
- **Refactor under a pinned test.** No behaviour change without a test proving it: before splitting a function, commit a characterisation test that pins its current output over a seeded or recorded corpus (`*Characterisation.test.ts` + snapshot; round non-integers with `toPrecision(6)` and digest big outputs so Node 22 and 24 agree), then refactor with that snapshot unchanged.

**Fluent chains over imperative steps.** Prefer `coordinates.filter(isValid).map(toLatLng)` over a for-loop with conditionals and a push. Let the data flow read like a sentence.

**No premature abstraction.** Three concrete examples before you extract a pattern. A helper that's called once is overhead, not reuse. Inline is fine.

**No speculative generality.** Don't add parameters "in case someone needs them." Don't build extension points nobody asked for. Don't design for hypothetical future requirements. Solve the problem in front of you.

**Types carry intent.** Use discriminated unions (`status: 'success' | 'error'`) over boolean flags. Use branded types or newtypes when a primitive could be confused (`ParsedCoordinateList` instead of a bare `Coordinate[]` that loses the drop count). Let the type system prevent mistakes the tests shouldn't have to catch.

**Errors at the boundary, trust inside.** Validate and constrain at system edges (user input, external API responses, file parsing). Inside the app, trust the types. Don't litter internal code with defensive null checks against states the type system already prevents.

### 4. Structural rules

- **Port types are `Pick<>`, never aliases.** A port is `Pick<ConcreteService, 'method1' | 'method2'>` — a structural type. Never `type Port = ConcreteService`. This ensures stubs are plain objects checked structurally, not class instances needing unsafe casts.

- **Services are stateless singletons** instantiated at module scope. They hold configuration and caches, not request-scoped state. Session state belongs in `workoutService`.

- **Components depend on port types** via `useServices()`. Never import a concrete service class into a component.

- **New view-level state belongs in a route's `+page.svelte` or a co-located `.svelte.ts` rune module.** Keep cross-view state in the `Services` DI aggregate or in context set at the root layout, not scattered through components.

- **BLE frame layouts must match the parser.** When constructing test frames for PM5 or FTMS characteristics, verify the byte layout against the parser in `src/vendor/pm5-base.js`, `src/lib/adapters/ftmsBluetoothService.ts` or (SmartRow) `src/lib/vendor/rowing-bridge.js`. The mock-bluetooth and Playwright helpers both build wire-format frames — if they disagree with the parser, the tests pass for the wrong reasons.

- **Coordinate order is [lng, lat] in GeoJSON** (RFC 7946) and `{ lat, lng }` in internal `Coordinate` types. Never mix them. Exporters must flip; importers must flip back.

- **Coverage thresholds ratchet.** When your change improves coverage, raise the thresholds in `vitest.config.ts` to the new floor. Never lower them to make a PR pass.
  The one exception is removing a `coverage.exclude` entry: that puts unmeasured code into the denominator, so the ratio can fall while the
  amount of tested code rises. Pin the newly measured file with a per-file threshold so the trade cannot be made twice, and say in the config
  comment what moved. The guard recognises this case and allows it (#343).

- **A completed row is recorded once per second, and its position comes from the route.** `ActivitySample` is the unit the FIT encoder writes records from. Positions are `distance` interpolated along the selected route's polyline (`interpolateAlong`), so an exported track covers the water actually rowed rather than the whole course. Do not reintroduce a sample cap: truncating the series silently falsifies the averages computed at `endSession()`.

- **Simulated rows never leave the browser.** A guest row and a demo row are both excluded from the upload *and* from local persistence. The rule lives in `intervalsIcuActivityService.uploadActivity` and `saveCompletedSession`, not at the call-sites.

- **Strict TypeScript (#892).** `tsconfig.app.json` requires `strict: true`, `noImplicitOverride`, `noUncheckedIndexedAccess`, `exactOptionalPropertyTypes` and `noPropertyAccessFromIndexSignature` for everything. The ratchet in `ratchet/strict-typing.json` reached zero on 13 Dec 2026 and must stay empty; `scripts/strict-ratchet.mjs` (run by `npm run verify` and pre-push) still checks `tsconfig.strict.json`. Use `!` on an index read only where an invariant holds (it emits no code); give an optional property that callers may set to `undefined` the type `T | undefined` rather than adding a runtime branch. `any`, `@ts-ignore` and `@ts-nocheck` are banned by ESLint; `@ts-expect-error` is allowed with a ≥5-char reason.

- **No casts, no `await` outside the shim (#892 AC2/AC9).** ESLint bans type assertions (`as const` is fine) and `await` / `for await` in production code under `src/`; `await` is allowed only in `src/lib/entry/**`, the Effect interop shim. Tests are exempt. Files that held either on 13 Dec 2026 are listed in `ratchet/lint-allowlist.json` and stay exempt until they are cleaned; `scripts/lint-ratchet.mjs` (run by `npm run verify` and pre-push) fails when a listed file is clean, so drop it in the same PR. A cast that genuinely has to stay carries `// eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- <reason>`.

- **Pure domain, effectful adapters (#892 Phase 1 → Phase 4).** `src/lib/domain/` is reserved for total, referentially transparent TypeScript. No `effect` import, no `async`, no I/O. Ports in `src/lib/ports/` state the shape of the world; adapters in `src/lib/adapters/` (named `services/` before Phase 2) implement them against the real world. From Phase 2 on, adapters return `Effect<A, TaggedError, R>` rather than `Promise<T>` and never throw across a port boundary; `async/await` survives only in a thin interop shim at UI entry points. The reference adapter is `intervalsIcuActivityService.uploadActivity`: copy its shape (one `Data.TaggedError` per failure the caller handles differently, `Effect.tryPromise` around the I/O, nothing runs until the Effect is run). UI code runs an Effect through `runEither` in `src/lib/entry/runEffect.ts` and branches on the `Either`; it never `await`s an adapter directly. The engine render loop, WGSL and per-frame hot paths under `src/lib/renderer/` are out of scope — Effect is not for per-frame work.

- **Property-based tests per domain law.** Every module in `src/lib/domain/` names the laws its callers depend on and tests them with `fast-check` under a fixed seed, so a regression gives a reproducible shrunken counter-example. Each port with a contract has `src/__tests__/contracts/<Port>.contract.ts`, a `describe…Contract(name, adapter)` function holding the laws every adapter of that port must meet, and a `.test.ts` beside it that runs the contract against each adapter. A new adapter for the port is registered there, not given its own copy of the tests. `FitEncoderPort.contract.ts` is the first: fast-check sessions, read back by Garmin's own decoder.

### 5. Commit discipline

- One logical change per commit. A bug fix, a feature, a refactor — not all three.
- Commit message: imperative mood, describes what the change does and why. No "fix stuff" or "updates".
- Tests and implementation in the same commit when they're part of the same logical change.
- Reference issue numbers in commit messages when the change closes or advances an issue.
- No personal data in commits, issues or PRs: no real names (first names included), emails, home-directory paths, device host names or a real person's health data. Write roles ("the maintainer", "a rower") and record decisions as "D3 decided (date): option B". The [`no-personal-data`](.claude/skills/no-personal-data/SKILL.md) skill has the full list and a pre-push check.

### 6. Verification gates

Three gates run the same checks at widening scope. Each one is the previous one plus what it can afford at that point in the loop.

| Gate | Runs | Roughly |
|---|---|---|
| `pre-commit` (`.githooks/pre-commit`) | TDD guard → ESLint on staged files → `tsc --noEmit` → `vitest related` for the staged files | seconds |
| `pre-push` (`.githooks/pre-push`) | `npm run lint` → strict, lint-allowlist and small-functions ratchets → `npm run build` → `npm run coverage` (full suite + thresholds) | ~5 minutes |
| CI (`.github/workflows/next-branch-ci.yml`, "CI (Svelte + WebGPU)") | preflight, scaffold smoke, Playwright E2E shards (Linux SwiftShader + Windows + macOS), plus the self-hosted GPU-runner engine smokes and the labelled visual-baseline job | minutes |

**Installation is automatic.** `npm install` runs `prepare` → `scripts/install-hooks.mjs`, which sets `core.hooksPath` to `.githooks`. Wire an existing clone up by hand with `npm run hooks:install`. The hooks are version-controlled, so a change to the gate arrives with a `git pull` rather than a wiki page nobody reads.

**Escape hatches, in order of preference:**

```bash
VERIFY_FULL=1 git commit    # run the whole unit suite instead of the related tests
TDD_GUARD=off git commit    # skip the TDD guard only — a genuine no-behaviour change
SKIP_HOOKS=1 git commit     # skip the hook entirely
git commit --no-verify      # same, via git
```

Reaching for the last two is a judgement call you should be able to defend in review. Reaching for them repeatedly means the gate is wrong — fix the gate, in a commit of its own, rather than routing around it.

**What the guard reads.** Pairing, focused specs and thresholds are judged against the *index* — `git show :path` — so a half-staged change is assessed as the commit it would become. Lint, types and tests run against the working tree, which is the usual pragmatic trade: keep the tree and the index in step while committing.

**Two known limits of the heuristics**, both deliberate — the guard is a floor, not a proof:

- Pairing matches a module's basename anywhere in a staged spec, so an unrelated spec that happens to mention the name satisfies it.
- A focused spec is detected at the head of a line, which is where a real `it.only` lives; one nested inside a single-line expression slips through to CI, where vitest fails the run on `.only` anyway.

**The guard's own logic is unit-tested** (`src/__tests__/tddGuard.test.ts`). Change the rules there test-first, like everything else.

### 7. What not to do

- Don't ship a developer surface to production. Debug UI, diagnostic routes, test globals and URL switches are gated on `DEBUG_TOOLS` / `testSeamsEnabled()` from `src/lib/deployEnv.ts`; read `window.__PLAYWRIGHT_TESTING` only through `testSeamsEnabled()`. `scripts/check-prod-bundle.mjs` fails the production deploy otherwise (#1047).
- Don't open PRs against `main`. Every PR, hotfixes included, targets `dev`; only a `dev` → `main` promotion (merge commit) goes into `main` ([docs/deploy.md](docs/deploy.md)).

- Don't add comments that restate the code. Only comment the *why* when it's non-obvious.
- Don't add `// TODO` without an issue number.
- Don't add feature flags, backwards-compatibility shims, or `_unused` variable renames.
- Don't mock `localStorage`, `fetch`, or the DOM when a jsdom stub or MSW handler does the job.
- Don't add dependencies without justification. This is a browser app with a small bundle budget.
- Don't write Playwright tests that assert on specific pixel positions or animation frame counts — they're flaky across platforms.
- Don't dispatch the same BLE DataView to multiple characteristics with different parsers — each characteristic has its own wire format.

### 8. Rendering WebGPU on the Linux GPU runner — the three traps

A real-GPU Playwright run on `linux-nvidia-gpu-runner` (Tesla T4) does
NOT just work. Three independent traps turn an engine that draws
perfectly on the maintainer's Windows Chrome into blank PNGs on CI. If a new
workflow needs to produce PNGs from the WebGPU engine, clear all three.

**Trap 1 — `playwright install chromium` ships `chromium_headless_shell`.**
That binary has no WebGPU support at all; `navigator.gpu` is `undefined`.
Install Chrome Stable alongside and set `channel: 'chrome'`:

```yaml
run: |
  npx playwright install --with-deps chromium
  npx playwright install --with-deps chrome
```

```ts
test.use({ channel: 'chrome', launchOptions: { args: [...] } });
```

**Trap 2 — Chrome needs the hardware WebGPU flags on headless Linux.**
Without `--enable-features=Vulkan` AND `--use-angle=vulkan`, Chrome's
WebGPU falls back to SwiftShader, and the engine rejects a software
adapter (`reason: 'software-adapter'`). SwiftShader-style launch args
(`--use-gl=swiftshader`, `--disable-gpu-rasterization`) hide
`navigator.gpu` entirely. The complete set:

```ts
args: [
  '--enable-unsafe-webgpu',
  '--enable-features=Vulkan',
  '--use-angle=vulkan',
  '--no-sandbox',
  '--disable-dev-shm-usage',
],
```

**Trap 3 — Chrome Stable's headless path on Linux does NOT composite
WebGPU swap-chain content into `page.screenshot`.** The engine runs
correctly on the real T4 (`drawCalls > 0`, `gpuMs > 0`, hundreds of
scenery instances) and Dawn reports zero validation errors, but every
screenshot reads back as pure background slate. There's no equivalent
to WebGL's `preserveDrawingBuffer` for WebGPU, and headless's compositor
samples a layer that bypasses the WebGPU surface. Fix: wrap Playwright
in `xvfb-run` and launch Chrome headful.

```yaml
run: |
  apt-get install -y --no-install-recommends xvfb xauth
  export MARKETING_HEADFUL=1
  xvfb-run -a --server-args="-screen 0 1920x1080x24" \
    npx playwright test --config=…
```

```ts
test.use({
  headless: process.env.MARKETING_HEADFUL === '1' ? false : undefined,
  ...
});
```

Verify the fix end-to-end by inspecting the artifact PNG — a working
WebGPU render is a large, visually dense PNG (typically 700 KB – 1 MB
per 1600×900 shot). A nearly-blank canvas is 90–130 KB and the engine
canvas region reads as uniform background colour even though the full
page `nonZeroPixelRatio` can approach 1.0 from HUD chrome.

Two workflows clear all three today: `regen-marketing-shots.yml` (marketing
shots, `MARKETING_HEADFUL=1`) and the `visual` job in `next-branch-ci.yml`
(engine baselines, `VISUAL_HEADFUL=1`, used by
`playwright/tests/visual/crew.spec.ts`, #672). `next-branch-ci.yml` runs on
`opened`/`synchronize`/`reopened` only, so adding the `visual-baseline` label
to an open PR records nothing until the next push.

Related CI traps: `uploadBc7` in `src/lib/renderer/engine/textures.ts`
must send each mip's BLOCK-ALIGNED physical extent (`blocksX * 4` wide,
`blocksY * 4` tall) to `queue.writeTexture`, not the logical mip width.
Dawn silently discards the whole write when the final 2×2 and 1×1 mips
are not 4-block-aligned, which turns every BC7 scenery texture pure
black on Chrome 156 / NVIDIA Turing (regression test:
`src/lib/renderer/__tests__/textures.test.ts`).

## Shared agent skills

Shared skills live in [MaximumTrainer/agent-skills](https://github.com/MaximumTrainer/agent-skills). Before writing a new
skill, runbook or repeated procedure, check the catalogue - and send genuinely
general improvements back so the other repositories get them too.

```bash
python3 .claude/skills/skill-exchange/scripts/skills.py list
python3 .claude/skills/skill-exchange/scripts/skills.py status
```

See `.claude/skills/skill-exchange/` for the workflow.
