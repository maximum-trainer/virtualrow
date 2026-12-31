import { runDetectionInline } from '../lib/adapters/routeDetectionRunner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WaterRoute } from '../lib/types/index';
import {
  ELEVATION_API_URL,
  TOWPATH_CORRIDOR_METERS,
  OVERPASS_API_URL,
  OVERPASS_MIRROR_URL,
  buildOverpassWaterQuery,
  buildOverpassSceneryQuery,
  corridorPolyline,
  mergeOverpassElements,
  enrichmentSourceOf,
  SCENERY_CORRIDOR_METERS,
  OVERPASS_WATER_TIMEOUT_MS,
  OVERPASS_SCENERY_TIMEOUT_MS,
  ROUTE_ENRICHMENT_CACHE_TTL_MS,
  MAX_TERRAIN_RELIEF_SCENE_UNITS,
  RouteEnrichmentService,
  SHORE_QUERY_MARGIN_METERS,
  ISLAND_RELATION_MAX_MEMBERS,
  TERRAIN_RELIEF_SCALE,
  buildBoundingBox,
  buildTerrainProfile,
  FLAT_TERRAIN_PROFILE,
  proceduralTerrainProfile,
  PROCEDURAL_RELIEF_METRES,
  PROCEDURAL_RELIEF_SAMPLE_METRES,
  calculateBearingDeltaForSegments,
  createFallbackRouteEnrichment,
  elementsNearRoute,
  getRouteEnrichmentCacheKey,
  lakeSurfaceFor,
  loadCachedRouteEnrichment,
  mapOsmTagsToSceneryProfile,
  getTerrainReliefForProgress,
  normalizeElevations,
  saveCachedRouteEnrichment,
  splitCoordinatesIntoElevationBatches,
  type OverpassElement,
  type RouteEnrichmentData,
} from '../lib/adapters/routeEnrichmentService';

const routeFixture: WaterRoute = {
  id: 'route-1',
  name: 'Test Canal',
  description: 'Test route',
  distance: 2,
  difficulty: 'moderate',
  location: 'Somewhere',
  coordinates: [
    { lat: 51.5, lng: -0.11 },
    { lat: 51.5005, lng: -0.1097 },
    { lat: 51.501, lng: -0.1091 },
    { lat: 51.5014, lng: -0.1084 },
  ],
  elevationGain: 0,
  estimatedTime: 20,
  tags: ['canal'],
  createdAt: new Date('2025-01-01T00:00:00Z'),
};

const routeWithoutWaterTags: WaterRoute = {
  ...routeFixture,
  id: 'route-2',
  tags: [],
};

const FIXTURE_BOUNDS = {
  minlat: 51.499,
  minlon: -0.112,
  maxlat: 51.503,
  maxlon: -0.107,
};

/** A forest bank and a 14 m canal, both covering the whole fixture route. */
const DEFAULT_OVERPASS_ELEMENTS: OverpassElement[] = [
  { type: 'way', id: 1, tags: { landuse: 'forest' }, bounds: FIXTURE_BOUNDS },
  { type: 'way', id: 2, tags: { waterway: 'canal', width: '14' }, bounds: FIXTURE_BOUNDS },
];

interface FetchStubOptions {
  /**
   * Elevation for the n-th coordinate of the whole route (`null` models an
   * OpenTopoData no-data cell). `index` is route-global, not batch-local.
   */
  elevationFor?: (index: number, location: string) => number | null;
  /** Force the `results` length per batch — used to model a short/long payload. */
  elevationResultCount?: number;
  elements?: OverpassElement[];
  elevationStatus?: number;
  overpassStatus?: number;
  /** #741: the main Overpass instance's status; the mirror answers with `overpassStatus`. */
  primaryStatus?: number;
  /** #741: the scenery (buildings) query's status, on both instances. */
  sceneryStatus?: number;
  /**
   * #1233: the 200 body for one Overpass call, or undefined for the usual
   * `{ elements }`. `'not-json'` models the mirror's XML/HTML error page.
   */
  overpassBody?: (url: string, query: string) => unknown;
  /** Keeps a request pending so concurrent callers genuinely overlap. */
  delayMs?: number;
}

/**
 * Fetch double for `RouteEnrichmentService`.
 *
 * Dispatch is keyed on the request **URL**, never on invocation order: the
 * service issues its two upstream calls inside a `Promise.all` and splits
 * elevations into batches, so an order-keyed double (`mockResolvedValueOnce`
 * twice) silently feeds the Overpass body into the elevation parser as soon as
 * either of those details changes. Counts are exposed per upstream for the
 * same reason.
 */
const createFetchStub = (options: FetchStubOptions = {}) => {
  const {
    elevationFor = (index) => 5 + index,
    elevationResultCount,
    elements = DEFAULT_OVERPASS_ELEMENTS,
    elevationStatus = 200,
    overpassStatus = 200,
    primaryStatus,
    sceneryStatus = 200,
    delayMs = 0,
    overpassBody,
  } = options;

  const elevationRequests: string[] = [];
  const overpassRequests: Array<RequestInit & { url: string; query: string }> = [];
  let nextElevationIndex = 0;

  const respond = (status: number, body: unknown) =>
    ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => body,
    }) as Response;

  const fetchStub = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      if (url.startsWith(ELEVATION_API_URL)) {
        elevationRequests.push(url);
        if (elevationStatus < 200 || elevationStatus >= 300) {
          return respond(elevationStatus, { error: true, reason: 'Too Many Requests' });
        }
        // #741 D1 — Open-Meteo's elevation API: comma-separated `latitude`
        // and `longitude` lists in, `{ elevation: number[] }` out.
        const params = new URL(url).searchParams;
        const lats = (params.get('latitude') ?? '').split(',').filter(Boolean);
        const lngs = (params.get('longitude') ?? '').split(',').filter(Boolean);
        const locations = lats.map((lat, i) => `${lat},${lngs[i] ?? ''}`);
        const offset = nextElevationIndex;
        nextElevationIndex += locations.length;
        return respond(200, {
          elevation: Array.from(
            { length: elevationResultCount ?? locations.length },
            (_, position) => elevationFor(offset + position, locations[position] ?? ''),
          ),
        });
      }

      if (url === OVERPASS_API_URL || url === OVERPASS_MIRROR_URL) {
        const query = decodeURIComponent(String(init?.body ?? '').replace(/^data=/, ''));
        overpassRequests.push({ ...(init ?? {}), url, query });
        const status = url === OVERPASS_API_URL && primaryStatus !== undefined
          ? primaryStatus
          : query.includes('"building"') && sceneryStatus !== 200
            ? sceneryStatus
            : overpassStatus;
        if (status < 200 || status >= 300) {
          return respond(status, { error: 'Gateway Timeout' });
        }
        const body = overpassBody?.(url, query);
        if (body === 'not-json') {
          return {
            ok: true,
            status: 200,
            json: async () => JSON.parse('<?xml version="1.0"?><osm><remark>runtime error</remark></osm>'),
          } as unknown as Response;
        }
        return respond(200, body ?? { elements });
      }

      throw new Error(`Unexpected request URL: ${url}`);
    },
  );

  return {
    fetch: fetchStub as unknown as typeof fetch,
    elevationCalls: () => [...elevationRequests],
    overpassCalls: () => [...overpassRequests],
  };
};

/** Write `data` to the cache and back-date it past the TTL. */
const seedStaleCacheEntry = (routeId: string, data: RouteEnrichmentData) => {
  saveCachedRouteEnrichment(routeId, data, localStorage);
  const key = getRouteEnrichmentCacheKey(routeId);
  const raw = JSON.parse(localStorage.getItem(key) ?? '{}');
  raw.savedAt = Date.now() - ROUTE_ENRICHMENT_CACHE_TTL_MS - 1000;
  localStorage.setItem(key, JSON.stringify(raw));
};

