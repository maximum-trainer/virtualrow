/**
 * #1674 — the Training tab end to end, against an in-memory intervals.icu
 * calendar behind the proxy (helpers/trainingPlansMock.ts).
 *
 * AC12: no plan → the picker; commit → outline + read-only weekly calendar
 * with the intervals.icu link; cancel → future sessions deleted, picker back.
 * Desktop and phone width (the tab is reached from the nav menu there).
 */
import { test, expect, type Page } from '../fixtures/crash-watch';
import { signInWithFakeCalendar } from '../helpers/trainingPlansMock';

async function openTrainingFromNav(page: Page, mobile: boolean): Promise<void> {
  await page.goto('./');
  await page.waitForSelector('.app-header', { timeout: 15_000 });
  if (mobile) await page.locator('.nav-toggle').click();
  await page.locator('.nav-tab', { hasText: 'Training' }).click();
  await expect(page).toHaveURL(/\/training\/?$/);
}

for (const [label, viewport, mobile] of [
  ['desktop', { width: 1280, height: 720 }, false],
  ['phone', { width: 390, height: 844 }, true],
] as const) {
  test.describe(`Training tab (${label})`, () => {
    test.use({ viewport });

    test('pick a plan, commit it to intervals.icu, follow it, cancel it (AC12)', async ({ page }) => {
      const cal = await signInWithFakeCalendar(page);
      await openTrainingFromNav(page, mobile);

      // No plan yet: the picker, filtered by distance and level.
      await expect(page.getByTestId('training-picker')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId('training-outline')).toHaveCount(0);
      await page.getByTestId('plan-distance-2k').click();
      await page.getByTestId('plan-level-beginner').click();
      await page.getByTestId('plan-card-2k-beginner').click();
      await expect(page.getByTestId('plan-preview')).toBeVisible();
      expect(await page.getByTestId('plan-session').count()).toBeGreaterThan(0);

      // Commit with stroke-rate targets (the default).
      await page.getByTestId('plan-commit').click();
      await expect(page.getByTestId('training-outline')).toBeVisible({ timeout: 15_000 });
      expect(cal.events.size).toBeGreaterThan(0);
      for (const e of cal.events.values()) {
        expect(String(e['external_id'])).toMatch(/^vrplan\.2k-beginner\./);
        expect(e['tags']).toContain('virtualrow-plan');
        expect(String(e['description'])).toMatch(/rpm/);
      }

      // The read-only calendar under the outline, linking to intervals.icu.
      const calendar = page.getByTestId('training-calendar');
      await expect(calendar).toBeVisible();
      await expect(page.getByTestId('training-calendar-link')).toHaveAttribute('href', /^https:\/\/intervals\.icu\//);
      expect(await calendar.getByTestId('training-session').count()).toBeGreaterThan(0);
      await expect(calendar.locator('input, select, textarea')).toHaveCount(0);

      // Cancel: confirm, sessions after today go (D5), the picker returns.
      const today = await page.evaluate(() => {
        const d = new Date();
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      });
      const future = [...cal.events.values()].filter((e) => String(e['start_date_local']).slice(0, 10) > today);
      const kept = cal.events.size - future.length;
      await page.getByTestId('training-cancel').click();
      await page.getByTestId('training-cancel-confirm').click();
      await expect(page.getByTestId('training-picker')).toBeVisible({ timeout: 15_000 });
      expect(cal.deleteCalls.length).toBe(1);
      expect(cal.deleteCalls[0]!.map((d) => d.external_id).sort()).toEqual(future.map((e) => String(e['external_id'])).sort());
      expect(cal.events.size).toBe(kept);
    });
  });
}

test('the Progress tab no longer shows a training calendar (AC13)', async ({ page }) => {
  await signInWithFakeCalendar(page);
  await page.goto('./progress');
  await page.waitForSelector('.app-header', { timeout: 15_000 });
  await expect(page.getByTestId('training-calendar')).toHaveCount(0);
  await expect(page.getByTestId('progress-calendar')).toHaveCount(0);
});
