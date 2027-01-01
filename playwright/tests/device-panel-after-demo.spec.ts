import { test, expect } from '../fixtures/crash-watch';

/**
 * #1522 (UX-14) — after a demo row the device status tells the truth.
 * #1627 — the device panel became a status chip and a devices pop-up.
 *
 * Scenario: After a demo
 *   Given I have ended a demo row and no real machine is connected
 *   Then the device chip reads "Not connected"
 *   And Start opens the devices pop-up asking for the PM5
 */
test('after a demo row the chip reads "Not connected" and Start asks for the PM5', async ({ page }) => {
  await page.goto('./');
  // #1522 FR3 / #1627 FR3: both devices are shown before the first press.
  const chip = page.getByTestId('device-status-chip');
  await expect(chip).toContainText('Rowing machine: Not connected');
  await expect(chip).toContainText('HR: Not connected');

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

  await expect(chip).toContainText('Rowing machine: Not connected', { timeout: 10_000 });
  // #1627 FR6 — the demo skipped the pop-up; a real start now asks for the machine.
  await page.locator('.btn-start-workout').click();
  await expect(page.getByTestId('rower-device-status')).toHaveText('Not connected');
  await expect(page.getByRole('button', { name: 'Connect rowing machine', exact: true })).toBeVisible();
  await expect(page.getByTestId('devices-dialog-start')).toBeDisabled();
});
