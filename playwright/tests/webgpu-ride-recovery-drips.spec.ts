import * as fs from 'fs';
import * as path from 'path';
import sharp from 'sharp';
import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  GPU_RIDE_LAUNCH_OPTIONS,
  assertWellFormedDecline,
  forceRender,
  installRideHarness,
  pinGpuGovernor,
  pinTier,
  startDemoRide,
  waitForRideOutcome,
} from './helpers/engineRide';

test.use({ launchOptions: GPU_RIDE_LAUNCH_OPTIONS });

/**
 * #1165 (#1129 FR5) — recovery drips off each blade.
 *
 * The first cut passed its unit tests but could not be seen on a hardware GPU
 * (laptop check, 12-11). This drives the real `/row` demo and checks what the
 * player sees, not what a function returns:
 *
 * Scenario: drips show on the recovery at medium
 *   Given a demo row at tier medium, rowed at display rate
 *   When the frame is held mid-recovery with drips in the air
 *   Then drawing that same held frame without the drips changes a visible
 *     number of pixels by a visible amount, well above the frame's own noise
 *
 * Scenario: no drips at low
 *   Given a demo row at tier low
 *   Then no drip is ever in the air
 *
 * The held frame (`__ROWER3D_HOLD_FRAME`) pins the clock, the boat and the
 * stroke, so the only change between the two captures is the drips, which
 * `__ROWER3D_DRIPS.clear()` retires. Both captures are attached to the report
 * for a human eye. Screenshots, not canvas readback: on Windows `drawImage`
 * of a WebGPU canvas reads black (#808). The DOM HUD is hidden for the
 * captures, since it keeps updating while the 3D frame is held.
 *
 * In test mode the engine draws only when asked, so the page drives
 * `__ROWER3D_FORCE_RENDER` from requestAnimationFrame to row at display rate.
 * Needs a hardware GPU; elsewhere the engine declines and the spec asserts
 * the decline is well-formed.
 */

type DripWindow = Window & {
  __ROWER3D_FORCE_RENDER?: () => void;
  __ROWER3D_HOLD_FRAME?: (on: boolean) => void;
  __ROWER3D_DRIPS?: { airborne: () => number; clear: () => void };
  __ROWER3D_CREW?: { strokePhase: number; amplitude: number };
};

/** Beads in the air (both blades) before the frame is held. */
const MIN_AIRBORNE = 8;
/** A pixel counts as changed when a channel moves by this many levels. */
const CHANGED_LEVELS = 12;
/** Changed pixels the drips must account for at 1280×720. */
const MIN_CHANGED_PIXELS = 80;
/** The strongest drip pixel must differ from the water by this many levels. */
const MIN_PEAK_LEVELS = 40;

const ROW_WARMUP_MS = 8_000;

/** Row at display rate for `ms`, or until mid-recovery with a full trail when
 * `holdWhenReady` (then hold the frame). Reports the most drips seen in the air. */
