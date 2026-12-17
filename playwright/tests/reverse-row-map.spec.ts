// #1476 FR6 — a row started in reverse: the in-row map's Start sits at the
// route's forward finish, and the rower's marker grows from there. Reads the
// map's `data-start` / `data-marker` (lat,lng) rather than pixels, so it runs
// on SwiftShader: the row itself does not need the engine.
import { test, expect, type Page } from '../fixtures/crash-watch';
import { startDemoRide } from './helpers/engineRide';

type LatLng = { lat: number; lng: number };

const parse = (v: string | null): LatLng | null => {
  if (!v) return null;
  const [lat, lng] = v.split(',').map(Number);
  return lat === undefined || lng === undefined ? null : { lat, lng };
};

/** Equirectangular metres: plenty for a few hundred metres on one river. */
const metres = (a: LatLng, b: LatLng): number => {
  const k = 111_320;
  const dx = (b.lng - a.lng) * k * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  const dy = (b.lat - a.lat) * k;
  return Math.hypot(dx, dy);
};

async function pickCharles(page: Page, direction: 'forward' | 'reverse'): Promise<void> {
  await page.goto('./search');
  const title = page.getByTestId('route-item-title').filter({ hasText: /Charles/i }).first();
  await expect(title).toBeVisible({ timeout: 15_000 });
  await title.click();
  const dialog = page.getByTestId('route-config-dialog');
  await expect(dialog).toBeVisible({ timeout: 15_000 });
  await dialog.getByTestId(`route-config-direction-${direction}`).check();
  await dialog.getByTestId('route-config-dialog-start').click();
  await page.waitForURL(/\/app\/?$/, { timeout: 15_000 });
}

test('#1476 FR6 reverse row: in-row map starts at the reverse start and the marker grows from it', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    (window as unknown as { __PLAYWRIGHT_TESTING?: boolean }).__PLAYWRIGHT_TESTING = true;
  });

  // Forward first, to learn both ends of the route from the home preview.
  await pickCharles(page, 'forward');
  const home = page.locator('.map-container .route-map');
  await expect(home).toHaveAttribute('data-direction', 'forward', { timeout: 15_000 });
  const forwardStart = parse(await home.getAttribute('data-start'));
  expect(forwardStart).not.toBeNull();

  await pickCharles(page, 'reverse');
  await expect(home).toHaveAttribute('data-direction', 'reverse', { timeout: 15_000 });
  const reverseStart = parse(await home.getAttribute('data-start'));
  expect(reverseStart).not.toBeNull();
  // The reverse start is the other end of the route.
  expect(metres(forwardStart!, reverseStart!)).toBeGreaterThan(500);

  await startDemoRide(page, { inApp: true });
  const rowMap = page.locator('.activity-map-overlay .route-map');
  await expect(rowMap).toHaveAttribute('data-direction', 'reverse', { timeout: 20_000 });
  await expect(rowMap).toHaveAttribute('data-labels', /Start/);
  expect(parse(await rowMap.getAttribute('data-start'))).toEqual(reverseStart);

  // The marker appears once the demo has rowed a little, near the reverse
  // start and far from the forward one.
  await expect(rowMap).toHaveAttribute('data-marker', /,/, { timeout: 60_000 });
  const marker = parse(await rowMap.getAttribute('data-marker'));
  expect(marker).not.toBeNull();
  const fromReverse = metres(reverseStart!, marker!);
  const fromForward = metres(forwardStart!, marker!);
  expect(fromReverse).toBeLessThan(fromForward);
  expect(fromReverse).toBeLessThan(400);
});
