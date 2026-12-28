import { test, expect, type Page } from '../../fixtures/crash-watch';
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
 * #748 AC2 / AC11 / AC12 — visual baselines for the per-terminus turning
 * basin disc. The basins only render when the row is configured to turn
 * around at the terminus (`turnsAround` in `rideLoop.ts`), which requires an
 * open route plus a loop of kind `free` / `time` / `distance > route`. The
 * demo row on Charles is open, so seeding `virtualrow:ride-loop` with
 * `{ enabled: true, kind: 'free' }` before boot takes the engine's
 * `reversible` option on at attach time (`rideSession.turnAround`), and the
 * basin disc is drawn from `basinFootprint.ts` (#748 D2-a).
 *
 * One snapshot per tier for the start basin (AC2 + AC11 = `medium`,
 * AC12 = `extra-high`), captured in the chase view the ride opens on. The
 * boat sits at `progress = 0` on a fresh demo, so the start basin sits
 * one basin-radius behind the boat along the opening segment (#748 D3),
 * framed inside the chase shot's near-ground plane.
 */

// Same launch recipe `scene.spec.ts` / `crew.spec.ts` use and the one the
// marketing shots proved on the T4 runner (#671, agents.md §8). Chrome
// Stable rather than the headless shell, Vulkan WebGPU flags, headful
// under Xvfb so the swap chain lands in `page.screenshot`.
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

const RIDE_LOOP_STORAGE_KEY = 'virtualrow:ride-loop';
const CAMERA_VIEW_STORAGE_KEY = 'virtualrow:camera-view';

/**
 * Pin boat progress, scene clock, stroke pose and camera-rig speed via
 * `__ROWER3D_FREEZE` (see `sceneFreeze.ts`): the engine reads these instead
 * of the live clock, so the shutter catches the same water every run. The
 * React-era #340 flow used the same seam at `(0.31, 12.5)`; `progress = 0`
 * is the start-basin pose this spec is actually interested in.
 */
const FREEZE = { progress: 0, time: 12.5 } as const;

/** The DOM over the stage — same list the other visual specs mask. */
const HUD_SELECTORS = [
  '.row-hud-strip',
  '.row-hud-actions',
  '.ghost-picker',
  '.route-info-overlay',
  '.race-callout',
] as const;

/** Long enough for the kit GLBs, textures and basin disc to settle in. */
const SETTLE_MS = 8_000;
const CAPTURE_TIMEOUT_MS = 30_000;

/** AC11 (`medium`) and AC12 (`extra-high`). */
const TIERS = ['medium', 'extra-high'] as const;

async function seedTurnaroundLoop(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, JSON.stringify({ enabled: true, kind: 'free' }));
    } catch {
      // Private mode: `rideSession.turnAround` falls back to the default
      // (no turnaround), the basin disc never draws, and the snapshot
      // below is of the stock finish line rather than a basin — the
      // reviewer notices.
    }
  }, RIDE_LOOP_STORAGE_KEY);
}

/**
 * Seed the camera to the high/overhead view so the basin disc at
 * `progress = 0` is in frame; the chase cam points down-river and a
 * basin sitting one basin-radius behind the terminus is behind the
 * camera (see `basinFootprint.ts`, #748 D3-a).
 */
async function seedOverheadCamera(page: Page): Promise<void> {
  await page.addInitScript((key) => {
    try {
      localStorage.setItem(key, 'high');
    } catch {
      // The CameraViewStore falls back to 'chase' in private mode;
      // the basin disc then sits behind the camera and the reviewer
      // notices that the baseline is of the stock chase view.
    }
  }, CAMERA_VIEW_STORAGE_KEY);
}

/** Pin the scene via `__ROWER3D_FREEZE` before the app loads. */
async function seedFreeze(page: Page): Promise<void> {
  await page.addInitScript((freeze) => {
    (window as unknown as { __ROWER3D_FREEZE?: typeof freeze }).__ROWER3D_FREEZE = freeze;
  }, { progress: FREEZE.progress, time: FREEZE.time });
}

async function hideOverlays(page: Page): Promise<void> {
  await page.evaluate((selectors) => {
    const style = document.createElement('style');
    style.id = 'visual-baseline-hide';
    style.textContent = `${selectors.join(',\n')} { display: none !important; }`;
    document.head.appendChild(style);
  }, [...HUD_SELECTORS]);
}

for (const tier of TIERS) {
  test(`demo start basin at ${tier} renders the turning disc`, async ({ page }) => {
    test.slow();

    await page.setViewportSize({ width: 1280, height: 720 });
    await installRideHarness(page);
    await pinGpuGovernor(page);
    await pinTier(page, tier);
    await seedTurnaroundLoop(page);
    await seedOverheadCamera(page);
    await seedFreeze(page);

    await startDemoRide(page);
    const outcome = await waitForRideOutcome(page, 45_000);

    if (outcome !== 'ready') {
      await assertWellFormedDecline(page);
      const health = await readHealth(page);
      test.skip(
        true,
        `basin baseline skipped — engine declined (fallback=${health?.fallbackReason ?? 'unknown'})`,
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

    await hideOverlays(page);
    await forceRender(page);

    // Perceptual, as scene.spec.ts: even on one GPU the engine is not
    // bit-identical across Chromium builds.
    await expect(canvas).toHaveScreenshot(`basin-start-${tier}.png`, {
      maxDiffPixelRatio: 0.02,
      threshold: 0.3,
      animations: 'disabled',
      mask: HUD_SELECTORS.map((selector) => page.locator(selector)),
      timeout: CAPTURE_TIMEOUT_MS,
    });
  });
}
