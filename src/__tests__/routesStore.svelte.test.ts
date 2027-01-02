import { describe, it, expect, vi, beforeEach, onTestFinished } from 'vitest';
import { flushSync } from 'svelte';

import { RoutesStore, enrichmentStatusCopy } from '../lib/ui/routesStore.svelte';
import type { Services } from '../lib/ports';
import { demoCoordinatesKey, resetDemoRouteBundleCache } from '../lib/adapters/demoRouteBundle';
import { Effect } from 'effect';
import { packCourseBuildings } from '../../scripts/courseBuildingsPack';
import { coordinatesKey } from '../lib/adapters/landscapeBundle';
import { type TerrainGridFile } from '../lib/adapters/terrainGrid';
import { TerrainGridUnavailable } from '../lib/adapters/terrainGridLoader';
import { bakeTerrainGrid } from '../../scripts/terrainGridBake';
import type { WaterRoute } from '../lib/types/index';

function route(id: string, over: Partial<WaterRoute> = {}): WaterRoute {
  return {
    id,
    name: `Route ${id}`,
    location: 'Somewhere',
    distance: 5,
    estimatedTime: 20,
    difficulty: 'moderate',
    coordinates: [],
    ...over,
  } as unknown as WaterRoute;
}

/** A services bundle with only the catalogue ports the store touches. */
function stubServices(routes: WaterRoute[]): Services {
  return {
    routeService: {
      getAllRoutes: vi.fn(() => routes),
      getRouteById: vi.fn((id: string) => routes.find((r) => r.id === id)),
    },
    routeEnrichmentService: {
      readCached: vi.fn(() => ({ data: null, stale: false })),
      enrichRoute: vi.fn(async () => ({}) as never),
    },
  } as unknown as Services;
}

// #1202 — file import is gone, so the long-route e2e harness loads synthetic
// courses through this seam instead of a GeoJSON upload.
describe('RoutesStore.loadTestRoute', () => {
  it('creates the route from [lng, lat] pairs and selects it', () => {
    const catalogue: WaterRoute[] = [];
    const services = stubServices(catalogue);
    const createRoute = vi.fn((data: { name: string; coordinates: { lat: number; lng: number }[] }) => {
      const created = route('synthetic', { name: data.name, coordinates: data.coordinates });
      catalogue.push(created);
      return created;
    });
    (services.routeService as unknown as { createRoute: typeof createRoute }).createRoute = createRoute;
    const store = new RoutesStore(services);

    const stop = $effect.root(() => {
      const loaded = store.loadTestRoute('Synthetic Course', [
        [-0.1, 51.45],
        [-0.1, 51.46],
      ]);
      expect(createRoute).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'Synthetic Course',
          coordinates: [
            { lat: 51.45, lng: -0.1 },
            { lat: 51.46, lng: -0.1 },
          ],
        }),
      );
      expect(loaded.name).toBe('Synthetic Course');
      expect(store.selectedRoute?.id).toBe('synthetic');
      expect(store.routes.map((r) => r.id)).toEqual(['synthetic']);
    });
    stop();
  });

  it('refuses a line with fewer than two points', () => {
    const store = new RoutesStore(stubServices([]));
    expect(() => store.loadTestRoute('Too short', [[0, 0]])).toThrow(/at least two/);
  });
});

