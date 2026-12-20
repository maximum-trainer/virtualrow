// #1603 FR1/FR2 — under Auto the gear panel says which tier Auto picked, and
// "Check this device again" forgets it so the next row measures again.
// Engine-free: runs on any runner.
import { test, expect } from '../fixtures/crash-watch';

test('#1603 AC2: the re-check button clears the cached probe', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => {
    localStorage.setItem('virtualrow:auto-tier:v1', JSON.stringify({ tier: 'high', source: 'probe', storedAt: Date.now() }));
    localStorage.setItem('virtualrow:device-performance:v1', JSON.stringify({ tier: 'medium', fingerprint: 'x', storedAt: Date.now() }));
  });
  await page.locator('.settings-gear-btn').click();
  const graphics = page.getByRole('dialog', { name: 'Settings' }).getByTestId('settings-graphics');
  await expect(graphics.getByRole('radio', { name: 'Auto' })).toHaveAttribute('aria-checked', 'true');
  await expect(graphics.getByTestId('graphics-auto-status')).toHaveText('Auto (now: High)');
  await graphics.getByRole('button', { name: 'Check this device again' }).click();
  await expect(graphics.getByTestId('graphics-auto-status')).toHaveText('Auto (checks this device on your next row)');
  expect(
    await page.evaluate(() => [localStorage.getItem('virtualrow:auto-tier:v1'), localStorage.getItem('virtualrow:device-performance:v1')]),
  ).toEqual([null, null]);
});
