import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * #1598 — the Routes map's Map / Terrain / Satellite layers.
 *
 * No live tile network in CI (FR7): every request to the OSM and EOX tile
 * hosts is answered here with a 1×1 PNG, or refused, and counted.
 */

const EOX = /^https:\/\/tiles\.maps\.eox\.at\//;
const OSM = /^https:\/\/tile\.openstreetmap\.org\//;

/** A valid 1×1 PNG: MapLibre decodes it like a real tile. */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

interface TileLog {
  eox: string[];
  osm: string[];
}

async function stubTiles(page: Page, opts: { blockEox?: boolean } = {}): Promise<TileLog> {
  const log: TileLog = { eox: [], osm: [] };
  await page.route(EOX, (route) => {
    log.eox.push(route.request().url());
    return opts.blockEox
      ? route.abort('failed')
      : route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX });
  });
  await page.route(OSM, (route) => {
    log.osm.push(route.request().url());
    return route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX });
  });
  return log;
}

/** Signed-in-equivalent Routes screen: the online tile map, not the guest outlines. */
async function asTester(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
}

async function openRoutesMap(page: Page) {
  await page.goto('/virtualrow/app/search');
  await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');
  // Charles River, so the map asks for tiles at a useful zoom.
  await page.evaluate(() => window.__ROUTE_OVERVIEW_JUMP?.(-71.125, 42.366, 13));
}

const layerButton = (page: Page, layer: string) => page.getByTestId(`route-map-layer-${layer}`);

for (const viewport of [
  { name: 'desktop', width: 1280, height: 800 },
  { name: 'mobile', width: 390, height: 844 },
]) {
  test(`AC1: the layer switcher works on ${viewport.name} and survives a reload (#1598)`, async ({ page }) => {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await asTester(page);
    const tiles = await stubTiles(page);
    await openRoutesMap(page);

    // D2: Terrain by default, drawn from EOX terrain-light in {z}/{y}/{x} order.
    await expect(layerButton(page, 'terrain')).toHaveAttribute('aria-pressed', 'true');
    await expect
      .poll(() => tiles.eox.filter((u) => u.includes('/terrain-light_3857/default/g/')).length)
      .toBeGreaterThan(0);
    await expect(page.getByTestId('route-overview-attribution')).toContainText('Rendering © EOX');

    await layerButton(page, 'satellite').click();
    await expect(layerButton(page, 'satellite')).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => tiles.eox.some((u) => u.includes('/s2cloudless_3857/'))).toBe(true);
    await expect.poll(() => tiles.eox.some((u) => u.includes('/overlay_bright_3857/'))).toBe(true);
    await expect(page.getByTestId('route-overview-attribution')).toContainText(
      'Contains modified Copernicus Sentinel data 2016',
    );

    await page.reload();
    await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');
    await expect(layerButton(page, 'satellite')).toHaveAttribute('aria-pressed', 'true');

    await layerButton(page, 'map').click();
    await expect(page.getByTestId('route-map-layers')).toHaveAttribute('data-active-layer', 'map');
    await expect.poll(() => tiles.osm.length).toBeGreaterThan(0);
  });
}

test('AC5: with the EOX host blocked the map falls back to OSM, with no console errors (#1598)', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (m) => {
    // The browser's own network line for the refused request is not the app's.
    if (m.type() === 'error' && !/Failed to load resource/i.test(m.text())) consoleErrors.push(m.text());
  });
  page.on('pageerror', (e) => consoleErrors.push(e.message));

  await asTester(page);
  const tiles = await stubTiles(page, { blockEox: true });
  await openRoutesMap(page);

  await expect.poll(() => tiles.eox.length).toBeGreaterThan(0);
  await expect(page.getByTestId('route-map-layers')).toHaveAttribute('data-active-layer', 'map');
  await expect.poll(() => tiles.osm.length).toBeGreaterThan(0);
  await expect(page.getByTestId('route-overview-attribution')).toContainText('OpenStreetMap contributors');
  // The pins still work on the fallback map.
  await expect(page.locator('[data-testid="route-pin"], [data-testid="route-cluster"]').first()).toBeVisible();
  expect(consoleErrors).toEqual([]);
});

test('AC4: a guest makes zero requests to the EOX or OSM tile hosts (#1598 FR5)', async ({ page }) => {
  const tiles = await stubTiles(page);
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('route-overview-credit')).toBeVisible();
  await expect(page.getByTestId('route-map-layers')).toHaveCount(0);
  expect(tiles).toEqual({ eox: [], osm: [] });
});
