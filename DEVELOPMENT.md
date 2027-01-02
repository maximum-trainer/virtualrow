# VirtualRow Development Guide

## Architecture Overview

VirtualRow is a Svelte 5 + SvelteKit + TypeScript web application with a hand-written WebGPU rendering engine that enables virtual rowing while connected to a Concept2 PM5 or FTMS ergometer via Web Bluetooth.

> **Historical note.** VirtualRow was a React 19 + Three.js / React Three Fiber app until the #542 WebGPU cutover on 2026-10-31. The React/R3F scene (`Rower3D.tsx`, `App.tsx`, `main.tsx`, `src/services/` and the `src/hooks/` React hooks) has been removed. `src/lib/` is the live codebase; anything you see online that mentions `App.tsx` or React Three Fiber is pre-cutover.

### High-Level Architecture

```
User Browser
    ↓
Svelte 5 routes (src/routes/)
    ↓
Services / ports (src/lib/ports, src/lib/adapters — Effect-TS at the boundary)
 ├── bluetoothService       (PM5 Concept2 CSAFE)
 ├── ftmsBluetoothService   (FTMS 0x1826 rowers)
 ├── heartRateBluetoothService
 ├── routeService + routeEnrichmentService + rownativeService
 ├── workoutService + activitySampler
 ├── fitEncoderService (hand-written; lazy-loaded)
 ├── intervalsIcuActivityService (FIT upload, OAuth PKCE)
 └── authService, persistenceService (Cloudflare D1 Worker)
    ↓
Hand-written WebGPU engine (src/lib/renderer/, WGSL)
 └── Reads from sceneryRoute, scenery/*, adapters' live data
    ↓
External APIs & hardware
 ├── Web Bluetooth API (PM5 / FTMS / HR)
 ├── rownative.icu (course mirror on raw.githubusercontent.com)
 ├── intervals.icu (via Cloudflare CORS proxy Worker)
 ├── Open-Meteo + Overpass (enrichment)
 └── Cloudflare D1 (persistence / sync) — see docs/d1.md
```

## Technology Stack

- **Svelte 5** + **SvelteKit 2** (adapter-static) — UI and app shell
- **TypeScript** (strict, with a ratcheted stricter tier in `tsconfig.strict.json`)
- **Vite 7** — build tool and dev server
- **Hand-written WebGPU engine** (WGSL compute + render, no third-party 3D framework) — `src/lib/renderer/`
- **Effect-TS 3** — effectful adapters at the boundary; adapters return `Effect<A, TaggedError, R>` not `Promise<T>`
- **Web Bluetooth API** — PM5 / FTMS / HR device communication
- **MapLibre GL** — 2D route map
- **Chart.js** — metrics charts
- **Cloudflare Workers + D1** ([maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api)) — persistence and sync for signed-in athletes
- **Vitest 3** (jsdom, `fast-check` property tests) — unit tests
- **Playwright** — E2E tests (WebSocket-driven PM5/HR simulators)

## Project Structure

```
src/
 routes/                            # SvelteKit routes
    +layout.svelte, +layout.ts
    +page.svelte                    # Route selection
    row/                            # Active rowing session
    search/                         # Rownative course search
    profile/                        # Profile + appearance picker
    challenges/                     # Challenges UI
    smoke/                          # Engine smoke routes (_-prefixed, private)
 lib/
    domain/                         # Pure, framework-free TS (#892 Phase 1)
    ports/                          # Port interfaces (Pick<Service, …>)
    adapters/                       # Effect-based adapters (BLE, HTTP, FIT, storage)
    renderer/                       # WebGPU engine (framework-free; per-frame hot path)
    ui/                             # Svelte components (RowerAppearancePicker.svelte, SessionSummary.svelte …)
    scenery/                        # Scenery placement and GLB-kit resolution
    entry/                          # Effect → UI bridges (runEffect.ts)
    utils/                          # Pure utilities
    data/                           # Static bundled data
    workers/                        # Web-worker entry points
    vendor/                         # Vendored pm5-base.js
 components/
    rower3d/                        # Framework-free scene configuration modules
 __tests__/                         # Vitest (unit, contract, property)
 setupTests.ts

workers/
 api/                               # Cloudflare Worker + D1 (persistence / sync)

playwright/
 tests/                             # E2E test specs
 simulators/                        # WebSocket PM5 / HR sim server
 fixtures/                          # Test fixtures
 visual/                            # Marketing-shot definitions

docs/
 index.html                         # Landing page (no build step)
 d1.md                              # Cloudflare D1 operations
 fit-upload-verification.md         # intervals.icu FIT upload walkthrough
```

