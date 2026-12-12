import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  installRideHarness,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
  forceRender,
  assertWellFormedDecline,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #1186 RV2-10 — the field of view is set horizontally.
 *
 * Scenario: Wide stage
 *   Given the row stage at a 1280 x 720 window
 *   Then fovH is 75 (+/-2) degrees and fovV is between 32 and 58
 *
 * Scenario: Boat is readable
 *   Then the player's boat with oars spans 15-20% of the canvas height in the
 *   chase view
 *
 * Test case 5: a resize from the wide stage to 4:3 mid-row eases the field of
 * view over about half a second instead of cutting.
 *
 * The lean of a vertical post at the frame edge is a property of the camera
 * pitch and the angles above, held by the unit suite
 * (`cameraFov1186.test.ts`).
 *
 * GPU runner only; without a hardware adapter the engine declines and the
 * spec asserts the fallback instead.
 */

type Rect = { left: number; top: number; right: number; bottom: number };
type W = Window & {
  __ROWER3D_CAMERA?: { fov: number; fovV?: number; fovH?: number; view?: string };
  __ROWER3D_BOAT?: { screenBounds: Rect | null; distanceMeters: number };
  __ROWER3D_FORCE_RENDER?: () => void;
};

const camera = (page: Page) =>
  page.evaluate(() => {
    const c = (window as W).__ROWER3D_CAMERA;
    return c ? { fovV: c.fovV ?? c.fov, fovH: c.fovH ?? Number.NaN } : null;
  });

const canvasHeight = (page: Page) =>
  page.evaluate(() => {
    const el = document.querySelector('.rower3d-canvas-container canvas') as HTMLElement | null;
    return el ? el.getBoundingClientRect().height : 0;
  });

test('#1186: 75° across the wide stage, the boat at 15-20% of the height, and a resize that eases', async ({ page }) => {
  test.slow();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.addInitScript(() => localStorage.setItem('virtualrow:camera-view', 'chase'));
  await installRideHarness(page);
  await pinTier(page, 'medium');
  await startDemoRide(page);
  if ((await waitForRideOutcome(page, 60_000)) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }
  await expect
    .poll(
      async () => {
        await forceRender(page);
        return page.evaluate(() => (window as W).__ROWER3D_BOAT?.distanceMeters ?? 0);
      },
      { timeout: 60_000, intervals: [250] },
    )
    .toBeGreaterThanOrEqual(20);
  for (let i = 0; i < 40; i += 1) {
    await forceRender(page);
    await page.waitForTimeout(25);
  }

  const wide = await camera(page);
  expect(wide, 'the camera reports its angles').not.toBeNull();
  const { fovH, fovV } = wide as { fovH: number; fovV: number };
  console.log(`[fov] wide stage: fovH ${fovH.toFixed(1)}°, fovV ${fovV.toFixed(1)}°`);
  expect(fovH, 'Scenario: Wide stage — fovH').toBeGreaterThanOrEqual(73);
  expect(fovH, 'Scenario: Wide stage — fovH').toBeLessThanOrEqual(77);
  expect(fovV, 'Scenario: Wide stage — fovV').toBeGreaterThanOrEqual(32);
  expect(fovV, 'Scenario: Wide stage — fovV').toBeLessThanOrEqual(58);

  const box = await page.evaluate(() => (window as W).__ROWER3D_BOAT?.screenBounds ?? null);
  expect(box, 'the boat is on screen').not.toBeNull();
  const share = ((box as Rect).bottom - (box as Rect).top) / (await canvasHeight(page));
  console.log(`[fov] boat spans ${(share * 100).toFixed(1)}% of the canvas height`);
  expect(share, 'Scenario: Boat is readable').toBeGreaterThanOrEqual(0.15);
  expect(share, 'Scenario: Boat is readable').toBeLessThanOrEqual(0.2);

  // Case 5 — resize to 4:3 and sample the angle on every animation frame.
  await page.setViewportSize({ width: 960, height: 720 });
  const trace = await page.evaluate(
    () =>
      new Promise<{ t: number; fovV: number }[]>((resolve) => {
        const w = window as W;
        const out: { t: number; fovV: number }[] = [];
        const t0 = performance.now();
        const tick = (now: number) => {
          w.__ROWER3D_FORCE_RENDER?.();
          const c = w.__ROWER3D_CAMERA;
          if (c) out.push({ t: now - t0, fovV: c.fovV ?? c.fov });
          if (now - t0 < 1_500) requestAnimationFrame(tick);
          else resolve(out);
        };
        requestAnimationFrame(tick);
      }),
  );
  expect(trace.length, 'frames were drawn after the resize').toBeGreaterThan(20);
  const last = trace[trace.length - 1]?.fovV ?? 0;
  const first = trace[0]?.fovV ?? 0;
  console.log(`[fov] resize: fovV ${first.toFixed(1)}° -> ${last.toFixed(1)}° over ${trace.length} frames`);
  expect(last, 'the 4:3 stage settles on a wider vertical angle').toBeGreaterThan(fovV + 5);
  let worst = 0;
  for (let i = 1; i < trace.length; i += 1) {
    worst = Math.max(worst, Math.abs((trace[i]?.fovV ?? 0) - (trace[i - 1]?.fovV ?? 0)));
  }
  // A cut is the whole change in one frame; the 0.5 s ease moves a few degrees
  // a frame at most, even at a low frame rate.
  expect(worst, 'largest vertical-FOV step in one frame after the resize').toBeLessThan((last - fovV) / 2);
});