describe('route enrichment helpers', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it('maps OSM tags to scenery profiles', () => {
    // #712 FR2: broadleaf forest reads as woodland; see sceneryFromTags.test.ts
    // for the full mapping surface.
    expect(mapOsmTagsToSceneryProfile({ landuse: 'forest' })).toBe('woodland');
    expect(mapOsmTagsToSceneryProfile({ landuse: 'farmland' })).toBe('farmland');
    expect(mapOsmTagsToSceneryProfile({ natural: 'wetland' })).toBe('wetland');
    expect(mapOsmTagsToSceneryProfile({ building: 'yes' })).toBe('commercial');
    expect(mapOsmTagsToSceneryProfile({})).toBe('fallback');
  });

  it('splits elevation requests into batches of 100 points', () => {
    const coordinates = Array.from({ length: 205 }, (_, index) => ({
      lat: 51 + index * 0.0001,
      lng: -0.1,
    }));

    const batches = splitCoordinatesIntoElevationBatches(coordinates);

    expect(batches).toHaveLength(3);
    expect(batches[0]).toHaveLength(100);
    expect(batches[1]).toHaveLength(100);
    expect(batches[2]).toHaveLength(5);
  });

  it('calculates bearing deltas between consecutive segments', () => {
    expect(calculateBearingDeltaForSegments([10, 12, 45, 355])).toEqual([
      0,
      2,
      33,
      50,
    ]);
  });

  it('normalises elevation payloads to one value per coordinate', () => {
    // Exact length is passed through untouched.
    expect(normalizeElevations([1, 2, 3], 3)).toEqual([1, 2, 3]);
    // Short payloads pad with the last known value…
    expect(normalizeElevations([1, 2], 4)).toEqual([1, 2, 2, 2]);
    // …and with 0 when there is no last known value.
    expect(normalizeElevations([], 2)).toEqual([0, 0]);
    // Long payloads are truncated to the coordinate count.
    expect(normalizeElevations([1, 2, 3, 4], 2)).toEqual([1, 2]);
    // null / non-finite entries become 0 without shifting later values.
    expect(normalizeElevations([Number.NaN, null, 7], 3)).toEqual([0, 0, 7]);
    expect(normalizeElevations([undefined, Number.POSITIVE_INFINITY], 2)).toEqual([0, 0]);
  });

  it('reads fresh and stale cache entries correctly', () => {
    const cached = createFallbackRouteEnrichment(routeFixture);
    saveCachedRouteEnrichment(routeFixture.id, cached, localStorage);

    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toMatchObject({
      stale: false,
      data: expect.objectContaining({ routeId: routeFixture.id }),
    });

    const key = getRouteEnrichmentCacheKey(routeFixture.id);
    const raw = JSON.parse(localStorage.getItem(key) ?? '{}');
    raw.savedAt = Date.now() - ROUTE_ENRICHMENT_CACHE_TTL_MS - 1000;
    localStorage.setItem(key, JSON.stringify(raw));

    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage).stale).toBe(true);
  });

  it('treats corrupt or malformed cache entries as a miss', () => {
    const miss = { data: null, stale: false };
    const key = getRouteEnrichmentCacheKey(routeFixture.id);

    // Nothing stored at all.
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toEqual(miss);

    // Unparseable JSON.
    localStorage.setItem(key, '{not json');
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toEqual(miss);

    // Parseable, but no `data`.
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now() }));
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toEqual(miss);

    // Parseable, but `savedAt` is not a number, so staleness is unknowable.
    localStorage.setItem(
      key,
      JSON.stringify({
        savedAt: '2025-01-01',
        data: createFallbackRouteEnrichment(routeFixture),
      }),
    );
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toEqual(miss);

    // No storage at all (SSR / privacy mode).
    expect(loadCachedRouteEnrichment(routeFixture.id, null)).toEqual(miss);
  });

  const buildOverpassQuery = (coordinates: typeof routeFixture.coordinates) =>
    buildOverpassWaterQuery(coordinates) + buildOverpassSceneryQuery(coordinates);

  it('builds an Overpass query with the expected tag filters', () => {
    const query = buildOverpassQuery(routeFixture.coordinates);

    expect(query).toContain('way["landuse"]');
    expect(query).toContain('way["waterway"]');
    expect(query).toContain('relation["building"]');
    expect(query).toContain('node["natural"]');
  });

  it('asks for the bridges over the route, so Tier C can be placed (#232)', () => {
    const query = buildOverpassQuery(routeFixture.coordinates);

    expect(query).toContain('way["bridge"]');
  });

  it('asks for the streets, tracks and car parks by the bank, for the ground round the houses', () => {
    const query = buildOverpassSceneryQuery(routeFixture.coordinates);

    expect(query).toMatch(/way\["highway"~"\^\([^"]*residential[^"]*track[^"]*\)\$"\]\(around:/);
    expect(query).toContain('way["amenity"="parking"](around:');
  });

  it('asks for the roads and railways joined to each bridge deck, for its approach ramps (#1323)', () => {
    const query = buildOverpassQuery(routeFixture.coordinates);

    expect(query).toContain('node(w.bridges)->.bridgeNodes;');
    expect(query).toContain('way(bn.bridgeNodes)["highway"]');
    expect(query).toContain('way(bn.bridgeNodes)["railway"]');
  });

  it('asks for islands, piers and water far enough out for shore detection to reach (#493 FR20)', () => {
    const query = buildOverpassQuery(routeFixture.coordinates);
    const near = buildBoundingBox(routeFixture.coordinates);
    const wide = buildBoundingBox(routeFixture.coordinates, SHORE_QUERY_MARGIN_METERS);
    const bboxOf = (box: typeof near) => `${box.minLat},${box.minLng},${box.maxLat},${box.maxLng}`;

    expect(SHORE_QUERY_MARGIN_METERS).toBeGreaterThanOrEqual(600);
    for (const selector of [
      'way["natural"~"^(water|bay|strait|coastline|bare_rock|shoal)$"]',
      'relation["natural"~"^(water|bay|strait|coastline|bare_rock|shoal)$"]',
      'way["waterway"]',
      'relation["waterway"]',
      'way["landuse"~"^(reservoir|basin)$"]',
      'way["place"~"^(island|islet)$"]',
      'node["place"~"^(island|islet)$"]',
      'way["man_made"~"^(pier|breakwater|groyne)$"]',
    ]) {
      expect(query).toContain(`${selector}(${bboxOf(wide)})`);
    }
    // Island relations are capped by size: on a coast, Great Britain itself (5,727 members,
    // ~900k vertices) is a place=island relation, and its coastline already says where land is.
    expect(ISLAND_RELATION_MAX_MEMBERS).toBeLessThan(5727);
    expect(query).toContain(`relation["place"~"^(island|islet)$"](${bboxOf(wide)})(if:count_members() < ${ISLAND_RELATION_MAX_MEMBERS});`);
    // Land use stays on the near box; buildings go to the corridor (#741 FR4).
    expect(query).toContain(`way["landuse"](${bboxOf(near)})`);
    expect(query).toContain(`way["building"](around:${SCENERY_CORRIDOR_METERS},`);
  });

  it('keeps the wide-box extras away from the existing segment profiles (#493 Phase 1)', () => {
    // A wood fetched only because of the wider water margin, 500 m off the route.
    const farWood: OverpassElement = {
      type: 'way',
      id: 7,
      tags: { natural: 'wood' },
      bounds: { minlat: 51.506, minlon: -0.11, maxlat: 51.507, maxlon: -0.109 },
    };
    const nearWater: OverpassElement = {
      type: 'way',
      id: 8,
      tags: { waterway: 'canal' },
      bounds: { minlat: 51.4995, minlon: -0.1105, maxlat: 51.5015, maxlon: -0.108 },
    };

    expect(elementsNearRoute(routeFixture.coordinates, [farWood, nearWater])).toEqual([nearWater]);
  });
});

