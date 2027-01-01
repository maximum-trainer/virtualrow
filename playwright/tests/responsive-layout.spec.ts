import { test, expect, type Page } from '../fixtures/crash-watch';
import {
  LAYOUT_SIZES,
  horizontalFit,
  intersects,
  mainNumberPx,
  panelsOverBoat,
  startMenuBoxes,
  strokePanelBox,
} from '../utils/responsive-layout';
import { auditHud } from '../utils/hud-layout';

/**
 * #1751 — the start menu and the row HUD on phones and widescreens.
 *
 * One test per acceptance size. DOM-only (no GPU): the HUD lays out the same
 * under the "WebGPU is required" overlay, and the boat's box comes from the
 * row page's chase-camera seam (`__HUD_BOAT_BOX`).
 */

async function openStartMenu(page: Page): Promise<void> {
  // The boat's box is a test seam (`__HUD_BOAT_BOX`).
  await page.addInitScript(() => {
    (window as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
  await page.goto('./');
  await expect(page.locator('.route-map-info-overlay h2')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.btn-start-workout')).toBeVisible();
}

async function startDemoRow(page: Page): Promise<void> {
  await expect(page.locator('.btn-try-demo')).toBeAttached({ timeout: 30_000 });
  // A DOM click: the "WebGPU is required" overlay may already be mounting.
  await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
  await expect(page.locator('.row-hud .stroke-headline-item').first()).toBeAttached({ timeout: 30_000 });
}

for (const size of LAYOUT_SIZES) {
  const label = `${size.width}x${size.height}`;
  test.describe(`responsive layout at ${label} (#1751)`, () => {
    test.use({ viewport: size, hasTouch: size.width < 900 || size.height < 560 });

    test(`AC1/AC2: start menu at ${label}: route name clear of Start, nothing cut off`, async ({ page }) => {
      await openStartMenu(page);
      await expect
        .poll(async () => {
          const { name, start } = await startMenuBoxes(page);
          return intersects(name, start) ? { name, start } : null;
        }, { timeout: 10_000, message: 'the route name and the Start block overlap (AC1)' })
        .toBeNull();
      expect(await horizontalFit(page)).toEqual({ overflowPx: 0, cutOff: [] });
    });

    test(`AC2/AC3/AC4: row HUD at ${label}: no sideways scroll, boat clear, numbers sized`, async ({ page }) => {
      await openStartMenu(page);
      await startDemoRow(page);
      await expect
        .poll(() => panelsOverBoat(page), { timeout: 20_000, message: 'a HUD panel covers the boat (AC3)' })
        .toEqual([]);
      expect((await horizontalFit(page)).overflowPx).toBeLessThanOrEqual(0);
      // Every number fits its tile and no two panels overlap, in the new places too.
      const audit = await auditHud(page);
      expect({ truncated: audit.truncatedValues, overlaps: audit.overlaps }).toEqual({ truncated: [], overlaps: [] });

      if (size.width >= 2560) {
        // AC4 — larger than the same HUD at 1280x800.
        const wide = await mainNumberPx(page);
        await page.setViewportSize({ width: 1280, height: 800 });
        await expect.poll(() => mainNumberPx(page), { timeout: 10_000 }).toBeLessThan(wide);
      }

      if (size.width === 1280 && size.height === 800) {
        // AC5 — 1280x800 keeps its layout: the numbers hang from the top-left.
        const panel = await strokePanelBox(page);
        expect(panel).not.toBeNull();
        expect(panel!.left).toBeLessThan(40);
        expect(panel!.top).toBeLessThan(120);
      }
    });
  });
}
