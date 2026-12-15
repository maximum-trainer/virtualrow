/**
 * #1444 FR3 — drive a marketing race shot on the local race simulator
 * (RR-17): no API URL, no sign-in, no network. Mirrors the steps the
 * `rr17-six-boat-race` laptop spec walks: open the 🐛 panel, "Simulate a
 * race", start it from the lobby, then row the demo into it.
 */
import { expect, type Page } from '@playwright/test';
import { forceRender } from './engineRide';
import type { MarketingRace } from '../../visual/marketing-shots';

const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

/** Create the simulated race and start the ride into it (the engine boots after this). */
export async function startSimulatedRaceRide(page: Page, race: MarketingRace): Promise<void> {
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
  await click(page, '.btn-debug-toggle');
  await expect(page.locator('.debug-info-panel')).toBeVisible();
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('race-sim-kind').selectOption(race.kind);
  await page.getByTestId('race-sim-crews').fill(String(race.crews));
  await page.getByTestId('race-sim-distance').fill(String(race.distanceM));
  // An even field, so the crews stay close enough to share the frame.
  await page.getByTestId('race-sim-variability').fill('3');
  await page.getByTestId('race-sim-start').click();
  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await click(page, '.debug-close-btn');
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(race.crews);
  await page.getByTestId('race-start').click();
  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  await page.waitForSelector('.rower3d-canvas-container canvas', { timeout: 20_000, state: 'attached' });
}

const leaderMetres = async (page: Page): Promise<number> =>
  Number(
    (await page.getByTestId('race-standing').first().locator('.race-standings-gap').textContent())?.match(/(\d+) m/)?.[1] ?? 0,
  );

/** Row on until the race reaches the shot's pause point. */
export async function rowToPause(page: Page, race: MarketingRace): Promise<void> {
  const tick = { timeout: 0, intervals: [250] };
  if (race.pause === 'start') {
    await expect
      .poll(async () => (await forceRender(page), (await page.getByTestId('race-call').textContent()) ?? ''), {
        ...tick,
        timeout: 30_000,
      })
      .toMatch(/Attention/);
    return;
  }
  if (race.pause === 'mid') {
    await expect
      .poll(async () => (await forceRender(page), leaderMetres(page)), { ...tick, timeout: 120_000 })
      .toBeGreaterThanOrEqual(race.midMetres ?? 100);
    return;
  }
  const banner = page.getByTestId('finish-banner');
  await expect
    .poll(async () => (await forceRender(page), banner.isVisible()), { ...tick, timeout: 240_000 })
    .toBe(true);
  await expect(page.getByTestId('race-results-open')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('race-results-open').click();
  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await expect(page.getByTestId('race-results').locator('h2')).toHaveText('Results', { timeout: 60_000 });
  await expect(page.getByTestId('race-result')).toHaveCount(race.crews);
}
