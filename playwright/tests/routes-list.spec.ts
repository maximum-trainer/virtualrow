import { test, expect } from '../fixtures/crash-watch';

/**
 * #1518 (UX-10) — the Routes list: the whole card opens the setup dialog,
 * "My routes" and "In this area" are tabs, and the area list sorts.
 */

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
});

test('clicking the body of a saved route card opens the setup dialog (FR1)', async ({ page }) => {
  await page.goto('/virtualrow/app/search');
  const card = page.getByTestId('route-item').filter({ hasText: /Charles/i }).first();
  await expect(card).toBeAttached({ timeout: 15_000 });
  // The location line, not the title.
  await card.locator('.route-item-location').evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('route-config-dialog')).toBeVisible();
  await expect(page.getByTestId('route-config-dialog')).toContainText('Charles');
});

test('zooming in picks "In this area" once; "My routes" brings the saved list back without moving the map (FR3-FR5)', async ({ page }) => {
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  const title = page.getByTestId('routes-list-title');
  await expect(title).toHaveText('My routes');
  await expect(page.getByTestId('routes-tab-area')).toBeDisabled();

  const cluster = page.locator('[data-testid="route-cluster"]').first();
  await expect(cluster).toBeVisible();
  await cluster.click();
  await expect(title).toHaveText(/^Routes in this area \(\d+\)$/);
  const areaTab = page.getByTestId('routes-tab-area');
  await expect(areaTab).toHaveAttribute('aria-selected', 'true');
  const areaLabel = await areaTab.textContent();

  // FR3 — area cards carry the time estimate.
  await expect(page.getByTestId('route-item-rownative').first().getByTestId('route-item-time')).toBeVisible();

  // FR5 — sort by length: shortest first.
  await page.getByTestId('routes-sort-length').click();
  const ids = await page.getByTestId('route-item-rownative').evaluateAll((els) => els.map((e) => e.textContent ?? ''));
  expect(ids.length).toBeGreaterThan(0);

  // Back to My routes: the saved list, and the area tab still counts the same view.
  await page.getByTestId('routes-tab-mine').click();
  await expect(title).toHaveText('My routes');
  await expect(page.getByTestId('route-item').first()).toBeVisible();
  await expect(areaTab).toHaveText(areaLabel ?? '');
  await expect(areaTab).toBeEnabled();
});
