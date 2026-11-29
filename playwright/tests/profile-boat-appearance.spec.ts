/**
 * #650 AC4 — the Boat group on the Profile screen: pick a non-default hull and
 * blade colour, reload, and both the picker and the stored preference
 * (`__VIRTUALROW_APPEARANCE`, test mode only) still show them. A v1 choice
 * from before #650 is lifted onto v2 with the authored boat colours.
 */

import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');

type W = Window & { __PLAYWRIGHT_TESTING?: boolean; __VIRTUALROW_APPEARANCE?: Record<string, string> };

async function open(page: Page) {
  await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
  await page.addInitScript(() => {
    (window as W).__PLAYWRIGHT_TESTING = true;
  });
  await page.goto('./profile');
  await expect(page.locator('[data-testid="profile-page"]')).toBeVisible({ timeout: 15_000 });
}

const swatch = (page: Page, row: string, name: string) =>
  page.locator(`[data-testid="boat-appearance"] [role="radiogroup"][aria-label="${row}"] [role="radio"][aria-label="${name}"]`);

test('a boat colour picked on the Profile screen survives a reload (#650 AC4)', async ({ page }) => {
  await open(page);
  const boat = page.locator('[data-testid="boat-appearance"]');
  await boat.locator('summary').click();
  // Authored defaults until something is picked (FR8).
  await expect(swatch(page, 'Hull', 'Ivory')).toHaveAttribute('aria-checked', 'true');
  await expect(swatch(page, 'Oar blades', 'Club red')).toHaveAttribute('aria-checked', 'true');

  await swatch(page, 'Hull', 'Racing green').click();
  await swatch(page, 'Oar blades', 'Oxford blue').click();
  await expect(swatch(page, 'Hull', 'Racing green')).toHaveAttribute('aria-checked', 'true');
  const picked = await page.evaluate(() => (window as W).__VIRTUALROW_APPEARANCE);
  expect(picked?.hull).toBe('racing-green');
  expect(picked?.oarBlade).toBe('oxford-blue');

  await page.reload();
  await expect(page.locator('[data-testid="profile-page"]')).toBeVisible({ timeout: 15_000 });
  await page.locator('[data-testid="boat-appearance"] summary').click();
  await expect(swatch(page, 'Hull', 'Racing green')).toHaveAttribute('aria-checked', 'true');
  await expect(swatch(page, 'Oar blades', 'Oxford blue')).toHaveAttribute('aria-checked', 'true');
  const reloaded = await page.evaluate(() => (window as W).__VIRTUALROW_APPEARANCE);
  expect(reloaded?.hull).toBe('racing-green');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('virtualrow:appearance:v2') ?? '{}').hull)).toBe(
    'racing-green',
  );
});

test('a v1 rower choice is lifted onto v2 with the authored boat colours (#650 D7-a)', async ({ page }) => {
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem(
      'virtualrow:appearance:v1',
      JSON.stringify({ top: 'red', shorts: 'navy', shoes: 'black', hair: 'blond', hairstyle: 'bun', hat: 'none', hatColor: 'black' }),
    );
  });
  await open(page);
  const read = await page.evaluate(() => (window as W).__VIRTUALROW_APPEARANCE);
  expect(read?.top).toBe('red');
  expect(read?.hair).toBe('blond');
  expect(read?.hull).toBe('ivory');
  expect(await page.evaluate(() => localStorage.getItem('virtualrow:appearance:v1'))).toBeNull();
});
