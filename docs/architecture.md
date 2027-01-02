# Application architecture

An orientation for anyone — person or agent — opening the repo for the first time. [agents.md](../agents.md) is the authoritative rulebook; this document is the map.

## What the app is

A browser-based rowing simulator. A rower connects a Concept2 PM5, a WaterRower SmartRow pulley or an FTMS ergometer and (optionally) a heart-rate strap via Web Bluetooth, picks a water course, and rows it in a real-time 3D scene. Completed rows are encoded to FIT and (for signed-in athletes) pushed to intervals.icu and Concept2 Logbook.

## Runtime shape

```
┌───────────────────────────────────────────────────────────────────────┐
│ Browser                                                               │
│                                                                       │
│   SvelteKit app (adapter-static, one page tree)                       │
│    ├── routes/            row, search, profile, smoke, challenges     │
│    ├── lib/ui/            Svelte components                           │
│    ├── lib/domain/        pure, framework-free TS (property-tested)   │
│    ├── lib/ports/         Pick<Service,'…'> port types                │
│    ├── lib/adapters/      Effect-returning adapters (BLE, HTTP, FIT)  │
│    └── lib/renderer/      hand-written WebGPU engine (§ rendering.md) │
│                                                                       │
│   Web Bluetooth ◀────── PM5 / SmartRow / FTMS, HR strap               │
│                                                                       │
└──────────┬──────────────────────┬─────────────────────┬───────────────┘
           │                      │                     │
           │ fetch                │ WebSocket           │ fetch
           ▼                      ▼                     ▼
┌─────────────────────┐  ┌──────────────────┐  ┌────────────────────────┐
│ virtualrow-api      │  │ RouteRoom DO     │  │ intervals-cors-proxy   │
│  (CF Worker)        │  │ (presence #438)  │  │  (companion repo)      │
│  ┌───────────────┐  │  │                  │  │   intervals.icu OAuth  │
│  │ D1 DB         │  │  └──────────────────┘  │   + FIT upload         │
│  │ virtualrow-*  │  │                        └────────────────────────┘
│  └───────────────┘  │                        ┌────────────────────────┐
└─────────────────────┘                        │ Concept2 Logbook       │
                                               │ (/proxy/c2/* on api)   │
                                               └────────────────────────┘
```

Three independent data sources feed the row:

| Source | Transport | Lives in |
|---|---|---|
| Ergometer metrics | Web Bluetooth GATT notifications | `src/lib/adapters/bluetoothService.ts`, `ftmsBluetoothService.ts`, `smartRowBluetoothService.ts` |
| Heart rate | Web Bluetooth GATT notifications | `src/lib/adapters/heartRateBluetoothService.ts` |
| Course + scenery | HTTPS fetch (rownative mirror, Overpass, Open-Meteo), then localStorage cache | `src/lib/adapters/routeService.ts`, `routeEnrichmentService.ts`, `rownativeService.ts` |

## Layers