## Key building blocks

### Where the session state lives

There is no global state library. Per-page state lives in Svelte 5 runes
(`$state`, `$derived`, `$effect`) in `+page.svelte` and co-located
`.svelte.ts` modules. Cross-page state (auth, services DI) is set in the
root layout with `setContext` and read with `getContext`. The engine's
per-frame caches live in plain modules outside Svelte's reactivity so
writes do not trigger re-renders.

A session auto-ends when `pm5Data.distance ≥ 99.5% of route.distance`. This auto-end is suppressed under the `window.__PLAYWRIGHT_TESTING` flag used by E2E tests.

### WebGPU engine (`src/lib/renderer/`)

The live renderer is a hand-written WebGPU engine assembled from pass
modules (`engine/rideScene.ts`, `passes/`, `plan/`). It is framework-free:
no three.js, no React Three Fiber, no imperative Svelte in the per-frame
hot path.

- Boat, crew and scenery draw from GLBs committed under
  `public/assets/boat/` and `public/assets/scenery/tier-*/` (the llm-cad
  kit, built by `scripts/build_scenery.py` and `scripts/build_crew.py`)
  through `sceneryMeshPass`. Runtime triangle synthesis is forbidden
  except for a documented list of geographic strips — see the
  ENGINE SCENE-OBJECT RULE in [CLAUDE.md](CLAUDE.md).
- Water uses GPU Gerstner waves; wake and blade foam are particle passes.
- Camera modes (chase / side / bow / high) are persisted under
  `virtualrow:camera-view`.
- Post-processing (ACES tone mapping, SSAO, DOF, bloom) is tier-gated —
  SSAO/DOF are extra-high only. Tier detection lives in
  `src/lib/scene/devicePerformanceProbe.ts`.

### HUD and metrics

The in-session HUD is a Svelte component in `src/lib/ui/`, overlaid on
the WebGPU canvas during an active row. It shows live metrics (pace in
s/500 m, power, distance, elapsed, SPM, HR) and structured-workout
progress (segment type, time remaining, compliance).

### Services (adapters)

