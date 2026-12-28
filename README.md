# VirtualRow — Row Anywhere on Real Water Routes

[![Deploy Pages](https://github.com/maximum-trainer/virtualrow/actions/workflows/deploy-pages.yml/badge.svg)](https://github.com/maximum-trainer/virtualrow/actions/workflows/deploy-pages.yml)
[![CI (Svelte + WebGPU)](https://github.com/maximum-trainer/virtualrow/actions/workflows/next-branch-ci.yml/badge.svg)](https://github.com/maximum-trainer/virtualrow/actions/workflows/next-branch-ci.yml)

**[🌐 Website](https://maximum-trainer.github.io/virtualrow/) · [📦 GitHub](https://github.com/maximum-trainer/virtualrow)**

VirtualRow is a web-based fitness application that lets you row on virtual water routes while connected to a Concept2 PM5, an FTMS rower or a SmartRow pulley via Bluetooth. Experience immersive 3D rowing visualization from your home.

## Features

### Water Routes

VirtualRow now ships with one bundled demo route:

| Route | Location | Distance | Difficulty |
|---|---|---|---|
| Charles River - DeWolfe to Soldiers Field Rev F | Charles River, Boston, MA | 4.9 km | Moderate |

To row real-world courses, search and import them directly from **rownative.icu** in the route selector.

### Immersive 3D Visualization

- Real-time WebGPU rowing scene (hand-written engine, WGSL shaders — no third-party 3D framework)
- Dynamic scenery: trees, vegetation, buildings along riverbanks, drawn from an authored GLB kit (`public/assets/scenery/`)
- Perspective scaling based on distance from rower
- View-corridor management — objects become transparent so they never obstruct the boat
- Smooth camera following with multiple view modes (chase / side / bow / high)
- Post-processing: ACES tone mapping, depth of field, bloom (tier-dependent)
- Kelvin wake and blade foam particle effects

### Concept2 PM5 Bluetooth Integration

- Connect directly to your Concept2 PM5 monitor via Web Bluetooth API (Concept2 CSAFE BLE profile)
- Real-time performance metrics: pace, distance, time, power, stroke rate, calories
- Connection persists across route changes and UI navigation
- Built-in PM5 Simulator for testing and demo without physical hardware

### SmartRow for WaterRower

1. Open VirtualRow in Chrome or Edge on a Bluetooth-enabled computer using HTTPS or localhost.
2. Close the SmartRow app. Pull the handle to wake the pulley, then open **Profile → Devices** (or the **Ready to row?** pop-up before a row), pick **SmartRow** under **Rowing machine**, choose **Connect SmartRow** and select the pulley.
3. VirtualRow starts measurements automatically. If the pulley is already sending readings, it keeps streaming. Otherwise VirtualRow resets the pulley's counters. Take a few warm-up strokes to check watts, stroke rate and distance. **Reset counters** is still available before the workout.
4. Choose a course and **Start Workout**. VirtualRow excludes the warm-up and starts the clock on your first new stroke. If the connection drops, wake the pulley and choose **Reconnect SmartRow** in the workout.

The force graph shows the relative shape of each stroke. These samples have no calibrated Newton scale and are excluded from PM5 force analysis and FIT force data. Direct sessions do not sync to the SmartRow app.

In a local or development build, open **🐛 Debug → SmartRow Bluetooth** after a connection attempt. **Copy SmartRow log** copies counts by packet type, the age and size of the latest packet, write results and recent events. Known measurement headers have names. An unknown ASCII header shows its first byte in hex, and a non-ASCII header shows as `Binary`. The log excludes measurement payloads and stays in memory until the next connection attempt or page reload.

The direct client uses [Rowing Bridge](https://github.com/andreaseger/rowing-bridge/tree/b177c528d79297fc87bfd8753cb1d0b4764d6240) under the MIT license. The pinned browser bundle in `src/lib/vendor/rowing-bridge.js` includes the license, recognizes V3.10 alongside V3.00 and isolates the decoder per connection. VirtualRow replaces the library’s delayed reset with the connection check above.

### Heart Rate Monitoring

- Connect heart rate monitors via Bluetooth (standard HR service)
- Real-time BPM display with chart visualization
- Average and max HR tracking per workout

## Getting Started

Requires **Node.js 24** (the active LTS line). It is pinned in `.nvmrc`, so
`nvm use` selects it for you.

See **First-Time Setup** below under Testing, or for quick start:

```bash
git clone <repository-url>
cd virtualrow
nvm use              # → Node 24, per .nvmrc
npm install
npm run dev          # → http://localhost:5173
```

### Browser Compatibility

- Chrome/Chromium 56+ (recommended)
- Edge 79+
- Opera 43+
- Firefox (experimental, requires flag)

## Tech stack

- **Svelte 5** + **SvelteKit 2** (adapter-static) — UI and app shell
- **TypeScript** (strict, with a ratcheted stricter tier — see `tsconfig.strict.json`)
- **Vite 7** — build tool and dev server
- **Hand-written WebGPU engine** (WGSL compute + render) under `src/lib/renderer/` — no three.js, no React Three Fiber
- **Effect-TS 3** at the adapter boundary (`src/lib/adapters/`)
- **MapLibre GL** — 2D map
- **Chart.js** — metrics charts
- **Cloudflare Workers + D1** (`workers/api/`) — persistence and sync for signed-in athletes
- **intervals.icu** — OAuth 2.0 PKCE sign-in, FIT activity upload (via a CORS proxy Worker in the companion `MaximumTrainer_Redux` repo)
- **rownative.icu** — public course catalogue, fetched via its GitHub mirror
- **Vitest 3** (jsdom) — unit + property-based tests (`fast-check`)
- **Playwright** — E2E, with WebSocket simulators for PM5 / HR

The pre-#542 React + Three.js / React Three Fiber scene was retired on 2026-10-31; see [agents.md](agents.md) for the current architecture.

## Project Structure

```
src/
 routes/                          # SvelteKit routes (+page.svelte, +layout.svelte …)
 lib/
    domain/                       # Pure, framework-free TS (totals, laws, property tests)
    ports/                        # Port interfaces (Pick<ConcreteService, …>)
    adapters/                     # Adapters: BLE, HTTP, storage, FIT, intervals.icu
                                  #   Effect-based at the boundary (tagged errors)
    renderer/                     # Hand-written WebGPU engine (framework-free, per-frame)
    ui/                           # Svelte components (RowerAppearancePicker etc.)
    scenery/                      # Scenery placement and kit resolution
    entry/                        # Effect → UI bridges (runEffect.ts)
    utils/                        # Pure utilities (parsers, coordinate math)
    vendor/                       # Vendored third-party (pm5-base.js, rowing-bridge.js)
 components/
    rower3d/                      # Scene configuration modules (pure, no framework)
 __tests__/                       # Vitest unit + contract + property tests

workers/
 api/                             # Cloudflare Worker + D1 (persistence, sync)

playwright/
 tests/                           # E2E test specs
 simulators/                      # WebSocket PM5/HR sim server (sim-server.cjs)
 fixtures/                        # Test fixtures
 visual/                          # Marketing-shot definitions

docs/
 index.html                       # GitHub Pages landing page (no build step)
 architecture.md                  # Application architecture map
 rendering.md                     # WebGPU engine and scene composition
 deploy.md                        # Deployment topology (dev + prod)
 observability.md                 # Telemetry, crash reports, issue triage
 d1.md                            # Cloudflare D1 operations reference
 fit-upload-verification.md       # intervals.icu FIT upload walkthrough
 force-analysis.md                # PM5 force curves: sources, measures, where they go
 mobile-parity-matrix.md          # Mobile viewport + WebKit coverage
```

## Documentation map

- [agents.md](agents.md) — architecture and implementation rules (authoritative)
- [docs/architecture.md](docs/architecture.md) — orientation: layers, services, runtime shape
- [docs/rendering.md](docs/rendering.md) — WebGPU engine, passes, GLB kit, tiers, visual tests
- [docs/progress.md](docs/progress.md) — PBs by standard piece, the intervals.icu training calendar and the Thames source-to-sea journey (#1144)
- [docs/landmark-coverage.md](docs/landmark-coverage.md) — how true each catalogue course's bridges and landmarks are (#1194, generated from the landscape bundles)
- [docs/deploy.md](docs/deploy.md) — `dev` + `main` Pages / Worker / D1 topology, branch rules
- [docs/observability.md](docs/observability.md) — telemetry → triage → issue workflow
- [docs/races.md](docs/races.md) — regattas and head races: lane draw, synchronised start, false starts, World Rowing masters handicaps (#1143)
- [docs/d1.md](docs/d1.md) — Cloudflare D1 operations reference
- [DEVELOPMENT.md](DEVELOPMENT.md) — day-to-day development details

## Testing

```bash
# Run unit tests (Vitest)
npm test

# Run unit tests in watch mode
npm test -- --watch

# Run E2E tests (Playwright)
npm run test:e2e

# Start PM5/HR WebSocket simulator (required for E2E)
npm run start:sim
```

Unit tests are in `src/__tests__/`. E2E tests are in `playwright/tests/` and use a WebSocket simulator at `playwright/simulators/sim-server.cjs`.

## First-Time Setup

```bash
git clone <repository-url>
cd virtualrow
npm install

npm run dev
# → http://localhost:5173
```

## Troubleshooting

See [PM5_TROUBLESHOOTING.md](./PM5_TROUBLESHOOTING.md) for PM5 connection issues, and [SmartRow for WaterRower](#smartrow-for-waterrower) above for the SmartRow pulley.

## Development

See [DEVELOPMENT.md](./DEVELOPMENT.md) for detailed development information.

## License

VirtualRow is free software, licensed under the [GNU General Public License v3.0 or later](./LICENSE) (`GPL-3.0-or-later`). That covers the code, documentation and own-work assets in this repository that are not attributed to someone else.

Material that is attributed to someone else keeps its own licence:

- **Third-party code, assets and data** (Basis Universal, Rowing Bridge, ergarcade pm5-base, Poly Haven and ambientCG textures, the Hosek-Wilkie sky coefficients, Natural Earth, OpenStreetMap and rownative.icu course data, and others) are listed with their licences in [LICENSES.md](./LICENSES.md).
- **Contributions made while the project was MIT-licensed** (before 28 December 2026) by authors other than the maintainer remain available under the MIT licence, and that notice is kept in [LICENSES.md](./LICENSES.md#contributions-made-under-the-mit-licence). The combined work is distributed under GPL-3.0-or-later.
