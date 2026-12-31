import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1608 AC2 — no single tap on the live HUD can reset a row, and Restart on
 * the pause card asks first. Laid out over the stage whether or not the
 * engine came up, so this runs without a GPU.
 */

// The cloud's "WebGPU is required" overlay sits over the stage and takes
// pointer events; a DOM click reaches the HUD button under it the same way.
const press = (page: Page, testId: string) => page.getByTestId(testId).dispatchEvent('click');

test.describe('#1608 pause card on a demo row', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('AC2: the live bar has no Reset; Restart on the card asks first', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());

    const pause = page.getByRole('button', { name: '⏸ Pause' });
    await expect(pause).toBeVisible({ timeout: 30_000 });

    // Nothing on the live HUD resets the row in one tap.
    await expect(page.getByRole('button', { name: /reset|restart/i })).toHaveCount(0);
    await expect(page.getByTestId('pause-card')).toHaveCount(0);

    await pause.dispatchEvent('click');
    const card = page.getByRole('dialog');
    await expect(card).toBeVisible();
    await expect(page.getByTestId('pause-card-resume')).toBeFocused();

    // Restart asks first; Cancel keeps the row and the card.
    await press(page, 'pause-card-restart');
    await expect(page.getByTestId('pause-card-restart-confirm')).toBeVisible();
    await expect(page.getByTestId('pause-card-restart-yes')).toBeVisible();
    await page.getByTestId('pause-card-restart-confirm').getByRole('button', { name: 'Cancel' }).dispatchEvent('click');
    await expect(page.getByTestId('pause-card-restart-confirm')).toHaveCount(0);
    await expect(card).toBeVisible();

    // Escape resumes.
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('pause-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  });

  test('Restart row starts the row again rather than leaving it paused', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());

    const pause = page.getByRole('button', { name: '⏸ Pause' });
    await expect(pause).toBeVisible({ timeout: 30_000 });
    await pause.dispatchEvent('click');
    await expect(page.getByTestId('pause-card')).toBeVisible();

    await press(page, 'pause-card-restart');
    await press(page, 'pause-card-restart-yes');
    await expect(page.getByTestId('pause-card')).toHaveCount(0);
    await expect(page.getByRole('button', { name: '⏸ Pause' })).toBeVisible();
  });
});
