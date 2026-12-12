// @vitest-environment node
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { RownativeService } from '../lib/adapters/rownativeService';
import { RouteService } from '../lib/adapters/routeService';
import { OsmWaterwayPathProvider } from '../lib/adapters/osmWaterwayPathProvider';
import { WaterwayPathCache } from '../lib/adapters/waterwayPathCache';
import type { WaterwayPathProvider } from '../lib/adapters/rownativeGeometry';
import { coordinatesKey, type LandscapeBundleWaterway } from '../lib/adapters/landscapeBundle';

/**
 * #1181 — `playwright/tests/landscape-bundles.spec.ts` imports course 142
 * with Overpass down and serves a bundle for it. That bundle's waterway line
 * and coordinates key must be the ones the app's own import produces, or the
 * spec would quietly go live. This runs the import exactly as the bake does
 * (vendored course file, the Charles demo's recorded water answer standing in
 * for Overpass) and checks the committed fixture still matches.
 *
 * After a change to the import or resampling: UPDATE_LANDSCAPE_FIXTURE=1 npx vitest run src/__tests__/landscapeBundleE2eFixture.test.ts
 */
const ROOT = process.cwd();
const FIXTURE = join(ROOT, 'playwright/fixtures/landscape-bundles/142-line.json');

interface LineFixture {
  courseId: '142';
  coordinatesKey: string;
  waterway: LandscapeBundleWaterway;
}

const importLine = async (): Promise<LineFixture> => {
  const course = readFileSync(join(ROOT, 'vendored/rownative-142.json'), 'utf8');
  const water = readFileSync(join(ROOT, 'public/assets/rownative/charles-demo-osm-water.json'), 'utf8');
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (/\/142\.json$/.test(url)) return new Response(course, { status: 200 });
    if (/overpass/.test(url)) return new Response(water, { status: 200, headers: { 'Content-Type': 'application/json' } });
    throw new TypeError(`offline: ${url}`);
  }) as typeof fetch;
  const osm = new OsmWaterwayPathProvider(fetchImpl);
  let waterway: LandscapeBundleWaterway | null = null;
  const recording: WaterwayPathProvider = {
    waterAround: (gates) => osm.waterAround?.(gates) ?? null,
    async findPath(gates, options) {
      const path = await osm.findPath(gates, options);
      waterway = path && path.length >= 2 ? { gatesKey: coordinatesKey(gates), path } : null;
      return path;
    },
  };
  const routes = new RouteService();
  const service = new RownativeService(fetchImpl, (data) => routes.importRouteFromRownative(data), recording, {
    replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
  });
  const imported = await service.importCourseById('142');
  await service.geometrySettled(imported.id);
  const line = routes.getRouteById(imported.id)!;
  expect(line.geometrySource).toBe('osm-derived');
  expect(waterway).not.toBeNull();
  return { courseId: '142', coordinatesKey: coordinatesKey(line.coordinates), waterway: waterway! };
};

describe('the course-142 line the landscape-bundles e2e spec serves (#1181)', () => {
  it('is the line the app imports', async () => {
    const line = await importLine();
    if (process.env['UPDATE_LANDSCAPE_FIXTURE'] === '1' || !existsSync(FIXTURE)) {
      writeFileSync(FIXTURE, `${JSON.stringify(line)}\n`);
    }
    const committed = JSON.parse(readFileSync(FIXTURE, 'utf8')) as LineFixture;
    expect(committed.coordinatesKey).toBe(line.coordinatesKey);
    expect(committed.waterway.gatesKey).toBe(line.waterway.gatesKey);
    expect(committed.waterway.path).toEqual(line.waterway.path);
  }, 60_000);
});
