import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';

/**
 * #1574 — a signed-out visitor rows a pre-baked catalogue course with only a
 * rowing machine: no login, no heart-rate strap, and no request to Overpass
 * or Open-Meteo (maintainer, 23 Nov: guests need no external map data). The course's
 * line, water, buildings, land cover and relief all come from its bundle.
 *
 * The bundle is the one `landscape-bundles.spec.ts` serves (#1181), assembled
 * from the Charles demo's baked assets under another course id.
 *
 * WebGPU declines on CI's software adapter, so this reads the data path and
 * the start gate; the scene itself is a GPU check.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const mockBluetooth = read('playwright/mock-bluetooth.js');

const COURSE_ID = '90142';
const COURSE = {
  ...(JSON.parse(read('vendored/rownative-142.json')) as { name: string; country: string; distance_m: number; status: string }),
  id: COURSE_ID,
};
const LINE = JSON.parse(read('playwright/fixtures/landscape-bundles/142-line.json')) as {
  coordinatesKey: string;
  waterway: unknown;
};
const asset = (name: string) => JSON.parse(read(`public/assets/rownative/${name}`)) as Record<string, unknown>;

const BUNDLE = JSON.stringify({
  schemaVersion: 1,
  courseId: COURSE_ID,
  bakedAt: new Date().toISOString(),
  sourceSha: 'e2e',
  waterway: LINE.waterway,
  coordinatesKey: LINE.coordinatesKey,
  water: asset('charles-demo-osm-water.json')['elements'],
  scenery: asset('charles-demo-osm-scenery.json')['elements'],
  elevation: asset('charles-demo-elevation.json')['elevation'],
  landscape: asset('charles-demo-landscape.json'),
});

async function openAsGuest(page: Page) {
  await page.addInitScript({ content: mockBluetooth });
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    w['__PLAYWRIGHT_TESTING'] = true;
    // A Playwright build looks for bundles only when a spec serves them.
    w['__E2E_LANDSCAPE_BUNDLES'] = true;
  });
  await page.route('**/rownative/courses/**/index.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([
        { id: COURSE.id, name: COURSE.name, country: COURSE.country, distance_m: COURSE.distance_m, status: COURSE.status },
      ]),
    }),
  );
  await page.route(`**/rownative/courses/**/${COURSE_ID}.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(COURSE) }),
  );
  await page.route(`**/landscape/v1/${COURSE_ID}.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: BUNDLE }),
  );

  await page.goto(`./?rownativeCourseId=${COURSE.id}`);
  await expect(page.locator('.route-map-info-overlay h2')).toContainText('Charles', { timeout: 20_000 });
}

const enrichmentRequests = (page: Page) =>
  page.evaluate(() => (window as unknown as { __E2E_ENRICHMENT_REFUSED?: string[] }).__E2E_ENRICHMENT_REFUSED ?? []);

test.describe('#1574 — a guest rows a pre-baked course', () => {
  test('GR-1: the course is drawn from its bundle with no live map request', async ({ page }) => {
    await openAsGuest(page);

    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __SELECTED_ROUTE?: { geometrySource?: string } }).__SELECTED_ROUTE?.geometrySource,
          ),
        { timeout: 20_000 },
      )
      .toBe('osm-derived');
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const l = (window as unknown as {
              __ROWER3D_LANDSCAPE?: { landCover?: { source: string }; elevation?: { source: string } };
            }).__ROWER3D_LANDSCAPE;
            return [l?.landCover?.source, l?.elevation?.source];
          }),
        { timeout: 20_000 },
      )
      .toEqual(['bundle', 'bundle']);

    await page.waitForTimeout(1_000);
    // Not Overpass, not Open-Meteo, not OpenTopoData: nothing at all.
    expect(await enrichmentRequests(page)).toEqual([]);
    await expect(page.getByTestId('start-guest-note')).toContainText(/download the fit file/i);
  });

  test('GR-2: Start needs only a rowing machine, no sign-in and no heart-rate strap', async ({ page }) => {
    await openAsGuest(page);

    // #1627 — Start opens the devices pop-up; its Start row needs only the machine.
    await page.locator('.btn-start-workout').click();
    const start = page.getByTestId('devices-dialog-start');
    await expect(start).toBeDisabled();
    await page.click('button:has-text("Connect rowing machine")');
    await expect(start).toBeEnabled({ timeout: 20_000 });
    await expect(start).not.toContainText(/sign in|heart/i);

    await start.click();
    await expect(page.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
    expect(await enrichmentRequests(page)).toEqual([]);
  });
});
