import { test, expect, type Page, type Locator } from '../fixtures/crash-watch';

/**
 * #1511 UX-03 — every modal opens above the header: its title and close
 * button are inside the window and not under the header, and its primary
 * button shows without scrolling the page.
 */

async function hitIsSelf(target: Locator): Promise<boolean> {
  return target.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return hit === el || el.contains(hit);
  });
}

async function clearOfHeader(page: Page, target: Locator): Promise<void> {
  const box = await target.boundingBox();
  expect(box, 'target has a box').not.toBeNull();
  const vp = page.viewportSize()!;
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height);
  // Nothing (the header included) is painted over it.
  expect(await hitIsSelf(target), 'target is the topmost element at its centre').toBe(true);
}

async function openRouteSetup(page: Page): Promise<Locator> {
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
  await page.goto('./search');
  const title = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await expect(title).toBeVisible({ timeout: 15_000 });
  // A DOM click: on a phone the list sits below the fold of the app's own
  // scroll container, and whether the list is reachable is not this spec's subject.
  await title.evaluate((el) => (el as HTMLElement).click());
  const dialog = page.getByTestId('route-config-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  return dialog;
}

for (const [width, height] of [
  [1024, 768],
  [1366, 650],
  [390, 844],
] as const) {
  test(`route setup is fully visible at ${width} x ${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    const dialog = await openRouteSetup(page);
    await clearOfHeader(page, dialog.locator('#route-config-dialog-title'));
    await clearOfHeader(page, page.getByTestId('route-config-dialog-close'));
    await clearOfHeader(page, page.getByTestId('route-config-dialog-start'));
  });
}

test('route setup closes on Escape and on the backdrop', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openRouteSetup(page);
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('route-config-dialog')).toHaveCount(0);
  const title = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await title.evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('route-config-dialog')).toBeVisible();
  await page.getByTestId('route-config-dialog-backdrop').click({ position: { x: 5, y: 760 } });
  await expect(page.getByTestId('route-config-dialog')).toHaveCount(0);
});

// The issue's "Session Complete" summary is the guest one; a guest on the
// Playwright flag can pick Charles from the list and run the demo row.
test('the session summary is fully visible at 1024 x 768', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openRouteSetup(page);
  await page.getByTestId('route-config-dialog-start').click();
  await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
  await expect(page.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
  await page.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());
  // Under the Playwright flag the row counts as recorded, so the full summary
  // shows; a real guest gets the guest one. Check whichever is up.
  const modal = page.locator('.session-summary-modal, .guest-summary-modal');
  await expect(modal).toBeVisible({ timeout: 20_000 });
  await clearOfHeader(page, modal.locator('h2').first());
  await clearOfHeader(page, modal.locator('.btn-session-done, .btn-guest-row-again').first());
});