Dependencies flow inward. The [agents.md](../agents.md#architecture) table lists every adapter; the short version is:

- **`src/lib/domain/`** — total, referentially transparent TypeScript. No Effect, no async, no I/O. Covered by `fast-check` property tests per law (§[agents.md §4](../agents.md#4-structural-rules)).
- **`src/lib/ports/`** — `Pick<ConcreteService, 'method1' | 'method2'>` port types. A port is a shape, never an alias of its implementation.
- **`src/lib/adapters/`** — the real world. Each adapter returns `Effect<A, TaggedError, R>` across its port boundary (Phase 2+ of [#892](https://github.com/maximum-trainer/virtualrow/issues/892)). The reference is `intervalsIcuActivityService.uploadActivity`.
- **`src/lib/entry/runEffect.ts`** — the only sanctioned Effect → UI bridge. UI code runs an Effect and branches on the `Either`; it never `await`s an adapter directly.
- **`src/lib/renderer/`** — framework-free WebGPU engine. See [rendering.md](rendering.md).
- **`src/lib/ui/`** — Svelte 5 components, depending on port types via `useServices()`.

The composition root is `src/lib/ui/services.ts`; tests supply plain-object stubs that satisfy the port types structurally.

## State

No external state library:

- **Svelte 5 runes** (`$state`, `$derived`, `$effect`) in route pages and `.svelte.ts` modules.
- **Context** at the root layout for `Services` DI and auth state.
- **Closed-over module state** for per-frame engine caches and timer handles — outside Svelte's reactivity so it does not trigger re-renders.

Session state (completed samples, splits, HR trace) lives in `workoutService` and is encoded to FIT by `fitEncoderService` on upload.

## Server side: the Worker

The Worker lives in [maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api) since #1764 Phase 2. One Cloudflare Worker, two environments (`virtualrow-api`, `virtualrow-api-dev`), each bound to its own D1 database. The Worker is the project's sole server component — there is no origin server, no Node runtime in production.

Endpoints as of today (see virtualrow-api `src/worker.ts`):

| Route | Owner | Purpose |
|---|---|---|
| `GET /health/db` | foundation ([#670](https://github.com/maximum-trainer/virtualrow/issues/670)) | Liveness, used by `d1.yml` and the weekly healthcheck |
| `GET/PUT /api/profile/:field` | `profile.ts` ([#37](https://github.com/maximum-trainer/virtualrow/issues/37)) | Per-athlete profile fields — rower appearance, preferences |
| `GET/PUT/DELETE /api/tokens/:provider` | `tokens.ts` ([#999](https://github.com/maximum-trainer/virtualrow/issues/999)) | AES-GCM encrypted OAuth refresh tokens |
| `POST /api/telemetry` | `telemetry.ts` ([#421](https://github.com/maximum-trainer/virtualrow/issues/421)) | Anonymous telemetry events (capped, scrubbed, rate-limited) |
| `POST /api/problem-report` | `telemetry.ts` ([#421](https://github.com/maximum-trainer/virtualrow/issues/421)) | User-submitted problem reports |
| `GET /api/routes/top` | `topRoutes.ts` ([#1194](https://github.com/maximum-trainer/virtualrow/issues/1194)) | Last complete Sunday–Saturday week's 20 most-rowed routes (public counts; guest rows count, demo included; signed-in demo and local rows excluded). Cached weekly into `public/assets/rownative/top-routes.json` by `top-routes.yml` |
| `GET /api/presence/counts` | `presence/counts.ts` ([#438](https://github.com/maximum-trainer/virtualrow/issues/438)) | Live rower counts per route: `{ serverNowMs, rows }`, rows idle 24 h pruned hourly (#1423) |
| `GET /presence/ws` → `RouteRoom` DO | `presence/routeRoom.ts` ([#438](https://github.com/maximum-trainer/virtualrow/issues/438)) | WebSocket fleet presence |
| `GET /proxy/c2/*` | `c2Proxy.ts` ([#999](https://github.com/maximum-trainer/virtualrow/issues/999)) | Server-side OAuth for Concept2 Logbook (holds the client secret) |

intervals.icu OAuth and FIT upload do **not** go through this Worker. They go through the CORS proxy in the companion `MaximumTrainer_Redux` repo, which the browser calls directly. See [fit-upload-verification.md](fit-upload-verification.md).

D1 schema, migrations, local development and secret rotation are in [d1.md](d1.md).

## External integrations

| Service | Access | Notes |
|---|---|---|
| rownative.icu courses | `raw.githubusercontent.com/rownative/courses/` mirror | Live API is CORS-locked; the GitHub mirror is the sole path |
| intervals.icu | OAuth PKCE + multipart FIT via CORS proxy Worker | Token exchange, calendar, activity upload |
| Concept2 Logbook | OAuth via `/proxy/c2/*` on our Worker | Server-side flow — client secret never reaches the browser |
| Open-Meteo elevation | `api.open-meteo.com/v1/elevation` | CORS-friendly Copernicus DEM, 90 m; fail-open ([#741](https://github.com/maximum-trainer/virtualrow/issues/741)) |
| Overpass API | `overpass-api.de`, fallback `overpass.kumi.systems` | Two queries (water + buildings/landuse), 20 s / 40 s client timeouts |

## Where to go next

- Day-to-day rules: [agents.md](../agents.md).
- Deployment topology: [deploy.md](deploy.md).
- Graphics engine: [rendering.md](rendering.md).
- Observability and triage: [observability.md](observability.md).
- D1 operations: [d1.md](d1.md).
- intervals.icu upload walkthrough: [fit-upload-verification.md](fit-upload-verification.md).
- Mobile parity matrix: [mobile-parity-matrix.md](mobile-parity-matrix.md).
