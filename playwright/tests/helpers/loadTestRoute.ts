import { expect, type Page } from '@playwright/test';

/**
 * Load a synthetic course through the `__TEST_LOAD_ROUTE` seam and wait for the
 * Row screen to show it (#1202). Routes otherwise come only from rownative.icu,
 * so the long-route specs can no longer upload a GeoJSON file.
 *
 * `lngLat` is GeoJSON order, `[lng, lat]`, as the old upload took it.
 */
export async function loadTestRoute(
  page: Page,
  name: string,
  lngLat: number[][],
  timeout = 30_000,
): Promise<void> {
  await page.waitForFunction(() => typeof (window as unknown as { __TEST_LOAD_ROUTE?: unknown }).__TEST_LOAD_ROUTE === 'function', undefined, { timeout });
  await page.evaluate(
    ([routeName, coords]) =>
      (window as unknown as { __TEST_LOAD_ROUTE: (n: string, c: number[][]) => string }).__TEST_LOAD_ROUTE(routeName, coords),
    [name, lngLat] as const,
  );
  await expect(page.locator('.route-map-info-overlay h2')).toContainText(name, { timeout });
}
