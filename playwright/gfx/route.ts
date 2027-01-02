/**
 * GFX_ROUTE — ride a recorded rownative course in the lab instead of the demo
 * route (docs/graphics-quality-lab.md). The course and its OSM features come
 * from the fixtures the unit tests use, so a run is the same every time and
 * needs no network: `src/__tests__/fixtures/rownative/<id>.json` and the
 * recorded Overpass elements in `src/__tests__/fixtures/osm/<id>.json`.
 * Course 1 is Lake Quinsigamond, a lake with islands: its water draws through
 * the polygon-water pass, which the demo river never reaches.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { isOverpassUrl } from '../tests/helpers/overpass';

const FIXTURES = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../src/__tests__/fixtures');

/** The level the elevation stand-in gives every point (Lake Quinsigamond is at about 110 m). */
const FLAT_ELEVATION_M = 110;

/** The signed-in rower the lab rides as: a placeholder, never a real account. */
const GFX_ATHLETE = { id: 'i1', name: 'Gfx Lab', email: 'gfx-lab@example.com' };

/** The rownative ids that have both recordings. */
export const gfxRoutes = (): string[] =>
  fs.readdirSync(path.join(FIXTURES, 'osm'))
    .filter((f) => f.endsWith('.json') && fs.existsSync(path.join(FIXTURES, 'rownative', f)))
    .map((f) => f.slice(0, -5));

/** Serve course `id`, its OSM recording and a flat elevation. */
/**
 * The course's published landscape bundle (#1181): terrain, land cover and
 * built form, as a rower on the course gets them. A local build reads the
 * landscape from bundles alone (the offline service behind the test seams),
 * so without one the lab drew the invented backdrop ring. 1-2 MB a course,
 * so it is fetched once from the deploy into reports/gfx/.cache (ignored),
 * not committed. GFX_LANDSCAPE=0 rides without it.
 */
const LANDSCAPE_ORIGIN = 'https://maximum-trainer.github.io/virtualrow/landscape/v1/';
const LANDSCAPE_CACHE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../reports/gfx/.cache');

/** `name` from the deploy's bundle folder, fetched once into the cache; null when it cannot be had. */
async function publishedLandscapeFile(name: string): Promise<string | null> {
  // GFX_LANDSCAPE_DIR=<dir>: bundles baked here first, to see a course as the next bake will give it.
  const baked = process.env.GFX_LANDSCAPE_DIR ? path.join(process.env.GFX_LANDSCAPE_DIR, name) : null;
  if (baked !== null && fs.existsSync(baked)) return fs.readFileSync(baked, 'utf8');
  const file = path.join(LANDSCAPE_CACHE, `landscape-${name}`);
  if (!fs.existsSync(file)) {
    const response = await fetch(`${LANDSCAPE_ORIGIN}${name}`).catch(() => null);
    if (!response?.ok) return null;
    fs.mkdirSync(LANDSCAPE_CACHE, { recursive: true });
    fs.writeFileSync(file, await response.text());
  }
  return fs.readFileSync(file, 'utf8');
}

/** The course's bundle and the index that lists it, or null. */
async function landscapeBundle(id: string): Promise<{ bundle: string; index: string } | null> {
  if (process.env.GFX_LANDSCAPE === '0') return null;
  const bundle = await publishedLandscapeFile(`${encodeURIComponent(id)}.json`);
  const index = await publishedLandscapeFile('index.json');
  return bundle !== null && index !== null ? { bundle, index } : null;
}

/** The import's pinned clock: 2026-12-21, so an imported course always gets the same id. */
const GFX_IMPORT_NOW = Date.UTC(2026, 11, 21);

