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
 * #731 AC-R1 — the canvas backing store is its CSS size times the device
 * pixel ratio, capped per tier: 1 / 1.25 / 1.5 / 2 / 2 from basic up (FR7),
 * with FXAA, 4x MSAA or both (FR3, FR6). `__VIRTUALROW_DPR_CAP` replaces the
 * tier's cap (FR8).
 *
 * At deviceScaleFactor 2 on a 960x540 viewport no tier reaches its pixel
 * ceiling, so the scale is the cap itself.
 *
 * GPU runner only; without a hardware adapter the engine declines and the
 * spec asserts the fallback instead.
 */

type Surface = {
  cssWidth: number;
  cssHeight: number;
  devicePixelRatio: number;
  scale: number;
  width: number;
  height: number;
  antialias: string;
};
type W = Window & { __ROWER3D_SURFACE?: Surface; __VIRTUALROW_DPR_CAP?: number };

const start = async (page: Page, tier: Parameters<typeof pinTier>[1], dprCap?: number): Promise<Surface | null> => {
  await installRideHarness(page);
  await pinTier(page, tier);
  if (dprCap !== undefined) {
    await page.addInitScript((cap) => {
      (window as W).__VIRTUALROW_DPR_CAP = cap;
    }, dprCap);
  }
  await startDemoRide(page);
  if ((await waitForRideOutcome(page, 45_000)) !== 'ready') {
    await assertWellFormedDecline(page);
    return null;
  }
  await forceRender(page);
  await forceRender(page);
  return (await page.evaluate(() => (window as W).__ROWER3D_SURFACE)) ?? null;
};

const expectScaled = (s: Surface, scale: number) => {
  expect(s.devicePixelRatio).toBe(2);
  expect(s.scale).toBeCloseTo(scale, 2);
  expect(Math.abs(s.width - s.cssWidth * scale)).toBeLessThanOrEqual(1);
  expect(Math.abs(s.height - s.cssHeight * scale)).toBeLessThanOrEqual(1);
};

test.describe('canvas size at deviceScaleFactor 2 (#731 AC-R1)', () => {
  test.use({ deviceScaleFactor: 2, viewport: { width: 960, height: 540 } });

  for (const [tier, scale, antialias] of [
    ['basic', 1, 'fxaa'],
    ['low', 1.25, 'fxaa'],
    ['medium', 1.5, 'msaa'],
    ['high', 2, 'msaa'],
    ['extra-high', 2, 'msaa+fxaa'],
  ] as const) {
    test(`${tier}: the backing store is ${scale}x the CSS size, with ${antialias}`, async ({ page }) => {
      test.slow();
      const s = await start(page, tier);
      if (!s) return;
      expectScaled(s, scale);
      expect(s.antialias).toBe(antialias);
    });
  }

  test('__VIRTUALROW_DPR_CAP replaces the tier cap (FR8)', async ({ page }) => {
    test.slow();
    const s = await start(page, 'high', 1);
    if (!s) return;
    expectScaled(s, 1);
  });
});
