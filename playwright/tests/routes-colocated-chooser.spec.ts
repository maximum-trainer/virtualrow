import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { test, expect, type Page } from '../fixtures/crash-watch';
import { openDevices, closeDevices } from '../utils/devices';

const mockBluetoothPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../mock-bluetooth.js');

/**
 * #822 phase 2 — routes that start within 1 km of each other open an in-map
 * chooser instead of a cluster that never splits (AC1, AC3, AC6, AC9), and a
 * guest's map draws the bundled outlines with no OSM tile requests (AC8).
 *
 * Fixture: rownative courses 175 "Stonehaven Return" and 181 "CCRC - Stonehaven
 * Return" share one centre. The committed snapshot in
 * `public/assets/rownative/rownative-index.json` is refreshed nightly from the
 * upstream mirror, which dropped both on 2026-12-30, so the spec adds the pair
 * to the served snapshot instead of depending on what upstream lists today.
 */

const STONEHAVEN = { lng: -2.199599, lat: 56.959194 };

const STONEHAVEN_PAIR = [
  { id: '175', name: 'Stonehaven Return', country: 'United Kingdom', distanceMeters: 0, status: 'established', lat: STONEHAVEN.lat, lng: STONEHAVEN.lng },
  { id: '181', name: 'CCRC - Stonehaven Return', country: 'United Kingdom', distanceMeters: 0, status: 'established', lat: STONEHAVEN.lat, lng: STONEHAVEN.lng },
];

async function serveIndexWithStonehavenPair(page: Page): Promise<void> {
  await page.route('**/assets/rownative/rownative-index.json', async (route) => {
    const response = await route.fetch();
    const parsed: unknown = await response.json();
    const rows = Array.isArray(parsed) ? parsed.filter((row: { id?: unknown }) => row.id !== '175' && row.id !== '181') : [];
    await route.fulfill({ response, json: [...rows, ...STONEHAVEN_PAIR] });
  });
}

test('a co-located pair opens the chooser; Escape closes it; a guest loads no OSM tiles (#822)', async ({
  page,
}) => {
  const tileRequests: string[] = [];
  page.on('request', (req) => {
    if (/tile\.openstreetmap\.org/i.test(req.url())) tileRequests.push(req.url());
  });

  await serveIndexWithStonehavenPair(page);
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('route-overview-credit')).toBeVisible();

  await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');
  await page.evaluate(
    ({ lng, lat }) => window.__ROUTE_OVERVIEW_JUMP?.(lng, lat, 15),
    STONEHAVEN,
  );

  const pair = page.locator('[data-testid="route-cluster"][data-cluster-count="2"]');
  await expect(pair).toHaveCount(1);
  await pair.click();

  const chooser = page.getByTestId('route-chooser-popup');
  await expect(chooser).toBeVisible();
  await expect(chooser.getByTestId('route-chooser-item')).toHaveCount(2);
  await expect(chooser.getByTestId('route-chooser-item').nth(0)).toContainText('CCRC - Stonehaven Return');
  await expect(chooser.getByTestId('route-chooser-item').nth(1)).toContainText('Stonehaven Return');

  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);

  expect(tileRequests).toEqual([]);
});

/**
 * #1517 (UX-09) — the route setup dialog says what its button does, opens
 * with ghosts off on a first visit, and the Row screen shows the setup.
 */
async function openCharlesSetup(page: Page) {
  const title = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await expect(title).toBeAttached({ timeout: 15_000 });
  await title.evaluate((el) => (el as HTMLElement).click());
  await expect(page.getByTestId('route-config-dialog')).toBeVisible();
}

test.describe('route setup (#1517 UX-09)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    });
  });

  test('without a machine: "Use this route", ghosts off, and the Row screen shows the setup with Change', async ({ page }) => {
    await page.goto('/virtualrow/app/search');
    await openCharlesSetup(page);

    // First visit to a route: "Race ghost rowers" is off.
    await expect(page.getByTestId('route-config-ghosts-toggle')).not.toBeChecked();
    await expect(page.getByTestId('route-config-ghosts')).toContainText('Row alone');
    // FR4: the scenery and sound choices are folded away, with the choices showing.
    const group = page.getByTestId('route-config-scenery');
    await expect(group).not.toHaveAttribute('open', '');
    await expect(page.getByTestId('route-config-scenery-line')).toContainText(/Sound (on|off)/);

    const commit = page.getByTestId('route-config-dialog-start');
    await expect(commit).toHaveText('Use this route');
    await commit.evaluate((el) => (el as HTMLElement).click());
    await page.waitForURL(/\/app\/?$/);

    const line = page.getByTestId('route-setup-line');
    await expect(line).toHaveText(/^Forward · To the finish · No ghosts · .+ · Sound (on|off)$/);
    await page.getByTestId('route-setup-change').evaluate((el) => (el as HTMLElement).click());
    await expect(page.getByTestId('route-config-dialog')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId('route-config-dialog')).toContainText('Charles');
  });

  test('with a machine connected: "▶ Start row" starts the row', async ({ page }) => {
    await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
    await page.goto('/virtualrow/app/');
    await openDevices(page);
    await page.click('button:has-text("Connect rowing machine")');
    await expect(page.locator('.device-panel-status.connected').first()).toBeVisible({ timeout: 10_000 });
    await page.evaluate(() => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const hr = containers.find((c) => c.querySelector('.device-name')?.textContent?.includes('Heart Rate Monitor'));
      (hr?.querySelector('button.btn-connect') as HTMLButtonElement | null)?.click();
    });
    await expect(page.getByTestId('hr-status')).toHaveText('Connected', { timeout: 10_000 });
    await closeDevices(page);
    await expect(page.locator('.btn-start-workout')).toBeEnabled({ timeout: 10_000 });

    // In-app navigation keeps the machine connected.
    await page.getByRole('button', { name: 'Routes', exact: true }).click();
    await openCharlesSetup(page);
    const commit = page.getByTestId('route-config-dialog-start');
    await expect(commit).toHaveText('▶ Start row');
    await commit.evaluate((el) => (el as HTMLElement).click());
    await expect(page.locator('.activity-view')).toBeVisible({ timeout: 20_000 });
  });
});