describe('terrain relief (#202)', () => {
  it('returns a flat profile when there is no elevation data', () => {
    expect(buildTerrainProfile(undefined).relief).toEqual([]);
    expect(buildTerrainProfile([]).relief).toEqual([]);
    expect(buildTerrainProfile([Number.NaN, Number.POSITIVE_INFINITY]).relief).toEqual([]);
  });

  it('returns a flat profile for genuinely flat water, so the scene is unchanged', () => {
    // createFallbackRouteEnrichment fills elevations with zeros. That has to
    // render exactly as it did before elevations were consumed.
    const profile = buildTerrainProfile([0, 0, 0, 0]);

    expect(profile.relief).toEqual([]);
    expect(profile.rangeMeters).toBe(0);
    expect(getTerrainReliefForProgress(profile, 0.5)).toBe(0);
  });

  it('rolls ±1.5 m about 1.5 m with no elevations when the route length is known (#1184 FR5)', () => {
    const profile = buildTerrainProfile([0, 0, 0], 3000);
    expect(profile.relief.length).toBe(3000 / PROCEDURAL_RELIEF_SAMPLE_METRES + 1);
    expect(Math.min(...profile.relief)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...profile.relief)).toBeLessThanOrEqual(2 * PROCEDURAL_RELIEF_METRES + 1e-9);
    // Within any 400 m the land rises and falls by more than a metre.
    for (let i = 0; i + 40 < profile.relief.length; i += 40) {
      const w = profile.relief.slice(i, i + 41);
      expect(Math.max(...w) - Math.min(...w)).toBeGreaterThan(1);
    }
    expect(buildTerrainProfile(null, 3000)).toEqual(profile);
    expect(proceduralTerrainProfile(0)).toBe(FLAT_TERRAIN_PROFILE);
    // Measured elevations still win.
    expect(buildTerrainProfile([0, 100], 3000).relief).toEqual(buildTerrainProfile([0, 100]).relief);
  });

  it('anchors relief to the route minimum rather than sea level', () => {
    // A course at 1,500 m is not 1,500 units up in the air; only its own
    // 40 m of internal relief is drawn.
    const profile = buildTerrainProfile([1500, 1520, 1540]);

    expect(profile.rangeMeters).toBe(40);
    expect(profile.relief[0]).toBe(0);
    expect(profile.relief[2]).toBeCloseTo(40 * TERRAIN_RELIEF_SCALE, 6);
  });

  it('clamps relief so an alpine course stays rowable', () => {
    const profile = buildTerrainProfile([0, 100000]);

    expect(profile.relief[1]).toBe(MAX_TERRAIN_RELIEF_SCENE_UNITS);
  });

  it('treats a non-finite sample as ground level instead of poisoning the mesh', () => {
    const profile = buildTerrainProfile([0, Number.NaN, 100]);

    expect(profile.relief.every((value) => Number.isFinite(value))).toBe(true);
    expect(profile.relief[1]).toBe(0);
  });

  it('interpolates between samples along the route', () => {
    const profile = buildTerrainProfile([0, 100]);

    expect(getTerrainReliefForProgress(profile, 0)).toBeCloseTo(0, 6);
    expect(getTerrainReliefForProgress(profile, 1)).toBeCloseTo(100 * TERRAIN_RELIEF_SCALE, 6);
    expect(getTerrainReliefForProgress(profile, 0.5)).toBeCloseTo(50 * TERRAIN_RELIEF_SCALE, 6);
  });

  it('clamps progress and survives a non-finite one', () => {
    const profile = buildTerrainProfile([0, 100]);

    expect(getTerrainReliefForProgress(profile, -3)).toBe(0);
    expect(getTerrainReliefForProgress(profile, 4)).toBeCloseTo(100 * TERRAIN_RELIEF_SCALE, 6);
    expect(getTerrainReliefForProgress(profile, Number.NaN)).toBe(0);
  });

  it('never returns a non-finite height, whatever the input', () => {
    const profile = buildTerrainProfile([10, Number.NaN, 30, 20]);

    for (let t = 0; t <= 1; t += 0.05) {
      expect(Number.isFinite(getTerrainReliefForProgress(profile, t))).toBe(true);
    }
  });

  it('produces plausible relief for realistic waterway profiles (#214 A4)', () => {
    // Cam (flat): ~8 m drop over 5 km — should be barely perceptible
    const cam = buildTerrainProfile([12, 10, 8, 6, 4]);
    expect(cam.rangeMeters).toBe(8);
    expect(Math.max(...cam.relief)).toBeCloseTo(8 * TERRAIN_RELIEF_SCALE, 6);
    expect(Math.max(...cam.relief)).toBeLessThan(1);

    // Danube gorge: ~290 m range — should be dramatic but under the cap
    const danube = buildTerrainProfile([60, 120, 200, 290, 350]);
    expect(danube.rangeMeters).toBe(290);
    expect(Math.max(...danube.relief)).toBeCloseTo(290 * TERRAIN_RELIEF_SCALE, 6);
    expect(Math.max(...danube.relief)).toBeLessThan(MAX_TERRAIN_RELIEF_SCENE_UNITS);
  });
});

