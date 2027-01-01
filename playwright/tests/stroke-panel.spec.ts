import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { SIM_HTTP_PORT, SIM_WS_PORT, useSimServer, releaseSimServer } from '../utils/sim-server';
import { openDevices, closeDevices } from '../utils/devices';

/**
 * #1607 — the live stroke panel, in the browser.
 *
 * AC2/AC3: a real PM5 row (the #1124 recording) replayed through the
 * WebSocket simulator fills every mechanics row; the demo's simulator, which
 * sends split, power and rate only, shows only those. AC4: screenshots of
 * both tabs at desktop and phone size go to the test output folder.
 *
 * #1631 — no Strokes button and no close: the panel is up from row start,
 * headed by the numbers the bottom strip used to carry. On a phone it is a
 * sheet folded to that headline; its handle unfolds the tabs.
 *
 * Laid out over the stage whether or not the engine came up, so this runs
 * without a GPU.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');
const recording = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../src/__tests__/fixtures/pm5/recorded-2x500-60rest-230tail.json'), 'utf8'),
) as { frames: { t: number; char: string; hex: string }[] };

/** The first interval and a little more: about 90 s of strokes. */
const FRAMES = recording.frames.filter((f) => f.t <= 200);
const SPEED = 20;

const rowsOf = (page: Page) =>
  page.locator('[data-testid="stroke-panel-table"] tbody tr').evaluateAll((trs) => trs.map((tr) => tr.getAttribute('data-metric')));

// The cloud's "WebGPU is required" overlay sits over the stage and takes
// pointer events; a DOM click reaches the HUD button under it the same way.
const press = (page: Page, testId: string) => page.getByTestId(testId).dispatchEvent('click');

const openPanel = async (page: Page): Promise<void> => {
  await expect(page.getByTestId('stroke-panel')).toBeVisible();
  const handle = page.getByTestId('stroke-panel-handle');
  if (await handle.isVisible() && (await handle.getAttribute('aria-expanded')) === 'false') await press(page, 'stroke-panel-handle');
};

const shot = async (page: Page, name: string): Promise<void> => {
  await page.screenshot({ path: test.info().outputPath(`${name}.png`) });
  await test.info().attach(name, { path: test.info().outputPath(`${name}.png`), contentType: 'image/png' });
};

test.describe('#1607 stroke panel on a demo row (simulator)', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('AC3: the simulator row shows only the fields it sends; #1631 the panel is up from the start with its headline', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
    await expect(page.getByTestId('stroke-panel')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('stroke-panel-toggle')).toHaveCount(0);
    await expect(page.getByLabel('Close the stroke panel')).toHaveCount(0);
    await expect(page.locator('.activity-stats-grid, .activity-stat-card')).toHaveCount(0);
    const headline = page.getByTestId('stroke-panel-headline');
    await expect(headline.locator('[data-metric="time"]')).toBeVisible();
    await expect(headline.locator('[data-metric="distance"]')).toBeVisible();
    await expect(headline.locator('[data-metric="split"]')).toBeVisible();
    await expect(page.locator('.row-hud .btn-end-workout')).toBeAttached();
    await openPanel(page);
    await expect.poll(() => rowsOf(page), { timeout: 20_000 }).toEqual(['split', 'power', 'spm', 'speed', 'steadiness']);
  });
});

test.describe('#1607 stroke panel on a replayed PM5 row', () => {
  test.beforeAll(async () => {
    expect(await useSimServer(), 'the PM5 simulator did not start').toBe(true);
  });
  test.afterAll(async () => {
    await releaseSimServer();
  });

  for (const viewport of [
    { name: 'desktop', width: 1280, height: 720 },
    { name: 'phone', width: 390, height: 844 },
  ]) {
    test(`AC2/AC4: every PM5 field, both tabs (${viewport.name})`, async ({ page }) => {
      test.slow();
      await page.setViewportSize({ width: viewport.width, height: viewport.height });
      await page.addInitScript((ports) => {
        (window as unknown as { __SIM_PORTS?: unknown }).__SIM_PORTS = ports;
      }, { ws: SIM_WS_PORT, http: SIM_HTTP_PORT });
      await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
      const wsUp = page.waitForEvent('console', { predicate: (msg) => msg.text().includes('Simulator WS connected'), timeout: 15_000 });
      await page.goto('./');
      await wsUp;
      await openDevices(page);
      await page.click('button:has-text("Connect rowing machine")');
      await page.waitForFunction(() => {
        const c = Array.from(document.querySelectorAll('.bluetooth-device-container')).find((el) => String(el.querySelector('.device-name')?.textContent).includes('Concept2 PM5'));
        return String(c?.querySelector('.device-status')?.textContent).includes('Connected');
      }, undefined, { timeout: 20_000 });
      // #1627 — no strap connected: Start opens the devices pop-up, whose
      // "Start row" needs only the rower.
      await closeDevices(page);
      await page.locator('.btn-start-workout').click();
      await page.getByTestId('devices-dialog-start').click();
      await expect(page.locator('.activity-view')).toBeVisible({ timeout: 15_000 });

      const sequence = FRAMES.map((frame, i) => ({
        payload: { type: 'pm5-raw', char: frame.char, hex: frame.hex },
        delay: Math.max(1, Math.round((((FRAMES[i + 1]?.t ?? frame.t) - frame.t) * 1000) / SPEED)),
      }));
      const res = await fetch(`http://localhost:${SIM_HTTP_PORT}/sequence`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: `stroke-panel-${viewport.name}`, sequence }),
      });
      expect(res.ok).toBe(true);
      const playbackMs = sequence.reduce((ms, item) => ms + item.delay, 0);

      await openPanel(page);
      await expect
        .poll(() => rowsOf(page), { timeout: playbackMs + 30_000 })
        .toEqual(['split', 'power', 'spm', 'speed', 'steadiness', 'peakForce', 'driveLength', 'driveTime', 'recoveryTime', 'ratio', 'strokeDistance', 'work']);
      await page.waitForTimeout(playbackMs);
      await shot(page, `stroke-panel-${viewport.name}-stroke`);

      await press(page, 'stroke-panel-tab-trends');
      await expect(page.locator('[data-testid="stroke-panel-trends"] .stroke-panel-spark')).not.toHaveCount(0);
      await expect(page.getByTestId('stroke-panel-splits')).toBeVisible();
      await shot(page, `stroke-panel-${viewport.name}-trends`);
    });
  }
});
