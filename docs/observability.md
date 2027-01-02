# Observability and issue-resolution workflow

How a thing going wrong in a browser becomes a GitHub issue on the backlog. Two pipelines, one triage habit.

## Signals and sinks

| Signal | Where it is generated | Where it lands | Source |
|---|---|---|---|
| **Anonymous telemetry events** | `src/lib/adapters/telemetryShipper.ts` + `utils/telemetryBoot.ts` | `telemetry_events` in D1 (`virtualrow-prod`) | `POST /api/telemetry` on the Worker |
| **User problem reports** | Settings panel → `telemetryShipping.ts` | `problem_reports` in D1 | `POST /api/problem-report` |
| **Crash reports (dispatch)** | Error boundary + global handler → `crashReporterService.ts` | GitHub `repository_dispatch(crash_report)` | `crashReportTransport.ts` |
| **Per-frame engine stats** | `renderer/engine/telemetry.ts`, `polygonWaterTelemetry.ts` | `window.__FRAME_STATS`, `__RENDER_STATS` (local only) | Read by Playwright specs and the frame-pacing gate |
| **Scene/WebGPU health** | `renderer/engine/health.ts` | `window.__VIRTUALROW_WEBGPU_HEALTH` + `div.rower3d-gpu-backend[data-backend]` | Read by UI banners and specs |
| **BLE connect telemetry** | `adapters/bleConnectTelemetry.ts` | Flows into the telemetry event stream | Same shipper |

All three outbound sinks go through scrubbing: the Worker's `src/telemetry.ts` (virtualrow-api) applies the `SCRUBBERS` table (emails, bearer tokens, JWTs, OAuth code/state, long hex) and drops keys matching `token|secret|password|authorization|cookie|email|api[-_]?key`. The browser side **also** scrubs before send — `utils/crashRedactor.ts` whitelists every field in a crash payload ([#473](https://github.com/maximum-trainer/virtualrow/issues/473) FR4/FR6).

### Caps and retention

| Limit | Value | Enforced in |
|---|---|---|
| Max telemetry body | 64 KiB | `MAX_TELEMETRY_BYTES`, `telemetry.ts` |
| Max events per batch | 300 | `MAX_EVENTS_PER_BATCH`, `telemetry.ts` |
| Rate limit | 60 requests / IP / min | `createRateLimiter`, `telemetry.ts` |
| Event retention | 90 days | `EVENT_RETENTION_DAYS`, swept by `runRetention` |
| Report retention | 365 days | `REPORT_RETENTION_DAYS`, swept by `runRetention` |
| Crash dedupe | 1 per signature / hour / profile | `DEDUP_WINDOW_MS`, `crashReporterService.ts` |
| Crash daily cap | 10 per profile / 24 h | `DAILY_CAP`, `crashReporterService.ts` |

## The browser never stores an IP or an athlete id. A telemetry run is an opaque per-page-load id (`^[A-Za-z0-9-]{8,64}$`). Crash reports carry an opaque `virtualrow:crash-session-id` UUID — regenerated whenever a user clears storage.

## Two triage pipelines

```
┌────────────────┐  POST /api/telemetry   ┌──────────────┐    SELECT error-shaped rows
│ Browser        │ ────────────────────▶ │ D1           │ ◀──────────────────────────────┐
│ telemetryBoot  │                       │ virtualrow-  │                                │
└────────────────┘                       │ prod         │                                │
                                         └──────────────┘                                │
                                                                                         │
┌────────────────┐  repository_dispatch   ┌──────────────┐  scheduled cron Mon 07:00 UTC  │
│ Browser        │ ────────────────────▶ │ GitHub       │ ◀──── telemetry-triage.yml ────┘
│ crashReporter  │                       │ Actions      │           scripts/telemetry-triage.mjs
└────────────────┘                       │              │                                │
                                         │ crash-triage │                                │
                                         │ .yml →       │                                │
                                         │ scripts/     │                                │
                                         │ crash-triage │                                │
                                         │ .mjs         │                                │
                                         └──────┬───────┘                                │
                                                │                                        │
                                                ▼                                        ▼
                                         GitHub issue (comment, reopen, or new) — labelled
                                         `crash-report` or `telemetry-triage`
```

### 1. Per-event: `crash-triage.yml` ([#473](https://github.com/maximum-trainer/virtualrow/issues/473) Phase 4, AC14)

A browser crash triggers `repository_dispatch(event_type=crash_report)` via a scoped fine-grained token (`VITE_CRASH_REPORT_TOKEN`, `repo:dispatch` on this repo only). `scripts/crash-triage.mjs` decides:

| State of a matching signature | Action |
|---|---|
| Open issue | One-line "+1 occurrence" comment (keeps issue count flat) |
| Closed > 7 days ago | Reopen with "re-opened: new occurrence after 7-day quiet period" |
| Closed ≤ 7 days ago | No-op (recently resolved; browser dedupe will eventually catch up) |
| No match | New issue, `crash-report` label, HTML-comment signature marker (`<!-- crash-signature: … -->`) |

Server-side caps: 20 new issues / 24 h across all signatures; 10 "+1" comments / 24 h per issue. That means a brown-out cannot flood the tracker, and a repeating bug cannot fill one thread. Browser-side dedupe ([agents.md §Caps](../agents.md) — above) is the first line; this is the second.

The signature is `message | firstFrame | first-token-of-userAgent`, rebuilt server-side in `buildSignature` so matching does not depend on what the issue body happens to contain. A short hex hash goes in the marker because a stack frame can contain `-->` and break the HTML comment.

