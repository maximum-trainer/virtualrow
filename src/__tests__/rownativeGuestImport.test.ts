/**
 * #1574 D1-a — a guest imports a catalogue course and its line comes from the
 * course's pre-baked bundle, never from a live Overpass waterway walk.
 */
import { describe, expect, it, vi } from 'vitest';
import { RownativeService } from '../lib/adapters/rownativeService';
import { RouteService } from '../lib/adapters/routeService';
import { WaterwayPathCache } from '../lib/adapters/waterwayPathCache';
import { coordinatesKey, LANDSCAPE_BUNDLE_SCHEMA_VERSION, type LandscapeBundleV1 } from '../lib/adapters/landscapeBundle';
import type { LandscapeBundleResult } from '../lib/adapters/landscapeBundleLoader';
import type { Coordinate } from '../lib/types/index';

const gatePolygon = (order: number, lat: number, lon: number) => ({
  order,
  name: order === 0 ? 'Start' : 'Finish',
  points: [
    { lat: lat - 0.0001, lon: lon - 0.0002 },
    { lat: lat - 0.0001, lon: lon + 0.0002 },
    { lat: lat + 0.0001, lon: lon + 0.0002 },
    { lat: lat + 0.0001, lon: lon - 0.0002 },
  ],
});

const courseFile = {
  id: '900',
  name: 'Bend Head',
  country: 'United Kingdom',
  distance_m: 2000,
  polygons: [gatePolygon(0, 52.0, 0.0), gatePolygon(1, 52.018, 0.0)],
};

const RIVER: Coordinate[] = Array.from({ length: 21 }, (_, i) => ({
  lat: 52.0 + (0.018 * i) / 20,
  lng: 0.006 * Math.sin((i / 20) * Math.PI),
}));

const setup = (bundle: LandscapeBundleResult) => {
  const routes = new RouteService();
  const memory = new Map<string, string>();
  const cache = new WaterwayPathCache(() => ({
    getItem: (k) => memory.get(k) ?? null,
    setItem: (k, v) => void memory.set(k, v),
    removeItem: (k) => void memory.delete(k),
  }));
  const fetchMock = vi.fn(async () => ({ ok: true, status: 200, text: async () => JSON.stringify(courseFile) }) as Response);
  const live = { findPath: vi.fn(async (_gates: Coordinate[]) => RIVER) };
  const service = new RownativeService(
    fetchMock as unknown as typeof fetch,
    (data) => routes.importRouteFromRownative(data),
    live,
    {
      replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
      findRoute: (id) => routes.getRouteById(id),
      pathCache: cache,
      bundles: { load: vi.fn(async () => bundle) },
    },
  );
  return { routes, service, live, fetchMock };
};

const bundleWith = (gates: Coordinate[]): LandscapeBundleV1 => ({
  schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  courseId: '900',
  bakedAt: '2026-12-10T00:00:00.000Z',
  sourceSha: '0123456789abcdef',
  waterway: { gatesKey: coordinatesKey(gates), path: RIVER },
  coordinatesKey: coordinatesKey(RIVER),
  water: [],
  scenery: [],
  elevation: [],
  landscape: null,
});

describe('guest course import (#1574)', () => {
  it('reads the line from the bundle and never walks the waterway live', async () => {
    // The bundle's waterway is keyed by the gate centres the walk is asked about.
    const probe = setup({ bundle: null, status: 'missing' });
    await probe.service.geometrySettled((await probe.service.importCourseById('900')).id);
    const chain = probe.live.findPath.mock.calls[0]![0] as Coordinate[];

    const { routes, service, live } = setup({ bundle: bundleWith(chain), status: 'bundle' });
    const imported = await service.importCourseById('900', { bundleOnly: true });
    await service.geometrySettled(imported.id);

    expect(live.findPath).not.toHaveBeenCalled();
    expect(routes.getRouteById(imported.id)!.geometrySource).toBe('osm-derived');
  });

  it('keeps the gate chain when the course has no bundle', async () => {
    const { routes, service, live } = setup({ bundle: null, status: 'missing' });
    const imported = await service.importCourseById('900', { bundleOnly: true });
    await service.geometrySettled(imported.id);

    expect(live.findPath).not.toHaveBeenCalled();
    expect(routes.getRouteById(imported.id)!.geometrySource).toBe('gate-chain');
  });

  it('a signed-in import still walks the waterway when there is no bundle', async () => {
    const { service, live } = setup({ bundle: null, status: 'missing' });
    const imported = await service.importCourseById('900');
    await service.geometrySettled(imported.id);
    expect(live.findPath).toHaveBeenCalled();
  });
});
