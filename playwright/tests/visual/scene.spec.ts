import { test, expect, type Page } from '../../fixtures/crash-watch';
import { assertCanvasNotBlank } from '../helpers/assertCanvasNotBlank';
import {
  installRideHarness,
  pinGpuGovernor,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  readHealth,
  assertWellFormedDecline,
} from '../helpers/engineRide';

/**
 * #588 FR9 / AC9 — engine visual baselines, on the real-GPU runner.
 *
 * Pre-#625 this file froze the React/three.js scene at `(progress=0.31,
 * time=12.5)` via `__ROWER3D_FREEZE` + `__ROWER3D_FORCE_RENDER` and compared
 * SwiftShader PNGs. The WebGPU engine declines software adapters (#542 NFR5)
 * so none of that works any more; the port here drives the real `/row` flow
 * through `installRideHarness` + `startDemoRide`, pins the tier, lets the
 * scene settle, forces a render, and compares against a committed PNG.
 *
 * Baseline platform (D8-a): the `linux-nvidia-gpu-runner` the engine smokes
 * already run on. A single platform is deliberate — the pre-#625 spec said
 * "a baseline is a picture of one renderer, and the moment two machines
 * record it the suite measures the machines"; that still holds on real
 * hardware. Metal / D3D12 runners are a fleet decision (D7-b/c) and not
 * in scope.
 *
 * The fallback branch mirrors `marketing-screenshots.spec.ts`: when the job
 * lands on a VM without the NVIDIA Vulkan ICD the engine declines, each
 * shot `test.skip`s with a well-formed decline, and no baseline is written.
 * That keeps a routine fleet-VM gap from reading as a visual regression.
 *
 * #712 Phase 2d — the Charles demo route moved to the Loisach / Kochelsee
 * (PR #714) and picks up the new per-segment biome schedule from Phase 2a
 * (`forest-medium` → `farmland` → `scrub` → `village` → `wetland`), with the
 * per-tier building cap from Phase 2b (`maxBuildingsPerSegment`) and the new
 * `village` → `rural` kit wiring from Phase 2c slice 1. The committed PNGs
 * under `__snapshots__/` are re-recorded on this PR by labelling it
 * `visual-baseline`; since #987 the GPU runner also commits the
 * recorded PNGs back to the PR branch directly, so no artifact
 * download is needed on the human side.
 */

// Same launch recipe `crew.spec.ts` uses, and the one the marketing shots
// proved on the T4 runner (#671, agents.md §8 "the three traps"): Chrome
// Stable rather than the headless shell (which has no `navigator.gpu`),
// the Vulkan WebGPU flags including `--use-angle=vulkan`, and headful
// under Xvfb so the swap chain lands in `page.screenshot`. Without this
// block every scene test here `test.skip`s with a well-formed decline on
// the GPU runner, and no baseline PNG is ever recorded.
test.use({
  channel: 'chrome',
  headless: process.env.VISUAL_HEADFUL === '1' ? false : undefined,
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    args: [
      '--enable-unsafe-webgpu',
      // The T4 / nvidia GPU runners (#671) need Vulkan + ANGLE's Vulkan backend
      // to see WebGPU. Windows has no Vulkan ICD by default and declining the
      // adapter breaks local recording from the maintainer's laptop (#1135, 2026-12-10),
      // so gate these two flags to Linux.
      ...(process.platform === 'linux'
        ? ['--enable-features=Vulkan', '--use-angle=vulkan']
        : []),
      '--no-sandbox',
      '--disable-dev-shm-usage',
    ],
  },
  viewport: null,
});

/**
 * The DOM that sits over the stage, kept out of the shot. The HUD numbers
 * are a live split and stroke count, so masking them is what makes the
 * baseline about the scene rather than the clock.
 */
const HUD_SELECTORS = [
  '.row-hud-strip',
  '.row-hud-actions',
  '.ghost-picker',
  '.route-info-overlay',
  '.race-callout',
] as const;

