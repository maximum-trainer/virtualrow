/**
 * #1744 — checks a freshly baked bundle must pass before it is written.
 *
 * Course 237 was baked for its walked line through the Montlake Cut, but the
 * app, reading that bundle, kept the straight gate chain: the boat rowed a
 * line the scenery was not laid round, over grass. Two checks catch that:
 *
 *  1. the bundle's walked line stays on the bundle's own water;
 *  2. the app, importing the course from the bundle alone (no network),
 *     ends on the same line the bundle was baked for (`coordinatesKey`).
 */
import { RownativeService } from '../src/lib/adapters/rownativeService';
import { RouteService } from '../src/lib/adapters/routeService';
import { WaterwayPathCache } from '../src/lib/adapters/waterwayPathCache';
import { LAND_CROSSING_MIN_M, longestLandRunMeters } from '../src/lib/adapters/landCrossings';
import { coordinatesKey, type LandscapeBundleV1 } from '../src/lib/adapters/landscapeBundle';
import type { LandscapeBundleSource } from '../src/lib/adapters/landscapeBundleLoader';

type GuardedBundle = Pick<LandscapeBundleV1, 'courseId' | 'waterway' | 'water' | 'coordinatesKey'>;

/** Metres of land under the bundle's walked line, or null with no line or no water. */
export const waterwayLandRunMeters = (bundle: Pick<LandscapeBundleV1, 'waterway' | 'water'>): number | null =>
  bundle.waterway && bundle.waterway.path.length >= 2 ? longestLandRunMeters(bundle.waterway.path, bundle.water) : null;

/** The `coordinatesKey` of the line the app rows for this course when it reads only this bundle. */
export async function appLineKey(courseRaw: string, bundle: GuardedBundle): Promise<string> {
  const routes = new RouteService();
  const bundles: LandscapeBundleSource = {
    load: async () => ({ bundle: bundle as LandscapeBundleV1, status: 'bundle' as const }),
  };
  const offline: typeof fetch = async (input) =>
    String(input).endsWith(`/${bundle.courseId}.json`)
      ? new Response(courseRaw, { status: 200, headers: { 'Content-Type': 'application/json' } })
      : new Response('offline', { status: 503 });
  const service = new RownativeService(offline, (data) => routes.importRouteFromRownative(data), { findPath: async () => null }, {
    replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
    bundles,
  });
  const imported = await service.importCourseById(bundle.courseId);
  await service.geometrySettled(imported.id);
  return coordinatesKey(routes.getRouteById(imported.id)?.coordinates ?? imported.coordinates);
}

/** What is wrong with a baked bundle, or null when it may be written. */
export async function bundleLineProblem(courseRaw: string, bundle: GuardedBundle): Promise<string | null> {
  const dry = waterwayLandRunMeters(bundle);
  if (dry !== null && dry > LAND_CROSSING_MIN_M) {
    return `the walked line runs ${Math.round(dry)} m over land`;
  }
  const rowed = await appLineKey(courseRaw, bundle);
  return rowed === bundle.coordinatesKey ? null : `the app rows line ${rowed}, the bundle was baked for ${bundle.coordinatesKey}`;
}