// #542 P1 Routes screen: the catalogue store ported from App.tsx state.
describe('RoutesStore', () => {
  let cleanup: (() => void) | undefined;
  beforeEach(() => {
    cleanup?.();
  });

  it('loads routes and derives the difficulty filter and dimmed set', () => {
    const data = [
      route('1', { difficulty: 'easy' }),
      route('2', { difficulty: 'hard' }),
      route('3', { difficulty: 'easy' }),
    ];
    const store = new RoutesStore(stubServices(data));

    // $derived fields need an active effect scope to read outside a component.
    const stop = $effect.root(() => {
      store.load();
      expect(store.routes).toHaveLength(3);

      store.difficultyFilter = 'easy';
      flushSync();
      expect(store.filteredRoutes.map((r) => r.id)).toEqual(['1', '3']);
      // The two easy routes are kept; the hard one is dimmed on the map.
      expect([...store.dimmedRouteIds]).toEqual(['2']);
    });
    cleanup = stop;
  });

  // #955 — Charles (id '1', the bundled demo route) is hidden from a
  // signed-in athlete's listable catalogue and shown to a signed-out guest.
  it('hides the demo route from a signed-in athlete, not from a guest', () => {
    const data = [route('1', { difficulty: 'easy' }), route('7', { difficulty: 'easy' })];
    const store = new RoutesStore(stubServices(data));

    const stop = $effect.root(() => {
      store.load();
      store.setAthlete(null);
      flushSync();
      expect(store.listableRoutes.map((r) => r.id)).toEqual(['1', '7']);

      store.setAthlete('user-1');
      flushSync();
      expect(store.listableRoutes.map((r) => r.id)).toEqual(['7']);
    });
    cleanup = stop;
  });

  // #955 FR11 — a signed-in athlete gets no auto-selection; a guest still
  // lands on Charles.
  it('auto-selects Charles for a guest, nothing for a signed-in athlete', () => {
    const guest = new RoutesStore(stubServices([route('1'), route('7')]));
    guest.load();
    guest.syncDefaults(null, false);
    expect(guest.selectedRoute?.id).toBe('1');

    const athlete = new RoutesStore(stubServices([route('1'), route('7')]));
    athlete.load();
    athlete.syncDefaults('user-1', false);
    expect(athlete.selectedRoute).toBeNull();
  });

  it('selecting a route enriches it and marks it loading until done', async () => {
    const services = stubServices([route('7')]);
    let resolveEnrich: (v: unknown) => void = () => {};
    (services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>).mockReturnValue(
      new Promise((res) => {
        resolveEnrich = res;
      }),
    );
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');

    const stop = $effect.root(() => {
      store.selectRoute(route('7'));
      flushSync();
      expect(store.selectedRoute?.id).toBe('7');
      expect(store.routeEnrichmentLoading['7']).toBe(true);
    });
    cleanup = stop;

    resolveEnrich({ lakes: [] });
    await Promise.resolve();
    await Promise.resolve();
    expect(store.routeEnrichmentLoading['7']).toBe(false);
  });

  // #542 AC2 — `rownative-track-attach.spec.ts` reads `window.__SELECTED_ROUTE`
  // to verify a course's `geometrySource` after an attach / remove. App.tsx
  // published that under `__PLAYWRIGHT_TESTING`; the Svelte port does it from
  // the one place the selection is assigned.
  it('publishes window.__SELECTED_ROUTE under __PLAYWRIGHT_TESTING on select and clear', () => {
    const original = window.__PLAYWRIGHT_TESTING;
    window.__PLAYWRIGHT_TESTING = true;
    try {
      const services = stubServices([
        route('1', {
          distance: 20.5,
          geometrySource: 'track',
          externalDistanceMeters: 20500,
        } as Partial<WaterRoute>),
      ]);
      const store = new RoutesStore(services);
      store.load();

      store.selectRoute(services.routeService.getRouteById('1')!);
      expect(window.__SELECTED_ROUTE).toEqual({
        id: '1',
        name: 'Route 1',
        distanceKm: 20.5,
        geometrySource: 'track',
        externalDistanceMeters: 20500,
      });

      store.selectRoute(null as unknown as WaterRoute);
      expect(window.__SELECTED_ROUTE).toBeUndefined();
    } finally {
      window.__PLAYWRIGHT_TESTING = original;
      window.__SELECTED_ROUTE = undefined;
    }
  });

  it('does not touch window.__SELECTED_ROUTE outside __PLAYWRIGHT_TESTING', () => {
    const original = window.__PLAYWRIGHT_TESTING;
    window.__PLAYWRIGHT_TESTING = undefined;
    window.__SELECTED_ROUTE = { id: 'untouched', name: '' } as unknown as typeof window.__SELECTED_ROUTE;
    try {
      const services = stubServices([route('1')]);
      const store = new RoutesStore(services);
      store.load();
      store.selectRoute(services.routeService.getRouteById('1')!);
      expect(window.__SELECTED_ROUTE?.id).toBe('untouched');
    } finally {
      window.__PLAYWRIGHT_TESTING = original;
      window.__SELECTED_ROUTE = undefined;
    }
  });
});