describe('RouteEnrichmentService', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    localStorage.clear();
    // Here as well as before each test: the last test in this block can leave a
    // throwing `Storage.setItem` behind, and under the shuffled CI run the next
    // block to run may be one that needs the cache to work.
    vi.restoreAllMocks();
  });

  it('fetches enrichment data, caches it, and reuses the cache on subsequent loads', async () => {
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const first = await service.enrichRoute(routeFixture);
    const second = await service.enrichRoute(routeFixture);

    expect(stub.elevationCalls()).toHaveLength(1);
    expect(stub.overpassCalls()).toHaveLength(2);
    expect(stub.overpassCalls()[0]!.method).toBe('POST');
    expect(first.source).toBe('network');
    expect(first.elevations).toEqual([5, 6, 7, 8]);
    expect(first.waterBodyType).toBe('canal');
    // #712 FR2: `landuse=forest` detected land now reads as `woodland` (was `forest`).
    expect(first.segmentProfiles[0]!.sceneryProfile).toBe('woodland');
    expect(first.segmentProfiles[0]!.waterWidthMeters).toBe(14);
    expect(first.segmentProfiles.length).toBeGreaterThan(0);
    expect(second.source).toBe('cache');
  });

  it('calls the global fetch with the correct receiver when none is injected (#493 AC8)', async () => {
    // Regression: the constructor default stored a bare `fetch` on an instance
    // field, so `this.fetchImpl(...)` invoked it with the service as its
    // receiver. Browsers throw "Illegal invocation" for that, the catch turned
    // it into fallback data, and no browser ever asked Overpass or
    // OpenTopoData. Every other test injects a double, so only a real browser
    // hit it - the same defect rownativeService.test.ts pins for that service.
    const stub = createFetchStub();
    const globalFetch = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(function (this: unknown, input: RequestInfo | URL, init?: RequestInit) {
        if (this instanceof RouteEnrichmentService) throw new TypeError('Illegal invocation');
        return stub.fetch(input, init);
      });

    const service = new RouteEnrichmentService(undefined, localStorage, runDetectionInline);
    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('network');
    expect(globalFetch).toHaveBeenCalled();
    expect(globalFetch.mock.instances.some((receiver) => receiver instanceof RouteEnrichmentService)).toBe(false);
  });

  it('hands detection to its runner with the route and the Overpass response (#493 D23 b)', async () => {
    const stub = createFetchStub();
    const detect = vi.fn(runDetectionInline);
    const service = new RouteEnrichmentService(stub.fetch, localStorage, detect);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(detect).toHaveBeenCalledTimes(1);
    expect(detect.mock.calls[0]![0].coordinates).toEqual(routeFixture.coordinates);
    expect(detect.mock.calls[0]![0].coastlineBounds).toBeDefined();
    expect(enrichment.waterDetection).toEqual({
      shares: (await detect.mock.results[0]!.value).detected.shares,
      ...(await detect.mock.results[0]!.value).summary,
    });
  });

  it('falls back quietly when detection itself fails', async () => {
    const stub = createFetchStub();
    const detect = vi.fn().mockRejectedValue(new Error('worker and inline both failed'));
    const service = new RouteEnrichmentService(stub.fetch, localStorage, detect);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('fallback');
  });

  it('issues one elevation request per 100-point batch and stitches the results', async () => {
    const longRoute: WaterRoute = {
      ...routeFixture,
      id: 'route-long',
      coordinates: Array.from({ length: 205 }, (_, index) => ({
        lat: 51.5 + index * 0.0001,
        lng: -0.11,
      })),
    };
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(longRoute);

    expect(stub.elevationCalls()).toHaveLength(3);
    expect(stub.overpassCalls()).toHaveLength(2);
    expect(enrichment.source).toBe('network');
    expect(enrichment.elevations).toHaveLength(205);
    // Batch boundaries are stitched in order, not overwritten.
    expect(enrichment.elevations[0]).toBe(5);
    expect(enrichment.elevations[99]).toBe(104);
    expect(enrichment.elevations[100]).toBe(105);
    expect(enrichment.elevations[204]).toBe(209);
  });

  it('constrains an elevation payload whose length does not match the route', async () => {
    const stub = createFetchStub({ elevationResultCount: 1 });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    // Overpass scenery is still valid, so a short elevation payload must not
    // degrade the whole result to 'fallback' — it is padded instead.
    expect(enrichment.source).toBe('network');
    expect(enrichment.elevations).toHaveLength(routeFixture.coordinates.length);
    expect(enrichment.elevations).toEqual([5, 5, 5, 5]);
  });

  // #741 FR2 / D1 — Open-Meteo sends CORS headers, so the lookup works
  // from the browser (OpenTopoData's public API failed on every route).
  it('asks the Open-Meteo elevation API with matching latitude and longitude lists', async () => {
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    await service.enrichRoute(routeFixture);

    const requests = stub.elevationCalls();
    expect(requests.length).toBeGreaterThan(0);
    expect(ELEVATION_API_URL).toBe('https://api.open-meteo.com/v1/elevation');
    const params = new URL(requests[0]!).searchParams;
    const lats = params.get('latitude')!.split(',').map(Number);
    const lngs = params.get('longitude')!.split(',').map(Number);
    expect(lats).toEqual(routeFixture.coordinates.map((c) => c.lat));
    expect(lngs).toEqual(routeFixture.coordinates.map((c) => c.lng));
  });

  it('substitutes 0 for null elevations (no-data cells)', async () => {
    const stub = createFetchStub({
      elevationFor: (index) => (index === 1 ? null : 12),
    });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('network');
    expect(enrichment.elevations).toEqual([12, 0, 12, 12]);
  });

  it('falls back quietly when the APIs fail', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const service = new RouteEnrichmentService(
      fetchMock as unknown as typeof fetch,
      localStorage,
    );

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('fallback');
    // Water body comes from the route's own tags (['canal']).
    expect(enrichment.waterBodyType).toBe('canal');
    expect(enrichment.elevations).toHaveLength(routeFixture.coordinates.length);
    expect(enrichment.segmentProfiles.length).toBeGreaterThan(0);
    // A synthetic fallback must never be persisted as if it were real data.
    expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
  });

  it('falls back when the Overpass API returns a non-2xx status', async () => {
    const stub = createFetchStub({ overpassStatus: 504 });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('fallback');
    expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
  });

  // The public OpenTopoData endpoint sends no CORS headers, so from a browser
  // the elevation request fails on every route (measured on the live deploy,
  // 2026-11-22: "TypeError: Failed to fetch" while Overpass returned 2.9 MB of
  // valid data 32 s later). Awaiting both in one `Promise.all` threw that
  // Overpass answer away and every imported course rendered as the same
  // generic canal. Elevation only drives bank relief; losing it must not cost
  // the water shape, shore widths, buildings and crossings.
  // #741 VP-21 FR4 — the water first, then the scenery, each retried once
  // on the mirror; a scenery failure keeps the real water.
  // #741 FR5 — the Row screen says which part of the wait it is in.
  it('reports the water phase, then the scenery phase', async () => {
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);
    const phases: string[] = [];

    await service.enrichRoute(routeFixture, (phase) => phases.push(phase));

    expect(phases).toEqual(['water', 'scenery']);
  });

  describe('two Overpass queries (#741 FR4)', () => {
    it('asks for the water, then the scenery, and merges them', async () => {
      const stub = createFetchStub();
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      const calls = stub.overpassCalls();
      // #1327 FR4 — the first try alternates: water on kumi, scenery on the main instance.
      expect(calls.map((c) => c.url)).toEqual([OVERPASS_MIRROR_URL, OVERPASS_API_URL]);
      expect(calls[0]!.query).toContain('way["waterway"]');
      expect(calls[0]!.query).not.toContain('"building"');
      expect(calls[1]!.query).toContain('way["building"](around:');
      for (const call of calls) expect(call.query).toContain('out geom qt;');
      expect(enrichment.enrichmentSource).toBe('osm');
      expect(enrichmentSourceOf(enrichment)).toBe('osm');
      // Both queries returned the same two elements; each counts once.
      expect(enrichment.waterWidthMeters).toBe(14);
    });

    it('records the shoreline biome on each bank every 25 m (#725 FR10)', async () => {
      const stub = createFetchStub();
      const service = new RouteEnrichmentService(stub.fetch, localStorage);
      const enrichment = await service.enrichRoute(routeFixture);
      const strip = enrichment.shoreBiomes!;
      expect(strip.stepMeters).toBe(25);
      expect(strip.left.length).toBeGreaterThan(0);
      expect(strip.right).toHaveLength(strip.left.length);
      expect(strip.left + strip.right).toMatch(/^[grvsk]+$/);
    });

    it('asks for the footways, paths and cycleways beside the route, and records the towpath (#1146 FR3)', async () => {
      const towpath: OverpassElement = {
        type: 'way',
        id: 77,
        tags: { highway: 'footway' },
        // The route moved ~20 m east: the right bank's towpath.
        geometry: routeFixture.coordinates.map((c) => ({ lat: c.lat, lon: c.lng + 0.0003 })),
      };
      const stub = createFetchStub({ elements: [...DEFAULT_OVERPASS_ELEMENTS, towpath] });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);
      const enrichment = await service.enrichRoute(routeFixture);
      expect(stub.overpassCalls()[1]?.query).toContain(`way["highway"~"^(footway|path|cycleway)$"](around:${TOWPATH_CORRIDOR_METERS},`);
      const strip = enrichment.towpaths!;
      expect(strip.left).toMatch(/^-+$/);
      expect(strip.right).toMatch(/[a-z]/);
    });

    it('asks for the rowing clubs and records the named ones beside the route (#1146 FR6)', async () => {
      const clubNode: OverpassElement = { type: 'node', id: 88, tags: { sport: 'rowing', name: 'Test Rowing Club' }, lat: 51.5006, lon: -0.1094 };
      const stub = createFetchStub({ elements: [...DEFAULT_OVERPASS_ELEMENTS, clubNode] });
      const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
      expect(stub.overpassCalls()[1]?.query).toContain('nwr["sport"~"rowing"](around:');
      expect(enrichment.rowingClubs?.map((c) => c.name)).toEqual(['Test Rowing Club']);
    });

    it('leaves the towpath out when neither bank has one', async () => {
      const enrichment = await new RouteEnrichmentService(createFetchStub().fetch, localStorage).enrichRoute(routeFixture);
      expect(enrichment.towpaths).toBeUndefined();
    });

    it('retries a failed query once on the other endpoint', async () => {
      const stub = createFetchStub({ primaryStatus: 504 });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      // Water starts on kumi and gets its answer; scenery starts on the
      // failing main instance and moves to kumi (#1327 FR4).
      expect(stub.overpassCalls().map((c) => c.url)).toEqual([
        OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_MIRROR_URL,
      ]);
      expect(enrichment.source).toBe('network');
      expect(enrichment.waterBodyType).toBe('canal');
    });

    it('keeps the real water when the scenery query fails, and does not cache it', async () => {
      const stub = createFetchStub({ sceneryStatus: 504 });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      expect(enrichment.source).toBe('network');
      expect(enrichment.waterBodyType).toBe('canal');
      expect(enrichment.waterWidthMeters).toBe(14);
      expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
    });

    // #1233 — Overpass can fail a query and still answer 200, with a
    // "runtime error" remark and no (or truncated) elements.
    describe('a 200 that is really a timeout (#1233)', () => {
      const TIMED_OUT = 'runtime error: Query timed out in "query" at line 3 after 41 seconds.';

      it('fails the water over to the mirror, and caches only the mirror\'s real answer', async () => {
        const stub = createFetchStub({
          overpassBody: (url) => (url === OVERPASS_API_URL ? { elements: [], remark: TIMED_OUT } : undefined),
        });
        const service = new RouteEnrichmentService(stub.fetch, localStorage);

        const enrichment = await service.enrichRoute(routeFixture);

        expect(stub.overpassCalls().map((c) => c.url)).toEqual([
          OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_MIRROR_URL,
        ]);
        expect(enrichment.source).toBe('network');
        expect(enrichment.waterBodyType).toBe('canal');
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).not.toBeNull();
      });

      it('falls back, uncached, when the water query times out on both instances', async () => {
        const stub = createFetchStub({ overpassBody: () => ({ elements: [], remark: TIMED_OUT }) });
        const service = new RouteEnrichmentService(stub.fetch, localStorage);

        const enrichment = await service.enrichRoute(routeFixture);

        expect(enrichment.source).toBe('fallback');
        expect(enrichmentSourceOf(enrichment)).toBe('fallback');
        expect(stub.overpassCalls()).toHaveLength(2);
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();

        // Nothing was kept, so the next selection asks again.
        const again = createFetchStub();
        const recovered = await new RouteEnrichmentService(again.fetch, localStorage).enrichRoute(routeFixture);
        expect(again.overpassCalls().length).toBeGreaterThan(0);
        expect(recovered.source).toBe('network');
      });

      it('keeps the real water when the scenery query times out, and does not cache it', async () => {
        const stub = createFetchStub({
          overpassBody: (_url, query) =>
            query.includes('"building"') ? { elements: [], remark: TIMED_OUT } : undefined,
        });
        const service = new RouteEnrichmentService(stub.fetch, localStorage);

        const enrichment = await service.enrichRoute(routeFixture);

        expect(stub.overpassCalls().map((c) => c.url)).toEqual([
          OVERPASS_MIRROR_URL, OVERPASS_API_URL, OVERPASS_MIRROR_URL,
        ]);
        expect(enrichment.source).toBe('network');
        expect(enrichment.waterWidthMeters).toBe(14);
        // #1297 — and says so, so the row screen offers Retry.
        expect(enrichment.sceneryUnavailable).toBe(true);
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
      });

      it('treats a truncated answer (elements plus a timeout remark) as a failure', async () => {
        const stub = createFetchStub({
          overpassBody: (_url, query) =>
            query.includes('"building"') ? { elements: DEFAULT_OVERPASS_ELEMENTS, remark: TIMED_OUT } : undefined,
        });
        await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
      });

      it('fails over when the mirror answers with a page that is not JSON', async () => {
        const stub = createFetchStub({
          primaryStatus: 504,
          overpassBody: (url) => (url === OVERPASS_MIRROR_URL ? 'not-json' : undefined),
        });
        const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
        expect(enrichment.source).toBe('fallback');
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
      });

      it('keeps elements beside an informational remark, and caches a real empty answer (AC2)', async () => {
        const stub = createFetchStub({
          overpassBody: (_url, query) =>
            query.includes('"building"')
              ? { elements: [], remark: 'runtime remark: some elements were skipped' }
              : { elements: DEFAULT_OVERPASS_ELEMENTS, remark: 'informational' },
        });
        const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
        expect(stub.overpassCalls()).toHaveLength(2);
        expect(enrichment.source).toBe('network');
        expect(enrichment.waterBodyType).toBe('canal');
        expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).not.toBeNull();
      });
    });

    it('falls back when the water query fails on both instances', async () => {
      const stub = createFetchStub({ overpassStatus: 504 });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      expect(enrichment.source).toBe('fallback');
      expect(enrichmentSourceOf(enrichment)).toBe('fallback');
      // The scenery query is never sent without water to put it beside.
      expect(stub.overpassCalls()).toHaveLength(2);
    });

    // #1181 FR3 — elevation lives on a different host (Open-Meteo), so an
    // Overpass outage must not take relief down with it. Without this, the
    // Charles River case in the 10 Dec 2026 review played flat (`relief:
    // null`) even though Open-Meteo answered 200. The water shape is still
    // the generic fallback here; only the elevations are real.
    it('keeps real elevations when Overpass fails but Open-Meteo answers', async () => {
      const stub = createFetchStub({
        overpassStatus: 504,
        elevationFor: (index) => 100 + index * 10,
      });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      expect(enrichment.source).toBe('fallback');
      expect(enrichment.elevationSource).toBe('network');
      expect(enrichment.elevations).toEqual([100, 110, 120, 130]);
      expect(stub.elevationCalls().length).toBeGreaterThan(0);
    });

    it('leaves the fallback flat when Overpass and Open-Meteo both fail', async () => {
      const stub = createFetchStub({ overpassStatus: 504, elevationStatus: 500 });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      expect(enrichment.source).toBe('fallback');
      expect(enrichment.elevationSource).toBeUndefined();
      expect(enrichment.elevations.every((e) => e === 0)).toBe(true);
    });

    it('gives up on a query that never answers, and tries the mirror', async () => {
      vi.useFakeTimers();
      try {
        const urls: string[] = [];
        const ok = createFetchStub().fetch;
        const hangsOnPrimary = (async (input: RequestInfo | URL, init?: RequestInit) => {
          urls.push(String(input));
          if (String(input) === OVERPASS_API_URL) return new Promise<Response>(() => {});
          return ok(input, init);
        }) as typeof fetch;
        const service = new RouteEnrichmentService(hangsOnPrimary, localStorage);
        const pending = service.enrichRoute(routeFixture);
        await vi.advanceTimersByTimeAsync(OVERPASS_WATER_TIMEOUT_MS + 1);
        await vi.advanceTimersByTimeAsync(OVERPASS_SCENERY_TIMEOUT_MS + 1);
        const enrichment = await pending;
        expect(enrichment.source).toBe('network');
        expect(urls.filter((u) => u === OVERPASS_MIRROR_URL)).toHaveLength(2);
      } finally {
        vi.useRealTimers();
      }
    });

    it('reads the source of enrichments cached before the field', () => {
      const legacy = { ...createFallbackRouteEnrichment(routeFixture), enrichmentSource: undefined };
      expect(enrichmentSourceOf(legacy)).toBe('fallback');
      expect(enrichmentSourceOf({ ...legacy, source: 'cache' })).toBe('osm');
      expect(enrichmentSourceOf({ ...legacy, source: 'cache', elevationSource: 'unavailable' })).toBe('osm-no-elevation');
    });
  });

  describe('the scenery corridor (#741 FR4)', () => {
    it('thins a long route to a polyline Overpass can buffer, keeping both ends', () => {
      const route = Array.from({ length: 2001 }, (_, i) => ({ lat: 51.5 + i * 0.00005, lng: -0.1 }));
      const polyline = corridorPolyline(route).split(',').map(Number);
      expect(polyline.length % 2).toBe(0);
      expect(polyline.length / 2).toBeLessThanOrEqual(200);
      expect(polyline.slice(0, 2)).toEqual([51.5, -0.1]);
      expect(polyline.slice(-2)).toEqual([route[2000]!.lat, -0.1]);
      expect(corridorPolyline([])).toBe('');
    });

    it('keeps every corner of a short route', () => {
      const route = [
        { lat: 51.5, lng: -0.1 },
        { lat: 51.502, lng: -0.1 },
        { lat: 51.502, lng: -0.097 },
      ];
      expect(corridorPolyline(route)).toBe('51.5,-0.1,51.502,-0.1,51.502,-0.097');
    });

    it('merges by type and id, keeping elements that have no id', () => {
      const a = { type: 'way' as const, id: 1, tags: {} };
      const b = { type: 'way' as const, id: 2, tags: {} };
      const n = { type: 'node' as const, id: 1, tags: {} };
      const anon = { type: 'way' as const, tags: {} };
      expect(mergeOverpassElements([a, b, anon], [b, n, anon])).toEqual([a, b, anon, n, anon]);
    });
  });

  describe('when only the elevation lookup fails', () => {
    it.each([
      ['a non-2xx status', (): ReturnType<typeof createFetchStub>['fetch'] => createFetchStub({ elevationStatus: 429 }).fetch],
      [
        'a network / CORS error',
        (): typeof fetch => {
          const ok = createFetchStub().fetch;
          return (async (input: RequestInfo | URL, init?: RequestInit) => {
            if (String(input).startsWith(ELEVATION_API_URL)) throw new TypeError('Failed to fetch');
            return ok(input, init);
          }) as typeof fetch;
        },
      ],
    ] as const)('keeps the OSM enrichment on %s', async (_label, makeFetch) => {
      const service = new RouteEnrichmentService(makeFetch(), localStorage);

      const enrichment = await service.enrichRoute(routeFixture);

      expect(enrichment.source).toBe('network');
      expect(enrichment.elevationSource).toBe('unavailable');
      expect(enrichment.enrichmentSource).toBe('osm-no-elevation');
      // Flat relief, one value per coordinate, never NaN.
      expect(enrichment.elevations).toEqual(routeFixture.coordinates.map(() => 0));
      // The 14 m canal from the Overpass fixture, not the fallback width.
      expect(enrichment.waterBodyType).toBe('canal');
      expect(enrichment.waterWidthMeters).toBe(14);
    });

    it('caches the partial result so the next visit makes no request', async () => {
      const stub = createFetchStub({ elevationStatus: 429 });
      const service = new RouteEnrichmentService(stub.fetch, localStorage);

      await service.enrichRoute(routeFixture);

      expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).not.toBeNull();
      const again = new RouteEnrichmentService(stub.fetch, localStorage);
      const overpassBefore = stub.overpassCalls().length;
      const cached = await again.enrichRoute(routeFixture);
      expect(cached.source).toBe('cache');
      expect(stub.overpassCalls().length).toBe(overpassBefore);
    });

    it('marks elevations as measured when the lookup succeeds', async () => {
      const service = new RouteEnrichmentService(createFetchStub().fetch, localStorage);
      const enrichment = await service.enrichRoute(routeFixture);
      expect(enrichment.elevationSource).toBe('network');
    });
  });

  it('prefers stale cached data over the synthetic fallback when a refresh fails', async () => {
    // The tag-derived fallback would say 'canal'; the cached (real) data says
    // 'river'. Losing that on a flaky connection is a visible scenery downgrade.
    expect(createFallbackRouteEnrichment(routeFixture).waterBodyType).toBe('canal');
    seedStaleCacheEntry(routeFixture.id, {
      ...createFallbackRouteEnrichment(routeFixture),
      waterBodyType: 'river',
      waterWidthMeters: 55,
      source: 'network',
    });
    const fetchMock = vi.fn().mockRejectedValue(new Error('network down'));
    const service = new RouteEnrichmentService(
      fetchMock as unknown as typeof fetch,
      localStorage,
    );

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('cache');
    expect(enrichment.waterBodyType).toBe('river');
    expect(enrichment.waterWidthMeters).toBe(55);
  });

  it('refreshes a stale cache entry from the network', async () => {
    seedStaleCacheEntry(routeFixture.id, {
      ...createFallbackRouteEnrichment(routeFixture),
      waterBodyType: 'river',
      waterWidthMeters: 55,
      source: 'network',
    });
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(stub.elevationCalls()).toHaveLength(1);
    expect(stub.overpassCalls()).toHaveLength(2);
    expect(enrichment.source).toBe('network');
    // Network data wins over the stale entry.
    expect(enrichment.waterBodyType).toBe('canal');
    expect(enrichment.segmentProfiles[0]!.waterWidthMeters).toBe(14);
    expect(service.readCached(routeFixture.id).stale).toBe(false);
  });

  it('deduplicates concurrent requests for the same route', async () => {
    const stub = createFetchStub({ delayMs: 5 });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const [first, second] = await Promise.all([
      service.enrichRoute(routeFixture),
      service.enrichRoute(routeFixture),
    ]);

    expect(second).toBe(first);
    expect(first.source).toBe('network');
    expect(stub.elevationCalls()).toHaveLength(1);
    expect(stub.overpassCalls()).toHaveLength(2);

    const third = await service.enrichRoute(routeFixture);

    expect(third.source).toBe('cache');
    expect(stub.elevationCalls()).toHaveLength(1);
    expect(stub.overpassCalls()).toHaveLength(2);
  });

  it('clears one or all cached routes', async () => {
    localStorage.setItem('virtualrow:unrelated', 'keep me');
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);
    const otherRoute: WaterRoute = { ...routeFixture, id: 'route-3' };

    await service.enrichRoute(routeFixture);
    await service.enrichRoute(otherRoute);

    expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).not.toBeNull();
    expect(localStorage.getItem(getRouteEnrichmentCacheKey(otherRoute.id))).not.toBeNull();

    service.clearCache(routeFixture.id);

    expect(localStorage.getItem(getRouteEnrichmentCacheKey(routeFixture.id))).toBeNull();
    expect(localStorage.getItem(getRouteEnrichmentCacheKey(otherRoute.id))).not.toBeNull();

    service.clearAllCache();

    expect(localStorage.getItem(getRouteEnrichmentCacheKey(otherRoute.id))).toBeNull();
    expect(localStorage.getItem('virtualrow:unrelated')).toBe('keep me');
  });

  it('does not emit debug logging under test', async () => {
    expect(import.meta.env.MODE).toBe('test');
    const debugSpy = vi.spyOn(console, 'debug').mockImplementation(() => {});
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.source).toBe('network');
    expect(debugSpy).not.toHaveBeenCalled();
    expect(logSpy).not.toHaveBeenCalled();
    expect(warnSpy).not.toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();
  });

  it('returns fallback immediately for routes without coordinates', async () => {
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute({
      ...routeFixture,
      id: 'route-empty',
      coordinates: [],
    });

    expect(stub.elevationCalls()).toHaveLength(0);
    expect(stub.overpassCalls()).toHaveLength(0);
    expect(enrichment.source).toBe('fallback');
    expect(enrichment.elevations).toEqual([]);
  });

  it('returns network enrichment when cache writes fail', async () => {
    const stub = createFetchStub();
    const setItem = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota exceeded');
    });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(setItem).toHaveBeenCalled();
    expect(enrichment.source).toBe('network');
    expect(enrichment.waterBodyType).toBe('canal');
  });

  it('derives the water body type from nearby water features even when land features appear first', async () => {
    const stub = createFetchStub();
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeWithoutWaterTags);

    expect(enrichment.source).toBe('network');
    expect(enrichment.waterBodyType).toBe('canal');
  });
});

