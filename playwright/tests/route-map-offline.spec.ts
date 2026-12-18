import { test, expect, type Page } from '../fixtures/crash-watch';
import { installRideHarness, startDemoRide } from './helpers/engineRide';

/**
 * #738 FR2/FR3 — with no map tiles, the route map is still a map.
 *
 * Scenario: offline map is still a map
 *   Given the Row screen with all tile requests blocked
 *   Then the map canvas contains a water-coloured region along the route
 *   And start/finish labels
 *
 * The 2D route map has no tile source at all (the demo route and guests need
 * no external map data), so blocking the tile hosts only proves that. The
 * labels are canvas text; the component lists the ones it drew in
 * `data-labels`.
 */

/** `ROUTE_MAP_COLOURS.water` in routeMapDraw.ts. */
const WATER = [0x4f, 0x97, 0xc9];

const blockTiles = (page: Page) =>
  page.route(/tile\.openstreetmap\.org|\/\d+\/\d+\/\d+\.(png|pbf|mvt)/, (r) => r.abort());

/** Share of the canvas's pixels within 14 of the water colour on each channel. */
const waterShare = (page: Page, selector: string) =>
  page.evaluate(
    ({ selector, water }) => {
      const canvas = document.querySelector(selector) as HTMLCanvasElement | null;
      const ctx = canvas?.getContext('2d');
      if (!canvas || !ctx || canvas.width === 0 || canvas.height === 0) return 0;
      const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let hits = 0;
      for (let i = 0; i < data.length; i += 4) {
        if (
          Math.abs(data[i] - water[0]) <= 14 &&
          Math.abs(data[i + 1] - water[1]) <= 14 &&
          Math.abs(data[i + 2] - water[2]) <= 14
        ) {
          hits += 1;
        }
      }
      return hits / (data.length / 4);
    },
    { selector, water: WATER },
  );

test('the route preview draws water and start/finish labels with tiles blocked (#738 FR2)', async ({
  page,
}) => {
  await blockTiles(page);
  await page.goto('./');
  const map = page.locator('.map-container .route-map');
  await expect(map).toBeVisible({ timeout: 20_000 });
  await expect(map).toHaveAttribute('data-labels', /Start/);
  await expect.poll(() => waterShare(page, '.map-container .route-map canvas')).toBeGreaterThan(0.005);
});

test('the ride minimap draws the same water and labels (#738 FR3)', async ({ page }) => {
  await blockTiles(page);
  await installRideHarness(page);
  await startDemoRide(page);
  const minimap = page.locator('.activity-map-overlay .route-map');
  await expect(minimap).toBeVisible({ timeout: 30_000 });
  await expect(minimap).toHaveAttribute('data-labels', /Start/);
  await expect
    .poll(() => waterShare(page, '.activity-map-overlay .route-map canvas'), { timeout: 15_000 })
    .toBeGreaterThan(0.005);
});

/**
 * #1519 (UX-11) FR4 — a guest's Routes map draws land from the bundled
 * outlines (Natural Earth, `world-low.geojson`), not plain sea. Three land
 * points and three sea points are put at the map's centre in turn and the
 * pixel there is read from a screenshot (the WebGL canvas keeps no drawing
 * buffer to read back).
 */
const LAND = [0xee, 0xf0, 0xe6];
const SEA = [0xa9, 0xcf, 0xe0];
const LAND_POINTS: Array<[string, number, number]> = [
  ['Madrid', -3.7, 40.4],
  ['Kansas', -98.5, 38.5],
  ['central Australia', 134, -25],
];
const SEA_POINTS: Array<[string, number, number]> = [
  ['mid Atlantic', -40, 30],
  ['south Pacific', -130, -30],
  ['Indian Ocean', 80, -20],
];

async function centrePixel(page: Page): Promise<number[]> {
  const box = await page.getByTestId('route-overview-map').boundingBox();
  if (!box) return [];
  const png = await page.screenshot({
    clip: { x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), width: 1, height: 1 },
  });
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = 1;
    c.height = 1;
    const ctx = c.getContext('2d')!;
    ctx.drawImage(img, 0, 0);
    return Array.from(ctx.getImageData(0, 0, 1, 1).data.slice(0, 3));
  }, png.toString('base64'));
}

const near = (px: number[], rgb: number[]) => px.length === 3 && px.every((v, i) => Math.abs(v - rgb[i]!) <= 12);

test('a guest Routes map draws land and sea from the bundled outlines (#1519 FR2/FR4)', async ({ page }) => {
  const workerErrors: string[] = [];
  page.on('console', (m) => {
    if (/Worker failed to load/i.test(m.text())) workerErrors.push(m.text());
  });
  page.on('pageerror', (e) => {
    if (/Worker failed to load/i.test(e.message)) workerErrors.push(e.message);
  });
  await blockTiles(page);
  await page.goto('/virtualrow/app/search', { waitUntil: 'networkidle' });
  await expect(page.getByTestId('route-overview-credit')).toBeVisible();
  await page.waitForFunction(() => typeof window.__ROUTE_OVERVIEW_JUMP === 'function');

  for (const [name, lng, lat] of LAND_POINTS) {
    await page.evaluate(({ lng, lat }) => window.__ROUTE_OVERVIEW_JUMP?.(lng, lat, 4), { lng, lat });
    await expect.poll(async () => near(await centrePixel(page), LAND), { message: `land at ${name}`, timeout: 15_000 }).toBe(true);
  }
  for (const [name, lng, lat] of SEA_POINTS) {
    await page.evaluate(({ lng, lat }) => window.__ROUTE_OVERVIEW_JUMP?.(lng, lat, 4), { lng, lat });
    await expect.poll(async () => near(await centrePixel(page), SEA), { message: `sea at ${name}`, timeout: 15_000 }).toBe(true);
  }
  expect(workerErrors).toEqual([]);
});
