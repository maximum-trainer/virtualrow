// #1524 (UX-16) — the demo notice sits bottom-left above the tiles, out of the
// top centre the place caption and boat labels use, and the minimap's credit
// is one short line. Engine-free: the overlays are DOM.
import { test, expect } from '../fixtures/crash-watch';

test('#1524 FR3/FR4: demo notice bottom-left above the tiles; one-line map credit', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await page.goto('./');
  await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());

  const stage = page.locator('.activity-route-stage');
  const badge = page.locator('.activity-demo-badge');
  await expect(badge).toBeVisible({ timeout: 30_000 });
  const s = (await stage.boundingBox())!;
  const b = (await badge.boundingBox())!;
  // Bottom half, left side.
  expect(b.y).toBeGreaterThan(s.y + s.height / 2);
  expect(b.x).toBeLessThan(s.x + s.width / 4);
  // Above the tile strip.
  const strip = (await page.locator('.row-hud-strip').boundingBox())!;
  expect(b.y + b.height).toBeLessThanOrEqual(strip.y);

  const credit = page.getByTestId('landscape-attribution');
  if ((await credit.count()) > 0) {
    await expect(credit).toHaveText(/^© (OSM|Copernicus)/);
    const lines = await credit.evaluate((el) => Math.round(el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight || '15')));
    expect(lines).toBeLessThanOrEqual(1);
  }
});