const rowFor = (page: Page, ms: number, holdWhenReady: boolean) =>
  page.evaluate(
    ({ ms, holdWhenReady, minAirborne }) =>
      new Promise<{ held: boolean; airborne: number; maxAirborne: number; phase: number }>((resolve) => {
        const w = window as DripWindow;
        const start = performance.now();
        let maxAirborne = 0;
        const tick = () => {
          w.__ROWER3D_FORCE_RENDER?.();
          const airborne = w.__ROWER3D_DRIPS?.airborne() ?? 0;
          maxAirborne = Math.max(maxAirborne, airborne);
          const phase = w.__ROWER3D_CREW?.strokePhase ?? 0;
          const elapsed = performance.now() - start;
          // Mid-recovery on the raw clock (the drive takes well under 60%
          // of the stroke at demo rates), with a full trail under the blades.
          if (holdWhenReady && elapsed > 2_000 && phase > 0.65 && phase < 0.9 && airborne >= minAirborne) {
            w.__ROWER3D_HOLD_FRAME?.(true);
            resolve({ held: true, airborne, maxAirborne, phase });
            return;
          }
          if (elapsed > ms) {
            resolve({ held: false, airborne, maxAirborne, phase });
            return;
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    { ms, holdWhenReady, minAirborne: MIN_AIRBORNE },
  );

const rawPixels = async (png: Buffer) => {
  const { data, info } = await sharp(png).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
};

/** Pixels whose largest channel delta ≥ CHANGED_LEVELS, and the largest delta. */
const diff = async (a: Buffer, b: Buffer) => {
  const pa = await rawPixels(a);
  const pb = await rawPixels(b);
  expect(pb.width).toBe(pa.width);
  expect(pb.height).toBe(pa.height);
  let changed = 0;
  let peak = 0;
  for (let i = 0; i < pa.data.length; i += 3) {
    const d = Math.max(
      Math.abs(pa.data[i] - pb.data[i]),
      Math.abs(pa.data[i + 1] - pb.data[i + 1]),
      Math.abs(pa.data[i + 2] - pb.data[i + 2]),
    );
    if (d >= CHANGED_LEVELS) changed += 1;
    if (d > peak) peak = d;
  }
  return { changed, peak };
};

const bootRide = async (page: Page, tier: 'medium' | 'low') => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await installRideHarness(page);
  await pinTier(page, tier);
  // Keep the governor from stepping the tier or render scale mid-check.
  await pinGpuGovernor(page);
  await startDemoRide(page);
  return waitForRideOutcome(page, 45_000);
};

test('recovery drips are visible off the blades at medium', async ({ page }, testInfo) => {
  test.slow();
  if ((await bootRide(page, 'medium')) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }
  const canvas = page.locator('.rower3d-canvas-container canvas').first();
  await expect(canvas).toHaveAttribute('data-backend', 'webgpu');

  await rowFor(page, ROW_WARMUP_MS, false);
  const hold = await rowFor(page, 20_000, true);
  console.log(`[drips] held=${hold.held} airborne=${hold.airborne} max=${hold.maxAirborne} phase=${hold.phase.toFixed(3)}`);
  expect(hold.held, `never reached mid-recovery with ${MIN_AIRBORNE}+ drips in the air (max ${hold.maxAirborne})`).toBe(true);

  // The HUD over the canvas keeps ticking (heart rate, metres) while the 3D
  // frame is held, so hide every element but the canvas for the captures.
  await page.addStyleTag({
    content:
      'body * { visibility: hidden !important; } .rower3d-canvas-container canvas { visibility: visible !important; }',
  });
  // Two captures of the same held frame give the noise floor.
  await forceRender(page);
  await forceRender(page);
  const withDrips1 = await canvas.screenshot();
  await forceRender(page);
  const withDrips = await canvas.screenshot();
  await page.evaluate(() => (window as DripWindow).__ROWER3D_DRIPS?.clear());
  await forceRender(page);
  await forceRender(page);
  const without = await canvas.screenshot();
  await page.evaluate(() => (window as DripWindow).__ROWER3D_HOLD_FRAME?.(false));

  await testInfo.attach('with-drips.png', { body: withDrips, contentType: 'image/png' });
  await testInfo.attach('without-drips.png', { body: without, contentType: 'image/png' });
  const outDir = testInfo.outputPath();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'with-drips.png'), withDrips);
  fs.writeFileSync(path.join(outDir, 'without-drips.png'), without);

  const noise = await diff(withDrips1, withDrips);
  const drips = await diff(withDrips, without);
  console.log(
    `[drips] noise changed=${noise.changed} peak=${noise.peak}; drips changed=${drips.changed} peak=${drips.peak}`,
  );
  expect(noise.changed, 'a held frame should redraw identically').toBeLessThan(MIN_CHANGED_PIXELS / 4);
  expect(drips.changed).toBeGreaterThanOrEqual(MIN_CHANGED_PIXELS + noise.changed);
  expect(drips.peak).toBeGreaterThanOrEqual(MIN_PEAK_LEVELS);
});

test('no recovery drips at tier low', async ({ page }) => {
  test.slow();
  if ((await bootRide(page, 'low')) !== 'ready') {
    await assertWellFormedDecline(page);
    return;
  }
  const rowed = await rowFor(page, ROW_WARMUP_MS, false);
  // The demo really was rowing, so "no drips" is the tier gate, not a stopped boat.
  const amplitude = await page.evaluate(() => (window as DripWindow).__ROWER3D_CREW?.amplitude ?? 0);
  expect(amplitude).toBeGreaterThan(0);
  expect(rowed.maxAirborne).toBe(0);
});