// #542 P1: selecting a route brings its enrichment in from the cache, fetching
// only when the cache is empty or stale (App.tsx's enrichment effect).
describe('RoutesStore enrichment on select', () => {
  it('uses fresh cached enrichment without fetching', () => {
    const services = stubServices([route('7')]);
    (services.routeEnrichmentService.readCached as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { lakes: [] },
      stale: false,
    });
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    const stop = $effect.root(() => {
      store.selectRoute(route('7'));
      flushSync();
      expect(store.routeEnrichmentLoading['7']).toBe(false);
    });
    stop();
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
  });

  // #1181 FR4 — retry re-runs the live pipeline for a route that landed on
  // the synthetic fallback. The Row screen's "Map data unavailable" notice
  // offers this.
  it('retries an enrichment and re-runs the live pipeline', async () => {
    const services = stubServices([route('7')]);
    let calls = 0;
    (services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>).mockImplementation(
      async () => {
        calls += 1;
        return { source: calls === 1 ? 'fallback' : 'network' } as never;
      },
    );
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    const stop = $effect.root(() => {
      store.selectRoute(route('7'));
    });
    try {
      await Promise.resolve();
      await Promise.resolve();
      expect(calls).toBe(1);
      expect(store.routeEnrichments['7']?.source).toBe('fallback');

      store.retryEnrichment(route('7'));
      expect(store.routeEnrichmentLoading['7']).toBe(true);
      await Promise.resolve();
      await Promise.resolve();
      expect(calls).toBe(2);
      expect(store.routeEnrichments['7']?.source).toBe('network');
      expect(store.routeEnrichmentLoading['7']).toBe(false);
    } finally {
      stop();
    }
  });

  // Retry is a no-op for a route that has no map data (the demo route,
  // and every route for a signed-out guest). Without this the Row screen's
  // notice would mount for guests who never had Overpass called in the
  // first place.
  it('does not retry a route that needs no map data', async () => {
    // A guest's non-demo route (#1203: the demo itself now enriches for everyone).
    const services = stubServices([route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.retryEnrichment(route('7'));
    await Promise.resolve();
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
  });

  it('refreshes stale cached enrichment in the background', () => {
    const services = stubServices([route('7')]);
    (services.routeEnrichmentService.readCached as ReturnType<typeof vi.fn>).mockReturnValue({
      data: { lakes: [] },
      stale: true,
    });
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    const stop = $effect.root(() => {
      store.selectRoute(route('7'));
      flushSync();
    });
    stop();
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalled();
  });
});

// #741 VP-21 FR6 — after sign-in, enrichment for every route in My routes
// is fetched in idle time, one at a time (Overpass asks for one request at
// a time), skipping routes the 7-day cache already holds.
describe('RoutesStore prefetch (#741 FR6)', () => {
  const immediate = (cb: () => void) => {
    queueMicrotask(cb);
    return () => {};
  };
  const settle = async () => {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  };

  it('enriches each uncached route in turn, never two at once', async () => {
    const services = stubServices([route('a'), route('b'), route('c')]);
    let inFlight = 0;
    let most = 0;
    const order: string[] = [];
    services.routeEnrichmentService.enrichRoute = vi.fn(async (r: WaterRoute) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      order.push(r.id);
      await Promise.resolve();
      inFlight -= 1;
      return { id: r.id } as never;
    }) as never;
    services.routeEnrichmentService.readCached = vi.fn((id: string) =>
      id === 'b' ? { data: { id } as never, stale: false } : { data: null, stale: false },
    ) as never;
    const store = new RoutesStore(services);
    store.load();

    await store.prefetchEnrichments(immediate);

    expect(order).toEqual(['a', 'c']);
    expect(most).toBe(1);
    expect(Object.keys(store.routeEnrichments).sort()).toEqual(['a', 'c']);
  });

  it('stops when cancelled', async () => {
    const services = stubServices([route('a'), route('b')]);
    const store = new RoutesStore(services);
    store.load();

    const run = store.prefetchEnrichments(immediate);
    store.cancelPrefetch();
    await run;

    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(0);
  });

  it('waits for the selected route to finish enriching before starting', async () => {
    const services = stubServices([route('a'), route('b')]);
    let finishSelection: () => void = () => {};
    const calls: string[] = [];
    services.routeEnrichmentService.enrichRoute = vi.fn(async (r: WaterRoute) => {
      calls.push(r.id);
      if (calls.length === 1) await new Promise<void>((resolve) => (finishSelection = resolve));
      return { id: r.id } as never;
    }) as never;
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);

    const run = store.prefetchEnrichments(immediate);
    await settle();
    expect(calls).toEqual(['a']);
    finishSelection();
    await run;

    // 'a' was the selection; the prefetch only had 'b' left.
    expect(calls).toEqual(['a', 'b']);
  });
});

// #741 FR5 — the Row screen says which part of the route data it is reading.
describe('RoutesStore enrichment phase (#741 FR5)', () => {
  it('follows the selected route through the water and scenery phases', async () => {
    const services = stubServices([route('a')]);
    let finish: () => void = () => {};
    services.routeEnrichmentService.enrichRoute = vi.fn(
      async (_r: WaterRoute, onPhase?: (p: 'water' | 'scenery') => void) => {
        onPhase?.('water');
        await new Promise<void>((resolve) => (finish = resolve));
        onPhase?.('scenery');
        return {} as never;
      },
    ) as never;
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);

    expect(store.routeEnrichmentPhase['a']).toBe('water');
    expect(enrichmentStatusCopy(store.routeEnrichmentPhase['a'])).toBe('Reading the water…');
    finish();
    await Promise.resolve();
    expect(enrichmentStatusCopy('scenery')).toBe('Dressing the banks…');
    expect(enrichmentStatusCopy(undefined)).toBe('Loading route data…');
  });
});

