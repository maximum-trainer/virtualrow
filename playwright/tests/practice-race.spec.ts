import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1516 (UX-08) — a guest's first race, alone: the Race page's "Practice
 * race" (no debug panel, no sign-in, no Worker) puts five bot crews in the
 * lobby with the rower as host, and the race runs to a results table marked
 * "Practice race".
 */
const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

test('#1516 (UX-08) a guest rows a practice regatta over 500 m against five bots', async ({ page }) => {
  test.setTimeout(300_000);
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
  await page.goto('./race');

  const form = page.getByTestId('race-practice');
  await expect(form).toBeVisible();
  await page.getByTestId('practice-kind-regatta').check();
  await page.getByTestId('practice-distance').filter({ hasText: /^500 m$/ }).click();
  await page.getByTestId('practice-level-even').check();
  await page.getByTestId('practice-start').click();

  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(6);
  await expect(page.getByTestId('race-entry-bot')).toHaveCount(5);
  await expect(page.getByTestId('race-start')).toBeEnabled({ timeout: 15_000 });
  await page.getByTestId('race-start').click();
  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  await expect(page.getByTestId('race-standings')).toBeVisible({ timeout: 15_000 });

  // The race runs to the end: my crew is done, the row ends like any row
  // (#1514 UX-06), and the full results say it was practice.
  await expect(page.getByTestId('race-after-finish')).toBeVisible({ timeout: 240_000 });
  await page.getByRole('button', { name: 'End row and see results' }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.getByTestId('session-summary-race')).toBeVisible({ timeout: 15_000 });
  await click(page, '[data-testid="session-summary-full-results"]');
  await expect(page.getByTestId('race-results')).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('race-results-practice')).toHaveText('Practice race');
});
