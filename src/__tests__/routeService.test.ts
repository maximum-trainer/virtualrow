import { describe, it, expect, beforeEach } from 'vitest';
import { RouteService } from '../lib/adapters/routeService';
import { polylineLengthMeters } from '../lib/utils/coordinateUtils';

// Willowbrook River bounding box
const WILLOWBROOK_BBOX = { minLat: 47.5786, maxLat: 47.6220, minLng: 11.3218, maxLng: 11.3330 };

// Every test gets its own catalogue. These suites import routes, and the
// exported `routeService` singleton keeps them, so sharing it made
// "provides only the Willowbrook demo route" an assertion about which tests
// happened to run first rather than about the service.
let routeService: RouteService;

beforeEach(() => {
  routeService = new RouteService();
});

describe('RouteService isolation', () => {
  it('gives each instance its own catalogue', () => {
    const first = new RouteService();
    const second = new RouteService();

    first.importRouteFromRownative({
      id: 'isolation-check',
      name: 'Isolation Check',
      country: 'DE',
      geometrySource: 'track',
      coordinates: [
        { lat: 48.1, lng: 11.5 },
        { lat: 48.2, lng: 11.6 },
      ],
    });

    expect(first.getAllRoutes().length).toBe(2);
    expect(second.getAllRoutes().length).toBe(1);
  });
});

describe('RouteService basic data', () => {
  it('provides only the Willowbrook demo route', () => {
    const routes = routeService.getAllRoutes();
    expect(routes.length).toBe(1);
    expect(routes[0].id).toBe('1');
    expect(routes[0].name).toBe('Willowbrook River');
    // 6.71 km, which is what its coordinates trace. It declared 5.0 for a long
    // time, so the card a rower read before starting understated the row by a
    // third — and these tests pinned the wrong number rather than catching it.
    expect(routes[0].distance).toBeCloseTo(6.71, 1);
    expect(routes[0].difficulty).toBe('easy');
    expect(routes[0].coordinates.length).toBeGreaterThan(70);
    expect(routes[0].tags).toContain('river');
  });
  
  it('provides Willowbrook River route with distance and coordinates', () => {
    const routes = routeService.getAllRoutes();
    
    // Willowbrook River route (only route)
    const willowbrook = routes.find(r => r.id === '1');
    expect(willowbrook?.name).toBe('Willowbrook River');
    expect(willowbrook?.distance).toBeCloseTo(6.71, 1);
    expect(willowbrook?.coordinates.length).toBeGreaterThan(70); // At least 70 coordinate points across 5 sections
    expect(willowbrook?.difficulty).toBe('easy');
    expect(willowbrook?.location).toBe('Willowbrook Valley');
  });

  it('ensures Willowbrook River coordinates lie within bounding box', () => {
    const routes = routeService.getAllRoutes();
    const willowbrook = routes.find(r => r.id === '1')!;
    
    // Check that all coordinates are within Willowbrook bbox
    const outOfBounds = willowbrook.coordinates.filter(c => 
      c.lat < WILLOWBROOK_BBOX.minLat - 0.01 || c.lat > WILLOWBROOK_BBOX.maxLat + 0.01 ||
      c.lng < WILLOWBROOK_BBOX.minLng - 0.01 || c.lng > WILLOWBROOK_BBOX.maxLng + 0.01
    );
    
    // All points should be within bounds
    expect(outOfBounds.length).toBe(0);
  });

  it('Willowbrook route covers approximately 5km with proper meanders', () => {
    const routes = routeService.getAllRoutes();
    const willowbrook = routes.find(r => r.id === '1')!;
    
    // The route should have 5 distinct sections with points totaling at least 70
    expect(willowbrook.coordinates.length).toBeGreaterThan(70);
    
    // Route should cover terrain from forest headwaters to lake delta
    expect(willowbrook.tags).toContain('forest');
    expect(willowbrook.tags).toContain('meadow');
    expect(willowbrook.tags).toContain('village');
    expect(willowbrook.tags).toContain('lake');
  });
});

