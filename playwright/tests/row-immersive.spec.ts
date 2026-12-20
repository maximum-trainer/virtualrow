import AxeBuilder from '@axe-core/playwright';
import { test, expect, type Page } from '../fixtures/crash-watch';
import { auditHud } from '../utils/hud-layout';

/**
 * #1605 — the Immersive row view (the default) and Classic.
 *
 * Laid out over the stage whether or not the engine came up, so this runs
 * without a GPU (the "WebGPU is required" overlay covers the scene in the
 * cloud; the HUD and the stage box are the same under it). The contrast of
 * tile text over the real Charles scene is the laptop GPU check (AC3).
 */

const startDemo = async (page: Page): Promise<void> => {
  await page.goto('./');
  await expect(page.locator('.btn-try-demo')).toBeVisible({ timeout: 30_000 });
  await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
  await expect(page.locator('.row-hud .activity-stat-card').first()).toBeAttached({ timeout: 30_000 });
};

const stageBox = (page: Page) =>
  page.evaluate(() => {
    const r = document.querySelector('.activity-route-stage')!.getBoundingClientRect();
    return { top: r.top, left: r.left, width: r.width, height: r.height, vw: innerWidth, vh: innerHeight };
  });

const readable = async (page: Page) =>
  expect
    .poll(
      async () => {
        const a = await auditHud(page);
        return { truncatedValues: a.truncatedValues, brokenLabels: a.brokenLabels, overlaps: a.overlaps, hudTextBelow12: a.hudTextBelow12, lowContrast: a.lowContrast };
      },
      { timeout: 15_000 },
    )
    .toEqual({ truncatedValues: [], brokenLabels: [], overlaps: [], hudTextBelow12: [], lowContrast: [] });

test.describe('#1605 Immersive row view', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('AC1: at 1280x720 the stage is the whole window mid-row, with no header or guest line', async ({ page }) => {
    await startDemo(page);
    await expect(page.locator('.activity-view--immersive')).toBeAttached();
    const box = await stageBox(page);
    expect(box).toEqual({ top: 0, left: 0, width: 1280, height: 720, vw: 1280, vh: 720 });
    await expect(page.locator('.app-header')).toBeHidden();
    await expect(page.locator('.signed-out-notice')).toBeHidden();
    // FR3 — the tiles have no card behind them.
    const cardBg = await page.locator('.row-hud .activity-stat-card').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cardBg).toBe('rgba(0, 0, 0, 0)');
    await readable(page);
  });

  test('AC3: axe finds no contrast or other violations on the Immersive HUD', async ({ page }) => {
    await startDemo(page);
    const audit = await new AxeBuilder({ page }).include('.row-hud').analyze();
    expect(audit.violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')}`))).toEqual([]);
  });

  test('FR4: the buttons fade after 4 s idle and come back on input or focus', async ({ page }) => {
    await startDemo(page);
    const controls = page.locator('.row-hud .activity-controls');
    await page.mouse.move(200, 200);
    await expect(controls).toHaveCSS('opacity', '1');
    await expect(controls).toHaveCSS('opacity', '0', { timeout: 8_000 });
    await expect(page.locator('.row-hud-actions')).toHaveCSS('opacity', '0');
    await page.mouse.move(300, 300);
    await expect(controls).toHaveCSS('opacity', '1');
    await expect(controls).toHaveCSS('opacity', '0', { timeout: 8_000 });
    await page.locator('.btn-end-workout').focus();
    await expect(controls).toHaveCSS('opacity', '1');
  });

  test('AC4: Classic keeps the framed stage under the header', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('virtualrow:hudLayout', JSON.stringify({ view: 'classic' })));
    await startDemo(page);
    await expect(page.locator('.activity-view--immersive')).toHaveCount(0);
    await expect(page.locator('.app-header')).toBeVisible();
    const box = await stageBox(page);
    expect(box.top).toBeGreaterThan(0);
    expect(box.height).toBeLessThan(720);
    const cardBg = await page.locator('.row-hud .activity-stat-card').first().evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(cardBg).toBe('rgba(10, 14, 20, 0.7)');
    await page.waitForTimeout(4_500);
    await expect(page.locator('.row-hud .activity-controls')).toHaveCSS('opacity', '1');
  });
});

test.describe('#1605 D2 Immersive on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test('the stage fills the phone and the HUD still reads (#1251 tiles)', async ({ page }) => {
    await startDemo(page);
    const box = await stageBox(page);
    expect(box).toMatchObject({ top: 0, left: 0, width: 390, height: 844 });
    await expect(page.locator('.row-hud .activity-stat-card')).toHaveCount(4);
    await readable(page);
  });
});
