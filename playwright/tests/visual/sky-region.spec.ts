import { test, expect, type Page } from '../../fixtures/crash-watch';
import { assertCanvasNotBlank } from '../helpers/assertCanvasNotBlank';
import {
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  readHealth,
  assertWellFormedDecline,
} from '../helpers/engineRide';

/**
 * #1133 RV-14 FR4 — the top-left 20% x 20% of the sky must have no
 * luminance discontinuity above a threshold. Guards against the cloud /
 * bloom seam artefact review V-02 called out (parallelogram shapes in
 * every frozen baseline).
 *
 * Runs on the `linux-nvidia-gpu-runner` with the same launch recipe
 * `scene.spec.ts` uses; declines cleanly on a VM without the NVIDIA Vulkan
 * ICD.
 */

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

const FREEZE = { progress: 0.31, time: 12.5 } as const;

async function seedFreeze(page: Page): Promise<void> {
  await page.addInitScript((freeze) => {
    (window as unknown as { __ROWER3D_FREEZE?: typeof freeze }).__ROWER3D_FREEZE = freeze;
  }, { progress: FREEZE.progress, time: FREEZE.time });
}

const PRESETS = ['dawn', 'midday', 'golden', 'overcast', 'dusk'] as const;
const TIERS = ['medium', 'extra-high'] as const;
const WIDTH = 1280;
const HEIGHT = 720;

/** Largest allowed step between neighbouring luminance cells in the region. */
const MAX_LUM_STEP = 0.20;

for (const tier of TIERS) {
  for (const preset of PRESETS) {
    test(`sky top-left has no luminance discontinuity (${preset}, ${tier})`, async ({ page }) => {
      test.slow();

      await page.setViewportSize({ width: WIDTH, height: HEIGHT });
      await page.addInitScript((p) => {
        (window as unknown as { __ROWER3D_CONDITIONS?: string }).__ROWER3D_CONDITIONS = p;
      }, preset);
      await installRideHarness(page);
      await pinTier(page, tier);
      await seedFreeze(page);

      await startDemoRide(page);
      const outcome = await waitForRideOutcome(page, 45_000);

      if (outcome !== 'ready') {
        await assertWellFormedDecline(page);
        const health = await readHealth(page);
        test.skip(true, `sky-region skipped — engine declined (fallback=${health?.fallbackReason ?? 'unknown'})`);
        return;
      }

      const canvas = page.locator('.rower3d-canvas-container canvas').first();
      await expect(canvas).toBeVisible({ timeout: 20_000 });
      await expect(canvas).toHaveAttribute('data-backend', 'webgpu');

      const start = Date.now();
      while (Date.now() - start < 6_000) {
        await forceRender(page);
        await page.waitForTimeout(250);
      }
      await assertCanvasNotBlank(page, canvas);
      await forceRender(page);

      // Sample a 16x16 grid in the top-left 20% x 20% of the canvas and
      // compare neighbouring luminance; a sharp step reveals a seam or a
      // clipped sprite edge.
      const steps = await page.evaluate(async ({ maxStep }) => {
        const c = document.querySelector('.rower3d-canvas-container canvas') as HTMLCanvasElement | null;
        if (!c) return { ok: false, worst: Number.POSITIVE_INFINITY, reason: 'no canvas' };
        const w = Math.floor(c.width * 0.2);
        const h = Math.floor(c.height * 0.2);
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const ctx = off.getContext('2d');
        if (!ctx) return { ok: false, worst: Number.POSITIVE_INFINITY, reason: 'no 2d ctx' };
        ctx.drawImage(c, 0, 0, w, h, 0, 0, w, h);
        const data = ctx.getImageData(0, 0, w, h).data;
        const N = 16;
        const grid: number[] = new Array(N * N).fill(0);
        for (let gy = 0; gy < N; gy++) {
          for (let gx = 0; gx < N; gx++) {
            const x0 = Math.floor((gx * w) / N);
            const x1 = Math.floor(((gx + 1) * w) / N);
            const y0 = Math.floor((gy * h) / N);
            const y1 = Math.floor(((gy + 1) * h) / N);
            let s = 0, n = 0;
            for (let y = y0; y < y1; y++) {
              for (let x = x0; x < x1; x++) {
                const i = (y * w + x) * 4;
                const r = data[i] / 255, g = data[i + 1] / 255, b = data[i + 2] / 255;
                s += 0.2126 * r + 0.7152 * g + 0.0722 * b;
                n++;
              }
            }
            grid[gy * N + gx] = n > 0 ? s / n : 0;
          }
        }
        let worst = 0;
        for (let gy = 0; gy < N; gy++) {
          for (let gx = 0; gx < N; gx++) {
            const here = grid[gy * N + gx];
            if (gx + 1 < N) worst = Math.max(worst, Math.abs(here - grid[gy * N + gx + 1]));
            if (gy + 1 < N) worst = Math.max(worst, Math.abs(here - grid[(gy + 1) * N + gx]));
          }
        }
        return { ok: worst <= maxStep, worst, reason: '' };
      }, { maxStep: MAX_LUM_STEP });

      expect(steps.ok, `top-left luminance discontinuity ${steps.worst.toFixed(3)} > ${MAX_LUM_STEP} (${steps.reason})`).toBe(true);
    });
  }
}
