import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1640 — the workout hub (the structured-workout block panel) is a slim
 * one-line band sitting straight on the Pause / End bar, not a 120–170 px
 * card floating over the water.
 *
 *   AC1  its bottom edge is 0–4 px above the top of the Pause / End controls
 *        on a laptop (on a phone the strokes sheet sits between them, #1631
 *        D4, so there it sits straight on the sheet), and it overlaps none of
 *        the HUD around it;
 *   AC2  it is at most 64 px tall on a laptop and 48 px on a phone;
 *   AC4  it has no Power tile (power is in the strokes overlay, D4).
 *
 * DOM-only, like `signed-out-workout-image.spec.ts`: the panel reads off the
 * loaded workout, not the scene, so it runs without a GPU.
 */

interface Box {
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

const box = async (page: Page, selector: string): Promise<Box | null> =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return { top: r.top, bottom: r.bottom, height: r.height };
  }, selector);

const startDemoWorkout = async (page: Page, width: number, height: number): Promise<void> => {
  await page.setViewportSize({ width, height });
  await page.goto('./');
  await page.locator('.btn-try-demo').click();
  await expect(page.locator('.workout-block-panel')).toBeVisible({ timeout: 20_000 });
  // Let the HUD insets observer settle the stack height.
  await expect
    .poll(async () => (await box(page, '.workout-block-panel'))?.bottom ?? 0, { timeout: 5_000 })
    .toBeGreaterThan(0);
  await page.waitForTimeout(500);
};

const LAPTOPS = [
  { width: 1920, height: 1080 },
  { width: 1280, height: 720 },
] as const;

test.describe('workout hub layout (#1640)', () => {
  for (const { width, height } of LAPTOPS) {
    test(`AC1/AC2: ${width}x${height} — slim, straight on the Pause / End bar`, async ({ page }) => {
      await startDemoWorkout(page, width, height);
      const hub = await box(page, '.workout-block-panel');
      const controls = await box(page, '.row-hud-strip .activity-controls');
      expect(hub).not.toBeNull();
      expect(controls).not.toBeNull();
      expect(hub!.height).toBeLessThanOrEqual(64);
      const gap = controls!.top - hub!.bottom;
      expect(gap).toBeGreaterThanOrEqual(-0.5);
      expect(gap).toBeLessThanOrEqual(4.5);
    });
  }

  test('AC1/AC2: 390x844 — slim, straight on the strokes sheet', async ({ page }) => {
    await startDemoWorkout(page, 390, 844);
    const hub = await box(page, '.workout-block-panel');
    const sheet = await box(page, '.row-hud-stroke-panel');
    expect(hub).not.toBeNull();
    expect(hub!.height).toBeLessThanOrEqual(48);
    const below = sheet ?? (await box(page, '.row-hud-strip .activity-controls'));
    expect(below).not.toBeNull();
    const gap = below!.top - hub!.bottom;
    expect(gap).toBeGreaterThanOrEqual(-0.5);
    expect(gap).toBeLessThanOrEqual(4.5);
  });

  test('AC4: no Power tile', async ({ page }) => {
    await startDemoWorkout(page, 1920, 1080);
    await expect(page.locator('.workout-block-tile[data-metric="power"]')).toHaveCount(0);
  });
});