/** A closed way around the whole fixture route, ~150 m clear of it on every side. */
const areaAround = (tags: Record<string, string>, id = 900): OverpassElement => {
  const ring = [
    { lat: 51.498, lon: -0.113 },
    { lat: 51.498, lon: -0.106 },
    { lat: 51.5035, lon: -0.106 },
    { lat: 51.5035, lon: -0.113 },
    { lat: 51.498, lon: -0.113 },
  ];
  return {
    type: 'way',
    id,
    tags,
    bounds: { minlat: 51.498, minlon: -0.113, maxlat: 51.5035, maxlon: -0.106 },
    geometry: ring,
  };
};

describe('RouteEnrichmentService reads the water type from OSM detection (#493 D3 b then a)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('calls a route on a mapped lake a lake, whatever its tags and name say', async () => {
    const stub = createFetchStub({ elements: [areaAround({ natural: 'water', water: 'lake' })] });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture); // tagged 'canal', named "Test Canal"

    expect(enrichment.waterBodyType).toBe('lake');
    expect(enrichment.waterDetection).toEqual({
      shares: { lake: 1 },
      water: expect.any(Number),
      land: 0,
      unknown: 0,
    });
    expect(enrichment.waterDetection?.water).toBeGreaterThan(0);
  });

  it('puts the measured distance to each shore on the segments (FR16)', async () => {
    const stub = createFetchStub({ elements: [areaAround({ natural: 'water', water: 'lake' })] });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    const [first] = enrichment.segmentProfiles;
    expect(first!.leftShoreMeters).toBeGreaterThan(50);
    expect(first!.rightShoreMeters).toBeGreaterThan(50);
    expect(first!.waterWidthMeters).toBeCloseTo(first!.leftShoreMeters! + first!.rightShoreMeters!, 6);
    expect(enrichment.waterWidthMeters).toBe(first!.waterWidthMeters);
  });

  it('reads a bare natural=water from the waterway line through it', async () => {
    const canalLine: OverpassElement = {
      type: 'way',
      id: 901,
      tags: { waterway: 'canal' },
      bounds: FIXTURE_BOUNDS,
      geometry: routeFixture.coordinates.map(({ lat, lng }) => ({ lat, lon: lng })),
    };
    const stub = createFetchStub({ elements: [areaAround({ natural: 'water' }), canalLine] });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeWithoutWaterTags);

    expect(enrichment.waterBodyType).toBe('canal');
  });

  it('gives open water its own width and look (D12 c)', async () => {
    const stub = createFetchStub({ elements: [areaAround({ natural: 'bay' })] });
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeFixture);

    expect(enrichment.waterBodyType).toBe('open_water');
    expect(enrichment.waterColor).toBe('#2c6a8f');
  });

  it('falls back to the feature tags, then the route, when no water area is mapped', async () => {
    const stub = createFetchStub(); // bbox-only features, no geometry to detect against
    const service = new RouteEnrichmentService(stub.fetch, localStorage);

    const enrichment = await service.enrichRoute(routeWithoutWaterTags);

    expect(enrichment.waterBodyType).toBe('canal');
    expect(enrichment.waterDetection?.shares).toEqual({});
  });
});

