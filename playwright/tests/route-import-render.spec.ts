import { test, expect, type Page } from '../fixtures/crash-watch';
import { expectSceneAlive } from '../utils/scene-health';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');
const sampleGeoJsonPath = path.resolve(__dirname, '../fixtures/rownative-sample-course.geojson');

async function waitForDeviceConnected(page: Page, deviceLabel: string) {
  await page.waitForFunction(
    (label) => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const target = containers.find((c) =>
        c.querySelector('.device-name')?.textContent?.includes(label),
      );
      if (!target) return false;
      return target.querySelector('.device-status')?.textContent?.includes('Connected') ?? false;
    },
    deviceLabel,
    { timeout: 10_000 },
  );
}

test('imports sample GeoJSON route and renders it in 3D workout view without errors', async ({
  page,
}) => {
  const mockBluetoothScript = fs.readFileSync(mockBluetoothPath, 'utf8');
  await page.addInitScript({ content: mockBluetoothScript });

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') {
      consoleErrors.push(message.text());
    }
  });
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('./');

  // Route discovery lives on its own screen now (issue #219, R3), with the file
  // import behind a disclosure whose input is absent until it is open (AC3.5).
  await page.getByRole('button', { name: 'Routes', exact: true }).click();
  await expect(page.locator('.view-container--search')).toBeVisible();
  await page.getByRole('button', { name: /import a file/i }).click();
  await page.getByLabel('Route name').fill('Rownative Fixture Course');
  await page.locator('.route-import input[type="file"]').setInputFiles(sampleGeoJsonPath);

  // Importing selects the route and returns to the Row screen (AC3.3).
  await expect(page.locator('.route-map-info-overlay h2')).toContainText('Rownative Fixture Course', {
    timeout: 10_000,
  });

  await page.getByRole('button', { name: 'Routes', exact: true }).click();
  const importedRouteCard = page.locator('.route-item', { hasText: 'Rownative Fixture Course' });
  await expect(importedRouteCard).toBeVisible({ timeout: 10_000 });
  await expect(importedRouteCard.locator('.route-item-thumbnail')).toBeVisible();
  await page.getByRole('button', { name: /back to row/i }).click();

  await page.getByRole('button', { name: 'Connect PM5', exact: true }).click();
  await waitForDeviceConnected(page, 'Concept2 PM5');

  // Use DOM click here to avoid locator retries toggling Connect/Disconnect.
  await page.evaluate(() => {
    const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
    const hrContainer = containers.find((c) =>
      c.querySelector('.device-name')?.textContent?.includes('Heart Rate Monitor'),
    );
    (hrContainer?.querySelector('button.btn-connect') as HTMLButtonElement)?.click();
  });
  await waitForDeviceConnected(page, 'Heart Rate Monitor');

  const startButton = page.locator('.btn-start-workout');
  await expect(startButton).toBeEnabled({ timeout: 10_000 });
  // Use DOM click here to avoid canvas pointer interception flaking locator.click().
  await page.evaluate(() => {
    (document.querySelector('.btn-start-workout') as HTMLButtonElement)?.click();
  });

  const canvasContainer = page.locator('.rower3d-canvas-container');
  await expect(canvasContainer).toBeVisible({ timeout: 15_000 });

  // A canvas, not "a canvas or the fallback marker". This accepted either, and
  // the fallback marker is the element that shows "The 3D view lost the
  // graphics context — restoring…" — so a spec named for rendering the route
  // in 3D passed when the rendering had failed.
  await expect(page.locator('.rower3d-canvas-container canvas').first()).toBeVisible({
    timeout: 15_000,
  });
  await expectSceneAlive(page, 'the imported route');

  const fatalRuntimeErrors = [...pageErrors, ...consoleErrors].filter((text) =>
    /typeerror|referenceerror|cannot read properties of undefined/i.test(text),
  );
  expect(fatalRuntimeErrors).toEqual([]);
});