// the maintainer, 2026-11-23: the demo route and a guest (not signed in) need no
// external map data; neither asks Overpass or Open-Meteo, and so neither
// waits for it before a row.
describe('RoutesStore map data for the demo route and guests', () => {
  it('a guest selecting a route makes no enrichment call and is not held', () => {
    const services = stubServices([route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete(null);
    store.selectRoute(store.routes[0]!);
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    expect(store.selectedRouteEnrichmentLoading).toBe(false);
  });

  it('the demo route enriches for every visitor, from bundled OSM (#1203)', () => {
    const services = stubServices([route('1')]);

    const guestStore = new RoutesStore(services);
    guestStore.load();
    guestStore.selectRoute(guestStore.routes[0]!);
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);

    const signedInServices = stubServices([route('1')]);
    const signedIn = new RoutesStore(signedInServices);
    signedIn.load();
    signedIn.setAthlete('user-1');
    signedIn.selectRoute(signedIn.routes[0]!);
    expect(signedInServices.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
  });

  it('#1629 — the device check loads the demo scene for a signed-in athlete without selecting it', () => {
    const services = stubServices([route('1'), route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[1]!);
    const demo = store.probeSceneRoute();
    expect(demo?.id).toBe('1');
    store.prepareProbeScene();
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(demo, expect.any(Function));
    expect(store.selectedRoute?.id).toBe('7');
  });

  it('enriches the selected route once the guest signs in', () => {
    const services = stubServices([route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.selectRoute(store.routes[0]!);
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    store.setAthlete('user-1');
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
  });

  // #1297 — a deep-linked course imported while the catalogue was still
  // empty: syncDefaults returned before it learned who is signed in, so the
  // next run (the catalogue now holds the course) must bring the map data in.
  it('enriches a course imported before the store knew the athlete (#1297)', () => {
    const catalogue: WaterRoute[] = [];
    const services = stubServices(catalogue);
    const store = new RoutesStore(services);
    store.load();
    store.syncDefaults('user-1', false);
    catalogue.push(route('42'));
    store.routeImported(catalogue[0]!);
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    store.syncDefaults('user-1', false);
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(
      expect.objectContaining({ id: '42' }),
      expect.any(Function),
    );
  });

  it('skips a course whose waterway is still being walked (#1181)', async () => {
    const services = {
      ...stubServices([route('a'), route('b')]),
      rownativeService: { isTracing: vi.fn((id: string) => id === 'a'), onGeometryEvent: vi.fn() },
    } as unknown as Services;
    const store = new RoutesStore(services);
    store.load();

    await store.prefetchEnrichments((cb) => {
      queueMicrotask(cb);
      return () => {};
    });

    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
    // #1574 — signed out, the prefetch reads bundles only.
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'b' }),
      undefined,
      { bundleOnly: true },
    );
  });

  it('the prefetch leaves the demo route out', async () => {
    const services = stubServices([route('1'), route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    await store.prefetchEnrichments((cb) => {
      queueMicrotask(cb);
      return () => {};
    });
    expect(
      (services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>).mock.calls.map((c) => (c[0] as WaterRoute).id),
    ).toEqual(['7']);
  });
});

// #762 — a route's landscape loads beside its enrichment, under the same rule.
describe('RoutesStore landscape', () => {
  const coords = [
    { lat: 51.5, lng: -0.1 },
    { lat: 51.5, lng: -0.09 },
  ];
  const withLandscape = (routes: WaterRoute[]) => {
    const services = stubServices(routes);
    // A landscape with no layer landed, as an offline load without a bundle gives.
    const none = { source: 'unavailable', ms: 0, count: 0, data: null };
    const loaded = { origin: coords[0], key: 'k', elevation: none, landCover: none, built: none } as never;
    const load = vi.fn(async () => loaded);
    return { services: { ...services, landscapeService: { load } } as Services, load, loaded };
  };

  it('loads the selected route once for a signed-in athlete, and keeps it', async () => {
    const { services, load, loaded } = withLandscape([route('7', { coordinates: coords })]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    store.selectRoute(store.routes[0]!);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(coords);
    await Promise.resolve();
    await Promise.resolve();
    expect(store.routeLandscapes['7']).toBe(loaded);
  });

  // Gfx lab, 2026-12-21: course 1's traced line asked again, offline, and the
  // empty answer took the bundle's terrain, land cover and skyline away.
  it('keeps a landed landscape when a later load for the route gets nothing', async () => {
    const services = stubServices([route('7', { coordinates: coords })]);
    const unavailable = { source: 'unavailable', ms: 0, count: 0, data: null };
    const wood = { kind: 'wood', shape: 'polygon', points: [[0, 0], [1, 0], [1, 1], [0, 0]] };
    const landed = { origin: coords[0], key: 'k', elevation: unavailable, built: unavailable, landCover: { source: 'bundle', ms: 0, count: 1, data: [wood] } };
    const empty = { origin: coords[0], key: 'k', elevation: unavailable, built: unavailable, landCover: unavailable };
    const load = vi.fn().mockResolvedValueOnce(landed).mockResolvedValueOnce(empty);
    const store = new RoutesStore({ ...services, landscapeService: { load } } as unknown as Services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(store.routeLandscapes['7']?.landCover.source).toBe('bundle'));
    store.retryEnrichment(store.routes[0]!);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    await Promise.resolve();
    expect(store.routeLandscapes['7']?.landCover.source).toBe('bundle');
    expect(store.routeLandscapes['7']?.landCover.data).toEqual([wood]);
  });

  it('loads nothing for a guest on a non-demo route, a route without a line, or without the port', () => {
    const guest = withLandscape([route('7', { coordinates: coords })]);
    const guestStore = new RoutesStore(guest.services);
    guestStore.load();
    guestStore.selectRoute(guestStore.routes[0]!);

    const bare = withLandscape([route('7')]);
    const bareStore = new RoutesStore(bare.services);
    bareStore.load();
    bareStore.setAthlete('user-1');
    bareStore.selectRoute(bareStore.routes[0]!);

    expect(guest.load).not.toHaveBeenCalled();
    expect(bare.load).not.toHaveBeenCalled();

    const none = new RoutesStore(stubServices([route('7', { coordinates: coords })]));
    none.load();
    none.setAthlete('user-1');
    expect(() => none.selectRoute(none.routes[0]!)).not.toThrow();
  });

  // #1181 — a catalogue course's landscape from its pre-baked bundle.
  const withBundle = (bundleKey: string) => {
    const base = withLandscape([route('7', { coordinates: coords, source: 'rownative', externalId: '142' })]);
    const bundle = { coordinatesKey: bundleKey, landscape: { key: 'k', savedAt: 1 }, scenery: [{ type: 'way', tags: { leisure: 'park' } }] };
    const bundles = { load: vi.fn(async () => ({ bundle, status: 'bundle' })), forget: vi.fn() };
    return { ...base, bundle, bundles, services: { ...base.services, landscapeBundles: bundles } as unknown as Services };
  };

  it('loads a catalogue course from its bundle when it was baked from this line (#1181)', async () => {
    const { services, load, bundles, bundle } = withBundle(coordinatesKey(coords));
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    expect(bundles.load).toHaveBeenCalledWith('142');
    expect(load).toHaveBeenCalledWith(
      coords,
      expect.objectContaining({ bundled: true, record: expect.objectContaining({ key: 'k' }) }),
    );
    // Its parks come from the bundle's scenery answer when the bake predates them.
    expect(load).toHaveBeenCalledWith(coords, expect.objectContaining({ sceneryElements: bundle.scenery }));
  });

  // `terrain-heightmap` — the 30 m terrain file beside the bundle.
  const withTerrain = (terrain: Effect.Effect<TerrainGridFile, TerrainGridUnavailable>) => {
    const base = withBundle(coordinatesKey(coords));
    const grids = { load: vi.fn(() => terrain) };
    const landed = { origin: coords[0], key: 'k', elevation: { source: 'bundle', ms: 0, count: 0, data: null }, landCover: { source: 'unavailable' }, built: { source: 'unavailable' } };
    const store = new RoutesStore({ ...base.services, terrainGrids: grids, landscapeService: { load: async () => landed } } as unknown as Services);
    store.load();
    store.selectRoute(store.routes[0]!);
    return { store, grids };
  };

  it('hands a course its own terrain file with the landscape', async () => {
    const file = await bakeTerrainGrid('142', coords, async (lat) => (lat - coords[0]!.lat) * 1000, { sourceSha: 's' });
    const { store, grids } = withTerrain(Effect.succeed(file));
    await vi.waitFor(() => expect(store.routeLandscapes['7']?.terrain?.near?.spacingM).toBe(30));
    expect(grids.load).toHaveBeenCalledWith('142');
  });

  it('keeps the landscape as it is without the file', async () => {
    const { store } = withTerrain(Effect.fail(new TerrainGridUnavailable({ reason: 'missing' })));
    await vi.waitFor(() => expect(store.routeLandscapes['7']).toBeDefined());
    expect(store.routeLandscapes['7']!.terrain).toBeUndefined();
    expect(store.routeLandscapes['7']!.elevation.source).toBe('bundle');
  });

  // `seen-buildings` — the course's own buildings file beside the bundle.
  it.each([['seen from this line', coordinatesKey(coords), 1], ['seen from another line', '2:00000000', undefined]])('hands a course its buildings when they were %s', async (_when, key, count) => {
    const file = packCourseBuildings([{ kind: 'house', points: [[0, 0], [9, 0], [9, 9]] }], { courseId: '142', coordinatesKey: key, bakedAt: '', sourceSha: 's', origin: coords[0]! });
    const courseBuildings = { load: vi.fn(() => Effect.succeed(file)) };
    const landed = { origin: coords[0], key: 'k', elevation: { source: 'unavailable' }, landCover: { source: 'unavailable' }, built: { source: 'unavailable' } };
    const store = new RoutesStore({ ...withBundle(coordinatesKey(coords)).services, courseBuildings, landscapeService: { load: async () => landed } } as unknown as Services);
    store.load();
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(store.routeLandscapes['7']).toBeDefined());
    expect(courseBuildings.load).toHaveBeenCalledWith('142');
    expect(store.routeLandscapes['7']!.buildings?.length).toBe(count);
  });

  it('loads live when the bundle was baked from another line (#1181)', async () => {
    const { services, load } = withBundle('2:00000000');
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(load).toHaveBeenCalled());
    expect(load).toHaveBeenCalledWith(coords);
  });

  it('Retry asks for the bundle again and reloads the landscape (#1181 D6)', async () => {
    const { services, load, bundles } = withBundle(coordinatesKey(coords));
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(1));
    store.retryEnrichment(store.routes[0]!);
    expect(bundles.forget).toHaveBeenCalledWith('142');
    await vi.waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it('streams the rest of a chunked course in, then reads its scenery again (#1181)', async () => {
    const { services, bundles } = withBundle(coordinatesKey(coords));
    const loadAllChunks = vi.fn(async () => undefined);
    Object.assign(bundles, { loadAllChunks });
    const enrichRoute = services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>;
    const full = { source: 'bundle', bundleChunksPending: 0 };
    enrichRoute.mockResolvedValueOnce({ source: 'bundle', bundleChunksPending: 3 }).mockResolvedValueOnce(full);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(store.routeEnrichments['7']).toEqual(full));
    expect(loadAllChunks).toHaveBeenCalledTimes(1);
    expect(enrichRoute).toHaveBeenCalledTimes(2);
  });

  // The gfx lab waits for 0 before it starts the ride, so the scene attaches
  // once with the course's whole map data (test mode does not rebuild, #753).
  it('counts a chunk stream as map data pending until it closes', async () => {
    const { services, bundles } = withBundle(coordinatesKey(coords));
    let release = (): void => undefined;
    const loadAllChunks = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
    Object.assign(bundles, { loadAllChunks });
    const enrichRoute = services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>;
    const full = { source: 'bundle', bundleChunksPending: 0 };
    enrichRoute.mockResolvedValueOnce({ source: 'bundle', bundleChunksPending: 3 }).mockResolvedValueOnce(full);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(loadAllChunks).toHaveBeenCalledTimes(1));
    expect(store.mapDataPending()).toBe(1);
    release();
    await vi.waitFor(() => expect(store.routeEnrichments['7']).toEqual(full));
    expect(store.mapDataPending()).toBe(0);
  });

  it('closes a chunk stream that fails', async () => {
    const { services, bundles } = withBundle(coordinatesKey(coords));
    const loadAllChunks = vi.fn(async () => { throw new Error('offline'); });
    Object.assign(bundles, { loadAllChunks });
    const enrichRoute = services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>;
    enrichRoute.mockResolvedValueOnce({ source: 'bundle', bundleChunksPending: 3 });
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(loadAllChunks).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(store.mapDataPending()).toBe(0));
  });

  it('counts the selected route\'s enrichment while it loads', async () => {
    const { services } = withBundle(coordinatesKey(coords));
    let finish = (_: unknown): void => undefined;
    const enrichRoute = services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>;
    enrichRoute.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    expect(store.mapDataPending()).toBe(0);
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(enrichRoute).toHaveBeenCalledTimes(1));
    expect(store.mapDataPending()).toBe(1);
    finish({ source: 'bundle' });
    await vi.waitFor(() => expect(store.mapDataPending()).toBe(0));
  });

  it('counts a line still being traced, and publishes the count only under test seams', () => {
    const { services } = withBundle(coordinatesKey(coords));
    const withRownative = {
      ...services,
      rownativeService: { isTracing: vi.fn(() => true), geometrySettled: vi.fn(() => new Promise(() => undefined)) },
    } as unknown as Services;
    const win = window as unknown as { __ROUTE_MAP_DATA_PENDING?: () => number; __PLAYWRIGHT_TESTING?: boolean };
    const published = (): (() => number) | undefined => win.__ROUTE_MAP_DATA_PENDING;
    delete win.__ROUTE_MAP_DATA_PENDING;
    new RoutesStore(withRownative);
    expect(published()).toBeUndefined();
    win.__PLAYWRIGHT_TESTING = true;
    onTestFinished(() => {
      delete win.__PLAYWRIGHT_TESTING;
      delete win.__ROUTE_MAP_DATA_PENDING;
    });
    const store = new RoutesStore(withRownative);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    expect(store.mapDataPending()).toBeGreaterThanOrEqual(1);
    expect(published()?.()).toBe(store.mapDataPending());
  });

  it('streams nothing when no chunk is pending (#1181)', async () => {
    const { services, bundles } = withBundle(coordinatesKey(coords));
    const loadAllChunks = vi.fn(async () => undefined);
    Object.assign(bundles, { loadAllChunks });
    const enrichRoute = services.routeEnrichmentService.enrichRoute as ReturnType<typeof vi.fn>;
    enrichRoute.mockResolvedValueOnce({ source: 'bundle' });
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]!);
    await vi.waitFor(() => expect(store.routeEnrichments['7']).toEqual({ source: 'bundle' }));
    await Promise.resolve();
    expect(loadAllChunks).not.toHaveBeenCalled();
    expect(enrichRoute).toHaveBeenCalledTimes(1);
  });

  it('waits for the bundle\'s traced line before reading a fresh import\'s map data (#1181)', async () => {
    const gateChain = route('7', { coordinates: coords, source: 'rownative', externalId: '142' });
    const traced = { ...gateChain, coordinates: [...coords, { lat: 51.5, lng: -0.08 }] };
    const catalogue = [gateChain];
    const { services, load, bundles } = withBundle(coordinatesKey(traced.coordinates));
    (services.routeService.getRouteById as ReturnType<typeof vi.fn>).mockImplementation((id: string) =>
      catalogue.find((r) => r.id === id),
    );
    (services.routeService.getAllRoutes as ReturnType<typeof vi.fn>).mockImplementation(() => catalogue);
    bundles.load.mockResolvedValue({
      bundle: { coordinatesKey: coordinatesKey(traced.coordinates), landscape: { key: 'k', savedAt: 1 }, waterway: { gatesKey: 'g', path: [] } },
      status: 'bundle',
    } as never);
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => (settle = resolve));
    const withRownative = {
      ...services,
      rownativeService: { isTracing: vi.fn(() => true), geometrySettled: vi.fn(() => settled) },
    } as unknown as Services;
    const store = new RoutesStore(withRownative);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(gateChain);
    await vi.waitFor(() => expect(bundles.load).toHaveBeenCalled());
    await Promise.resolve();
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();

    catalogue[0] = traced;
    settle();
    await vi.waitFor(() => expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1));
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(traced, expect.any(Function));
  });

  it('loads the demo landscape for a guest, offline, from its bundle (#1203)', async () => {
    resetDemoRouteBundleCache();
    const record = { key: 'k' };
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: async () => record })) as unknown as typeof fetch;
    try {
      const demo = withLandscape([route('1', { coordinates: coords })]);
      const demoStore = new RoutesStore(demo.services);
      demoStore.load();
      demoStore.selectRoute(demoStore.routes[0]!);
      await vi.waitFor(() => expect(demo.load).toHaveBeenCalled());
      expect(demo.load).toHaveBeenCalledWith(
        coords,
        expect.objectContaining({ offline: true, record: expect.objectContaining({ key: 'k' }) }),
      );
    } finally {
      globalThis.fetch = realFetch;
      resetDemoRouteBundleCache();
    }
  });

  it('hands the demo landscape the parks of its scenery file', async () => {
    resetDemoRouteBundleCache();
    const key = demoCoordinatesKey(coords);
    const park = { type: 'way', tags: { leisure: 'park' } };
    const files: Record<string, unknown> = {
      landscape: { key: 'k' },
      scenery: { coordinatesKey: key, elements: [park] },
      water: { coordinatesKey: key, elements: [] },
      elevation: { coordinatesKey: key, elevation: coords.map(() => 0) },
    };
    const realFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (url: RequestInfo | URL) => {
      const name = Object.keys(files).find((f) => String(url).includes(`-${f}.json`) || String(url).includes(`osm-${f}.json`))!;
      return { ok: true, status: 200, json: async () => files[name] };
    }) as unknown as typeof fetch;
    try {
      const demo = withLandscape([route('1', { coordinates: coords })]);
      const demoStore = new RoutesStore(demo.services);
      demoStore.load();
      demoStore.selectRoute(demoStore.routes[0]!);
      await vi.waitFor(() => expect(demo.load).toHaveBeenCalled());
      expect(demo.load).toHaveBeenCalledWith(coords, expect.objectContaining({ offline: true, sceneryElements: [park] }));
    } finally {
      globalThis.fetch = realFetch;
      resetDemoRouteBundleCache();
    }
  });
});