describe('route enrichment cache version (#493 D9 b)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it('keys entries under a versioned prefix, so pre-detection water types are refetched', () => {
    expect(getRouteEnrichmentCacheKey('route-1')).toBe('virtualrow:route-enrichment:v10:route-1');
  });

  it('prunes entries written under the old prefix and leaves everything else', () => {
    localStorage.setItem('virtualrow:route-enrichment:route-1', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v2:route-2', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v3:route-3', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v4:route-5', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v5:route-6', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v6:route-5', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v7:route-7', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v8:route-8', '{"savedAt":0}');
    localStorage.setItem('virtualrow:route-enrichment:v10:route-4', '{"savedAt":0}');
    localStorage.setItem('virtualrow:unrelated', 'keep me');

    new RouteEnrichmentService(createFetchStub().fetch, localStorage);

    expect(localStorage.getItem('virtualrow:route-enrichment:route-1')).toBeNull();
    // v2 entries predate the per-side shores and land (#493 FR16, FR18).
    expect(localStorage.getItem('virtualrow:route-enrichment:v2:route-2')).toBeNull();
    // v3 entries predate the lake outlines (#493 Phase 3).
    expect(localStorage.getItem('virtualrow:route-enrichment:v3:route-3')).toBeNull();
    // v4 entries mark lake segments the route leaves the water on (#493 FR8).
    expect(localStorage.getItem('virtualrow:route-enrichment:v4:route-5')).toBeNull();
    // v5 entries predate the bridge approaches the ramps follow (#1323).
    expect(localStorage.getItem('virtualrow:route-enrichment:v5:route-6')).toBeNull();
    // v6 entries predate the roof, colour and span fields (#1194).
    expect(localStorage.getItem('virtualrow:route-enrichment:v6:route-5')).toBeNull();
    // v7 entries draw only the lake areas of a lake route, not every water area it rows on.
    expect(localStorage.getItem('virtualrow:route-enrichment:v7:route-7')).toBeNull();
    // v8 entries place crossings by point index and keep a bridge's sidewalks as bridges of their own.
    expect(localStorage.getItem('virtualrow:route-enrichment:v8:route-8')).toBeNull();
    expect(localStorage.getItem('virtualrow:route-enrichment:v10:route-4')).not.toBeNull();
    expect(localStorage.getItem('virtualrow:unrelated')).toBe('keep me');
  });

  it('survives storage that throws while pruning', () => {
    const broken = {
      get length(): number {
        throw new Error('denied');
      },
    } as unknown as Storage;

    expect(() => new RouteEnrichmentService(createFetchStub().fetch, broken)).not.toThrow();
  });
});

