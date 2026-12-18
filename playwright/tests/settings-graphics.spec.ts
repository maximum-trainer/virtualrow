// #1523 (UX-15) — the gear panel holds the graphics choice (no debug panel
// needed, so it is there on the live site), Preferences and the gear panel
// point at each other, and a route's setup says when "Row with others" is off.
// Engine-free: runs on any runner.
import { test, expect } from '../fixtures/crash-watch';

test('#1523 FR1/FR2: the gear panel sets graphics to Low', async ({ page }) => {
  await page.goto('./');
  await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
  await page.locator('.settings-gear-btn').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog.locator('h3')).toHaveText(['Row with others', 'Row screen', 'Graphics', 'Diagnostics']);
  const low = dialog.getByTestId('settings-graphics').getByRole('radio', { name: 'Low' });
  await low.click();
  await expect(low).toHaveAttribute('aria-checked', 'true');
  expect(await page.evaluate(() => localStorage.getItem('virtualrow:graphics-quality'))).toBe('low');
});

test('#1523 FR7: Preferences opens the gear panel, and the gear panel leads to Preferences', async ({ page }) => {
  await page.goto('./profile');
  await page.getByTestId('profile-row-screen-settings').click();
  const dialog = page.getByRole('dialog', { name: 'Settings' });
  await expect(dialog).toBeVisible();
  await page.getByRole('button', { name: 'Close settings' }).click();
  await page.goto('./');
  await page.locator('.settings-gear-btn').click();
  await page.getByTestId('settings-preferences-link').click();
  await page.waitForURL(/\/profile\/?$/, { timeout: 15_000 });
  await expect(page.getByRole('dialog', { name: 'Settings' })).toHaveCount(0);
});

test('#1523 FR3/FR4: a guest is told "Row with others" is off in the route setup', async ({ page }) => {
  await page.goto('./search');
  const demoTitle = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await expect(demoTitle).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId('route-presence-count')).toHaveCount(0);
  await demoTitle.click();
  const off = page.getByTestId('route-config-presence-off');
  await expect(off).toContainText('Row with others is off.');
  await expect(off.getByTestId('route-config-presence-turn-on')).toHaveText('Sign in to row with others');
});

test('#1548 FR1: Low and High survive a reload', async ({ page }) => {
  for (const name of ['Low', 'High']) {
    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.locator('.settings-gear-btn').click();
    let dialog = page.getByRole('dialog', { name: 'Settings' });
    await dialog.getByTestId('settings-graphics').getByRole('radio', { name, exact: true }).click();
    await page.reload();
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.locator('.settings-gear-btn').click();
    dialog = page.getByRole('dialog', { name: 'Settings' });
    await expect(dialog.getByTestId('settings-graphics').getByRole('radio', { name, exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  }
});
