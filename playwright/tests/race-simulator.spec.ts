import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1414 (RR-17) FR5 — a six-boat 500 m regatta played on the local race
 * simulator from the 🐛 panel, with no API URL and no sign-in: the lobby
 * lists six crews, the host's start is called, the rower rows the demo
 * through the same race path, and the standings move as the bots row.
 *
 * The later RR issues extend this spec as they land: boats inside the water
 * (RR-07), six hull colours (RR-12), the finish banner (RR-13) and the
 * results table (RR-06).
 */

const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

test('a simulated six-crew regatta starts, and its standings move', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });

  await click(page, '.btn-debug-toggle');
  await expect(page.locator('.debug-info-panel')).toBeVisible();
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('race-sim-crews').fill('6');
  await page.getByTestId('race-sim-distance').fill('500');
  await page.getByTestId('race-sim-start').click();

  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await click(page, '.debug-close-btn');
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(6);
  await expect(page.getByTestId('race-start')).toBeEnabled();
  await page.getByTestId('race-start').click();

  // "Go" is set: everyone is sent to the water, where the rower rows the demo.
  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });

  const standings = page.getByTestId('race-standing');
  await expect(standings).toHaveCount(6, { timeout: 15_000 });
  await expect(page.getByTestId('race-call')).toContainText(/Go|Attention|start/, { timeout: 10_000 });

  // The leader's metres grow as the bots row at about 4.5 m/s.
  const leaderMetres = async () => Number((await standings.first().locator('.race-standings-gap').textContent())?.match(/(\d+) m/)?.[1] ?? 0);
  await expect.poll(leaderMetres, { timeout: 20_000, intervals: [500, 1000] }).toBeGreaterThan(10);
  const first = await leaderMetres();
  await expect.poll(leaderMetres, { timeout: 10_000, intervals: [500, 1000] }).toBeGreaterThan(first + 5);
});

test('#1403 (RR-06) a race called off shows its results, and "Row it again" opens a new race', async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });

  await click(page, '.btn-debug-toggle');
  await expect(page.locator('.debug-info-panel')).toBeVisible();
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('race-sim-crews').fill('6');
  await page.getByTestId('race-sim-distance').fill('500');
  await page.getByTestId('race-sim-start').click();

  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await click(page, '.debug-close-btn');
  const firstUrl = page.url();
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(6);
  await page.getByTestId('race-abandon').click();
  await page.getByTestId('race-abandon-confirm').click(); // #1521 (UX-13) FR1 — it asks first.

  // A race that is over shows the results table and does not send the rower to the water.
  const results = page.getByTestId('race-results');
  await expect(results.locator('h2')).toHaveText('Results');
  await expect(page.getByTestId('race-result')).toHaveCount(6);
  await expect(page).toHaveURL(firstUrl);

  await page.getByTestId('race-again').click();
  await expect.poll(() => page.url(), { timeout: 10_000 }).not.toBe(firstUrl);
  await expect(page).toHaveURL(/\/race\?id=/);
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(6);
  await expect(page.getByTestId('race-start')).toBeEnabled();
});


test('#1513 (UX-05) the race owns the screen, then offers the way out after the line', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });

  await click(page, '.btn-debug-toggle');
  await expect(page.locator('.debug-info-panel')).toBeVisible();
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('race-sim-crews').fill('3');
  await page.getByTestId('race-sim-distance').fill('200');
  await page.getByTestId('race-sim-start').click();

  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await click(page, '.debug-close-btn');
  await expect(page.getByTestId('race-start')).toBeEnabled();
  await page.getByTestId('race-start').click();
  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });

  // FR1 — the guest's demo workout is loaded, but its bar is not shown in a race.
  await expect(page.getByTestId('race-standings')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.workout-block-panel')).toHaveCount(0);
  // FR2 — "To the line" counts down from the race distance.
  const toTheLine = page.locator('.stroke-headline-item', { has: page.locator('.stroke-headline-label', { hasText: 'To the line' }) });
  await expect(toTheLine).toBeVisible();
  const left = async () => Number(await toTheLine.locator('.stroke-headline-value').textContent());
  await expect.poll(left, { timeout: 30_000 }).toBeLessThan(200);
  // FR4 — no Pause or Reset once the start is called.
  await expect(page.getByRole('button', { name: /Pause/ })).toHaveCount(0);

  // FR5 — after the line, within 7 s of the finish banner, the way out.
  await expect(page.getByTestId('race-after-finish')).toBeVisible({ timeout: 90_000 });
  await expect(page.getByRole('button', { name: 'Keep paddling' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Pause/ })).toBeVisible();
  // A DOM click: SwiftShader keeps the main thread busy past the action timeout.
  await page.getByRole('button', { name: 'End row and see results' }).evaluate((b) => (b as HTMLButtonElement).click());

  // #1514 (UX-06) FR2/FR3 — the row ends like any row: its summary opens with the Race block.
  const raceBlock = page.getByTestId('session-summary-race');
  await expect(raceBlock).toBeVisible({ timeout: 15_000 });
  await expect(raceBlock).toContainText('Regatta · 200 m');
  await expect(page.getByTestId('session-summary-race-place')).toContainText(/\d(st|nd|rd|th) of 3/);
  await expect(page.getByTestId('session-summary-race-time')).toContainText(/\d:\d\d\.\d/);
  // "Full results" opens the results table.
  await click(page, '[data-testid="session-summary-full-results"]');
  await expect(page).toHaveURL(/\/race\?id=/);
  await expect(page.getByTestId('race-results')).toBeVisible({ timeout: 15_000 });
  await expect(raceBlock).toHaveCount(0);
  // FR4 — "My row" leads back to that summary.
  await click(page, '[data-testid="race-my-row"]');
  await expect(raceBlock).toBeVisible({ timeout: 15_000 });
});

test('#1514 (UX-06) FR5 leaving the row screen by a link mid-row asks "End your row?"', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('./');
  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  await expect(page.locator('.btn-end-workout')).toBeVisible({ timeout: 30_000 });

  // Any in-app link: the browser's own back goes through the same guard.
  await page.evaluate(() => history.back());
  const ask = page.getByTestId('row-hud-leave-confirm');
  await expect(ask).toBeVisible({ timeout: 10_000 });
  await expect(ask).toContainText('End your row?');
  await expect(page).toHaveURL(/\/row(\/)?$/);
  await click(page, '[data-testid="row-hud-leave-confirm"] .btn-activity-control--subtle');
  await expect(ask).toHaveCount(0);
  await expect(page).toHaveURL(/\/row(\/)?$/);

  // Save ends the row the normal way: its summary opens.
  await page.evaluate(() => history.back());
  await expect(ask).toBeVisible({ timeout: 10_000 });
  await page.getByRole('button', { name: 'Save' }).evaluate((b) => (b as HTMLButtonElement).click());
  await expect(page.locator('.session-summary-modal, .guest-summary-modal')).toBeVisible({ timeout: 15_000 });
});