export async function serveGfxRoute(page: Page, id: string): Promise<void> {
  if (!gfxRoutes().includes(id)) throw new Error(`GFX_ROUTE: no recorded course ${id} (have ${gfxRoutes().join(', ')})`);
  // The course as the mirror serves it today: `<id>-path.json` where the
  // course has since gained a traced path (277), so the line, and the
  // published bundle keyed to it, are the ones a rower gets.
  const withPath = path.join(FIXTURES, 'rownative', `${id}-path.json`);
  const course = fs.readFileSync(fs.existsSync(withPath) ? withPath : path.join(FIXTURES, 'rownative', `${id}.json`), 'utf8');
  const osm = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'osm', `${id}.json`), 'utf8')) as { elements: unknown[] };
  await page.addInitScript((athlete) => {
    // A guest rides only pre-baked bundles (#1574) and gets the fallback for
    // any other course: sign in, as lake-offline.spec.ts does (a seeded user
    // and refresh token; the token endpoint is stubbed below).
    (window as unknown as { __AUTH_USER?: unknown }).__AUTH_USER = athlete;
    sessionStorage.setItem('vr_auth_user', JSON.stringify(athlete));
    sessionStorage.setItem('vr_auth_refresh_token', 'gfx-refresh-token');
    // The crash-watch fixture refuses the map hosts; Overpass is answered
    // below, so let enrichment ask. Lake outlines on, as the debug panel does.
    (window as unknown as { __E2E_ENRICHMENT_NETWORK?: boolean }).__E2E_ENRICHMENT_NETWORK = true;
    (window as unknown as { __VIRTUALROW_LAKE_OUTLINES?: boolean }).__VIRTUALROW_LAKE_OUTLINES = true;
    localStorage.setItem('virtualrow:debug:lakeOutlines', 'true');
    // A local build reads landscape bundles only when asked (#1181).
    (window as unknown as { __E2E_LANDSCAPE_BUNDLES?: boolean }).__E2E_LANDSCAPE_BUNDLES = true;
    // `importGfxRoute` pins `Date.now` while it imports (see there).
    const realNow = Date.now.bind(Date);
    Date.now = () => (window as unknown as { __GFX_PIN_NOW?: number }).__GFX_PIN_NOW ?? realNow();
  }, GFX_ATHLETE);
  await page.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'gfx-access-token', expires_in: 3600, token_type: 'Bearer', athlete_id: 1 }),
    }),
  );
  await page.route(`**/rownative/courses/**/${id}.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: course }),
  );
  await page.route('**/rownative.icu/api/**', (route) => route.abort());
  const landscape = await landscapeBundle(id);
  if (landscape !== null) {
    await page.route('**/landscape/v1/index.json', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: landscape.index }),
    );
    await page.route(`**/landscape/v1/${id}.json`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: landscape.bundle }),
    );
    // The 30 m terrain (`terrain-heightmap`): the deploy's, or the recorded one until it has any.
    await page.route(`**/landscape/v1/${id}.terrain.json`, async (route) => {
      const recorded = path.join(FIXTURES, 'terrain', `${id}.json`);
      const terrain = process.env.GFX_TERRAIN === '0' ? null
        : (await publishedLandscapeFile(`${id}.terrain.json`)) ?? (fs.existsSync(recorded) ? fs.readFileSync(recorded, 'utf8') : null);
      return terrain === null ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, contentType: 'application/json', body: terrain });
    });
    // The buildings seen from the course (`seen-buildings`).
    await page.route(`**/landscape/v1/${id}.buildings.json`, async (route) => {
      const buildings = await publishedLandscapeFile(`${id}.buildings.json`);
      return buildings === null ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, contentType: 'application/json', body: buildings });
    });
    // A course longer than the chunking length keeps its scenery in chunks
    // (<id>.c<n>.json): without them the lab rode it bare.
    await page.route(new RegExp(`/landscape/v1/${id}\\.c\\d+\\.json$`), async (route) => {
      const name = new URL(route.request().url()).pathname.split('/').pop() ?? '';
      const chunk = await publishedLandscapeFile(name);
      return chunk === null ? route.fulfill({ status: 404, body: '' }) : route.fulfill({ status: 200, contentType: 'application/json', body: chunk });
    });
  }
  // Enrichment fails as a whole without elevations: answer Open-Meteo with a
  // flat lake level, one value per point asked.
  await page.route('**/api.open-meteo.com/v1/elevation**', (route) => {
    const count = (new URL(route.request().url()).searchParams.get('latitude') ?? '').split(',').filter((v) => v !== '').length;
    return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ elevation: Array.from({ length: count }, () => FLAT_ELEVATION_M) }) });
  });
  const headers = { 'Access-Control-Allow-Origin': '*' };
  // The fixture is the water query only: no bridges, buildings or land use.
  // Where the ride's coordinates do not match the bundle's key, enrichment
  // asks Overpass, and a course drawn from the fixture alone has no bridges
  // (course 61 rowed under none). The bundle's scenery elements are the
  // same Overpass elements, so they join the answer.
  const bundleScenery = ((): unknown[] => {
    if (landscape === null) return [];
    const parsed = JSON.parse(landscape.bundle) as { scenery?: unknown };
    return Array.isArray(parsed.scenery) ? parsed.scenery : [];
  })();
  const body = JSON.stringify({ elements: [...osm.elements, ...bundleScenery] });
  await page.route((url) => isOverpassUrl(url), (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', headers, body }),
  );
}

/**
 * Import course `id` through the Routes screen; the demo then rows it. On a
 * narrow page "Routes" sits in the menu, so the import runs wide and the
 * shot's own size comes back before the ride starts.
 */
export async function importGfxRoute(page: Page, id: string, viewport: { width: number; height: number }): Promise<void> {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('./');
  await page.getByRole('button', { name: 'Routes', exact: true }).click();
  await page.getByLabel('Rownative course import').waitFor({ state: 'visible' });
  await page.getByLabel('Rownative course ID or link').fill(id);
  // An imported course's id is the time of the import, and the scenery's
  // seeds come from the id: unpinned, every capture dressed the banks
  // differently (reports/gfx/dbg2). Pin the clock for the import alone.
  await page.evaluate((now) => {
    (window as unknown as { __GFX_PIN_NOW?: number }).__GFX_PIN_NOW = now;
  }, GFX_IMPORT_NOW);
  await page.getByRole('button', { name: /^Import$/ }).click();
  // A course the importer declines (course 175: it starts and finishes in
  // the same place and has no traced path) shows why at once: say so,
  // instead of timing out on the overlay a minute later.
  const declined = page.getByRole('region', { name: 'Rownative course import' }).getByRole('alert');
  const overlay = page.locator('.route-map-info-overlay h2');
  await expect(overlay.or(declined)).toBeVisible({ timeout: 60_000 });
  if (await declined.isVisible()) throw new Error(`GFX_ROUTE=${id}: the importer declined it: ${(await declined.innerText()).trim()}`);
  await page.evaluate(() => {
    delete (window as unknown as { __GFX_PIN_NOW?: number }).__GFX_PIN_NOW;
  });
  await waitForMapData(page);
  await page.setViewportSize(viewport);
}

/**
 * Hold the ride until the course's map data is all in: its traced line, its
 * enrichment and a long course's chunks (`RoutesStore.mapDataPending`). Test
 * mode does not rebuild the scene when they land late (#753 FR5), so without
 * this each shot kept whichever scene won the race: on course 237 with or
 * without its bridges and buildings, 150 k or 800 k triangles.
 */
async function waitForMapData(page: Page): Promise<void> {
  const deadline = Date.now() + 120_000;
  let quiet = 0;
  while (Date.now() < deadline && quiet < 8) {
    const pending = await page.evaluate(
      () => (window as unknown as { __ROUTE_MAP_DATA_PENDING?: () => number }).__ROUTE_MAP_DATA_PENDING?.() ?? 0,
    );
    quiet = pending === 0 ? quiet + 1 : 0;
    await page.waitForTimeout(250);
  }
}