/**
 * Pin boat progress, scene clock, stroke pose and camera-rig speed via
 * `__ROWER3D_FREEZE` (see `sceneFreeze.ts`). The React-era #340 flow used
 * `(progress=0.31, time=12.5)` here; porting the same values on #625's
 * engine so a settle-timing drift (different mid-ground every run) stops
 * turning phone-viewport baselines into a nondeterministic flake.
 */
const FREEZE = { progress: 0.31, time: 12.5 } as const;

/** Seed the engine's freeze hook before the app loads. */
async function seedFreeze(page: Page): Promise<void> {
  await page.addInitScript((freeze) => {
    (window as unknown as { __ROWER3D_FREEZE?: typeof freeze }).__ROWER3D_FREEZE = freeze;
  }, { progress: FREEZE.progress, time: FREEZE.time });
}

/** Desktop + phone — the scene is framed differently at each. */
const VIEWPORTS = [
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
] as const;

/**
 * The runnable tiers: `low` + `medium` for the post-FX stack baselines, and
 * `extra-high` so the HQ near-rung (#973) shows up in a committed PNG —
 * oarlock / rigger silhouettes on the scull and limb detail on the nearest
 * tier-E tree inside the 40 m near cone (#973 AC6).
 */
const TIERS = ['low', 'medium', 'extra-high'] as const;

/**
 * Milliseconds of ride to let elapse before the shutter. Matches the
 * marketing-screenshots default; GLBs, textures and the effect stack settle
 * over several seconds and a shot taken before them is a picture of a
 * half-built world.
 */
const SETTLE_MS = 8_000;

/**
 * Playwright establishes stability by taking the screenshot twice, 100 ms
 * apart, and requiring the pair to match. Each capture is a readback + PNG
 * encode, so the 5 s default runs out mid-capture.
 */
const CAPTURE_TIMEOUT_MS = 30_000;

async function hideOverlays(page: Page): Promise<void> {
  await page.evaluate((selectors) => {
    const style = document.createElement('style');
    style.id = 'visual-baseline-hide';
    style.textContent = `${selectors.join(',\n')} { display: none !important; }`;
    document.head.appendChild(style);
  }, [...HUD_SELECTORS]);
}

for (const tier of TIERS) {
  for (const { width, height } of VIEWPORTS) {
    test(`demo at ${tier} renders the same scene at ${width}x${height}`, async ({ page }) => {
      test.slow();

      await page.setViewportSize({ width, height });
      await installRideHarness(page);
      await pinGpuGovernor(page);
      await pinTier(page, tier);
      await seedFreeze(page);

      await startDemoRide(page);
      const outcome = await waitForRideOutcome(page, 45_000);

      if (outcome !== 'ready') {
        // No hardware WebGPU adapter on this VM; let the deploy keep the
        // committed baseline rather than reading the fleet gap as a visual
        // regression. Same shape as `marketing-screenshots.spec.ts`.
        await assertWellFormedDecline(page);
        const health = await readHealth(page);
        test.skip(
          true,
          `scene baseline skipped — engine declined (fallback=${health?.fallbackReason ?? 'unknown'})`,
        );
        return;
      }

      const canvas = page.locator('.rower3d-canvas-container canvas').first();
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      await expect(canvas).toHaveAttribute('data-backend', 'webgpu');

      const settleStart = Date.now();
      while (Date.now() - settleStart < SETTLE_MS) {
        await forceRender(page);
        await page.waitForTimeout(250);
      }

      await assertCanvasNotBlank(page, canvas);
      await hideOverlays(page);
      await forceRender(page);

      // A perceptual comparison, not an exact one. Even on one GPU the engine
      // is not bit-identical across Chromium builds, and a baseline that fails
      // on a browser bump is a baseline nobody keeps.
      await expect(canvas).toHaveScreenshot(`charles-${tier}-${width}x${height}.png`, {
        maxDiffPixelRatio: 0.01,
        threshold: 0.3,
        animations: 'disabled',
        mask: HUD_SELECTORS.map((selector) => page.locator(selector)),
        timeout: CAPTURE_TIMEOUT_MS,
      });
    });
  }
}
