import { describe, expect, it, vi } from 'vitest';
import { RownativeService } from '../lib/adapters/rownativeService';
import { RouteService } from '../lib/adapters/routeService';

// #1713 FR1 — a built course file the rower picked is imported like a mirror
// course, but under `built-<courseKey>`, so its route finds its private bundle;
// nothing is fetched from the mirror.

const KEY = 'f'.repeat(64);
const COURSE = {
  id: 'r-abc',
  name: 'Reservoir 2 km',
  country: 'CZ',
  distance_m: 2000,
  polygons: [
    { order: 0, points: [{ lat: 49.24, lon: 16.48 }, { lat: 49.2402, lon: 16.48 }, { lat: 49.2402, lon: 16.4802 }] },
    { order: 1, points: [{ lat: 49.25, lon: 16.5 }, { lat: 49.2502, lon: 16.5 }, { lat: 49.2502, lon: 16.5002 }] },
  ],
};

describe('RownativeService.importBuiltCourse', () => {
  it('imports the course under built-<key> without asking the mirror', async () => {
    const routes = new RouteService();
    const fetchImpl = vi.fn(async (_url: string | URL | Request, _init?: RequestInit) => new Response('{}', { status: 404 }));
    const service = new RownativeService(fetchImpl, (data) => routes.importRouteFromRownative(data), null);
    const route = await service.importBuiltCourse(COURSE, `built-${KEY}`);
    expect(route.externalId).toBe(`built-${KEY}`);
    expect(route.name).toBe('Reservoir 2 km');
    expect(route.coordinates.length).toBeGreaterThanOrEqual(2);
    expect(fetchImpl.mock.calls.some(([url]) => String(url).includes('raw.githubusercontent'))).toBe(false);
  });

  it('refuses a file with no name', async () => {
    const service = new RownativeService(vi.fn(), (data) => new RouteService().importRouteFromRownative(data), null);
    await expect(service.importBuiltCourse({ ...COURSE, name: 7 }, `built-${KEY}`)).rejects.toThrow(/not a rownative course/);
  });
});
