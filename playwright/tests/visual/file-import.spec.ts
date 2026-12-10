import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { test, expect, type Page } from '../../fixtures/crash-watch';
import {
  installRideHarness,
  pinTier,
  startImportedFileRide,
  waitForRideOutcome,
  forceRender,
  readHealth,
  assertWellFormedDecline,
} from '../helpers/engineRide';

/**
 * #822 FR9 / AC14 / D13 — visual baselines for an imported route file. The
 * same ~2 km synthetic course (1.2 km due north, then 0.8 km north-east) is
 * committed as GPX, KML and GeoJSON under `playwright/fixtures/routes/`, with
 * identical coordinates (`visualSampleFixtures.test.ts`). Each format is
 * imported through the Routes screen, rowed, and one frozen frame is compared
 * with a committed PNG, so a parser or projection change that moves the
 * course under the boat shows up as a pixel diff, and the three baselines
 * should look the same. Baselines are recorded by the GPU `visual` job on a
 * PR carrying the `visual-baseline` label; the job commits
 * `chore(visual): refresh baselines` back to the PR branch.
 *
 * One tier (`medium`, the default most machines probe to): the point is the
 * import path, not the tier ladder, which `scene.spec.ts` already covers.
 * Enrichment and Overpass are blocked by `crash-watch`, so the scenery is the
 * deterministic fallback with no external map data.
 */

// Same launch recipe as basins.spec.ts / crew.spec.ts (#671, agents.md §8).
test.use({
  channel: 'chrome',
  headless: process.env.VISUAL_HEADFUL === '1' ? false : undefined,
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    args: [
      '--enable-unsafe-webgpu',
      // The T4 / nvidia GPU runners (#671) need Vulkan + ANGLE's Vulkan backend
      // to see WebGPU. Windows has no Vulkan ICD by default and declining the
      // adapter breaks local recording from Dan's laptop (#1135, 2026-12-10),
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

const FIXTURE_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../fixtures/routes');

/** Half-way along: the boat is on the straight with the bend ahead in the chase view. */
const FREEZE = { progress: 0.5, time: 12.5 } as const;

const HUD_SELECTORS = [
  '.row-hud-strip',
  '.row-hud-actions',
  '.ghost-picker',
  '.route-info-overlay',
  '.race-callout',
] as const;

const SETTLE_MS = 8_000;
const CAPTURE_TIMEOUT_MS = 30_000;
const TIER = 'medium';

const FORMATS = [
  { format: 'gpx', mimeType: 'application/gpx+xml' },
  { format: 'kml', mimeType: 'application/vnd.google-earth.kml+xml' },
  { format: 'geojson', mimeType: 'application/geo+json' },
] as const;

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

for (const { format, mimeType } of FORMATS) {
  test(`imported ${format.toUpperCase()} course renders on the Row screen (#822 AC14)`, async ({ page }) => {
    test.slow();

    await page.setViewportSize({ width: 1280, height: 720 });
    await installRideHarness(page);
    await pinTier(page, TIER);
    await seedFreeze(page);

    const fileName = `visual-sample.${format}`;
    await startImportedFileRide(page, {
      name: `Visual sample ${format}`,
      fileName,
      mimeType,
      buffer: fs.readFileSync(path.join(FIXTURE_DIR, fileName)),
    });
    const outcome = await waitForRideOutcome(page, 45_000);

    if (outcome !== 'ready') {
      await assertWellFormedDecline(page);
      const health = await readHealth(page);
      test.skip(
        true,
        `file-import baseline skipped — engine declined (fallback=${health?.fallbackReason ?? 'unknown'})`,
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

    await expect(canvas).toHaveScreenshot(`file-import-${format}-${TIER}.png`, {
      maxDiffPixelRatio: 0.02,
      threshold: 0.3,
      animations: 'disabled',
      mask: HUD_SELECTORS.map((selector) => page.locator(selector)),
      timeout: CAPTURE_TIMEOUT_MS,
    });
  });
}