/**
 * Issue #413 — rownative gives us the name and nothing about the water, so
 * without this fallback every rownative import falls through to `unknown` and
 * is drawn as a river channel.
 */
describe('createFallbackRouteEnrichment reads the water type from the name (#413)', () => {
  const noWaterTags: string[] = ['rownative', 'imported', 'status:approved'];

  it('lifts a lake course from a name where the tags say nothing (AC5.1, AC7.1)', () => {
    const route: WaterRoute = { ...routeFixture, name: 'Regatta Lake', tags: [...noWaterTags] };
    const enrichment = createFallbackRouteEnrichment(route);
    expect(enrichment.waterBodyType).toBe('lake');
    expect(enrichment.waterWidthMeters).toBe(45);
  });

  it('still treats Mortlake as a river the tags never mentioned (AC7.3)', () => {
    const route: WaterRoute = {
      ...routeFixture,
      name: 'Mortlake to Putney',
      tags: [...noWaterTags],
    };
    expect(createFallbackRouteEnrichment(route).waterBodyType).toBe('unknown');
  });

  it('lets an explicit tag win over the name (AC5.2)', () => {
    const route: WaterRoute = { ...routeFixture, name: 'Regatta Lake', tags: ['river'] };
    expect(createFallbackRouteEnrichment(route).waterBodyType).toBe('river');
  });

  it('still returns unknown for a name with no water word (AC5.3)', () => {
    const route: WaterRoute = {
      ...routeFixture,
      name: 'Championship Course',
      tags: [...noWaterTags],
    };
    expect(createFallbackRouteEnrichment(route).waterBodyType).toBe('unknown');
  });
});


