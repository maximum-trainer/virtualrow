/**
 * #1674 AC2 / AC12 on the emulated mobile devices (#1045 config): the
 * Training tab is in the nav, filters the menu, commits a plan and shows the
 * outline + read-only calendar. Phones reach the tab through the nav menu.
 */
import { test, expect } from '../fixtures/crash-watch';
import { signInWithFakeCalendar } from '../helpers/trainingPlansMock';

test('Training tab: pick, commit, follow on a mobile device (AC2, AC12)', async ({ page }) => {
  const cal = await signInWithFakeCalendar(page);
  await page.goto('./');
  await page.waitForSelector('.app-header', { timeout: 30_000 });
  const toggle = page.locator('.nav-toggle');
  if (await toggle.isVisible()) await toggle.click();
  await page.locator('.nav-tab', { hasText: 'Training' }).click();
  await expect(page).toHaveURL(/\/training\/?$/);

  await expect(page.getByTestId('training-picker')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('plan-distance-marathon').click();
  await page.getByTestId('plan-level-beginner').click();
  await expect(page.getByTestId('plan-empty')).toBeVisible();
  await page.getByTestId('plan-distance-2k').click();
  await page.getByTestId('plan-card-2k-beginner').click();
  await page.getByTestId('plan-commit').click();

  await expect(page.getByTestId('training-outline')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId('training-cancel')).toBeVisible();
  await expect(page.getByTestId('training-calendar')).toBeVisible();
  await expect(page.getByTestId('training-calendar-link')).toHaveAttribute('target', '_blank');
  expect(cal.events.size).toBeGreaterThan(0);
  // The page itself never scrolls sideways; the calendar scrolls in its card.
  const [scrollWidth, innerWidth] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(scrollWidth).toBeLessThanOrEqual(innerWidth);
});
