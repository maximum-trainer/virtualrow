import { test, expect } from '../fixtures/crash-watch';
import { expectSceneAlive } from '../utils/scene-health';

/**
 * #1203 — bundled demo route is rownative course 142 (Charles River — DeWolfe
 * to Soldiers Field Rev F). A signed-out guest row must not reach any map /
 * enrichment / rownative host; everything the route needs ships in the bundle.
 *
 * The `enrichmentOffline` fixture in `crash-watch.ts` already refuses the
 * enrichment hosts; this spec adds explicit refusals for the OSM tile hosts,
 * the rownative mirror, and biketerra, and asserts no request even hit the
 * network for any of them.
 */

const FORBIDDEN_HOSTS = [
  /^https:\/\/overpass-api\.de\//,
  /^https:\/\/overpass\.kumi\.systems\//,
  /^https:\/\/api\.open-meteo\.com\//,
  /^https:\/\/api\.opentopodata\.org\//,
  /^https:\/\/tile\.openstreetmap\.org\//,
  /^https:\/\/tiles\.openfreemap\.org\//,
  /^https:\/\/raw\.githubusercontent\.com\/rownative\//,
  /^https:\/\/biketerra\.com\//,
  /^https:\/\/www\.biketerra\.com\//,
];

test.describe('#1203 — bundled Charles River demo route', () => {
  test('DC-1: demo row makes zero requests to any map / enrichment host', async ({ page }) => {
    const touched: string[] = [];
    await page.route('**', (route) => {
      const url = route.request().url();
      if (FORBIDDEN_HOSTS.some((re) => re.test(url))) {
        touched.push(url);
        return route.abort('failed');
      }
      return route.continue();
    });

    await page.goto('./');

    await expect(page.locator('.route-map-info-overlay h2')).toContainText(
      'Charles River - DeWolfe to Soldiers Field Rev F',
    );

    // Start the demo and let the scene boot.
    await page.locator('.btn-try-demo').click();
    await expect(page.locator('.activity-view')).toBeVisible({ timeout: 20_000 });
    await expectSceneAlive(page, 'the Charles demo row');

    // Give the enrichment pipeline a tick in case it tries to run anyway.
    await page.waitForTimeout(500);

    expect(
      touched,
      `Guest demo row reached forbidden hosts:\n${touched.join('\n')}`,
    ).toEqual([]);
  });

  test('DC-2: the bundled route metadata matches rownative course 142', async ({ page }) => {
    await page.goto('./');
    const pinned = await page.evaluate(() => (window as unknown as {
      __SELECTED_ROUTE?: { id: string; name: string; distanceKm: number };
    }).__SELECTED_ROUTE);
    expect(pinned?.id).toBe('1');
    expect(pinned?.name).toBe('Charles River - DeWolfe to Soldiers Field Rev F');
    // Gate chain densified at 50 m traces ~4.7 km.
    expect(pinned?.distanceKm ?? 0).toBeGreaterThan(4.5);
    expect(pinned?.distanceKm ?? 0).toBeLessThan(4.9);
  });
});