describe('#493 Phase 3 lake outline in enrichment (FR1, FR2, D2 a, D11 a)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  // A lake about 500 m across around the route, shores in view (else D13 makes
  // it open water), with an island off to the east.
  const lakeRing = [
    { lat: 51.4985, lng: -0.113 },
    { lat: 51.4985, lng: -0.105 },
    { lat: 51.503, lng: -0.105 },
    { lat: 51.503, lng: -0.113 },
    { lat: 51.4985, lng: -0.113 },
  ];
  const islandRing = [
    { lat: 51.5005, lng: -0.1075 },
    { lat: 51.5005, lng: -0.107 },
    { lat: 51.5008, lng: -0.107 },
    { lat: 51.5008, lng: -0.1075 },
    { lat: 51.5005, lng: -0.1075 },
  ];
  const toGeometry = (ring: Array<{ lat: number; lng: number }>) => ring.map(({ lat, lng }) => ({ lat, lon: lng }));
  const lake: OverpassElement = {
    type: 'relation',
    id: 77,
    tags: { type: 'multipolygon', natural: 'water', water: 'lake', name: 'Test Water' },
    members: [
      { type: 'way', ref: 1, role: 'outer', geometry: toGeometry(lakeRing) },
      { type: 'way', ref: 2, role: 'inner', geometry: toGeometry(islandRing) },
    ],
  };

  it('carries the lake, its island and its height, and keeps them through the cache', async () => {
    const service = new RouteEnrichmentService(createFetchStub({ elements: [lake] }).fetch, localStorage, runDetectionInline);

    const enrichment = await service.enrichRoute(routeWithoutWaterTags);

    expect(enrichment.waterBodyType).toBe('lake');
    expect(enrichment.lakes?.polygons).toHaveLength(1);
    expect(enrichment.lakes?.polygons[0]).toMatchObject({ featureId: 'relation/77', name: 'Test Water' });
    expect(enrichment.lakes?.polygons[0]!.inner).toHaveLength(1);
    expect(enrichment.lakes?.elevationMeters).toBe(6.5);
    expect(enrichment.segmentProfiles.every((profile) => profile.onLake)).toBe(true);

    const cached = await service.enrichRoute(routeWithoutWaterTags);
    expect(cached.source).toBe('cache');
    expect(cached.lakes).toEqual(enrichment.lakes);
  });

  it('carries no lake for a river route', async () => {
    const river: OverpassElement = { ...lake, tags: { ...lake.tags, water: 'river' } };
    const service = new RouteEnrichmentService(createFetchStub({ elements: [river] }).fetch, localStorage, runDetectionInline);

    const enrichment = await service.enrichRoute(routeWithoutWaterTags);

    expect(enrichment.waterBodyType).toBe('river');
    expect(enrichment.lakes).toBeUndefined();
    expect(enrichment.segmentProfiles.some((profile) => profile.onLake)).toBe(false);
  });

  it('sits the lake at the median height of the route points on lake segments', () => {
    const polygons = [{ featureId: 'way/1', outer: lakeRing, inner: [] }];
    const coordinates = [
      { lat: 51.5, lng: -0.11 },
      { lat: 51.50089, lng: -0.11 },
      { lat: 51.50178, lng: -0.11 },
    ];
    // The points sit about 0, 99 and 198 m along; the lake segment covers the last two.
    const segment = (startMeters: number, endMeters: number, onLake: boolean) =>
      ({ index: 0, startMeters, endMeters, ...(onLake && { onLake: true }) }) as never;

    expect(
      lakeSurfaceFor('lake', polygons, coordinates, [10, 30, 90], [segment(0, 50, false), segment(50, 250, true)]).lakes?.elevationMeters,
    ).toBe(60);
    expect(lakeSurfaceFor('reservoir', polygons, coordinates, [10, 30, 90], []).lakes?.elevationMeters).toBe(30);
    expect(lakeSurfaceFor('river', polygons, coordinates, [10, 30, 90], [])).toEqual({});
    expect(lakeSurfaceFor('lake', [], coordinates, [10, 30, 90], [])).toEqual({});
  });
});

/**
 * #1297 — a record written before #1233 may hold an Overpass timeout read as
 * an empty answer: no water, no buildings, no crossings. Production and dev
 * share one origin, so one build's record is the other's too. Records are now
 * stamped; an unstamped one is refreshed, and an unstamped empty one is never
 * drawn or kept as the stand-in when the refresh fails.
 */
describe('records written before the Overpass check (#1297)', () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  const key = getRouteEnrichmentCacheKey(routeFixture.id);
  const writeLegacy = (data: RouteEnrichmentData) =>
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  const emptyOsmRecord = (): RouteEnrichmentData => ({
    ...createFallbackRouteEnrichment(routeFixture),
    source: 'network',
    enrichmentSource: 'osm',
    waterDetection: {
      shares: { water: 0, land: 0, unknown: 1 } as never,
      water: 0,
      land: 0,
      unknown: routeFixture.coordinates.length,
    },
  });

  it('stamps what it saves, and trusts a stamped record', () => {
    saveCachedRouteEnrichment(routeFixture.id, emptyOsmRecord(), localStorage);
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').overpassCheck).toBe(1);
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage).stale).toBe(false);
  });

  it('reads an unstamped record with real water as stale, so it is refreshed', () => {
    writeLegacy({
      ...emptyOsmRecord(),
      waterDetection: { shares: {} as never, water: 3, land: 0, unknown: 1 },
    });
    const cached = loadCachedRouteEnrichment(routeFixture.id, localStorage);
    expect(cached.data).not.toBeNull();
    expect(cached.stale).toBe(true);
  });

  it('reads an unstamped empty record as a miss', () => {
    writeLegacy(emptyOsmRecord());
    expect(loadCachedRouteEnrichment(routeFixture.id, localStorage)).toEqual({ data: null, stale: false });
  });

  it('asks Overpass again for a route whose cached record is unstamped and empty', async () => {
    writeLegacy(emptyOsmRecord());
    const stub = createFetchStub();
    const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
    expect(stub.overpassCalls().length).toBeGreaterThan(0);
    expect(enrichment.source).toBe('network');
    expect(enrichment.waterBodyType).toBe('canal');
    expect(JSON.parse(localStorage.getItem(key) ?? '{}').overpassCheck).toBe(1);
  });

  it('shows the fallback, not the empty record, when that refresh fails', async () => {
    writeLegacy(emptyOsmRecord());
    const stub = createFetchStub({ overpassStatus: 504 });
    const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
    expect(enrichmentSourceOf(enrichment)).toBe('fallback');
  });

  it('falls back, uncached, when the water query finds nothing at all', async () => {
    const stub = createFetchStub({
      overpassBody: (_url, query) => (query.includes('"building"') ? undefined : { elements: [] }),
    });
    const enrichment = await new RouteEnrichmentService(stub.fetch, localStorage).enrichRoute(routeFixture);
    expect(enrichmentSourceOf(enrichment)).toBe('fallback');
    expect(localStorage.getItem(key)).toBeNull();
  });
});
