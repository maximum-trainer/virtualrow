import { defineConfig } from '@playwright/test';
import ciConfig from './playwright.config.ci';
import { ENDURANCE_SPEC, GFX_SPEC, HEAVY_SPEC, RESPONSIVE_SPEC, VISUAL_SPEC } from './viewports';

// #542 AC2 — Playwright config for the `next/svelte-webgpu` branch's CI.
//
// Extends `playwright.config.ci.ts` and skips specs that cannot pass yet on
// the Svelte + WebGPU branch running under SwiftShader on GitHub's default
// runners:
//
//  * AC4 WebGL-era specs — they target the old three.js renderer. AC4 will
//    port them in place; until then they are red.
//
//  * Engine-dependent specs — the new WebGPU engine declines software
//    adapters (SwiftShader, cloud containers): `attach()` returns null, the
//    ride view shows the "needs WebGPU" screen, and specs that reach into the
//    running engine (boat movement, scene telemetry, foliage draws, oar
//    clearance, scenery kit budgets, …) therefore fail. These pass on a real
//    GPU runner only (D5-b, #548); the `webgpu-engine` and `gpu-smoke` jobs
//    in `next-branch-ci.yml` already cover that real-GPU path.
//
//  * Smokes a dedicated job already runs — kept out of the shard plan so
//    they aren't double-counted and don't rebuild the preview.
//
// Everything else — UI chrome (auth, intervals-login, signed-out test drive),
// pure-data parsers (rownative-*), crash telemetry UI, the
// simulator ports, the "needs WebGPU" screen, loading progress — runs on
// SwiftShader unchanged. That is what this job verifies.
//
// Note on `testIgnore`: it has to be set *per project*. The responsive
// matrix in `viewports.ts` already sets a project-level `testIgnore`, which
// *replaces* any top-level one, so patterns there get silently dropped.
const EXTRA_IGNORE = [
  // AC4 WebGL-era specs — now deleted on this branch. The four behaviours
  // they used to check (context budget, device-lost, post-fx tier gates,
  // scene quality) are covered by
  // `src/lib/renderer/engine/__tests__/ac4PortedBehaviors.test.ts`. The
  // integrated boot-and-row verification they also carried re-lands on
  // the GPU runner — see #584.
  // Need a moving boat / live engine frames (real GPU only).
  '**/crew-model-loading.spec.ts',
  '**/default-route-performance.spec.ts',
  '**/oar-clearance.spec.ts',
  '**/quality-tier-endurance.spec.ts',
  '**/route-performance.spec.ts',
  // #542 AC1: `route-performance-budgets.spec.ts` and `rower-stroke.spec.ts`
  // read the deleted React render-budget / stroke-pose modules; they go with
  // the React tree. A new WebGPU equivalent re-lands on the GPU runner.
  '**/rower-slide.spec.ts',
  '**/scene-context-endurance.spec.ts',
  '**/scene-contrast.spec.ts',
  '**/scene-telemetry.spec.ts',
  '**/shipping-scene.spec.ts',
  '**/shipping-scene-contrast.spec.ts',
  '**/virtualrow.spec.ts',
  '**/world-scale.spec.ts',
  // The following all call `expectSceneAlive` or finish a full workout, so the
  // engine must be running. They pass on the GPU runner only.
  '**/signed-out-test-drive.spec.ts',
  '**/activity-upload.spec.ts',
  '**/lake-offline.spec.ts',
  '**/pm5-power.spec.ts',
  '**/route-loading-progress.spec.ts',
  // Takes a signed-in athlete into the ride view — engine mounts, declines.
  '**/load-todays-workout.spec.ts',
  // These call `expectSceneAlive`, which gates on three.js's
  // __ROWER3D_GPU_BACKEND (never set in the WebGPU engine); AC4 picks these
  // up when it ports the scene-health probe to the new engine.
  '**/rownative-course-import.spec.ts',
  '**/rownative-track-geometry.spec.ts',
  // The six Svelte-port gaps that the e2e-shards job surfaced on its first
  // runs have been fixed in this PR — nothing from that batch remains here.
  // Re-enabled: auth, intervals-login-failure, crash-detection,
  // crash-telemetry, login-integration. (The rownative-track-attach spec was
  // deleted in #1202 along with the attach flow.)
  // Responsive matrix also drives the workout scene — stays off until the
  // engine runs on SwiftShader or we re-point its scene-alive check.
  // (The viewport projects only match `responsive.spec.ts`; keep them off
  // too via the project override below.)
  // The `webgpu-engine` job in next-branch-ci.yml runs these.
  '**/webgpu-engine-smoke.spec.ts',
  '**/webgpu-boat-smoke.spec.ts',
  '**/webgpu-buildings-smoke.spec.ts',
  '**/webgpu-flora-smoke.spec.ts',
  '**/webgpu-postfx-smoke.spec.ts',
  '**/webgpu-scenery-smoke.spec.ts',
  '**/webgpu-shadows-smoke.spec.ts',
  // #570 AC2 / #584 AC5 — the integrated ride e2e specs. They drive the real
  // `/row` flow and launch with real WebGPU (Vulkan), so they only exercise
  // their motion assertions on the GPU runner; the `webgpu-engine` job in
  // next-branch-ci.yml runs them. On SwiftShader they'd only ever hit the
  // fallback branch, so keep them off the shard plan.
  '**/webgpu-ride-boat-moves.spec.ts',
  '**/webgpu-ride-ghost.spec.ts',
  '**/webgpu-ride-world-scale.spec.ts',
  '**/webgpu-ride-route-loading.spec.ts',
  // #722 VP-04 — wake/splash white-blob check, same posture.
  '**/webgpu-ride-wake-foam.spec.ts',
  // #730 VP-12 — conditions reach the engine, same posture.
  '**/webgpu-ride-conditions.spec.ts',
  // #733 VP-15 — boat clear of the HUD, same posture.
  '**/webgpu-ride-hud-safe-area.spec.ts',
  // #728 VP-10 — the ghost on the scull, its contrast and marker, same posture.
  '**/webgpu-ride-ghost-visibility.spec.ts',
  // #1165 — recovery drips seen on a held frame, same posture.
  '**/webgpu-ride-recovery-drips.spec.ts',
  // #584 AC5 — the four retired WebGL specs ported to the WebGPU engine. Same
  // posture as the ride specs: they drive the real `/row` flow with real
  // WebGPU and only assert their engine behaviour on the GPU runner (the
  // `webgpu-engine` job), hitting only the fallback branch on SwiftShader.
  '**/webgpu-device-budget.spec.ts',
  '**/webgpu-device-lost-recovery.spec.ts',
  '**/webgpu-postfx.spec.ts',
  '**/webgpu-scene-quality-match.spec.ts',
  // #588 FR10 / AC10 — perf-budget telemetry. Reads __ROWER3D_FRAME_STATS
  // after a warm-up; only runs on the real adapter, so keep it off the
  // SwiftShader shards.
  '**/webgpu-perf-budget.spec.ts',
  // The `smoke` job in next-branch-ci.yml runs this one.
  '**/svelte-scaffold-smoke.spec.ts',
  // #1045 — mobile-parity runs under its own config (device descriptors,
  // WebKit for iOS) in the `mobile-e2e` job; keep it out of the shard plan.
  '**/mobile-parity.spec.ts',
];

// Compose the usual responsive matrix's `default`-project ignore list with
// EXTRA_IGNORE. The viewport projects (phone-portrait, …) only match the
// one responsive spec, so leave them as-is.
const DEFAULT_IGNORE = [RESPONSIVE_SPEC, ENDURANCE_SPEC, HEAVY_SPEC, VISUAL_SPEC, GFX_SPEC, ...EXTRA_IGNORE];

// Responsive specs mount the workout scene via `expectSceneAlive`, so they're
// off this job too. Drop the per-viewport projects — the shards job runs the
// `default` project only.
export default defineConfig({
  ...ciConfig,
  projects: [{ name: 'default', testIgnore: DEFAULT_IGNORE }],
});
