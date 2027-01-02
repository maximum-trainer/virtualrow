# VirtualRow

Browser-based rowing simulator — Svelte 5 + SvelteKit 2, TypeScript (full strict set, #892), Vite 7, hand-written WebGPU engine (WGSL), Effect-TS 3 at the adapter boundary, MapLibre GL, Chart.js, Cloudflare Workers + D1 for persistence, Vitest 3, Playwright. The pre-#542 React + Three.js scene was retired on 2026-10-31.

## Read first

Read [agents.md](agents.md) for the full architecture description and implementation rules. That file is the authority on how code is written here.

## Quick reference

### Commands

```bash
npm run dev              # Start dev server (Vite)
npm run build            # Production build
npm run lint             # ESLint (flat config, zero warnings policy)
npx tsc --noEmit -p tsconfig.app.json  # Type-check app (bare `tsc --noEmit` checks nothing:
                         #   the root tsconfig is solution-style, files: [])
npx tsc -p tsconfig.playwright.json --noEmit  # Type-check E2E suite
npx vitest run           # Unit tests (jsdom)
npx vitest run --coverage # Unit tests with v8 coverage
npm run test:e2e         # Playwright E2E. Builds the app and serves it at the
                         #   deploy's base path; it owns the server, so do not
                         #   start `npm run dev` first. BASE_URL=... points it
                         #   at a server you are already running instead.
npm run test:e2e:ci      # The same, with CI settings and retries
npm run test:e2e:endurance # The long route traverses (#272), their own CI job
npm run test:e2e:stress  # The heavy stress traverse (#301), scheduled only
npx playwright test --config=playwright/playwright.config.ts --project=default playwright/tests/webgpu-frame-pacing.spec.ts
                         # Frame pacing per tier (#737 FR7): 90 s rows held to
                         #   RENDER_BUDGET[tier].p95Ms, no frame > 50 ms, stalls < 100 ms.
                         #   Needs a hardware GPU (declines elsewhere). Telemetry
                         #   is per frame; cumulative counts are the total* fields.
                         #   `?review=1` lets the engine render on SwiftShader.
npm run test:visual      # Visual baselines (#340). Compares one frozen frame per
                         #   tier/viewport with a committed PNG. Baselines are
                         #   recorded on Linux/SwiftShader in CI, never from a local
                         #   GPU — put the `visual-baseline` label on the PR and
                         #   commit the artifact the `visual` job uploads.
                         #   GPU CI jobs (webgpu-engine, visual, marketing regen)
                         #   run only for main and are off until 2027-01-01
                         #   (`gpu-gate` job); verify GPU work on the laptop.
npm run test:visual:update # Re-record those baselines (CI only, see above)
npm run gfx:measure      # Graphics-quality lab (docs/graphics-quality-lab.md): frozen
                         #   frames per shot × flag variant on the local GPU, metrics,
                         #   diffs, contact sheet in reports/gfx/<run>/. Local only.
                         #   PW_LOCAL_CHROME=/usr/bin/chromium GFX_HEADLESS=1 on the laptop;
                         #   GFX_VARIANTS="baseline=none;x=none,<flag>". gfx:report re-reports.
npm run verify           # Lint + type-check + strict-typing, lint and small-functions ratchets + full unit suite
npm run verify:strict    # #892 strict-typing ratchet only (tsconfig.strict.json)
npm run ratchet:functions # Small-functions ratchet: no new function over 60 lines, listed ones only shrink.
                         #   `-- --write` lowers/drops entries after a split (never adds one).
npm run ratchet:deps     # Module dependency rule (#1764): domain/types import only each other;
                         #   renderer/scenery/scene/utils never import adapters/ui; the Worker and
                         #   scripts/ never import src/. ratchet/dependency-rule.json only shrinks
                         #   (`-- --write` drops entries; never add one). In verify, pre-push, unit suite.
npm run test:contract    # Live check against the rownative mirror (network, opt-in)
npm run test:contract:upload # Live check that intervals.icu accepts our FIT bytes
                         #   (network, opt-in behind INTERVALS_ICU_CONTRACT_CHECK=1
                         #   + INTERVALS_ICU_TEST_API_KEY + INTERVALS_ICU_TEST_ATHLETE_ID;
                         #   the created activity is deleted in a finally). #446.
npm run test:fit-csv     # Optional FIT structural gate via Garmin's FitCSVTool.jar
                         #   (tools/FitCSVTool.jar; skipped when the JAR or java is missing). #446.
npm run test:mutation    # StrykerJS mutation testing scoped to the engine's plan layer,
                         #   the smoothing/physics helper on the engine seam, and the FIT
                         #   encoder (#588 FR4 / D3-a). Config in stryker.config.mjs; HTML
                         #   report at reports/mutation/mutation.html. CI runs this four times
                         #   a day on main via `mutation.yml` (not on PRs, 2026-11-23), split into
                         #   42 parallel shards (`STRYKER_SHARD`, `MUTATION_SHARDS` in the
                         #   config, Dec 2026), uploads a report per shard, and gates on the whole scope's
                         #   score in a final job (`scripts/mutation-score.mjs`).
                         #   Baseline survived-mutant count (first full run, 2026-11-01):
                         #   recorded in the `mutation-report` artifact of the first PR
                         #   build after #588 FR4 lands — read from the HTML's totals
                         #   line and update this comment on the next pass.
npm run verify:staged    # TDD guard alone, against the current git index
npm run hooks:install    # Point git at .githooks (also runs on npm install)
```

### Verification gates

`pre-commit` blocks a commit that stages production code without a test, a focused
spec (`it.only`), or a lowered coverage threshold — then runs lint, `tsc` and the
related unit tests. `pre-push` runs the full CI set. Both live in [.githooks/](.githooks/);
see [agents.md](agents.md) §1 and §6 for the rules and the escape hatches
(`VERIFY_FULL=1`, `TDD_GUARD=off`, `SKIP_HOOKS=1`).

### Project structure

```
src/routes/        SvelteKit routes (+page.svelte, +layout.svelte, row/, search/, profile/, smoke/, challenges/)
src/lib/domain/    Pure, framework-free TS — totals/laws/property-tested (#892 Phase 1)
src/lib/ports/     Port interfaces (Pick<ConcreteService, ...> structural types)
src/lib/adapters/  Adapters: BLE, HTTP, storage, FIT, intervals.icu (Effect-based at the boundary, #892 Phase 2+)
src/lib/renderer/  Hand-written WebGPU engine (WGSL compute + render, per-frame hot path)
src/lib/ui/        Svelte components (RowerAppearancePicker.svelte etc.)
src/lib/scenery/   Scenery placement and GLB-kit resolution
src/lib/entry/     Effect → UI bridges (runEffect.ts)
src/lib/utils/     Pure utility functions (parsers, coordinate math, exporters)
src/lib/vendor/    Vendored pm5-base.js (Concept2 PM5 BLE library)
src/lib/scene/     Framework-free scene configuration (pure TS: conditions, crew, ghost, scenery config)
playwright/        E2E tests, mock BLE, WebSocket simulators, marketing-shot definitions
```

The Cloudflare Worker + D1 (persistence, sync, races, live rowers) and its migrations live in [maximum-trainer/virtualrow-api](https://github.com/maximum-trainer/virtualrow-api) since #1764 Phase 2; it installs the domain from npm as `@virtualrow/domain` (see docs/d1.md).

### Key conventions

- **Outside-in TDD**: write the failing test first, then make it pass, then refactor.
- **Small, composable, testable functions**: aim for under 30 lines, 60 is the limit. A long function becomes a short one naming its steps; rules go in pure functions (domain rules in `src/lib/domain/`), adapters keep only I/O and ordering; tables over `if` chains. `ratchet/function-length.json` lists the functions already over 60 and may only shrink (`npm run ratchet:functions`, in `verify`, pre-push and the unit suite); never add to it. Refactor only under a characterisation test committed first. See [agents.md](agents.md) §3 and the `small-functions` skill.
- **No personal data in the record**: issues, user stories, commit messages, PR titles, branch names and comments name no real person and carry no email, home-directory path, host name or personal health data. Use roles ("the maintainer", "a rower"); record a decision as "D3 decided (date): option B". See the `no-personal-data` skill.
- **Ports over classes**: components depend on port types via `useServices()`, never on concrete service classes.
- **No casts or `await` in new production code (#892)**: ESLint bans `as` (except `as const`) and `await` outside `src/lib/entry/**`; today's offenders are allow-listed in `ratchet/lint-allowlist.json`, which only shrinks (`scripts/lint-ratchet.mjs`). Return an `Effect` and run it through `runEffect`.
- **`ParsedCoordinateList`**: all track parsers return `{ coordinates, dropped, total }`, not bare arrays.
- **Coordinate order**: internal = `{ lat, lng }`, GeoJSON export = `[lng, lat]` per RFC 7946.
- **Coverage ratchets up**: raise thresholds in `vitest.config.ts` when your change improves coverage. Never lower them.
  Removing a file from `coverage.exclude` is the one case where the global ratio may fall while tested-ness rises —
  pin the newly measured file with a per-file threshold and say so in the config comment (#343).
- **BLE frames match parsers**: test frames in mock-bluetooth.js and Playwright specs must match the wire format in `src/vendor/pm5-base.js` and `src/lib/adapters/ftmsBluetoothService.ts`.
- **The FIT encoder is ours**: `fitEncoderService` is hand-written and lazy-loaded. `@garmin/fitsdk` is a **devDependency** used only by the round-trip decode test — never import it from `src/`.
- **FIT / intervals.icu upload verification**: when a PR touches `fitEncoderService.ts`, `intervalsIcuActivityService.ts`, `authService.ts` or `SessionSummary.svelte`'s upload button, walk [docs/fit-upload-verification.md](docs/fit-upload-verification.md) end-to-end against a real intervals.icu account and attach the activity URL + a screenshot + the `external_id` to the PR. #446.
- **Typing and behaviour testing (#892)**: all code compiles under the full strict-flag set in `tsconfig.app.json` (`noUncheckedIndexedAccess`, `exactOptionalPropertyTypes`, `noPropertyAccessFromIndexSignature`, `noImplicitOverride`) and is covered by property-based tests (`fast-check`) where it states a law. The ratchet in `ratchet/strict-typing.json` reached zero on 13 Dec 2026 and must stay empty; `scripts/strict-ratchet.mjs` (run by `verify` + pre-push) still guards it. Fix an index read with `!` only where an invariant holds, and give an optional property that may be set to `undefined` the type `T | undefined`. The pure domain lives under `src/lib/domain/` and stays framework-free; Effect-TS (3.x) is adopted at the adapter boundary over Phases 2–4: adapters return `Effect` with tagged errors (reference: `intervalsIcuActivityService`), UI runs them through `src/lib/entry/runEffect.ts`, and port contracts live in `src/__tests__/contracts/` (see [agents.md](agents.md) §3 / §4 and issue #892).
- **`rideScene.ts` is wiring only (#1141)**: it stays under 1,500 lines (`src/__tests__/rideSceneSplit.test.ts`). New per-frame or load-time logic goes in the engine module it belongs to (`scullPosing`, `frameUniforms`, `assetStreaming`, `coursePlacement`, `renderTargets`, `frameStats`, `ghostOverlays`), with its own tests; see [agents.md](agents.md) §3D scene composition.
- **No pre-#542 framework residue in `src/` (#1141 FR3)**: no React, `setState`, `useFrame` or three.js wording, even in comments. Refer to the retired scene as "pre-#542". `src/__tests__/noFrameworkResidue.test.ts` enforces it.
- **Graphics overhaul flags ([docs/graphics-roadmap.md](docs/graphics-roadmap.md))**: every new visual
  feature ships behind a flag in `src/lib/scene/graphicsFeatures.ts`, off by default (build `VITE_GFX_FEATURES`,
  🐛 panel, `?gfx=`; only the build counts in production). Passes read `opts.graphicsFeatures`. A proven feature
  becomes `ready` and turns on from its `minTier` in the user's Graphics quality setting — no new user switch.
  Measure each with `gfx:measure` before and after.
- **Visual style (#1132)**: option B, grounded-natural — see [docs/art-direction.md](docs/art-direction.md). Every kit biome but tier-e holds ≤24 colours (`snap-scenery-palette.mjs` in virtualrow-assets' `build:assets`, enforced by its `paletteConformance.test.ts`); tier-e trees are capped by role (`leaf:`/`bark:`/`trunk:`). Scenery metalness is binary, dielectric roughness in [0.4, 1], no textures on tier-f hills, no outline pass.
- **The assets live in [maximum-trainer/virtualrow-assets](https://github.com/maximum-trainer/virtualrow-assets) (#1764 Phase 3)**: the kit under `public/assets/{scenery,flora,boat,buildings,backdrop}/`, the `*.generated.ts` scenery tables, `assets-src/`, the asset build (`build:assets`), the generator (`build_scenery.py` over the `scenery_kit/` package, #1141 FR2) and the generation workflows. `assets.lock.json` pins one immutable release (version + sha256); `npm ci` unpacks it into those paths (`scripts/fetch-assets.mjs`, postinstall; none of them is tracked here). To take new assets, change them in that repository, let it publish `v<N>`, then bump the lock in an app PR: the app's asset contract tests run against it. `npm run assets:fetch -- --from <archive>` tries an unreleased set.
- **Scenery models come from the llm-cad kit, not from runtime geometry (#623, #957)**: every scene object with an authored counterpart in `public/assets/scenery/tier-*/*.glb` or `public/assets/boat/*.glb` is drawn from that GLB via `sceneryMeshPass`. New engine code under `src/lib/renderer/plan` and `src/lib/renderer/passes` must not synthesise triangles at runtime for a model that has, or could have, a kit entry — add one through `build_scenery.py` in virtualrow-assets (#449) instead. **GLB-first (#957 FR6):** where an authored GLB in `public/assets/scenery/**` covers an object, the renderer draws from that GLB and must not fall back to a procedural stand-in — no sky-shader ridge for mountains, no billboard cards for trees, no shader prisms for buildings. The retained exceptions are geographic strips (`bankStrip`, `waterStrip`, `skyDome`, and the per-terminus turning-basin disc in `basinFootprint.ts`, #748 D2-a) and the SSR/test-only boat fallback in `boatMesh.ts` (never a user-facing fallback — surface `renderer-unavailable` instead). OSM buildings are no longer extruded: they draw from the `tier-d-osm/` kit (#890 FR3).
  Enforced by `src/__tests__/sceneObjectRule.test.ts` (#890): a renderer file that draws or builds an index buffer must be on `GEOMETRY_ALLOWLIST` in `src/lib/renderer/sceneObjectRule.ts` with its role and reason.

## Deploy environments (#1047)

Two live versions, both free (GitHub Pages + Cloudflare free tiers). [docs/deploy.md](docs/deploy.md) is the reference.

| | Branch | Frontend | Worker | D1 |
|---|---|---|---|---|
| Production | `main` | `https://maximum-trainer.github.io/virtualrow/app/` | `virtualrow-api` | `virtualrow-prod` |
| Dev | `dev` | `https://maximum-trainer.github.io/virtualrow/dev/` | `virtualrow-api-dev` | `virtualrow-dev` |

- **Every PR targets `dev`, hotfixes included.** The only PR into `main` is a `dev` → `main` promotion, merged with a **merge commit** (not rebase or squash, which would fork `dev` from `main`). The `main` ruleset enforces this: PR required, merge commits only, and the `promotion-source` check fails any PR into `main` from another branch.
- **Never cross the streams:** a dev build talks to the dev Worker and DB, production to production. Migrations reach `virtualrow-prod` only by promotion.
- **No debug in production.** `VITE_DEPLOY_ENV=production` (set only by the production Pages build) removes the 🐛 debug panel and its simulators, `/smoke/*`, `?review=1`, and every `__PLAYWRIGHT_TESTING` seam. Gate any new debug UI, route, global or URL switch on `DEBUG_TOOLS` or `testSeamsEnabled()` from `src/lib/deployEnv.ts`, and read `window.__PLAYWRIGHT_TESTING` only through `testSeamsEnabled()`. Unset (local, unit tests, Playwright) keeps everything on. `node scripts/check-prod-bundle.mjs build` fails the deploy if a debug marker survives.

## Shared agent skills

Shared skills live in [MaximumTrainer/agent-skills](https://github.com/MaximumTrainer/agent-skills). Before writing a new
skill, runbook or repeated procedure, check the catalogue - and send genuinely
general improvements back so the other repositories get them too.

```bash
python3 .claude/skills/skill-exchange/scripts/skills.py list
python3 .claude/skills/skill-exchange/scripts/skills.py status
```

See `.claude/skills/skill-exchange/` for the workflow.
