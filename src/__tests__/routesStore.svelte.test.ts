import { describe, it, expect, vi, beforeEach } from 'vitest';
import { flushSync } from 'svelte';

import { RoutesStore, enrichmentStatusCopy } from '../lib/ui/routesStore.svelte';
import type { Services } from '../lib/ports';
import { resetDemoRouteBundleCache } from '../lib/adapters/demoRouteBundle';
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
      importRouteFromGPX: vi.fn(),
      importRouteFromKML: vi.fn(),
      importRouteFromGeoJSON: vi.fn(),
      finalizeKMLImport: vi.fn(),
    },
    routeEnrichmentService: {
      readCached: vi.fn(() => ({ data: null, stale: false })),
      enrichRoute: vi.fn(async () => ({}) as never),
    },
  } as unknown as Services;
}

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

// #542 P1: importFile dispatches on the file type (App.tsx handleRouteFileImport,
// #194 F7). The Routes screen's file-import panel and the Row screen both rely on
// it, so the branch coverage lives here rather than only in an e2e spec.
describe('RoutesStore.importFile', () => {
  const file = (name: string, text = '{}') =>
    new File([text], name, { type: 'application/octet-stream' });

  it('rejects an unreadable file type with an error and no route', async () => {
    const store = new RoutesStore(stubServices([route('1')]));
    const imported = await store.importFile(file('track.txt'));
    expect(imported).toBeNull();
    expect(store.importError).toMatch(/not a route file/);
  });

  it('imports a GPX file, selects it and closes the panel', async () => {
    const services = stubServices([route('1')]);
    const made = route('gpx-1', { name: 'From GPX' });
    (services.routeService.importRouteFromGPX as ReturnType<typeof vi.fn>).mockReturnValue(made);
    const store = new RoutesStore(services);
    store.isImportOpen = true;

    const imported = await store.importFile(file('ride.gpx', '<gpx/>'));
    expect(imported?.id).toBe('gpx-1');
    expect(store.selectedRoute?.id).toBe('gpx-1');
    expect(store.isImportOpen).toBe(false);
    expect(store.importError).toBeNull();
  });

  it('finalizes a KML import that needs a track picked', async () => {
    const services = stubServices([route('1')]);
    const candidate = { name: 'Track A' };
    const made = route('kml-1');
    (services.routeService.importRouteFromKML as ReturnType<typeof vi.fn>).mockReturnValue({
      status: 'selectionRequired',
      candidates: [candidate],
    });
    (services.routeService.finalizeKMLImport as ReturnType<typeof vi.fn>).mockReturnValue(made);
    const store = new RoutesStore(services);

    const imported = await store.importFile(file('route.kml', '<kml/>'));
    expect(imported?.id).toBe('kml-1');
    expect(services.routeService.finalizeKMLImport).toHaveBeenCalledWith(
      candidate,
      expect.objectContaining({ difficulty: 'moderate' }),
    );
  });

  it('surfaces a KML parse error', async () => {
    const services = stubServices([route('1')]);
    (services.routeService.importRouteFromKML as ReturnType<typeof vi.fn>).mockReturnValue({
      status: 'error',
      error: 'bad kml',
    });
    const store = new RoutesStore(services);

    const imported = await store.importFile(file('route.kml', '<kml/>'));
    expect(imported).toBeNull();
    expect(store.importError).toBe('bad kml');
  });

  it('imports a GeoJSON file, taking its name from the properties', async () => {
    const services = stubServices([route('1')]);
    const made = route('geo-1');
    (services.routeService.importRouteFromGeoJSON as ReturnType<typeof vi.fn>).mockReturnValue(made);
    const store = new RoutesStore(services);

    const imported = await store.importFile(
      file('shape.geojson', '{"properties":{"name":"Lake","country":"NZ"}}'),
    );
    expect(imported?.id).toBe('geo-1');
    expect(services.routeService.importRouteFromGeoJSON).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'Lake', location: 'NZ' }),
    );
  });

  it('errors when the parser finds no usable route line', async () => {
    const services = stubServices([route('1')]);
    (services.routeService.importRouteFromGPX as ReturnType<typeof vi.fn>).mockReturnValue(undefined);
    const store = new RoutesStore(services);

    const imported = await store.importFile(file('empty.gpx', '<gpx/>'));
    expect(imported).toBeNull();
    expect(store.importError).toMatch(/no route line/);
  });

  it('passes the typed-in name to a KML import', async () => {
    const services = stubServices([route('1')]);
    (services.routeService.importRouteFromKML as ReturnType<typeof vi.fn>).mockReturnValue({
      status: 'ok',
      route: route('kml-named'),
    });
    const store = new RoutesStore(services);
    store.importRouteName = '  My Lake  ';

    await store.importFile(file('route.kml', '<kml/>'));
    expect(services.routeService.importRouteFromKML).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'My Lake' }),
    );
  });

  it('falls back to the file name and Imported location for a GeoJSON with no properties', async () => {
    const services = stubServices([route('1')]);
    (services.routeService.importRouteFromGeoJSON as ReturnType<typeof vi.fn>).mockReturnValue(route('g'));
    const store = new RoutesStore(services);

    await store.importFile(file('bay.geojson', '{"type":"FeatureCollection"}'));
    expect(services.routeService.importRouteFromGeoJSON).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ name: 'bay', location: 'Imported' }),
    );
  });

  it('reports a generic error when the parser throws a non-Error', async () => {
    const services = stubServices([route('1')]);
    (services.routeService.importRouteFromGPX as ReturnType<typeof vi.fn>).mockImplementation(() => {
      throw 'kaboom';
    });
    const store = new RoutesStore(services);

    const imported = await store.importFile(file('x.gpx', '<gpx/>'));
    expect(imported).toBeNull();
    expect(store.importError).toMatch(/could not be imported/);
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
    store.selectRoute(store.routes[0]);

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
    store.selectRoute(store.routes[0]);

    expect(store.routeEnrichmentPhase['a']).toBe('water');
    expect(enrichmentStatusCopy(store.routeEnrichmentPhase['a'])).toBe('Reading the water…');
    finish();
    await Promise.resolve();
    expect(enrichmentStatusCopy('scenery')).toBe('Dressing the banks…');
    expect(enrichmentStatusCopy(undefined)).toBe('Loading route data…');
  });
});