describe('RouteService creation & search', () => {
  it('creates a custom route and computes distance', () => {
    const newRoute = routeService.createRoute({
      name: 'Test Custom',
      description: 'Test route',
      location: 'Testland',
      difficulty: 'easy',
      coordinates: [
        { lat: 40.785, lng: -73.96 },
        { lat: 40.786, lng: -73.959 },
        { lat: 40.787, lng: -73.958 },
      ],
      tags: ['test'],
      imageUrl: undefined,
    });
    expect(newRoute.distance).toBeGreaterThan(0);
    expect(newRoute.source).toBeUndefined();
    const found = routeService.searchRoutes('Test Custom');
    expect(found.some(r => r.id === newRoute.id)).toBe(true);
  });

  it('creates a rownative route with source metadata', () => {
    const route = routeService.importRouteFromRownative({
      id: '99',
      name: 'Sample Rownative Course',
      country: 'Netherlands',
      externalDistanceMeters: 5000,
      geometrySource: 'gate-chain',
      coordinates: [
        { lat: 52.37, lng: 4.89 },
        { lat: 52.38, lng: 4.9 },
      ],
      status: 'established',
    });

    expect(route.source).toBe('rownative');
    // Distance is measured from the geometry, not taken from distance_m (R-5).
    expect(Math.abs(route.distance * 1000 - polylineLengthMeters(route.coordinates))).toBeLessThan(1);
    expect(route.externalDistanceMeters).toBe(5000);
    expect(route.tags).toContain('rownative');
    expect(route.tags).toContain('status:established');
  });

  it('records the originating course id so repeat imports can be de-duplicated', () => {
    const route = routeService.importRouteFromRownative({
      id: '4242',
      name: 'Dedupe Course',
      country: 'Netherlands',
      externalDistanceMeters: 5000,
      geometrySource: 'gate-chain',
      coordinates: [{ lat: 52.37, lng: 4.89 }, { lat: 52.38, lng: 4.9 }],
    });

    expect(route.externalId).toBe('4242');
    expect(routeService.findRouteByRownativeId('4242')?.id).toBe(route.id);
    expect(routeService.findRouteByRownativeId('not-imported')).toBeUndefined();
  });

  it('marks a gate-chain course as an outline and densifies its centreline (RF-1)', () => {
    const route = routeService.importRouteFromRownative({
      id: '1',
      name: 'Quinsig South to North',
      country: 'United States',
      externalDistanceMeters: 5306,
      geometrySource: 'gate-chain',
      // Two gate centroids, as rownative course 1 actually supplies.
      coordinates: [{ lat: 42.24, lng: -71.81 }, { lat: 42.28766, lng: -71.81 }],
      status: 'established',
    });

    expect(route.tags).toContain('outline-only');
    expect(route.tags).toContain('geometry:gate-chain');
    expect(Math.abs(route.distance * 1000 - polylineLengthMeters(route.coordinates))).toBeLessThan(1);
    expect(route.coordinates.length).toBeGreaterThanOrEqual(100);
    expect(route.coordinates[0]).toEqual({ lat: 42.24, lng: -71.81 });
  });

  it('does not mark a course with real geometry as an outline, however few points it has', () => {
    // Point count no longer decides the badge — provenance does (R-10).
    const route = routeService.importRouteFromRownative({
      id: '555',
      name: 'Detailed Course',
      country: 'Netherlands',
      externalDistanceMeters: 1300,
      geometrySource: 'track',
      coordinates: [
        { lat: 52.37, lng: 4.89 },
        { lat: 52.3745, lng: 4.8925 },
        { lat: 52.379, lng: 4.891 },
      ],
    });

    expect(route.tags).not.toContain('outline-only');
    expect(route.tags).toContain('geometry:track');
    expect(route.geometrySource).toBe('track');
  });

  it('keeps imported coordinates inside valid WGS-84 bounds (KV-2)', () => {
    const route = routeService.importRouteFromRownative({
      id: '778',
      name: 'Bounds Course',
      country: 'New Zealand',
      externalDistanceMeters: 4000,
      geometrySource: 'gate-chain',
      coordinates: [{ lat: -41.29, lng: 174.78 }, { lat: -41.32, lng: 174.81 }],
    });

    for (const point of route.coordinates) {
      expect(point.lat).toBeGreaterThanOrEqual(-90);
      expect(point.lat).toBeLessThanOrEqual(90);
      expect(point.lng).toBeGreaterThanOrEqual(-180);
      expect(point.lng).toBeLessThanOrEqual(180);
      expect(Number.isNaN(point.lat)).toBe(false);
      expect(Number.isNaN(point.lng)).toBe(false);
    }
    // Southern/eastern hemisphere signs must survive the round trip.
    expect(route.coordinates[0].lat).toBeLessThan(0);
    expect(route.coordinates[0].lng).toBeGreaterThan(0);
  });

  /**
   * Issue #413 — the name is the only water signal rownative gives us, so a
   * lake course arrives with a `lake` tag. Nothing else is affected, and a
   * name that carries no water word gains no tag (AC4.1-3).
   */
  it('adds a lake tag to a course named `… Lake`, in place, without disturbing the others (AC4.1, AC4.3)', () => {
    const route = routeService.importRouteFromRownative({
      id: '200',
      name: 'Regatta Lake',
      country: 'Italy',
      externalDistanceMeters: 2000,
      geometrySource: 'gate-chain',
      coordinates: [
        { lat: 45.9, lng: 8.5 },
        { lat: 45.91, lng: 8.51 },
      ],
    });
    // The order the import writes them: the water tag is added, not
    // substituted, and comes after the existing rownative-shaped tags.
    expect(route.tags).toEqual(['rownative', 'imported', 'geometry:gate-chain', 'outline-only', 'lake']);
  });

  it('adds no water tag to a course whose name has no water word (AC4.2)', () => {
    const route = routeService.importRouteFromRownative({
      id: '201',
      name: 'Championship Course',
      country: 'GB',
      externalDistanceMeters: 6800,
      geometrySource: 'gate-chain',
      coordinates: [
        { lat: 51.47, lng: -0.24 },
        { lat: 51.48, lng: -0.22 },
      ],
    });
    for (const water of ['lake', 'river', 'canal', 'stream', 'reservoir']) {
      expect(route.tags, `${water} tag on a nameless course`).not.toContain(water);
    }
  });

  it('does not lake-tag a Mortlake course (AC7.3)', () => {
    const route = routeService.importRouteFromRownative({
      id: '202',
      name: 'Mortlake to Putney',
      country: 'GB',
      externalDistanceMeters: 6800,
      geometrySource: 'gate-chain',
      coordinates: [
        { lat: 51.47, lng: -0.24 },
        { lat: 51.48, lng: -0.22 },
      ],
    });
    expect(route.tags).not.toContain('lake');
  });

  it('does not add a status tag when rownative status is missing', () => {
    const route = routeService.importRouteFromRownative({
      id: '100',
      name: 'Statusless Course',
      country: 'Canada',
      externalDistanceMeters: 3000,
      geometrySource: 'gate-chain',
      coordinates: [
        { lat: 45.42, lng: -75.69 },
        { lat: 45.43, lng: -75.68 },
      ],
    });

    expect(route.tags).toContain('rownative');
    expect(route.tags.some((tag) => tag.startsWith('status:'))).toBe(false);
  });
});


describe('rownative stake turns (#753 FR1)', () => {
  it('keeps the stakes an import names, and none when it names none', () => {
    const routes = new RouteService();
    const line = [{ lat: 52, lng: 0 }, { lat: 52.01, lng: 0 }, { lat: 52, lng: 0.0005 }];
    const staked = routes.importRouteFromRownative({
      id: '233', name: 'HOTS Stake Race', country: 'US', coordinates: line, geometrySource: 'gate-chain', stakeTurns: [line[1]],
    });
    expect(staked.stakeTurns).toEqual([line[1]]);
    const plain = routes.importRouteFromRownative({
      id: '5', name: 'Quinsig', country: 'US', coordinates: line.slice(0, 2), geometrySource: 'gate-chain',
    });
    expect(plain.stakeTurns).toBeUndefined();
  });
});