Adapters live under `src/lib/adapters/` (renamed from `src/services/` in
#892 Phase 2) and are reached through the port types in `src/lib/ports/`.
From #892 Phase 2 onward they return `Effect<A, TaggedError, R>` rather
than `Promise<T>` and never throw across a port boundary.

**bluetoothService.ts** — PM5 Bluetooth communication

- Web Bluetooth API connection to PM5 (Concept2 CSAFE BLE profile; Rowing Service UUID `ce060030-43e5-11e4-916c-0800200c9a66`)
- Real-time metric streaming (pace, distance, power, cadence)
- Event-based data emission (`on` / `off` / `emit`)

**ftmsBluetoothService.ts** — FTMS 0x1826 rower parser (same `PM5Data` shape)

**heartRateBluetoothService.ts** — Heart rate monitor

- Standard BLE Heart Rate Service connection
- Real-time BPM streaming; ring buffer of 1200 samples

**workoutGeneratorService.ts** — Structured workout templates + intervals.icu import, target-compliance calculation

**workoutService.ts** + **activitySampler** — session lifecycle, PM5 accumulation, 500 m splits, HR samples, the 1 Hz activity stream, CSV/JSON export

**fitEncoderService.ts** — hand-written binary FIT Activity encoder (lazy-loaded; `@garmin/fitsdk` is a devDependency used only in round-trip decode tests)

**intervalsIcuActivityService.ts** — multipart FIT upload to intervals.icu via the CORS proxy; the reference Effect adapter

**persistenceService / authService** — Cloudflare D1 ([maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api)) and intervals.icu OAuth 2.0 PKCE; see [docs/d1.md](docs/d1.md)

## Development Commands

```bash
# Start development server
npm run dev

# Type checking
npx tsc --noEmit

# Build production bundle
npm run build

# Run unit tests
npm test

# Run unit tests in watch mode
npm test -- --watch

# Run E2E tests
npm run test:e2e

# Start PM5/HR simulator (for E2E tests)
npm run start:sim

# Lint
npm run lint
```

## HD Asset Pipeline

### Boat and crew GLBs

The sculling boats and HD rowers are authored with CadQuery / llm-cad and
committed at:

```
public/assets/boat/scull-male.glb
public/assets/boat/scull-female.glb
public/assets/boat/scull-male.lod0_hq.glb
public/assets/boat/scull-female.lod0_hq.glb
```

See `public/assets/boat/README.md` for the required node hierarchy and
bounding-box constraints. Sources: `scripts/build-boat-mesh.mjs`,
`scripts/build_crew.py` (HD rower body).

### Scenery GLBs

Scenery objects (trees, buildings, bridges, signs, docks, buoys …) ship
as committed GLBs under `public/assets/scenery/tier-*/*.glb`, built by
`scripts/build_scenery.py` via the llm-cad MCP server. They are drawn by
`sceneryMeshPass`. New scene objects must come through this pipeline —
runtime triangle synthesis is forbidden except for the geographic strips
documented in the ENGINE SCENE-OBJECT RULE in [CLAUDE.md](CLAUDE.md).

### Sky and lighting

Sky, sun direction and ambient lighting are driven procedurally by
`src/lib/scene/conditions.ts` and the engine's sky pass
(`src/lib/renderer/plan/skyDome.ts`). There are no HDR environment-map
presets any more — the pre-#542 `@react-three/drei` `city`/`sunset`/
`dawn`/`night` presets went with the React scene.


## Testing

### Unit Tests (Vitest)

Tests are in `src/__tests__/` directory. A few examples:

- `bluetoothService.test.ts` — PM5 service tests
- `heartRateBluetoothService.test.ts` — HR service tests
- `routeService.test.ts` — Route service tests
- `workoutGeneratorService.test.ts` — Workout service tests
- `routeEnrichment.test.ts` — Open-Meteo elevation + Overpass enrichment tests
- `sceneObjectRule.test.ts` — enforces the ENGINE SCENE-OBJECT RULE (#890)
- `domain/parsedCoordinateList.property.test.ts` — property-based laws under `fast-check` (#892)
- `contracts/FitEncoderPort.contract.ts` — port contracts run against each adapter

Svelte components are tested with `@testing-library/svelte` through
harness fixtures under `src/__tests__/fixtures/*.svelte`. Engine code
that calls `navigator.gpu` is covered in a Playwright harness instead —
see "Engine tests" in [agents.md](agents.md) §2.

#### Doubling upstream HTTP services

Fetch doubles must dispatch on the **request URL**, not on invocation order.
`mockResolvedValueOnce(...)` chains encode the order in which a service happens
to issue its requests today, so batching a request, reordering a `Promise.all`,
or adding a third upstream silently routes one API's body into another API's
parser — the suite then fails, or passes for the wrong reason.

`src/__tests__/routeEnrichment.test.ts` shows the pattern: `createFetchStub()`
matches the Open-Meteo elevation URL and the Overpass URL, models per-upstream
status codes and payload shapes, and exposes `elevationCalls()` /
`overpassCalls()` so request counts are asserted per upstream rather than
against a single total.

Services should also stay quiet under test: gate diagnostic logging on
`import.meta.env.DEV && import.meta.env.MODE !== 'test'` (Vitest runs with
`DEV === true`, so a bare `DEV` check floods the report with `stdout` blocks).

### E2E Tests (Playwright)

Tests are in `playwright/tests/` directory:

- Route playback with simulated PM5/HR data
- Workout session persistence
- 3D visualization verification

The E2E tests use a WebSocket-based simulator (`playwright/simulators/sim-server.cjs`) that provides mock PM5 and heart rate data.

## PM5 Bluetooth Protocol

The PM5 uses standard Bluetooth LE with Concept2-specific services:

- **Rowing Service**: `ce060030-43e5-11e4-916c-0800200c9a66`
- **General Status**: Real-time rowing metrics
- **Additional Status**: Extended performance data

## Adding New Features

### Adding a New Route

Edit `src/lib/adapters/routeService.ts` and add coordinates to the route
data. Routes use `{ lat, lng }` internally and `[lng, lat]` in any
GeoJSON output, per RFC 7946 (see [agents.md](agents.md) §4).

### Adding a New Workout Template

Edit `src/lib/adapters/workoutGeneratorService.ts` and add a new workout
definition with segments.

### Modifying 3D Scenery

Scenery is driven by two layers that live together under
`src/lib/scene/` and `src/lib/renderer/plan/`:

- **Configuration** (framework-free TypeScript): `sceneryConfig.ts`,
  `segmentScenery.ts`, `sceneryClearance.ts`, `sceneryRegion.ts`,
  `sceneryAssets.ts`. Every route, the bundled demo included, takes its
  per-segment profiles from enrichment (#1203 retired the authored track).
- **GLB authoring**: `scripts/build_scenery.py` builds kit models via
  the llm-cad MCP server; the output lands under
  `public/assets/scenery/tier-*/`.

Do not synthesise scenery triangles at runtime — see the ENGINE
SCENE-OBJECT RULE in [CLAUDE.md](CLAUDE.md).

## Environment Setup

Requires **Node.js 24** (the active LTS line, Krypton). This is the version CI
builds and tests on, and it is pinned in `.nvmrc` and `package.json`'s `engines`
field — `nvm use` picks it up automatically.

```bash
# Install dependencies
npm install

# Install Playwright browsers (for E2E tests)
npx playwright install --with-deps
```

### Environment Variables

Create a `.env.local` file in the project root (not committed) with:

```
# OAuth client ID registered with intervals.icu for VirtualRow
VITE_INTERVALS_CLIENT_ID=463
```

`463` is VirtualRow's shared OAuth client ID — the same value held in the
`INTERVALS_OAUTH_CLIENT_ID` GitHub Actions secret used for production builds. Use it for
local dev rather than registering your own application; its redirect URIs already cover
`http://localhost:5173/auth/callback/`. OAuth client IDs are public identifiers (they
travel in the browser's authorize URL), so this is not a secret — the client *secret*
lives only in the Cloudflare proxy.

> **Note**: Without `VITE_INTERVALS_CLIENT_ID`, the app starts normally but the "Sign in with intervals.icu" button will display `⚠️ OAuth client ID not configured — check DEVELOPMENT.md` when clicked. A commented-out line in `.env.local` counts as unset. All rowing features remain fully functional unauthenticated.

Vite reads `.env.local` only at startup — restart the dev server after changing it.

### Registering an intervals.icu OAuth Application

Not needed for normal development — use the shared client ID `463` above. Follow this only
when standing up a *new* application (a fork, or a separate environment):

1. Log in to [intervals.icu](https://intervals.icu) and go to **Settings → API** (or [intervals.icu/settings/api](https://intervals.icu/settings/api))
2. Create a new OAuth application with:
   - **Redirect URIs** — add all three:
     - `http://localhost:5173/auth/callback/` — local dev
     - `https://maximum-trainer.github.io/virtualrow/app/auth/callback/` — GitHub Pages production (current, repo was transferred to the `maximum-trainer` org)
     - `https://maximumtrainer.github.io/virtualrow/app/auth/callback/` — pre-transfer Pages host (keep registered so links shared before the 2026-10-29 org transfer still complete the OAuth flow)
3. Copy the **Client ID** that intervals.icu generates
4. Add it to `.env.local`:
   ```
   VITE_INTERVALS_CLIENT_ID=<your-client-id>
   ```
5. Restart the Vite dev server (required after changing `.env.local`)

For production deploys, add the client ID as a **GitHub Actions secret** named `INTERVALS_OAUTH_CLIENT_ID` in the repository settings — `deploy-pages.yml` already passes it to the build as `VITE_INTERVALS_CLIENT_ID`.

### intervals.icu OAuth Proxy

The OAuth token exchange and API calls go through a Cloudflare Workers CORS proxy at:

```
https://mt-intervals-proxy.intervals-login.workers.dev/proxy/<path>
```

The proxy forwards `/proxy/<path>?<query>` to `https://intervals.icu/<path>?<query>`.

OAuth token requests must pass `client_id` both in the form-encoded POST body and as a proxy URL query parameter so the Cloudflare Worker can look up the matching client secret before forwarding the request to intervals.icu.

**ALLOWED_ORIGINS** must include VirtualRow's domains to work. The proxy source is in the [MaximumTrainer_Redux repo](https://github.com/MaximumTrainer/MaximumTrainer_Redux/blob/master/workers/intervals-cors-proxy/worker.js). Update `ALLOWED_ORIGINS` to include:

```js
'http://localhost:5173',    // Vite default dev port
'http://127.0.0.1:5173',
'https://maximum-trainer.github.io',    // current GitHub Pages origin (post 2026-10-29 org transfer)
'https://maximumtrainer.github.io',     // pre-transfer origin, kept so old shared links still work
```

Then redeploy: `cd workers/intervals-cors-proxy && npx wrangler deploy`.

### intervals.icu sign-in troubleshooting

When sign-in fails with "VirtualRow could not exchange your intervals.icu authorization code", the alert's class (set by #486 Phase 2, exposed as `data-auth-error-class` on the `role="alert"` element) narrows which hypothesis fired. Each row below pairs a hypothesis with the signal that distinguishes it.

| Class | Hypothesis | Signal |
|---|---|---|
| `network` | **H1** — Worker `ALLOWED_ORIGINS` doesn't include the current deploy origin. The browser refuses the pre-flight before intervals.icu sees the POST. | `fetch` throws; the crash transport captures `{ kind: 'oauth-token-exchange', networkError: true }`. Confirm by running `node scripts/verify-oauth-proxy.mjs` — a missing origin reports FAIL with `acao=(none)` or a different origin. Fix: add the deploy origin to `ALLOWED_ORIGINS` in `MaximumTrainer_Redux/workers/intervals-cors-proxy/worker.js` and `npx wrangler deploy`. |
| `config` | **H2** — Client secret rotated on intervals.icu but not updated in the Worker. | Worker proxies through; intervals.icu returns `401 invalid_client`. Crash transport logs `status: 401, errorCode: 'invalid_client'`. Fix: update the client secret in the Worker's `wrangler.toml` / secrets and redeploy. |
| `expired-code` | **H3** — Replayed or expired `code` (refresh in the callback tab, prefetch, user back-navigation). | `400 invalid_grant`. Crash transport logs `status: 400, errorCode: 'invalid_grant'`. User-visible fix: the alert itself exposes a Retry button that re-runs `startLogin()`. |
| — | **H4** — Scope mismatch between the authorize string and what intervals.icu grants this client. | Authorize succeeds, token exchange rejects. The scope list lives in `src/services/authService.ts` (`startLogin`); compare it against the OAuth application's registered scopes at [intervals.icu/settings/api](https://intervals.icu/settings/api). Not currently reproduced in the live app. |
| — | **H5** — `redirect_uri` mismatch between authorize and token calls (trailing slash, deploy base-path drift). | Same `invalid_grant` symptom as H3 but reproduces every time, not intermittently. Check `getRedirectUri()` in `authService.ts` against the URI registered on intervals.icu. A build that bakes the wrong `import.meta.env.BASE_URL` is the usual culprit. |
| `transient` | **H6** — Worker rate limit or upstream 5xx. | `status >= 500` or `408` / `429`. Crash transport logs the status with `errorCode: null`. The alert's Retry button is enough. |

**Where to read Worker logs.** `cd workers/intervals-cors-proxy && npx wrangler tail` in `MaximumTrainer_Redux` streams live request logs; a 401 from intervals.icu shows up as a 401 forwarded response. The scheduled healthcheck (below) catches H1 before a user does.

**Running the healthcheck locally.** The weekly job in `.github/workflows/intervals-proxy-healthcheck.yml` is the same CORS pre-flight a browser sends. To run it against the default deploy origins:

```bash
node scripts/verify-oauth-proxy.mjs
```

Override the origins (comma-separated) or point at a staging worker:

```bash
ORIGINS="https://preview.example.com" node scripts/verify-oauth-proxy.mjs
VIRTUALROW_INTERVALS_PROXY_URL=https://staging.example/proxy/api/oauth/token \
  node scripts/verify-oauth-proxy.mjs
```

A FAIL means the Worker refused the pre-flight for that origin; the fix is always a `wrangler deploy` after editing `ALLOWED_ORIGINS`.

### E2E Auth Tests

Auth E2E tests require GitHub Actions secrets (not local `.env.local`):

| Secret | Purpose |
|---|---|
| `INTERVALS_CLIENT_ID` | OAuth client ID for test environment |
| `INTERVALS_TEST_ATHLETE_ID` | Test account athlete ID |
| `INTERVALS_TEST_ACCESS_TOKEN` | Long-lived access token for the test account |

## Deployment

```bash
# Build for production
npm run build

# Output is in dist/ directory
# Deploy to any static hosting service
```

---

## GitHub Pages Landing Page

The project website is published to GitHub Pages from the `docs/` directory on every push to `main` via `.github/workflows/deploy-pages.yml`.
That job builds the app into `docs/app/` from the same checkout and uploads `docs/` as one
artifact, so the page, its screenshots and the app always come from one commit.

### Enabling GitHub Pages (one-time repo setup)

1. Go to **Settings → Pages** in the GitHub repository
2. Under **Source**, select **GitHub Actions**
3. Push any change to `main` to trigger the first deployment

The landing page will be live at:
```
https://<org>.github.io/virtualrow/
```

### Updating the landing page

The site is built with the app (#1258 D1-b, #1257). Do not edit HTML under
`docs/` for these pages: the deploy writes it.

| Published page | Prerendered route | Copy |
|---|---|---|
| `/virtualrow/` (`index.html`) | `src/routes/(site)/site/` | `docs/site/content.json` |
| `/virtualrow/developers.html` | `src/routes/(site)/site/developers/` | `docs/site/content.json` (`developers`) |
| `/virtualrow/evolution.html` | `src/routes/(site)/site/evolution/` | `docs/evolution/milestones.json` + `docs/evolution/*.png` |
| `/virtualrow/changelog.html` | (not a route) `scripts/build-changelog.mjs` | `git log` |

The routes live in the `(site)` route group, which prerenders them with
`ssr = true, csr = false`: plain static HTML, no SvelteKit client. The app's
own routes are in the `(app)` group (client-rendered SPA). `npm run build`
writes the pages to `build/site.html` and `build/site/*.html`; the deploy's
"Publish the marketing site" step (`scripts/publish-site.mjs`) copies them to
the Pages root after the marketing-shot overlay, makes the WebP derivatives in
`docs/site/img/`, and fails if a picture's size no longer matches its page.
Locally, `npm run dev` serves them at `/virtualrow/app/site` (links point at
the published root, `/virtualrow/…`).

Facts the code owns are filled in at build time, never typed into the copy
(`src/lib/site/siteContent.ts`): `{courseCount}` / `{courseCountries}` from
`public/assets/rownative/rownative-index.json`, `{tierCount}` / `{tierList}`
from `KNOWN_TIERS`, `{demoRouteName}` / `{demoRouteKm}` from
`src/data/demoRouteCoordinates.ts`. `src/__tests__/marketingSite.svelte.test.ts`
renders each page from its real load and holds it to #1258/#1257.

**New era on the evolution page (#1257 D3-a):** at a dev→main promotion that
ships a headline feature, add an entry to `docs/evolution/milestones.json` and
its screenshot as `docs/evolution/YYYY-MM-<what>.png` (≤ 300 KB, with alt
text).

### Published marketing screenshots (#648)

The screenshots the landing page publishes — `screenshot-rower-3d-golden.png`
(the hero), `screenshot-rower-3d-dawn.png`, `screenshot-rower-3d-midday.png`,
`screenshot-activity.png` and `screenshot-route-selection.png` — are
**regenerated on every `main` deploy** by the `regen-marketing-shots` job in
`.github/workflows/deploy-pages.yml`. The job runs on `linux-nvidia-gpu-runner`
(the WebGPU engine declines SwiftShader, so a software fallback is not an
option) and uploads the fresh PNGs as an artifact; the deploy job overlays
them onto `docs/` before the Pages artifact is packed.

The PNGs committed under `docs/` are a **self-updating fallback**. On a
successful real-GPU run the regen job pushes the fresh PNGs back to `main`
with `[skip ci]`, so the committed files always reflect the most recent
successful render. When the GPU runner is unavailable —
`GPU_RUNNER_DISABLED=true`, the fleet VM lacks the NVIDIA Vulkan ICD, or
every shot otherwise skips — the regen job commits nothing and the deploy
publishes the previously-committed PNGs unchanged, so neither a fleet-VM
gap nor a full outage leaves the site without a gallery.

The commit-back path is only wired for the deploy-pages caller (branch
`main`). The PR-label trigger below leaves `commit-back-branch` empty, so
a label-only regen never writes to the branch — it only uploads an
artifact.

Adding a new shot or changing an existing one is a two-step edit:

1. Add or edit the entry in `playwright/visual/marketing-shots.ts`.
2. Add or update the shot in `docs/site/content.json` (`gallery.shots`, or
   `hero.image`). A `-canvas.png` name shows the
   canvas-only crop the regen writes beside each shot.

Both land in the same PR. The next `main` deploy regenerates against the new
config, and the published site shows the new image.

#### Regenerating against a PR

Put the `regen-marketing-shots` label on the pull request. The reusable
workflow (`.github/workflows/regen-marketing-shots.yml`) fires on
`pull_request: [labeled]`, renders every shot on the GPU runner, and uploads
a `marketing-shots-pr<n>-<run>` artifact containing every PNG and a
`report.json` with per-shot telemetry (`tier`, `lighting`, `view`,
`viewport`, `outcome`, `bytes`, `nonZeroPixelRatio`, `gpuMs`, `drawCalls`).
Download it to eyeball the renders before merge.

#### Refreshing the committed fallback

The fallback refreshes itself on every successful real-GPU deploy, so no
manual action is normally needed. If you want to force-refresh them from
a specific PR (for example to seed a new shot's baseline before merge):

1. Put the `regen-marketing-shots` label on the PR.
2. Download the `marketing-shots-pr…` artifact from the workflow run.
3. Copy the PNGs over `docs/*.png` in the PR branch, commit, push.

Hero publishability is still gated by `src/__tests__/heroScreenshot.test.ts`
and `src/__tests__/docsHeroDimensions.test.ts`, which run against the files
that will be published in `deploy-pages.yml`. A blank, low-contrast or
wrong-aspect hero fails the deploy regardless of whether it came from the
fresh regen or the committed fallback — the fix is always in the scene, not
in the thresholds.

#### Running locally

The regen spec needs a real WebGPU adapter. On a GPU-equipped Linux box:

```bash
# Point PW_LOCAL_CHROME at a Chrome/Chromium with --enable-unsafe-webgpu if
# the Playwright-bundled build does not launch cleanly on your box.
MARKETING_OUT_DIR=./marketing-out npm run test:marketing
```

Rendered PNGs land in `./marketing-out/` with `report.json`. The spec
fast-fails with a clear log line (`engine declined software adapter`) on a
machine without a hardware WebGPU adapter — that is the same signal the
deploy workflow treats as "keep the committed fallback".

The retired `playwright/tests/visual/docs-screenshots.spec.ts` was built
around React selectors and SwiftShader baselines, both gone with the #625
cutover. Do not restore it.

### Local preview

```bash
# Serve docs/ locally (Python)
python -m http.server 8080 --directory docs

# Or with npx serve
npx serve docs
```