### 2. Periodic sweep: `telemetry-triage.yml` ([#1012](https://github.com/maximum-trainer/virtualrow/issues/1012))

Every Monday at 07:00 UTC (and on `workflow_dispatch`), `scripts/telemetry-triage.mjs` reads error-shaped rows from `telemetry_events` (kinds `error`, `unhandled-rejection`, `device-lost`, `shader-error`, `crash`), groups them by `(kind, normalized-message)`, applies a noise floor (`minEvents: 3`, `minRuns: 2`) and runs the same open/reopen/new decision table.

| Control | Value |
|---|---|
| Schedule | `0 7 * * 1` (Monday 07:00 UTC) |
| Noise floor | ≥ 3 events and ≥ 2 distinct runs per group |
| Reopen window | 7 days since `last_seen` |
| Cap per run | 10 new issues (`MAX_NEW_ISSUES_PER_RUN`) |
| Label | `telemetry-triage` |
| Required secrets | `CLOUDFLARE_API_TOKEN` (D1:Read on `virtualrow-prod`), `CLOUDFLARE_ACCOUNT_ID` |
| Concurrency | `group: telemetry-triage`, no cancel — one sweep at a time |

Rows below the noise floor are skipped; those that only showed up on one run of one profile stay as telemetry and never become an issue. The sweep is the backstop for patterns the browser never crash-reports: WebGPU shader errors, missing-adapter paths, polygon-water validation misses.

Dry run (prints the plan without touching issues): Actions → **Telemetry triage** → **Run workflow** → `dry_run: true`.

## The developer workflow

When a `crash-report` or `telemetry-triage` issue opens or re-opens, a human (or a per-issue thread) follows the same loop as any other bug on this repo:

1. **Confirm it is real.** The issue body carries the kind, the scrubbed message, the first stack frame, the first token of the user agent, and event/run counts. For a `telemetry-triage` issue, the D1 row lives behind `wrangler d1 execute virtualrow-prod` — see [d1.md](d1.md). For a crash-report issue, the payload is in the dispatch event as recorded in the workflow run.
2. **Reproduce locally.** Prefer the scrubbed message as the keyword — `user_agent` first-token is a hint, not a selector. Reach for `/smoke/*` ([agents.md §7 — DEBUG_TOOLS](../agents.md#7-what-not-to-do)) or a Playwright spec that exercises the same path.
3. **Write the failing test first** ([agents.md §1 — outside-in TDD](../agents.md#1-outside-in-tdd)): an acceptance test if the symptom is user-visible; a unit test if it is internal; a property test if the invariant is a law.
4. **Fix.** One logical change per commit ([agents.md §5](../agents.md#5-commit-discipline)).
5. **Open a PR into `dev`** ([deploy.md](deploy.md)). Hotfixes included.
6. **Close the issue with the merged PR.** The `crash-triage` signature marker keeps the mapping intact: a later occurrence re-opens the issue rather than opening a new one.

### Reopening rules

The seven-day quiet window lives in both triage scripts (`RECENT_CLOSE_WINDOW_MS`). An issue closed within that window and seen again is a **no-op** — deliberately, to avoid re-opening the issue the fix is still rolling out through the CDN. After seven days, a new occurrence re-opens it; after thirty days, a fresh match opens a new issue so the context stays current.

### When you need the raw data

- D1 read: `wrangler d1 execute virtualrow-prod --command "SELECT …"` ([d1.md](d1.md)). The `telemetry_events` indexes are `(received_at)`, `(kind, received_at)`, `(run_id)`.
- The `error_events_v` view ships the error-shaped filter (the same `kind IN ( … )` the sweep uses).
- Local repro of the triage decision table: `node scripts/telemetry-triage.mjs --dry-run --input <fixture.json>`, or the equivalent for `crash-triage.mjs`. Both decision tables are unit-covered under `scripts/__tests__/`.

## In the engine itself

The in-process signals are **not** shipped off the device by default. They exist for tests and the UI:

- `__FRAME_STATS` — per-frame `gpuMs`, `drawCalls`, stall counts. Used by `webgpu-frame-pacing.spec.ts` and the per-tier budget in `RENDER_BUDGET` (see [rendering.md](rendering.md)).
- `__RENDER_STATS` — cumulative draw-call totals since the engine started.
- `__VIRTUALROW_WEBGPU_HEALTH` — the latest `{ state, reason }` snapshot from `engine/health.ts`. A `state: 'unavailable'` is what the user sees on the red banner ([#586](https://github.com/maximum-trainer/virtualrow/issues/586)).
- `div.rower3d-gpu-backend[data-backend=stub|live|unavailable]` — a hidden marker that mirrors the health state for specs that cannot read the global.

A production bundle removes `__PLAYWRIGHT_TESTING` and the smoke routes ([deploy.md §No debug in production](deploy.md#no-debug-in-production)). The frame and render stats stay — they are not debug UI, they are instrumentation the engine itself reads.

## Failure modes we deliberately do not instrument

- **Per-row geolocation**. Routes come from rownative.icu over a public mirror; nothing per-rower is sent back.
- **Per-stroke PM5 data**. Live metrics never leave the device unless a signed-in athlete uploads the finished row.
- **Which route was rowed**. The telemetry schema captures a `kind` and a scrubbed detail object. The route id is never a telemetry key.

If a failure can only be found with per-user data, the bug cannot be fixed from telemetry. It is fixed from a reproducible local case — which is why [agents.md §1](../agents.md#1-outside-in-tdd) insists on the failing test first.