// #1574 D1-a — a guest rows any pre-baked catalogue course; its map data is
// read from the bundle only (maintainer, 23 Nov: guests need no external map data).
describe('RoutesStore — a guest on a catalogue course (#1574)', () => {
  const course = route('rownative-48', {
    source: 'rownative',
    externalId: '48',
    coordinates: [
      { lat: 51.5, lng: -0.9 },
      { lat: 51.51, lng: -0.9 },
    ],
  });

  function withLandscape(services: Services) {
    const load = vi.fn(async () => ({}) as never);
    const bundles = { load: vi.fn(async () => ({ bundle: null, status: 'missing' })), forget: vi.fn() };
    Object.assign(services, { landscapeService: { load }, landscapeBundles: bundles });
    return { load, bundles };
  }

  it('enriches it bundle-only and loads its landscape offline', async () => {
    const services = stubServices([course]);
    const { load } = withLandscape(services);
    const store = new RoutesStore(services);
    store.load();
    store.selectRoute(course);
    await vi.waitFor(() => expect(load).toHaveBeenCalled());

    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(
      course,
      expect.any(Function),
      { bundleOnly: true },
    );
    expect(load).toHaveBeenCalledWith(course.coordinates, { offline: true });
  });

  it('a signed-in athlete still enriches live', async () => {
    const services = stubServices([course]);
    const { load } = withLandscape(services);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(course);
    await vi.waitFor(() => expect(load).toHaveBeenCalled());

    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(course, expect.any(Function));
    expect(load).toHaveBeenCalledWith(course.coordinates);
  });

  it('a guest retry stays bundle-only', () => {
    const services = stubServices([course]);
    withLandscape(services);
    const store = new RoutesStore(services);
    store.load();
    store.retryEnrichment(course);
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledWith(
      course,
      expect.any(Function),
      { bundleOnly: true },
    );
  });
});

