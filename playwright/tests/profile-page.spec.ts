/**
 * #777 — the Profile screen. The rower appearance picker moved here from the
 * Row screen; the header leads to it (a Preferences link for a guest, a Profile
 * item in a signed-in athlete's menu), and a choice made here is what the next
 * row reads.
 */

import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');

/** The device's quality tier, decided before the app looks. */
async function pinTier(page: Page, tier: string) {
  await page.addInitScript((value) => {
    Object.assign(window, { __VIRTUALROW_PERFORMANCE_MODE: value });
  }, tier);
}

async function installMocks(page: Page) {
  await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
}

test.describe('profile page', () => {
  test('it offers the puppet crews on a modest device too, and the choice persists', async ({ page }) => {
    await installMocks(page);
    await pinTier(page, 'low');
    await page.goto('./profile');
    // A person rows unless the wooden puppet is picked.
    await expect(page.getByRole('radio', { name: 'Human', exact: true })).toHaveAttribute('aria-checked', 'true');
    const puppet = page.getByRole('radio', { name: 'Puppet', exact: true });
    const female = page.getByRole('radio', { name: 'Female', exact: true });
    await puppet.click();
    await female.click();
    const wood = page.getByRole('radiogroup', { name: 'Wood' }).getByRole('radio', { name: 'Walnut' });
    await wood.click();
    await page.reload();
    for (const choice of [puppet, female, wood]) await expect(choice).toHaveAttribute('aria-checked', 'true');
  });

  test('a guest reaches it from the header and the choice persists', async ({ page }) => {
    await installMocks(page);
    await page.goto('./');
    await page.waitForSelector('.app-header', { timeout: 10_000 });

    // The picker is no longer on the Row screen.
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator('[data-testid="rower-appearance"]')).toHaveCount(0);

    await page.locator('.auth-profile-link').click();
    await expect(page).toHaveURL(/\/profile\/?$/);
    await expect(page.locator('[data-testid="profile-page"]')).toBeVisible();
    await expect(page.locator('[data-testid="profile-section-linked-accounts"]')).toBeVisible();
    await expect(page.locator('[data-testid="profile-section-preferences"]')).toBeVisible();
    // #1523 FR6: no placeholder rows. #417: Strava is a real linked account
    // now; a guest is told to sign in first, not that it "will land here".
    await expect(page.locator('[data-testid="profile-section-linked-accounts"]')).not.toContainText('will land here');

    const picker = page.locator(
      '[data-testid="profile-section-rower-appearance"] [data-testid="rower-appearance"]',
    );
    await expect(picker).toHaveCount(1);

    const female = page.getByRole('radio', { name: 'Female', exact: true });
    await female.click();
    await expect(female).toHaveAttribute('aria-checked', 'true');
    const figure = await page.evaluate((): unknown => {
      const stored: { figure?: unknown } = JSON.parse(localStorage.getItem('virtualrow:appearance:v2') ?? '{}');
      return stored.figure;
    });
    expect(figure).toBe('female');

    // Back to the Row screen and in again: the choice survived.
    await page.locator('.profile-page__back').click();
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 15_000 });
    await page.goto('./profile');
    await expect(page.getByRole('radio', { name: 'Female', exact: true })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  test('a signed-in athlete reaches it from the account menu', async ({ page }) => {
    await installMocks(page);
    await page.addInitScript(() => {
      sessionStorage.setItem(
        'vr_auth_user',
        JSON.stringify({ id: 'i123', name: 'Alice', email: '' }),
      );
      sessionStorage.setItem('vr_auth_athlete_id', 'i123');
      sessionStorage.setItem('vr_auth_refresh_token', 'test-refresh');
    });
    await page.route('**/proxy/api/oauth/token**', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ access_token: 'test-access', expires_in: 3600, token_type: 'Bearer' }),
      });
    });

    await page.goto('./');
    const trigger = page.locator('.auth-user-trigger');
    await expect(trigger).toBeVisible({ timeout: 10_000 });
    await trigger.click();
    await page.locator('.auth-dropdown-item--profile').click();

    await expect(page).toHaveURL(/\/profile\/?$/);
    // #1707 AC8 — the sign-in stays in the header; Linked accounts lists only
    // the partners, which a signed-in athlete may now link.
    await expect(page.locator('.auth-user-trigger')).toContainText('Alice');
    await expect(page.locator('[data-testid="linked-account-intervals-icu"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="linked-account-strava"]')).toBeVisible();
    await expect(page.locator('[data-testid="linked-account-concept2"]')).toBeVisible();
  });
});
