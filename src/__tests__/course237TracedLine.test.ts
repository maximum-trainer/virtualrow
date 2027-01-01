/**
 * #1744 — course 237 (Head of the Lake, Seattle) rows the line its bundle
 * was baked for.
 *
 * The bake walked the waterway through the Montlake Cut and kept that line;
 * the app, judging the same course, asked for the bundle's water with its
 * gates in the order the course file lists them (WP1 and WP3 last), missed
 * it, and kept the straight gate chain, which crosses land at about 45 %
 * of the course. The bundle's scenery then sat round a line the boat was
 * not on.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { RownativeService } from '../lib/adapters/rownativeService';
import { RouteService } from '../lib/adapters/routeService';
import { WaterwayPathCache } from '../lib/adapters/waterwayPathCache';
import { resolveCourseGeometry } from '../lib/adapters/rownativeGeometry';
import { LAND_CROSSING_MIN_M, longestLandRunMeters } from '../lib/adapters/landCrossings';
import { coordinatesKey, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { LandscapeBundleSource } from '../lib/adapters/landscapeBundleLoader';
import type { Coordinate } from '../lib/types/index';

const COURSE_RAW = readFileSync(join(process.cwd(), 'src/__tests__/fixtures/rownative/237.json'), 'utf8');
const COURSE = JSON.parse(COURSE_RAW) as { polygons: { order: number; points: { lat: number; lon: number }[] }[] };
const WATER = (JSON.parse(readFileSync(join(process.cwd(), 'src/__tests__/fixtures/osm/237.json'), 'utf8')) as { elements: unknown[] }).elements;

/** The waterway walk the 2027-01-01 bake kept for course 237 (gates 5:052d2dba). */
const TRACED: Coordinate[] = [
  { lat: 47.649065286810476, lng: -122.32679954579974 },
  { lat: 47.6499556353535, lng: -122.32726593377068 },
  { lat: 47.6500792, lng: -122.3271782 },
  { lat: 47.6508848, lng: -122.326691 },
  { lat: 47.6512659, lng: -122.3264259 },
  { lat: 47.6516397, lng: -122.3259463 },
  { lat: 47.6526895, lng: -122.3242331 },
  { lat: 47.6528603, lng: -122.3236397 },
  { lat: 47.653019859561226, lng: -122.32295674258025 },
  { lat: 47.65268441769133, lng: -122.32229062489988 },
  { lat: 47.65313391046613, lng: -122.32178783710167 },
  { lat: 47.6531515, lng: -122.3216021 },
  { lat: 47.652855, lng: -122.3206175 },
  { lat: 47.6519479, lng: -122.317971 },
  { lat: 47.6509443, lng: -122.3162759 },
  { lat: 47.647786, lng: -122.3112049 },
  { lat: 47.6474107, lng: -122.3100776 },
  { lat: 47.6474055067538, lng: -122.31004775581155 },
  { lat: 47.6472654, lng: -122.3092426 },
  { lat: 47.6472623, lng: -122.3047445 },
  { lat: 47.6472534, lng: -122.3002548 },
  { lat: 47.6472588, lng: -122.2997397 },
  { lat: 47.6472555, lng: -122.2990674 },
  { lat: 47.6472347, lng: -122.2948506 },
  { lat: 47.647236, lng: -122.2933331 },
  { lat: 47.6472401, lng: -122.2886194 },
  { lat: 47.6472406, lng: -122.2879944 },
  { lat: 47.6472485574567, lng: -122.28195966959734 },
  { lat: 47.648557839374114, lng: -122.28002382333432 },
  { lat: 47.6472485574567, lng: -122.28195966959734 },
  { lat: 47.6472406, lng: -122.2879944 },
  { lat: 47.65210410720974, lng: -122.28797183123649 }
];

/** Gate centres in the course's own order, as the bake's walk was asked. */
const orderedCentres = (): Coordinate[] =>
  [...COURSE.polygons]
    .sort((a, b) => a.order - b.order)
    .map(({ points }) => ({
      lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
      lng: points.reduce((s, p) => s + p.lon, 0) / points.length,
    }));

const importWithBundle = async (findLive: () => Promise<Coordinate[] | null>) => {
  const routes = new RouteService();
  const bundle = { courseId: '237', waterway: { gatesKey: '5:052d2dba', path: TRACED }, water: WATER } as unknown as LandscapeBundleV1;
  const bundles: LandscapeBundleSource = { load: async () => ({ bundle, status: 'bundle' as const }) };
  const fetchImpl = (async () => new Response(COURSE_RAW, { status: 200 })) as typeof fetch;
  const service = new RownativeService(fetchImpl, (data) => routes.importRouteFromRownative(data), { findPath: findLive }, {
    replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
    bundles,
  });
  const imported = await service.importCourseById('237');
  await service.geometrySettled(imported.id);
  return routes.getRouteById(imported.id)!;
};

describe('course 237 rows its baked line (#1744)', () => {
  it('names its gates in the course order, the long WP1/WP3 zones included', async () => {
    const geometry = await resolveCourseGeometry(JSON.parse(COURSE_RAW), { osmProvider: null });
    expect(coordinatesKey(geometry.gates)).toBe(coordinatesKey(orderedCentres()));
    expect(coordinatesKey(geometry.gates)).toBe('5:052d2dba');
  });

  it('takes the bundle\'s traced line, judged by the bundle\'s water, without a live walk', async () => {
    const live = vi.fn(async () => null);
    const route = await importWithBundle(live);
    expect(live).not.toHaveBeenCalled();
    expect(route.geometrySource).toBe('osm-derived');
    expect(longestLandRunMeters(route.coordinates, WATER)).toBeLessThanOrEqual(LAND_CROSSING_MIN_M);
  });

  it('the straight gate chain it used to keep crosses land near the Montlake Cut', () => {
    expect(longestLandRunMeters(orderedCentres(), WATER)).toBeGreaterThan(200);
  });
});