// #753 FR5 — late map data rebuilds the scene once. The store wrote the
// fresh enrichment, then, when the route was enriched again (a re-select,
// the line settling), the cache's copy of the same data: a new object, so
// the engine route changed and the scene rebuilt a second time (laptop
// GPU run of webgpu-route-rebuild, 2026-12-22: two rebuilds 13 ms apart).
describe('RoutesStore keeps the enrichment it holds for the same line', () => {
  it('does not swap in the cached copy of the enrichment it already has', async () => {
    const r = route('42', { coordinates: [{ lat: 52, lng: 0 }, { lat: 52.01, lng: 0 }] } as Partial<WaterRoute>);
    const services = stubServices([r]);
    const fresh = { source: 'network', segmentProfiles: [] } as never;
    let saved = false;
    const enrichment = services.routeEnrichmentService as unknown as {
      readCached: ReturnType<typeof vi.fn>;
      enrichRoute: ReturnType<typeof vi.fn>;
    };
    enrichment.enrichRoute.mockImplementation(async () => {
      saved = true;
      return fresh;
    });
    // Once saved, the cache hands back a copy each time it is read.
    enrichment.readCached.mockImplementation(() =>
      saved ? { data: { source: 'cache', segmentProfiles: [] }, stale: false } : { data: null, stale: false },
    );
    const store = new RoutesStore(services);
    store.setAthlete('user-1');
    store.selectRoute(r);
    // The store's $state wraps what it holds in a proxy: read which one by its source.
    await vi.waitFor(() => expect(store.routeEnrichments['42']?.source).toBe('network'));
    const held = store.routeEnrichments['42'];
    store.selectRoute(r);
    expect(store.routeEnrichments['42']?.source).toBe('network');
    expect(store.routeEnrichments['42']).toBe(held);
  });

  it('still takes the cache for a route it holds nothing for', () => {
    const r = route('43', { coordinates: [{ lat: 52, lng: 0 }, { lat: 52.01, lng: 0 }] } as Partial<WaterRoute>);
    const services = stubServices([r]);
    const cached = { source: 'cache', segmentProfiles: [] };
    (services.routeEnrichmentService as unknown as { readCached: ReturnType<typeof vi.fn> }).readCached.mockImplementation(() => ({
      data: cached,
      stale: false,
    }));
    const store = new RoutesStore(services);
    store.setAthlete('user-1');
    store.selectRoute(r);
    expect(store.routeEnrichments['43']?.source).toBe('cache');
  });
});

