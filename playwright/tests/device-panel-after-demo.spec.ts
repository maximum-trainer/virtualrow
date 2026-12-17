import { test, expect } from '../fixtures/crash-watch';

/**
 * #1522 (UX-14) — after a demo row the device panel tells the truth.
 *
 * Scenario: After a demo
 *   Given I have ended a demo row and no real machine is connected
 *   Then the device card reads "Not connected"
 *   And the start button reads "Connect PM5 First"
 */
test('after a demo row the panel reads "Not connected" and the start button asks for the PM5', async ({ page }) => {
  await page.goto('./');
  // FR3: both steps are listed before the first press.
  const checklist = page.getByTestId('start-checklist');
  await expect(checklist).toContainText('1 Rowing machine: not connected');
  await expect(checklist).toContainText('2 Heart rate (optional): not connected');

  const demo = page.locator('.btn-try-demo');
  await expect(demo).toBeVisible({ timeout: 15_000 });
  await demo.evaluate((el) => (el as HTMLElement).click());
  await page.waitForURL(/\/row\/?$/, { timeout: 15_000 });
  await page.waitForTimeout(2_000);
  await page.evaluate(() => (document.querySelector('.btn-end-workout') as HTMLButtonElement | null)?.click());
  const done = page.locator('.btn-session-done, .btn-guest-exit').first();
  await expect(done).toBeVisible({ timeout: 15_000 });
  await done.evaluate((el) => (el as HTMLElement).click());
  if (!/\/app\/?$/.test(page.url())) {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Row', exact: true }).click();
  }

  await expect(page.getByTestId('rower-device-status')).toHaveText('Not connected', { timeout: 10_000 });
  await expect(page.locator('.btn-start-workout')).toHaveText('⚠ Connect PM5 First');
  await expect(page.locator('.btn-start-workout')).toBeDisabled();
  await expect(checklist).toContainText('1 Rowing machine: not connected');
});
