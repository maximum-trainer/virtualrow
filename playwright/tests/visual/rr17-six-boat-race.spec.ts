// #1414 (RR-17) FR5 and "Review a race offline" — a six-boat 500 m regatta
// played on the local race simulator from the 🐛 panel, with no API URL and
// no sign-in, rowed to the finish on a real GPU:
//   - the start is called (Attention, then Go),
//   - all six boats are placed inside the water (the five opponents read from
//     `__ROWER3D_REMOTE_FLEET`, each lane inside the half-width it was fitted to),
//   - six distinct hull colours (the opponents' as drawn, plus our own lane's),
//   - the standings move, the finish banner shows our place and time,
//   - the results table lists all six crews.
//
// A laptop GPU check: it needs a hardware WebGPU adapter and declines
// cleanly (skips) without one. Run it with
//   PW_LOCAL_CHROME=<chrome.exe> VISUAL_HEADFUL=1 npx playwright test \
//     --config=playwright/playwright.config.visual.ts rr17-six-boat-race
// Shots go to RR_OUT (default tmp/rr-shots/rr17/, ignored by git).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '../../fixtures/crash-watch';
import { forceRender, installRideHarness, pinGpuGovernor, pinTier, waitForRideOutcome } from '../helpers/engineRide';

test.use({
  channel: 'chrome',
  headless: process.env['VISUAL_HEADFUL'] === '1' ? false : undefined,
  launchOptions: {
    ...(process.env['PW_LOCAL_CHROME'] ? { executablePath: process.env['PW_LOCAL_CHROME'] } : {}),
    // Vulkan/ANGLE only on Linux: Windows has no Vulkan ICD and Dawn ignores ANGLE.
    args: [
      '--enable-unsafe-webgpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
    ],
  },
});

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = process.env['RR_OUT'] ?? path.join(ROOT, 'tmp', 'rr-shots', 'rr17');

interface RemoteFleet {
  water: { left: number; right: number };
  members: { id: string; colour: string; laneMeters: number; distanceMeters: number }[];
}

const click = (page: Page, selector: string) =>
  page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.click(), selector);

const readFleet = async (page: Page): Promise<RemoteFleet | null> => {
  await forceRender(page);
  return page.evaluate(() => {
    const f = (window as unknown as { __ROWER3D_REMOTE_FLEET?: RemoteFleet }).__ROWER3D_REMOTE_FLEET;
    return f ? JSON.parse(JSON.stringify(f)) : null;
  });
};

/** A lane is inside the water when its offset is within the half-width on its side. */
const insideWater = (laneMeters: number, water: RemoteFleet['water']): boolean =>
  laneMeters >= 0 ? laneMeters <= water.right : -laneMeters <= water.left;

test('#1414 (RR-17) a six-boat 500 m regatta, offline, rowed to the results', async ({ page }) => {
  test.setTimeout(300_000);
  fs.mkdirSync(OUT, { recursive: true });
  const shot = (label: string) => page.screenshot({ path: path.join(OUT, `${label}.jpg`), type: 'jpeg', quality: 72 });

  await page.setViewportSize({ width: 1600, height: 900 });
  await installRideHarness(page);
  await pinGpuGovernor(page);
  await pinTier(page, 'medium');
  await page.addInitScript(() => localStorage.setItem('virtualrow:camera-view', 'high'));

  // Given a local build with no API URL: "Simulate a race" with six crews over 500 m.
  await page.goto('./');
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 15_000 });
  await click(page, '.btn-debug-toggle');
  await expect(page.locator('.debug-info-panel')).toBeVisible();
  await page.locator('.multiplayer-simulator-container .simulator-header').click();
  await page.getByTestId('race-sim-kind').selectOption('regatta');
  await page.getByTestId('race-sim-crews').fill('6');
  await page.getByTestId('race-sim-distance').fill('500');
  await page.getByTestId('race-sim-start').click();
  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await click(page, '.debug-close-btn');
  await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(6);
  await shot('00-lobby');
  await page.getByTestId('race-start').click();

  await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
  await click(page, '.btn-try-demo');
  await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });
  const outcome = await waitForRideOutcome(page, 90_000);
  test.skip(outcome !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');

  // The start is called.
  const standings = page.getByTestId('race-standing');
  await expect(standings).toHaveCount(6, { timeout: 15_000 });
  await expect(page.getByTestId('race-call')).toContainText(/Go|Attention|start/, { timeout: 20_000 });
  await shot('01-start');

  // Six distinct race colours in the standings, one per crew.
  const swatches = await page.getByTestId('race-standings').getByTestId('race-swatch').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-colour') ?? ''),
  );
  expect(swatches).toHaveLength(6);
  expect(new Set(swatches.map((c) => c.toUpperCase())).size).toBe(6);
  const ownColour = ((await page.locator('li.race-standings-mine [data-testid="race-swatch"]').first().getAttribute('data-colour')) ?? '').toUpperCase();
  expect(ownColour, 'our own lane has a race colour').toMatch(/^#[0-9A-F]{6}$/);

  // Five opponents rowing, every one drawn inside the water, in its own colour.
  await expect.poll(async () => (await readFleet(page))?.members.length ?? 0, { timeout: 30_000, intervals: [500, 1000] }).toBe(5);
  const checkFleet = async (label: string) => {
    const fleet = await readFleet(page);
    expect(fleet, `${label}: __ROWER3D_REMOTE_FLEET`).not.toBeNull();
    fs.writeFileSync(path.join(OUT, `${label}.json`), JSON.stringify(fleet, null, 1));
    const members = fleet!.members;
    expect(members, label).toHaveLength(5);
    for (const m of members) {
      expect(insideWater(m.laneMeters, fleet!.water), `${label}: ${m.id} lane ${m.laneMeters} m vs water ${JSON.stringify(fleet!.water)}`).toBe(true);
      expect(m.colour, `${label}: ${m.id} has a race colour`).toMatch(/^#[0-9A-Fa-f]{6}$/);
    }
    const hulls = new Set(members.map((m) => m.colour.toUpperCase()));
    expect(hulls.size, `${label}: five distinct opponent hulls`).toBe(5);
    expect(hulls.has(ownColour), `${label}: no opponent in our colour`).toBe(false);
    // Lanes are distinct too: no two boats share a lane in a regatta.
    expect(new Set(members.map((m) => Math.round(m.laneMeters * 10))).size, `${label}: five distinct lanes`).toBe(5);
  };
  await checkFleet('02-fleet-start');

  // The standings move as the crews row.
  const leaderMetres = async () =>
    Number((await standings.first().locator('.race-standings-gap').textContent())?.match(/(\d+) m/)?.[1] ?? 0);
  await expect.poll(leaderMetres, { timeout: 30_000, intervals: [500, 1000] }).toBeGreaterThan(50);
  await checkFleet('03-fleet-mid');
  await shot('03-mid');

  // Over the line: the finish banner carries our place and time.
  const banner = page.getByTestId('finish-banner');
  await expect(banner).toBeVisible({ timeout: 200_000 });
  await expect(banner).toContainText(/Finished — \d+(st|nd|rd|th)/);
  await forceRender(page);
  await shot('04-finish');

  // The results table lists all six crews.
  await expect(page.getByTestId('race-results-open')).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('race-results-open').click();
  await page.waitForURL(/\/race\?id=/, { timeout: 15_000 });
  await expect(page.getByTestId('race-results').locator('h2')).toHaveText('Results', { timeout: 60_000 });
  await expect(page.getByTestId('race-result')).toHaveCount(6);
  await shot('05-results');
});