// The same run showed why: the route's line is replaced in place (the gate
// chain, then the traced waterway) while its first request is out. The
// guard compared the route object's line with itself, so the gate chain's
// answer landed as the traced line's, and the right one replaced it.
describe('RoutesStore drops an answer for a line the route no longer has', () => {
  it('when the line is replaced in place while the request is out', async () => {
    const gates = [{ lat: 52, lng: 0 }, { lat: 52.01, lng: 0 }];
    const traced = [{ lat: 52, lng: 0 }, { lat: 52.005, lng: 0.001 }, { lat: 52.01, lng: 0 }];
    const r = route('44', { coordinates: gates } as Partial<WaterRoute>);
    const services = stubServices([r]);
    const answers: Array<(v: unknown) => void> = [];
    (services.routeEnrichmentService as unknown as { enrichRoute: ReturnType<typeof vi.fn> }).enrichRoute.mockImplementation(
      () => new Promise((resolve) => answers.push(resolve)),
    );
    const store = new RoutesStore(services);
    store.setAthlete('user-1');
    store.selectRoute(r);
    expect(answers).toHaveLength(1);
    // The walk settles: the same route object now carries the traced line.
    r.coordinates = traced;
    store.selectRoute(r);
    expect(answers).toHaveLength(2);
    answers[0]!({ source: 'gate-chain', segmentProfiles: [] });
    await Promise.resolve();
    await Promise.resolve();
    expect(store.routeEnrichments['44']).toBeUndefined();
    answers[1]!({ source: 'traced', segmentProfiles: [] });
    await vi.waitFor(() => expect(store.routeEnrichments['44']?.source).toBe('traced'));
  });
});
