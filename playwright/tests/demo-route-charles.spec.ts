import { test, expect } from '../fixtures/crash-watch';


/**
 * #1203 — bundled demo route is rownative course 142 (Charles River — DeWolfe
 * to Soldiers Field Rev F). A signed-out guest row must not reach any map /
 * enrichment / rownative host; everything the route needs ships in the bundle.
 *
 * The `enrichmentOffline` fixture in `crash-watch.ts` already refuses the
 * enrichment hosts; this spec adds explicit refusals for the OSM tile hosts,
 * the rownative mirror, and biketerra, and asserts no request even hit the
 * network for any of them, while the demo's own baked OSM, elevation and
 * landscape files are read from the app's origin.
 */

const FORBIDDEN_HOSTS = [
  /^https:\/\/overpass-api\.de\//,
  /^https:\/\/overpass\.kumi\.systems\//,
  /^https:\/\/maps\.vk\.com\/osm\/tools\/overpass\//,
  /^https:\/\/overpass\.atownsend\.org\.uk\//,
  /^https:\/\/api\.open-meteo\.com\//,
  /^https:\/\/api\.opentopodata\.org\//,
  /^https:\/\/tile\.openstreetmap\.org\//,
  /^https:\/\/tiles\.maps\.eox\.at\//, // #1598 AC4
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

    const bundled = new Set<string>();
    page.on('request', (request) => {
      const name = /charles-demo-[a-z-]+\.json/.exec(request.url())?.[0];
      if (name) bundled.add(name);
    });

    await page.goto('./');

    await expect(page.locator('.route-map-info-overlay h2')).toContainText(
      'Charles River - DeWolfe to Soldiers Field Rev F',
    );

    // Start the demo and let the row and its map data come up.
    await page.locator('.btn-try-demo').click();
    await expect(page.locator('.activity-view')).toBeVisible({ timeout: 20_000 });
    await page.locator('.rower3d-canvas-container').waitFor({ state: 'visible', timeout: 30_000 });
    await expect
      .poll(() => [...bundled].sort(), { timeout: 30_000 })
      .toEqual([
        'charles-demo-elevation.json',
        'charles-demo-landscape.json',
        'charles-demo-osm-scenery.json',
        'charles-demo-osm-water.json',
      ]);

    // Give the enrichment pipeline a moment in case it tries the network anyway.
    await page.waitForTimeout(1_000);

    expect(
      touched,
      `Guest demo row reached forbidden hosts:\n${touched.join('\n')}`,
    ).toEqual([]);
  });

  test('DC-2: the bundled route metadata matches rownative course 142', async ({ page }) => {
    // __SELECTED_ROUTE is a test seam, published only under __PLAYWRIGHT_TESTING.
    await page.addInitScript(() => {
      (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
    });
    await page.goto('./');
    await page.waitForFunction(() => (window as unknown as { __SELECTED_ROUTE?: unknown }).__SELECTED_ROUTE, null, {
      timeout: 30_000,
    });
    const pinned = await page.evaluate(() => (window as unknown as {
      __SELECTED_ROUTE?: { id: string; name: string; distanceKm: number; geometrySource?: string };
    }).__SELECTED_ROUTE);
    expect(pinned?.id).toBe('1');
    expect(pinned?.name).toBe('Charles River - DeWolfe to Soldiers Field Rev F');
    // The line a signed-in import walks along the river: ~4.9 km, a little
    // longer than rownative's straight gate-to-gate 4,688 m.
    expect(pinned?.geometrySource).toBe('osm-derived');
    expect(pinned?.distanceKm ?? 0).toBeGreaterThan(4.6);
    expect(pinned?.distanceKm ?? 0).toBeLessThan(5.2);
  });
});
