import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * The browser's Back and Forward on the Routes map. Zooming in is a history
 * step: Back returns to the previous map view and stays on the Routes page,
 * Forward redoes the zoom, and only Back from the opening view leaves the page.
 */

/** A valid 1×1 PNG: no live tile network in CI, so every tile is answered here. */
const PNG_1PX = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });
  await page.route(/^https:\/\/(tiles\.maps\.eox\.at|tile\.openstreetmap\.org)\//, (route) =>
    route.fulfill({ status: 200, contentType: 'image/png', body: PNG_1PX }),
  );
});

const map = (page: Page) => page.getByTestId('route-overview-map');

async function mapZoom(page: Page): Promise<number> {
  return Number(await map(page).getAttribute('data-map-zoom'));
}

/** Wait for the map to settle on a zoom other than `from`, and return it. */
async function zoomChangedFrom(page: Page, from: number): Promise<number> {
  await expect.poll(() => mapZoom(page)).not.toBeCloseTo(from, 1);
  return mapZoom(page);
}

test('Back and Forward step through map zooms on the Routes page', async ({ page }) => {
  await page.goto('/virtualrow/app/');
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');
  await expect(map(page)).toHaveAttribute('data-map-zoom', /\d/);
  const opening = await mapZoom(page);

  // Step 1: a cluster click zooms in.
  const cluster = page.locator('[data-testid="route-cluster"]').first();
  await expect(cluster).toBeVisible();
  await cluster.click();
  const afterCluster = await zoomChangedFrom(page, opening);
  expect(afterCluster).toBeGreaterThan(opening);

  // Step 2: a scroll-wheel zoom on the map.
  const box = await map(page).boundingBox();
  if (!box) throw new Error('route map has no box');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -600);
  const afterWheel = await zoomChangedFrom(page, afterCluster);
  expect(afterWheel).toBeGreaterThan(afterCluster);

  // Back undoes one zoom at a time and stays on the Routes page.
  await page.goBack();
  await expect.poll(() => mapZoom(page)).toBeCloseTo(afterCluster, 1);
  await expect(page).toHaveURL(/\/virtualrow\/app\/search/);

  await page.goBack();
  await expect.poll(() => mapZoom(page)).toBeCloseTo(opening, 1);
  await expect(page).toHaveURL(/\/virtualrow\/app\/search/);

  // Forward redoes them.
  await page.goForward();
  await expect.poll(() => mapZoom(page)).toBeCloseTo(afterCluster, 1);
  await page.goForward();
  await expect.poll(() => mapZoom(page)).toBeCloseTo(afterWheel, 1);
  await expect(page).toHaveURL(/\/virtualrow\/app\/search/);

  // Back past the opening view leaves for the page before.
  await page.goBack();
  await page.goBack();
  await page.goBack();
  await expect(page).not.toHaveURL(/\/search/);
});

test('a pan does not add a Back step', async ({ page }) => {
  await page.goto('/virtualrow/app/');
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');
  await expect(map(page)).toHaveAttribute('data-map-zoom', /\d/);
  const opening = await mapZoom(page);

  const box = await map(page).boundingBox();
  if (!box) throw new Error('route map has no box');
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 120, cy + 40, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => mapZoom(page)).toBeCloseTo(opening, 1);

  await page.goBack();
  await expect(page).not.toHaveURL(/\/search/);
});
