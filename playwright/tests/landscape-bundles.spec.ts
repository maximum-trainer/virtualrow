import { test, expect, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { openDevices, closeDevices } from '../utils/devices';

/**
 * #1181 — pre-baked landscape bundles.
 *
 * LB-1 (test case 1): course 142 imported by a signed-in athlete with
 * Overpass and Open-Meteo down (the crash-watch fixture refuses them in the
 * page). The course's bundle is served from the app's origin, as GitHub Pages
 * serves it, and the row gets the Charles's real line, water, buildings and
 * relief from it: nothing asked of Overpass, no "Map data unavailable".
 *
 * LB-2 (FR4 + the maintainer's D6 "retry bundle"): the same course with no bundle and the
 * live services down lands the generic scenery, says so, and Retry asks for
 * the bundle again.
 *
 * The bundle is assembled here from the Charles demo's baked assets (#1203)
 * and the line `src/__tests__/landscapeBundleE2eFixture.test.ts` keeps in step
 * with the app's own import of the vendored course file.
 *
 * WebGPU declines on CI's software adapter, so buildings drawn and the horizon
 * are a GPU check (maintainer's laptop); this spec reads the data path.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '../..');
const read = (relative: string) => fs.readFileSync(path.join(root, relative), 'utf8');
const mockBluetooth = read('playwright/mock-bluetooth.js');

// Course 142 is also the bundled guest demo (#1203), and a deep link to an
// id already in the catalogue selects that route instead of importing. The
// same course file under another id is imported like any catalogue course.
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

const ATHLETE = { id: 'i12345', name: 'Test Athlete', email: 'athlete@example.com' };

interface Served {
  bundleRequests: number;
}

async function openCharles(page: Page, serveBundle: () => boolean): Promise<Served> {
  const served: Served = { bundleRequests: 0 };
  await page.addInitScript({ content: mockBluetooth });
  await page.addInitScript((athlete) => {
    const w = window as unknown as Record<string, unknown>;
    w['__AUTH_USER'] = athlete;
    sessionStorage.setItem('vr_auth_user', JSON.stringify(athlete));
    sessionStorage.setItem('vr_auth_refresh_token', 'e2e-refresh-token');
    w['__PLAYWRIGHT_TESTING'] = true;
    // A Playwright build looks for bundles only when a spec serves them.
    w['__E2E_LANDSCAPE_BUNDLES'] = true;
  }, ATHLETE);
  await page.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'e2e-access-token', expires_in: 3600, token_type: 'Bearer', athlete_id: 12345 }),
    }),
  );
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
  await page.route(`**/landscape/v1/${COURSE_ID}.json`, (route) => {
    served.bundleRequests += 1;
    return serveBundle()
      ? route.fulfill({ status: 200, contentType: 'application/json', body: BUNDLE })
      : route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' });
  });

  await page.goto(`./?rownativeCourseId=${COURSE.id}`);
  await expect(page.locator('.route-map-info-overlay h2')).toContainText('Charles', { timeout: 20_000 });
  return served;
}

/** Connect the simulated PM5 and HR strap and start the row: the notice shows on the Row screen before the first stroke. */
async function startRow(page: Page) {
  const connected = (name: string) =>
    page.waitForFunction((name) => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const device = containers.find((c) => String(c.querySelector('.device-name')?.textContent).includes(name));
      return String(device?.querySelector('.device-status')?.textContent).includes('Connected');
    }, name, { timeout: 20_000 });
  await openDevices(page);
  await page.click('button:has-text("Connect rowing machine")');
  await connected('Concept2 PM5');
  await page.click('button:has-text("Connect HR Monitor")');
  await connected('Heart Rate Monitor');
  await closeDevices(page);
  await expect(page.locator('.btn-start-workout')).toBeEnabled({ timeout: 10_000 });
  await page.evaluate(() => (document.querySelector('.btn-start-workout') as HTMLButtonElement | null)?.click());
  await expect(page.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
}

const overpassAsked = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __E2E_ENRICHMENT_REFUSED?: string[] }).__E2E_ENRICHMENT_REFUSED ?? []).filter((url) =>
      /overpass/.test(url),
    ).length,
  );

test.describe('#1181 — landscape bundles', () => {
  test('LB-1: course 142 rows its real map from its bundle with Overpass down', async ({ page }) => {
    const served = await openCharles(page, () => true);

    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __ROWER3D_LANDSCAPE_BUNDLE?: { status: string } }).__ROWER3D_LANDSCAPE_BUNDLE?.status), { timeout: 20_000 })
      .toBe('bundle');
    // The waterway line came from the bundle: the course rows the river, not straight gate-to-gate lines.
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __SELECTED_ROUTE?: { geometrySource?: string } }).__SELECTED_ROUTE?.geometrySource,
          ),
        { timeout: 20_000 },
      )
      .toBe('osm-derived');
    // The landscape's land cover and relief came from the bundle too.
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
    expect(served.bundleRequests).toBeGreaterThan(0);
    expect(await overpassAsked(page)).toBe(0);
    await expect(page.getByTestId('map-data-unavailable')).toHaveCount(0);
  });

  test('LB-2: no bundle and the live services down says so, and Retry asks for the bundle again', async ({ page }) => {
    let bundleOnline = false;
    const served = await openCharles(page, () => bundleOnline);
    await startRow(page);

    const notice = page.getByTestId('map-data-unavailable');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice.getByRole('button', { name: /retry/i })).toBeVisible();
    const before = served.bundleRequests;
    expect(before).toBeGreaterThan(0);

    bundleOnline = true;
    // On a machine without WebGPU (CI) the "unsupported" panel sits over the
    // scene and takes the pointer; the button itself is what is under test.
    await notice.getByRole('button', { name: /retry/i }).dispatchEvent('click');
    await expect.poll(() => served.bundleRequests, { timeout: 10_000 }).toBeGreaterThan(before);
  });

  // #1297 — before #1233 an Overpass timeout was read as an empty answer and
  // kept for 7 days: water, buildings and land all missing, and no notice,
  // because the record claimed to be real OSM. Production and dev share one
  // origin, so such a record outlives the fix. It must not be drawn.
  test('LB-3: an empty record from before the Overpass check is not trusted', async ({ page }) => {
    // An imported course gets its id at import, so the record is planted for
    // whichever route asks: any route-enrichment read that finds nothing
    // stored is answered with what a pre-#1233 timeout left behind.
    await page.addInitScript(() => {
      const read = Storage.prototype.getItem;
      Storage.prototype.getItem = function (this: Storage, key: string) {
        const stored = read.call(this, key);
        // Any version: the planted record must reach whatever key the app reads.
        const id = /^virtualrow:route-enrichment:v\d+:(.+)$/.exec(key)?.[1];
        if (stored !== null || !id) return stored;
        return JSON.stringify({
          savedAt: Date.now(),
          data: {
            routeId: id,
            elevations: [],
            segmentProfiles: [],
            waterBodyType: 'river',
            waterWidthMeters: 40,
            source: 'network',
            enrichmentSource: 'osm',
            waterDetection: { shares: {}, water: 0, land: 0, unknown: 10 },
          },
        });
      };
    });
    await openCharles(page, () => false);
    await startRow(page);
    // Asked again (Overpass is down here), so the rower is told and offered Retry.
    const notice = page.getByTestId('map-data-unavailable');
    await expect(notice).toBeVisible({ timeout: 30_000 });
    await expect(notice).toContainText(/map data unavailable/i);
  });
});