// Dan, 2026-11-23: the demo route and a guest (not signed in) need no
// external map data; neither asks Overpass or Open-Meteo, and so neither
// waits for it before a row.
describe('RoutesStore map data for the demo route and guests', () => {
  it('a guest selecting a route makes no enrichment call and is not held', () => {
    const services = stubServices([route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete(null);
    store.selectRoute(store.routes[0]);
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    expect(store.selectedRouteEnrichmentLoading).toBe(false);
  });

  it('the demo route enriches for every visitor, from bundled OSM (#1203)', () => {
    const services = stubServices([route('1')]);

    const guestStore = new RoutesStore(services);
    guestStore.load();
    guestStore.selectRoute(guestStore.routes[0]);
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);

    const signedInServices = stubServices([route('1')]);
    const signedIn = new RoutesStore(signedInServices);
    signedIn.load();
    signedIn.setAthlete('user-1');
    signedIn.selectRoute(signedIn.routes[0]);
    expect(signedInServices.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
  });

  it('enriches the selected route once the guest signs in', () => {
    const services = stubServices([route('7')]);
    const store = new RoutesStore(services);
    store.load();
    store.selectRoute(store.routes[0]);
    expect(services.routeEnrichmentService.enrichRoute).not.toHaveBeenCalled();
    store.setAthlete('user-1');
    expect(services.routeEnrichmentService.enrichRoute).toHaveBeenCalledTimes(1);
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
    const loaded = { origin: coords[0], key: 'k' } as never;
    const load = vi.fn(async () => loaded);
    return { services: { ...services, landscapeService: { load } } as Services, load, loaded };
  };

  it('loads the selected route once for a signed-in athlete, and keeps it', async () => {
    const { services, load, loaded } = withLandscape([route('7', { coordinates: coords })]);
    const store = new RoutesStore(services);
    store.load();
    store.setAthlete('user-1');
    store.selectRoute(store.routes[0]);
    store.selectRoute(store.routes[0]);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load).toHaveBeenCalledWith(coords);
    await Promise.resolve();
    await Promise.resolve();
    expect(store.routeLandscapes['7']).toBe(loaded);
  });

  it('loads nothing for a guest on a non-demo route, a route without a line, or without the port', () => {
    const guest = withLandscape([route('7', { coordinates: coords })]);
    const guestStore = new RoutesStore(guest.services);
    guestStore.load();
    guestStore.selectRoute(guestStore.routes[0]);

    const bare = withLandscape([route('7')]);
    const bareStore = new RoutesStore(bare.services);
    bareStore.load();
    bareStore.setAthlete('user-1');
    bareStore.selectRoute(bareStore.routes[0]);

    expect(guest.load).not.toHaveBeenCalled();
    expect(bare.load).not.toHaveBeenCalled();

    const none = new RoutesStore(stubServices([route('7', { coordinates: coords })]));
    none.load();
    none.setAthlete('user-1');
    expect(() => none.selectRoute(none.routes[0])).not.toThrow();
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
      demoStore.selectRoute(demoStore.routes[0]);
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
});
