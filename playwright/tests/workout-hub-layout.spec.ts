import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1640 / #1739 — the workout hub (the structured-workout block panel) is a
 * slim one-line band on the stage's bottom edge, and the controls stand on it.
 *
 *   #1739 AC1  its bottom edge is within 1 px of the stage's bottom edge;
 *   #1739 AC2  Pause and End Workout are in the viewport and wholly above the
 *              hub's top edge, straight on it (0–4 px gap);
 *   01-01      except on a small phone whose strokes data is a bottom sheet
 *              (upright under 600 px): the hub keeps its #1640 place,
 *              straight on top of that sheet;
 *   #1751 FR3  a phone on its side has the strokes data down the left edge,
 *              so its hub is on the foot like a laptop's;
 *   #1739 AC3  the "Live" row and the Debug button are wholly above the hub
 *              and cover neither it nor End Workout;
 *   #1640 AC2  it is at most 64 px tall on a laptop and 48 px on a phone;
 *   #1640 AC4  it has no Power tile (power is in the strokes overlay, D4).
 *
 * DOM-only, like `signed-out-workout-image.spec.ts`: the panel reads off the
 * loaded workout, not the scene, so it runs without a GPU.
 */

interface Box {
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly height: number;
}

const overlaps = (a: Box, b: Box): boolean =>
  a.left < b.right - 0.5 && b.left < a.right - 0.5 && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5;

const box = async (page: Page, selector: string): Promise<Box | null> =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0) return null;
    return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, height: r.height };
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
  { width: 768, height: 1024 },
  // #1751 FR3 — the strokes data is a card on the left edge here, not a sheet.
  { width: 844, height: 390 },
] as const;

const PHONES = [{ width: 390, height: 844 }] as const;

/** #1739 AC1–AC3, for any viewport; returns the hub and the Pause / End controls. */
const expectHubAtFootControlsAbove = async (page: Page): Promise<{ hub: Box; controls: Box }> => {
  const hub = await box(page, '.workout-block-panel');
  const stage = await box(page, '.activity-route-stage');
  const controls = await box(page, '.row-hud-strip .activity-controls');
  const end = await box(page, '.btn-end-workout');
  expect(hub).not.toBeNull();
  expect(stage).not.toBeNull();
  expect(controls).not.toBeNull();
  expect(end).not.toBeNull();
  // AC1 — flush with the stage's foot.
  expect(Math.abs(stage!.bottom - hub!.bottom)).toBeLessThanOrEqual(1);
  // AC2 — the controls are on screen and wholly above the hub.
  const viewport = page.viewportSize()!;
  expect(end!.top).toBeGreaterThanOrEqual(0);
  expect(end!.bottom).toBeLessThanOrEqual(viewport.height);
  expect(controls!.bottom).toBeLessThanOrEqual(hub!.top + 0.5);
  // AC3 — the "Live" row (when it shows) and the Debug button clear the hub and End.
  for (const sel of ['.row-hud-presence-row', '.btn-debug-toggle']) {
    const other = await box(page, sel);
    if (!other) continue;
    expect(other.bottom, `${sel} above the hub`).toBeLessThanOrEqual(hub!.top + 0.5);
    expect(overlaps(other, end!), `${sel} clear of End Workout`).toBe(false);
  }
  return { hub: hub!, controls: controls! };
};

test.describe('workout hub layout (#1640, #1739)', () => {
  for (const { width, height } of LAPTOPS) {
    test(`${width}x${height} — slim, on the stage's foot, Pause / End straight on it`, async ({ page }) => {
      await startDemoWorkout(page, width, height);
      const { hub, controls } = await expectHubAtFootControlsAbove(page);
      expect(hub.height).toBeLessThanOrEqual(height < 560 ? 48 : 64);
      const gap = hub.top - controls.bottom;
      expect(gap).toBeGreaterThanOrEqual(-0.5);
      expect(gap).toBeLessThanOrEqual(4.5);
    });
  }

  for (const { width, height } of PHONES) {
    test(`${width}x${height} — strokes sheet at the bottom: hub keeps its place on top of it`, async ({ page }) => {
      await startDemoWorkout(page, width, height);
      const hub = await box(page, '.workout-block-panel');
      const sheet = await box(page, '.row-hud-stroke-panel');
      const end = await box(page, '.btn-end-workout');
      expect(hub).not.toBeNull();
      expect(sheet).not.toBeNull();
      expect(end).not.toBeNull();
      expect(hub!.height).toBeLessThanOrEqual(48);
      const gap = sheet!.top - hub!.bottom;
      expect(gap).toBeGreaterThanOrEqual(-0.5);
      expect(gap).toBeLessThanOrEqual(4.5);
      expect(end!.bottom).toBeLessThanOrEqual(height);
      // The Debug button clears the hub and End Workout here too.
      const debug = await box(page, '.btn-debug-toggle');
      if (debug) {
        expect(debug.bottom).toBeLessThanOrEqual(hub!.top + 0.5);
        expect(overlaps(debug, end!)).toBe(false);
      }
    });
  }

  test('AC4: no Power tile', async ({ page }) => {
    await startDemoWorkout(page, 1920, 1080);
    await expect(page.locator('.workout-block-tile[data-metric="power"]')).toHaveCount(0);
  });
});
