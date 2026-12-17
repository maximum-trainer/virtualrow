// #1476 FR2/FR6 — choosing reverse in the route dialog reverses the map: the
// Row home preview is drawn from the reverse start (Start and Finish swap).
// Engine-free: the preview is the 2D route map, so this runs on any runner.
import { test, expect } from '../fixtures/crash-watch';

test('#1476 reverse start shows the reversed route on the Row home map', async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
  await page.goto('./search');
  const demoTitle = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await expect(demoTitle).toBeVisible({ timeout: 15_000 });
  await demoTitle.click();

  const dialog = page.getByTestId('route-config-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByTestId('route-config-direction-reverse').check();
  await dialog.getByTestId('route-config-dialog-start').click();
  await page.waitForURL(/\/app\/?$/, { timeout: 15_000 });

  const map = page.locator('.map-container .route-map');
  await expect(map).toHaveAttribute('data-direction', 'reverse', { timeout: 15_000 });
  await expect(map).toHaveAttribute('data-labels', /Start/);
});
