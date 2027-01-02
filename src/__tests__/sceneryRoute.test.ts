import { describe, it, expect } from 'vitest';
import type { WaterRoute } from '../lib/types/index';
import { engineRouteOptionsOn, prepareEngineRouteCached, toEngineRoute, toEngineRouteCached, turnBuoysInScene } from '../lib/ui/sceneryRoute';
import { COASTAL_SEA_HALF_WIDTH_METERS } from '../lib/scenery/waterType';
import { DEFAULT_WATER_WIDTH_METERS } from '../lib/scenery/waterHalfWidth';
import { keepClearHalfWidth } from '../lib/scenery/laneClearance';
import { RING_RIDGE_ID, RING_SKYLINE_ID } from '../lib/scenery/sceneryPlacement';
import { RELIEF_MODELS } from '../lib/scenery/horizonRelief';

/** The kit landform models (#763's set covers every profile's landform list). */
const LANDFORM_IDS: ReadonlySet<string> = new Set(Object.keys(RELIEF_MODELS));

/**
 * #570 AC2 — the shell route → engine SceneryRoute adapter. The engine only
 * acts on a route that is a `SceneryRoute` (has a `pools` array); the adapter
 * gives it that plus the curve + real length so the boat follows the route.
 */
/** A built-up river, whose layout invents houses. */
const RESIDENTIAL = {
  source: 'network', waterBodyType: 'river', waterWidthMeters: 80, elevations: [], elevationSource: 'unavailable', buildings: [],
  segmentProfiles: Array.from({ length: 11 }, () => ({
    scenery: 'residential', leftScenery: 'residential', rightScenery: 'residential',
    treeDensity: 0.4, vegetationDensity: 0.4, buildingDensity: 0.9, objectScale: 1, waterWidthMeters: 80,
  })),
} as never;

const makeRoute = (over: Partial<WaterRoute> = {}): WaterRoute =>
  ({
    id: 'r1',
    name: 'Test',
    description: '',
    distance: 2, // km
    difficulty: 'easy',
    location: '',
    coordinates: [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.001 },
    ],
    elevationGain: 0,
    estimatedTime: 10,
    tags: [],
    createdAt: new Date(),
    ...over,
  }) as WaterRoute;

describe('toEngineRoute (#570 AC2)', () => {
  it('returns null when no route is selected', () => {
    expect(toEngineRoute(null)).toBeNull();
    expect(toEngineRoute(undefined)).toBeNull();
  });

  it('always carries a pools array so isSceneryRoute holds', () => {
    const route = toEngineRoute(makeRoute());
    expect(Array.isArray(route?.pools)).toBe(true);
    // The adapter populates foliage pools when the curve is well-formed; the
    // engine mounts an empty scenery pass for an empty `pools`, which is the
    // path taken when the curve is too short — tested below.
    for (const pool of route?.pools ?? []) {
      expect(pool.kind).toBe('foliage');
      expect(pool.positions.length % 3).toBe(0);
      expect(pool.metadata?.length).toBe(pool.positions.length / 3);
    }
  });

  it('carries a rownative course id for the tier-r registry, and none for other routes (#449 AC9)', () => {
    expect(toEngineRoute(makeRoute({ id: '1795854383630', source: 'rownative', externalId: '114' }))?.courseId).toBe('114');
    expect(toEngineRoute(makeRoute({ id: '1' }))?.courseId).toBeUndefined();
    expect(toEngineRoute(makeRoute({ source: 'imported', externalId: 'x' }))?.courseId).toBeUndefined();
  });

  it('leaves pools empty when the route has too few coordinates to form a curve', () => {
    const route = toEngineRoute(makeRoute({ coordinates: [{ lat: 1, lng: 1 }] }));
    expect(route?.pools).toHaveLength(0);
  });

  it('scales GLB scenery with the device tier (kit trees on every tier, denser higher)', () => {
    // #623 Phase 1 — `keepsKitTrees` is now `true` on every tier so basic/low
    // also draw tier-E GLB trees (replacing the retired procedural
    // `floraSolidPool`). Density still rises with the mode because `budgetFor`
    // scales the placement count. The invariant we assert is
    // "high >= medium >= low" so the test keeps working as the catalogue grows.
    const base = makeRoute();
    const low = toEngineRoute(base, undefined, 'low');
    const medium = toEngineRoute(base, undefined, 'medium');
    const high = toEngineRoute(base, undefined, 'high');
    const count = (r: ReturnType<typeof toEngineRoute>) =>
      (r?.sceneryGlbs ?? []).reduce((n, g) => n + g.instances.length, 0);
    expect(count(high)).toBeGreaterThanOrEqual(count(medium));
    expect(count(medium)).toBeGreaterThanOrEqual(count(low));
    expect(count(high)).toBeGreaterThan(count(low));
    // Even on `basic`/`low` the kit-tree species now contribute at least one
    // instance where the route carries any trees at all.
    expect(count(low)).toBeGreaterThan(0);
    // Foliage pools (sprite tree layout) come from `foliagePlan`, the same on
    // every tier, plus whatever billboard trees the #725 FR8 floor plants.
    expect((low?.pools ?? []).length).toBeGreaterThan(0);
    expect((high?.pools ?? []).length).toBeGreaterThan(0);
  });

  it('places more foliage on a longer route (deterministic density scales with length)', () => {
    const short = toEngineRoute(makeRoute({
      coordinates: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.001 },
      ],
      distance: 0.1, // 100 m
    }));
    const long = toEngineRoute(makeRoute({
      coordinates: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.01 },
      ],
      distance: 1, // 1 km
    }));
    const shortCount = (short?.pools ?? []).reduce((n, p) => n + p.positions.length / 3, 0);
    const longCount = (long?.pools ?? []).reduce((n, p) => n + p.positions.length / 3, 0);
    expect(longCount).toBeGreaterThan(shortCount);
  });

  it('derives curvePoints from the route geometry', () => {
    const route = toEngineRoute(makeRoute());
    expect(route?.curvePoints?.length).toBeGreaterThanOrEqual(2);
    const first = route?.curvePoints?.[0] ?? [NaN, NaN, NaN];
    expect(first[0]).toBeCloseTo(0, 6);
    expect(first[1]).toBe(0);
    expect(first[2]).toBeCloseTo(0, 6);
  });

  it('sets totalDistanceMeters to distance × 1000 (matches finish detection)', () => {
    const route = toEngineRoute(makeRoute({ distance: 2 }));
    expect(route?.totalDistanceMeters).toBe(2000);
  });

  it('omits totalDistanceMeters for a zero-length route (engine uses chord length)', () => {
    const route = toEngineRoute(makeRoute({ distance: 0 }));
    expect(route?.totalDistanceMeters).toBeUndefined();
    expect(Array.isArray(route?.pools)).toBe(true);
  });

  it('omits curvePoints but still mounts for a route with too few points', () => {
    const route = toEngineRoute(makeRoute({ coordinates: [{ lat: 1, lng: 1 }] }));
    expect(route?.curvePoints).toBeUndefined();
    expect(route?.pools).toHaveLength(0);
    expect(route?.totalDistanceMeters).toBe(2000);
  });

  it('treats a route with no coordinates as an empty curve, still mounting', () => {
    const route = toEngineRoute(makeRoute({ coordinates: undefined as never }));
    expect(route?.curvePoints).toBeUndefined();
    expect(Array.isArray(route?.pools)).toBe(true);
    expect(route?.totalDistanceMeters).toBe(2000);
  });

  it('marks a lap route as closed when the endpoints are within 5 m', () => {
    const lap = makeRoute({
      coordinates: [
        { lat: 0, lng: 0 },
        { lat: 0.001, lng: 0 },
        { lat: 0.001, lng: 0.001 },
        { lat: 0.000001, lng: 0.000001 }, // ~15 cm from the start
      ],
    });
    expect(toEngineRoute(lap)?.isClosedLoop).toBe(true);
    const open = makeRoute({
      coordinates: [
        { lat: 0, lng: 0 },
        { lat: 0, lng: 0.001 },
        { lat: 0.001, lng: 0.001 },
        { lat: 0.001, lng: 0.002 },
      ],
    });
    // Open routes carry no isClosedLoop at all so the engine's default (false) applies.
    expect(toEngineRoute(open)?.isClosedLoop).toBeUndefined();
    // Too-short routes can't be loops regardless of endpoint proximity.
    expect(toEngineRoute(makeRoute())?.isClosedLoop).toBeUndefined();
  });

  it('always publishes waterEdgesForProgress, with a sensible fallback when there is no enrichment', () => {
    const route = toEngineRoute(makeRoute());
    const edges = route?.waterEdgesForProgress?.(0.5);
    // Fallback width is 20 m / 2 on each side, floored at MIN_NAVIGABLE_WIDTH_METERS / 2.
    expect(edges?.left).toBeGreaterThan(0);
    expect(edges?.left).toBeCloseTo(edges?.right ?? 0);
  });

  it('uses enrichment-derived shore widths when enrichment is supplied', () => {
    const enriched = toEngineRoute(makeRoute(), {
      source: 'overpass',
      enrichedAt: 0,
      segmentProfiles: [
        {
          waterBodyType: 'river',
          waterWidthMeters: 40,
          leftShoreMeters: 5,
          rightShoreMeters: 35,
          waterBodyName: null,
          dragModifier: 1,
          elevationMeters: 0,
          windModifier: 1,
          onMappedWater: true,
          mappedWaterType: 'river',
          mappedWaterSource: 'overpass',
          sceneryProfile: 'fallback',
        },
        {
          waterBodyType: 'river',
          waterWidthMeters: 40,
          leftShoreMeters: 5,
          rightShoreMeters: 35,
          waterBodyName: null,
          dragModifier: 1,
          elevationMeters: 0,
          windModifier: 1,
          onMappedWater: true,
          mappedWaterType: 'river',
          mappedWaterSource: 'overpass',
          sceneryProfile: 'fallback',
        },
      ],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } as any);
    const mid = enriched?.waterEdgesForProgress?.(0.5);
    expect(mid?.left).toBeCloseTo(5);
    expect(mid?.right).toBeCloseTo(35);
  });
});

// #729 FR3 — the route layout is cached per (route, enrichment, tier), so a
// row page that remounts or re-derives with the same inputs does not lay the
// whole course out again on the main thread.
describe('toEngineRouteCached (#729 FR3)', () => {
  it('returns the same layout for the same route, enrichment and tier', () => {
    const route = makeRoute({ id: 'cache-a' });
    const first = toEngineRouteCached(route, null, 'medium');
    expect(first).not.toBeNull();
    expect(toEngineRouteCached(route, null, 'medium')).toBe(first);
    // A copy of the same route (the store re-creating its object) hits too.
    expect(toEngineRouteCached({ ...route }, null, 'medium')).toBe(first);
  });

  it('lays out again when the tier or the enrichment changes', () => {
    const route = makeRoute({ id: 'cache-b' });
    const medium = toEngineRouteCached(route, null, 'medium');
    expect(toEngineRouteCached(route, null, 'basic')).not.toBe(medium);
    const enrichment = { source: 'overpass', enrichedAt: 0, segmentProfiles: [] } as never;
    const enriched = toEngineRouteCached(route, enrichment, 'medium');
    expect(enriched).not.toBe(medium);
    expect(toEngineRouteCached(route, enrichment, 'medium')).toBe(enriched);
  });

  it('passes no route through as null', () => {
    expect(toEngineRouteCached(null, null, 'medium')).toBeNull();
  });

  it('lays out again when an option turns on, and treats off and absent alike', () => {
    const route = makeRoute({ id: 'cache-c' });
    const plain = toEngineRouteCached(route, null, 'medium', null, {});
    expect(toEngineRouteCached(route, null, 'medium', null, { bankGrass: false })).toBe(plain);
    const grass = toEngineRouteCached(route, null, 'medium', null, { bankGrass: true });
    expect(grass).not.toBe(plain);
    expect(toEngineRouteCached(route, null, 'medium', null, { regionalTrees: false, bankGrass: true })).toBe(grass);
  });
});

describe('engineRouteOptionsOn', () => {
  it('names the options that are on, sorted, whatever their order', () => {
    expect(engineRouteOptionsOn({})).toBe('');
    expect(engineRouteOptionsOn({ regionalTrees: true, bankGrass: true, osmTerraces: false })).toBe('bankGrass,regionalTrees');
    expect(engineRouteOptionsOn({ bankGrass: true, regionalTrees: true })).toBe(engineRouteOptionsOn({ regionalTrees: true, bankGrass: true }));
  });
});

// `layout-steps` — the layout ran as one 130-170 ms task at the ride start
// (webgpu-ride-start-jank, 2026-12-22): no single stage dominates, so it
// runs in stages, one task each, and fills the cache the page then reads.
describe('prepareEngineRouteCached (layout-steps)', () => {
  /** A scheduler the test drives: each queued step runs when `flush` is called. */
  const queue = () => {
    const pending: (() => void)[] = [];
    let cancelled = 0;
    const schedule = (step: () => void): (() => void) => {
      let live = true;
      pending.push(() => {
        if (live) step();
      });
      return () => {
        live = false;
        cancelled += 1;
      };
    };
    const flushOne = (): boolean => {
      const next = pending.shift();
      next?.();
      return next !== undefined;
    };
    return { schedule, flushOne, get cancelled() { return cancelled; } };
  };

  it('lays the course out over several tasks, the same as at once, into the cache', () => {
    const route = makeRoute({ id: 'steps-a', distance: 2.5, coordinates: [{ lat: 51.5, lng: -0.1 }, { lat: 51.5, lng: -0.09 }, { lat: 51.505, lng: -0.08 }] });
    const q = queue();
    let done = 0;
    prepareEngineRouteCached(route, null, 'medium', null, {}, q.schedule, () => (done += 1));
    let tasks = 0;
    while (q.flushOne()) tasks += 1;
    expect(done).toBe(1);
    expect(tasks).toBeGreaterThanOrEqual(3);
    const cached = toEngineRouteCached(route, null, 'medium', null, {});
    // The same data (its closures, the water edges and the like, are new each time).
    expect(JSON.stringify(cached)).toBe(JSON.stringify(toEngineRoute(route, null, 'medium', null, {})));
    expect(cached?.pools.length).toBeGreaterThan(0);
    // The cache now holds it: the page's read is free.
    expect(toEngineRouteCached(route, null, 'medium', null, {})).toBe(cached);
  });

  it('finishes at once when the layout is already cached', () => {
    const route = makeRoute({ id: 'steps-b' });
    toEngineRouteCached(route, null, 'medium');
    const q = queue();
    let done = 0;
    prepareEngineRouteCached(route, null, 'medium', null, {}, q.schedule, () => (done += 1));
    expect(done).toBe(1);
    expect(q.flushOne()).toBe(false);
  });

  it('stops when cancelled, and leaves nothing half-made in the cache', () => {
    const route = makeRoute({ id: 'steps-c' });
    const q = queue();
    let done = 0;
    const cancel = prepareEngineRouteCached(route, null, 'medium', null, {}, q.schedule, () => (done += 1));
    q.flushOne();
    cancel();
    while (q.flushOne());
    expect(done).toBe(0);
    expect(q.cancelled).toBeGreaterThan(0);
  });

  it('passes no route through as done', () => {
    const q = queue();
    let done = 0;
    prepareEngineRouteCached(null, null, 'medium', null, {}, q.schedule, () => (done += 1));
    expect(done).toBe(1);
  });
});

describe('toEngineRoute bank profiles (#725 FR5)', () => {
  it('falls back with no enrichment, the demo included (#1203: no authored track)', () => {
    expect(toEngineRoute(makeRoute())?.profileForProgress?.(0.5, 'left')).toBe('fallback');
    expect(toEngineRoute(makeRoute({ id: '1' }))?.profileForProgress?.(0.5, 'left')).toBe('fallback');
  });
});

describe('toEngineRoute land relief (#745 FR1)', () => {
  it('hands the bank the relief from the enrichment\'s elevations', () => {
    const base = makeRoute();
    const enrichment = {
      waterWidthMeters: 40, segmentProfiles: [], elevations: [0, 100], buildings: null, crossings: null, waterBodyType: 'river',
    } as unknown as Parameters<typeof toEngineRoute>[1];
    const route = toEngineRoute(base, enrichment);
    expect(route?.reliefForProgress?.(0)).toBe(0);
    expect(route?.reliefForProgress?.(1)).toBeCloseTo(2);
  });

  it('rolls the bank ±1.5 m about 1.5 m where there are no elevations (#1184 FR5)', () => {
    const relief = toEngineRoute(makeRoute())?.reliefForProgress;
    expect(relief).toBeDefined();
    const heights = Array.from({ length: 401 }, (_, i) => relief!(i / 400));
    expect(Math.min(...heights)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...heights)).toBeLessThanOrEqual(3);
    expect(Math.max(...heights) - Math.min(...heights)).toBeGreaterThan(1.5);
    expect(toEngineRoute(makeRoute())?.reliefForProgress?.(0.37)).toBe(relief!(0.37));
  });
});

describe('turn buoys (#753 FR1)', () => {
  it('carries each stake turn into scene XZ against the route origin', () => {
    const route = toEngineRoute(
      makeRoute({
        coordinates: [{ lat: 0, lng: 0 }, { lat: 0.01, lng: 0 }, { lat: 0, lng: 0.0003 }],
        stakeTurns: [{ lat: 0.01, lng: 0 }],
      }),
    );
    expect(route?.turnBuoys).toHaveLength(1);
    const [buoy] = route!.turnBuoys!;
    // ~1.11 km north is -z in scene space; no east offset.
    expect(buoy!.x).toBeCloseTo(0, 3);
    expect(buoy!.z).toBeLessThan(-1000);
    expect(turnBuoysInScene([{ lat: 0.01, lng: 0 }], { lat: 0, lng: 0 })).toEqual([buoy]);
  });

  it('leaves turnBuoys off a route with no stakes', () => {
    expect(toEngineRoute(makeRoute())?.turnBuoys).toBeUndefined();
  });
});

describe('the map landscape in the engine route (#764)', () => {
  const landscape = (source: 'network' | 'unavailable') =>
    ({
      origin: { lat: 0, lng: 0 },
      key: 'k',
      elevation: { source: 'unavailable', ms: 0, count: 0, data: null },
      landCover: {
        source,
        ms: 0,
        count: 1,
        data:
          source === 'network'
            ? [
                {
                  kind: 'wood',
                  shape: 'polygon',
                  points: [[-50, -300], [150, -300], [150, -500], [-50, -500], [-50, -300]],
                },
              ]
            : null,
      },
      built: { source: 'unavailable', ms: 0, count: 0, data: null },
    }) as never;

  it('carries the land-cover mask, its summary, and treelines on the wood that faces the course', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', landscape('network'))!;
    expect(route.landCover).toBeDefined();
    expect(route.landCoverSummary).toMatchObject({ woodlandPolygons: 1, treelineInstances: 2 });
    const strips = route.sceneryGlbs!.filter((g) => g.id === 'f45-treeline-strip').flatMap((g) => g.instances);
    expect(strips.filter((s) => Math.abs(s.position[2] + 303) < 1)).toHaveLength(2);
    // FR5 — kit trees inside the wood, within 400 m of the course.
    const woodTrees = route.sceneryGlbs!
      .flatMap((g) => g.instances)
      .filter((i) => i.position[2] < -300 && i.position[2] > -400 && i.position[0] > -50 && i.position[0] < 150 && i.rotationY !== 0);
    expect(woodTrees.length).toBeGreaterThan(0);
  });

  it('is unchanged without land-cover data (FR9)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', landscape('unavailable'))!;
    expect(route.landCover).toBeUndefined();
    expect(route.landCoverSummary).toBeUndefined();
    const plain = toEngineRoute(makeRoute(), null, 'medium')!;
    expect(Object.keys(route).sort()).toEqual(Object.keys(plain).sort());
    expect(route.sceneryGlbs).toEqual(plain.sceneryGlbs);
  });

  it('takes the land side of a sea course from the coastline, even with map enrichment (FR6)', () => {
    // The course heads east; walking west along z = -200 the land is south,
    // so the sea is north of the course, on its left bank.
    const coastal = {
      ...(landscape('network') as object),
      landCover: {
        source: 'network',
        ms: 0,
        count: 1,
        data: [{ kind: 'coastline', shape: 'line', points: [[2000, -200], [-2000, -200]] }],
      },
    } as never;
    const enrichment = { routeId: 'r1', waterWidthMeters: 40, segmentProfiles: [] } as never;
    const route = toEngineRoute(makeRoute(), enrichment, 'medium', coastal)!;
    expect(route.landSide).toBe('right');
    expect(route.waterEdgesForProgress!(0.5).left).toBe(COASTAL_SEA_HALF_WIDTH_METERS);
    expect(toEngineRoute(makeRoute(), enrichment, 'medium', landscape('network'))!.landSide).toBeUndefined();
  });

  it('lays out again when the landscape arrives', () => {
    const r = makeRoute({ id: 'cache-landscape' });
    const before = toEngineRouteCached(r, null, 'medium');
    const land = landscape('network');
    const after = toEngineRouteCached(r, null, 'medium', land);
    expect(after).not.toBe(before);
    expect(toEngineRouteCached(r, null, 'medium', land)).toBe(after);
  });
});

describe('hills from the real terrain in the engine route (#763)', () => {
  // makeRoute runs ~111 m east along z = 0. A 120 m ridge runs east-west 800 m north of it.
  const cols = 121;
  const heights = new Float32Array(cols * cols);
  for (let r = 0; r < cols; r += 1) {
    for (let c = 0; c < cols; c += 1) {
      const z = 3000 - r * 50;
      heights[r * cols + c] = 120 * Math.exp(-(((z + 800) / 150) ** 2));
    }
  }
  const withElevation = (source: 'network' | 'unavailable') =>
    ({
      origin: { lat: 0, lng: 0 },
      key: 'k',
      elevation: {
        source,
        ms: 0,
        count: cols * cols,
        data:
          source === 'network'
            ? { originX: -3000, originZ: 3000, stepX: 50, stepZ: -50, spacingM: 50, cols, rows: cols, heights, complete: true }
            : null,
      },
      landCover: { source: 'unavailable', ms: 0, count: 0, data: null },
      built: { source: 'unavailable', ms: 0, count: 0, data: null },
    }) as never;

  it('stands kit landforms on the ridge and reports them (FR2, FR9)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', withElevation('network'))!;
    expect(route.reliefSummary!.placed).toBeGreaterThan(0);
    expect(route.reliefSummary!.maxElevationDeg).toBeGreaterThan(5);
    const plain = toEngineRoute(makeRoute(), null, 'medium')!;
    const count = (r: typeof route) => (r.sceneryGlbs ?? []).reduce((n, g) => n + g.instances.length, 0);
    const ridgeCount = (r: typeof route) => (r.sceneryGlbs ?? []).find((g) => g.id === RING_RIDGE_ID)?.instances.length ?? 0;
    // The invented ring ridges and landforms give way to the real ones.
    // #957 FR3 — the distant silhouettes (#725 FR9) now stand on both sides
    // of the swap and cancel from this delta.
    const invented = (plain.sceneryGlbs ?? [])
      .filter((g) => g.id === RING_RIDGE_ID || LANDFORM_IDS.has(g.id))
      .reduce((n, g) => n + g.instances.length, 0);
    expect(count(route)).toBe(count(plain) - invented + route.reliefSummary!.placed);
    expect(ridgeCount(route)).toBeLessThanOrEqual(route.reliefSummary!.placed);
    const onRidge = (route.sceneryGlbs ?? [])
      .flatMap((g) => g.instances)
      .filter((i) => Math.abs(i.position[2] + 800) < 100);
    expect(onRidge.length).toBeGreaterThan(0);
  });

  it('drops the invented ring ridges and landforms where real terrain exists (maintainer, 11-24)', () => {
    const plain = toEngineRoute(makeRoute(), null, 'medium')!;
    const plainIds = new Set((plain.sceneryGlbs ?? []).map((g) => g.id));
    expect(plainIds.has(RING_RIDGE_ID)).toBe(true);
    const route = toEngineRoute(makeRoute(), null, 'medium', withElevation('network'))!;
    const reliefIds = new Set((route.sceneryGlbs ?? []).map((g) => g.id));
    // Every landform left in the scene is one the terrain put there.
    const planned = new Map<string, number>();
    for (const g of route.sceneryGlbs ?? []) if (g.id === RING_RIDGE_ID || LANDFORM_IDS.has(g.id)) planned.set(g.id, g.instances.length);
    expect([...planned.values()].reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(route.reliefSummary!.placed);
    expect(reliefIds.size).toBeGreaterThan(0);
  });

  it('keeps the hills on the land side of a coastal course (#886 FR1)', () => {
    // Ridges 800 m off both banks; the course runs east, so its left bank is z < 0.
    const both = new Float32Array(cols * cols);
    for (let r = 0; r < cols; r += 1) {
      for (let c = 0; c < cols; c += 1) {
        const z = 3000 - r * 50;
        both[r * cols + c] = 120 * Math.exp(-(((Math.abs(z) - 800) / 150) ** 2));
      }
    }
    const twoRidges = {
      ...(withElevation('network') as object),
      elevation: {
        source: 'network',
        ms: 0,
        count: cols * cols,
        data: { originX: -3000, originZ: 3000, stepX: 50, stepZ: -50, spacingM: 50, cols, rows: cols, heights: both, complete: true },
      },
    } as never;
    const landforms = (r: ReturnType<typeof toEngineRoute>) =>
      (r?.sceneryGlbs ?? []).filter((g) => LANDFORM_IDS.has(g.id)).flatMap((g) => g.instances);
    const open = landforms(toEngineRoute(makeRoute(), null, 'medium', twoRidges));
    expect(open.some((i) => i.position[2] > 0) && open.some((i) => i.position[2] < 0)).toBe(true);
    const coastal = landforms(toEngineRoute(makeRoute({ tags: ['coastal'] }), null, 'medium', twoRidges));
    expect(coastal.length).toBeGreaterThan(0);
    for (const i of coastal) expect(i.position[2]).toBeLessThan(0);
  });

  it('reports how every landform and kit tree sits against the hills (#886 FR5, FR6)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', withElevation('network'))!;
    const g = route.groundingSummary!;
    expect(g.landforms).toBe(route.reliefSummary!.placed);
    expect(g.minLandformClearanceM).toBeGreaterThanOrEqual(0);
    expect(g.trees).toBeGreaterThan(0);
    expect(g.treesInsideLandforms).toBe(0);
    expect(toEngineRoute(makeRoute(), null, 'medium', withElevation('unavailable'))!.groundingSummary).toBeUndefined();
  });

  it('is unchanged without elevation data (FR8)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', withElevation('unavailable'))!;
    expect(route.reliefSummary).toBeUndefined();
    expect(route.sceneryGlbs).toEqual(toEngineRoute(makeRoute(), null, 'medium')!.sceneryGlbs);
  });
});

describe('the map built form in the engine route (#765)', () => {
  const sq = (cx: number, cz: number, half: number): [number, number][] => [
    [cx - half, cz - half],
    [cx + half, cz - half],
    [cx + half, cz + half],
    [cx - half, cz + half],
    [cx - half, cz - half],
  ];
  const withBuilt = (source: 'network' | 'unavailable') =>
    ({
      origin: { lat: 0, lng: 0 },
      key: 'k',
      elevation: { source: 'unavailable', ms: 0, count: 0, data: null },
      landCover: { source: 'unavailable', ms: 0, count: 0, data: null },
      built: {
        source,
        ms: 0,
        count: 4,
        data:
          source === 'network'
            ? {
                footprints: [{ kind: 'house', points: sq(50, -100, 6) }],
                places: [{ kind: 'town', x: 0, z: -1500 }],
                landmarks: [{ kind: 'church', heightM: 40, x: 300, z: 400 }],
              }
            : null,
      },
    }) as never;

  it('draws the real footprints, a town skyline and a landmark, and reports them (FR1, FR3, FR4, FR10)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', withBuilt('network'))!;
    // #890 FR3 — buildings land in sceneryGlbs now, not on `route.buildings`.
    // The kit resolver places each spec at its (x, z), so the real building at
    // (50, -100) shows up as an instance in some d-osm-* group.
    const dosmInstancesNear = (route.sceneryGlbs ?? [])
      .filter((g) => g.id.startsWith('d-osm-'))
      .flatMap((g) => g.instances)
      .some((inst) => inst.position[0] === 50 && inst.position[2] === -100);
    expect(dosmInstancesNear).toBe(true);
    const ids = (route.sceneryGlbs ?? []).map((g) => g.id);
    expect(ids).toContain('f47-skyline-strip');
    expect(ids).toContain('d-gb-02-church-square-tower');
    expect(route.builtSummary).toEqual({ near: 1, mid: 0, skylineInstances: 3, landmarks: 1, source: 'network' });
    // The ring's invented skylines give way to the real one (maintainer, 11-24).
    const skylines = (route.sceneryGlbs ?? []).find((g) => g.id === RING_SKYLINE_ID)?.instances.length ?? 0;
    expect(skylines).toBe(3);
  });

  it('draws the town skyline as the low town where the map\'s buildings are low (skyline-heights)', () => {
    const low = withBuilt('network') as { built: { data: { footprints: unknown[] } } };
    const lowTown = {
      ...low,
      built: { ...low.built, data: { ...low.built.data, footprints: Array.from({ length: 30 }, (_, i) => ({ kind: 'house', heightM: 9, points: sq(40 + i * 15, -100, 5) })) } },
    } as never;
    const count = (r: ReturnType<typeof toEngineRoute>, id: string) => (r?.sceneryGlbs ?? []).find((g) => g.id === id)?.instances.length ?? 0;
    const off = toEngineRoute(makeRoute(), null, 'medium', lowTown)!;
    const on = toEngineRoute(makeRoute(), null, 'medium', lowTown, { skylineHeights: true })!;
    expect(count(off, 'f47-skyline-strip')).toBe(3);
    expect(count(on, 'f47-skyline-strip')).toBe(0);
    expect(count(on, 'f50-townscape-strip')).toBe(3);
  });

  it('clads the houses in the region\'s walls and roofs (regional-buildings)', () => {
    // The test course lies on the equator: the tropical style.
    const houses = (r: ReturnType<typeof toEngineRoute>) =>
      (r?.sceneryGlbs ?? []).filter((g) => g.id.startsWith('d-osm-')).flatMap((g) => g.instances).filter((i) => i.position[0] === 50 && i.position[2] === -100);
    const off = houses(toEngineRoute(makeRoute(), null, 'medium', withBuilt('network')));
    const on = houses(toEngineRoute(makeRoute(), null, 'medium', withBuilt('network'), { regionalBuildings: true }));
    expect(off.length).toBeGreaterThan(0);
    expect(off.every((i) => i.regionPaint === undefined)).toBe(true);
    expect(on.every((i) => (i.regionPaint?.[1] ?? 0) > 0)).toBe(true);
  });

  it('puts the mapped homes under their region\'s roofs (regional-roofs)', () => {
    const small = (r: ReturnType<typeof toEngineRoute>) => (r?.sceneryGlbs ?? []).map((g) => g.id).filter((id) => /^d-osm-(house|residential)-small/.test(id));
    const footprints = Array.from({ length: 30 }, (_, i) => ({ kind: 'house', points: sq(40 + i * 15, -100, 3.5) }));
    const homes = { ...(withBuilt('network') as object), built: { source: 'network', ms: 0, count: 30, data: { footprints, places: [], landmarks: [] } } } as never;
    const [base, ...rest] = small(toEngineRoute(makeRoute(), null, 'medium', homes));
    expect(rest).toEqual([]);
    // The test course is on the equator: low and hipped roofs, and verandas
    // (high draws the whole mix; medium only its two most-weighted forms, `maxRoofForms`).
    expect(small(toEngineRoute(makeRoute(), null, 'high', homes, { regionalRoofs: true })).sort()).toEqual([`${base}-hip`, `${base}-low`, `${base}-veranda`]);
    expect(small(toEngineRoute(makeRoute(), null, 'medium', homes, { regionalRoofs: true }))).toHaveLength(2);
  });

  it('lines the water with its region\'s fringe (regional-reeds)', () => {
    const ids = (r: ReturnType<typeof toEngineRoute>) => (r?.sceneryGlbs ?? []).map((g) => [g.id, g.instances.length] as const).filter(([id]) => id.startsWith('f03-'));
    const plain = ids(toEngineRoute(makeRoute(), null, 'medium'));
    expect(plain.map(([id]) => id)).toEqual(['f03-bank-reed-margin']);
    // The test course is on the equator: mostly papyrus among Phragmites, as many pieces.
    const mixed = ids(toEngineRoute(makeRoute(), null, 'medium', undefined, { regionalReeds: true }));
    expect(mixed.reduce((n, [, c]) => n + c, 0)).toBe(plain[0]![1]);
    expect([...mixed].sort((a, b) => b[1] - a[1])[0]![0]).toBe('f03-bank-reed-margin-papyrus');
  });

  it('turns and varies the mapped buildings (building-variety)', () => {
    const at = (r: ReturnType<typeof toEngineRoute>) =>
      (r?.sceneryGlbs ?? []).filter((g) => g.id.startsWith('d-osm-')).flatMap((g) => g.instances).find((i) => i.position[0] === 50 && i.position[2] === -100)!;
    const off = at(toEngineRoute(makeRoute(), null, 'medium', withBuilt('network')));
    const on = at(toEngineRoute(makeRoute(), null, 'medium', withBuilt('network'), { buildingVariety: true }));
    expect(on.scaleY).not.toBe(off.scaleY);
  });

  it('is unchanged without built-form data (FR9)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', withBuilt('unavailable'))!;
    const plain = toEngineRoute(makeRoute(), null, 'medium')!;
    expect(route.builtSummary).toBeUndefined();
    expect(route.buildings).toEqual(plain.buildings);
    expect(route.sceneryGlbs).toEqual(plain.sceneryGlbs);
  });
});

describe('woodland kit trees grounded on terrain (#886 FR3)', () => {
  // A wood polygon north of the demo route (z=-120..-300), covered by a flat
  // 8 m elevation plateau. The course runs east along z=0, so the wood is
  // outside the bank-strip's reach; every kit-tree instance that lands inside
  // the polygon came from `planWoodlandTrees`.
  const cols = 201;
  const rows = 201;
  const stepX = 10;
  const stepZ = -10;
  const originX = -500;
  const originZ = 1000;
  const inWood = (z: number): boolean => z < -120 && z > -300;
  const withHeights = (constant: number) => {
    const heights = new Float32Array(cols * rows);
    heights.fill(constant);
    return heights;
  };
  const woodPolygon: [number, number][] = [
    [-50, -120],
    [200, -120],
    [200, -300],
    [-50, -300],
    [-50, -120],
  ];
  const landscape = (constant: number) =>
    ({
      origin: { lat: 0, lng: 0 },
      key: 'k',
      elevation: {
        source: 'network',
        ms: 0,
        count: cols * rows,
        data: { originX, originZ, stepX, stepZ, spacingM: 10, cols, rows, heights: withHeights(constant), complete: true },
      },
      landCover: {
        source: 'network',
        ms: 0,
        count: 1,
        data: [{ kind: 'wood', shape: 'polygon', points: woodPolygon }],
      },
      built: { source: 'unavailable', ms: 0, count: 0, data: null },
    }) as never;

  // The planWoodlandTrees models for the fallback profile — pine, oak, willow.
  const WOODLAND_MODEL_IDS = new Set([
    'e02-weeping-willow',
    'e04-english-oak',
    'e07-eastern-white-pine',
    'e08-scots-pine',
    'e12-pollarded-willow',
  ]);
  const kitInsideWood = (route: ReturnType<typeof toEngineRoute>) =>
    (route?.sceneryGlbs ?? [])
      .filter((g) => WOODLAND_MODEL_IDS.has(g.id))
      .flatMap((g) => g.instances)
      .filter((i) => i.position[0] > -50 && i.position[0] < 200 && inWood(i.position[2]));

  it('stands every woodland kit tree on the terrain height at its (x, z)', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', landscape(8))!;
    const wooded = kitInsideWood(route);
    expect(wooded.length).toBeGreaterThan(0);
    for (const t of wooded) {
      expect(t.position[1]).toBeCloseTo(8, 1);
    }
  });

  // mapped-houses — the layout's invented facades stood at the water's edge
  // beside the map's own houses, which keep well back from it.
  it('mapped-houses: with the map\'s buildings none is invented; without them the layout still fills in', () => {
    const land = (source: 'network' | 'unavailable') =>
      ({ ...(landscape(8) as object), built: { source, ms: 0, count: 0, data: source === 'network' ? { footprints: [], places: [], landmarks: [] } : null } }) as never;
    const houses = (source: 'network' | 'unavailable', mappedHouses: boolean) =>
      (toEngineRoute(makeRoute(), RESIDENTIAL, 'medium', land(source), { mappedHouses })?.sceneryGlbs ?? [])
        .filter((g) => g.id.startsWith('d-osm-'))
        .reduce((n, g) => n + g.instances.length, 0);
    expect(houses('network', false)).toBeGreaterThan(0);
    expect(houses('network', true)).toBe(0);
    expect(houses('unavailable', true)).toBe(houses('unavailable', false));
    expect(houses('unavailable', true)).toBeGreaterThan(0);
  });

  // wood-drawn-ground — no ground is drawn at the DEM's height past the
  // 60 m bank: a park tree on an 8 m plateau with no kit hill over it
  // floated in the sky above course 1's far shore. On the flag it stands
  // on what is drawn: the kit landform where one stands, else the bank's
  // relief at the nearest point of the course (none here).
  it('wood-drawn-ground: stands woodland trees on the drawn ground, not on the undrawn DEM', () => {
    const on = kitInsideWood(toEngineRoute(makeRoute(), null, 'medium', landscape(8), { woodDrawnGround: true })!);
    const off = kitInsideWood(toEngineRoute(makeRoute(), null, 'medium', landscape(8))!);
    expect(on.length).toBe(off.length);
    expect(on.length).toBeGreaterThan(0);
    const key = (t: { position: readonly number[] }) => `${t.position[0]},${t.position[2]}`;
    const offY = new Map(off.map((t) => [key(t), t.position[1]!]));
    // A kit hill the plan raised from the plateau still carries the trees on
    // it; the rest come down off the undrawn 8 m to the drawn ground.
    let lowered = 0;
    for (const t of on) {
      const before = offY.get(key(t))!;
      expect(t.position[1]).toBeGreaterThanOrEqual(0);
      expect(t.position[1]).toBeLessThanOrEqual(before);
      if (t.position[1]! < before - 1) lowered += 1;
    }
    expect(lowered).toBeGreaterThan(0);
  });

  it('wood-drawn-ground: the cache keeps the two answers apart', () => {
    const r = makeRoute();
    const land = landscape(8);
    const off = toEngineRouteCached(r, null, 'medium', land);
    const on = toEngineRouteCached(r, null, 'medium', land, { woodDrawnGround: true });
    expect(on).not.toBe(off);
    expect(toEngineRouteCached(r, null, 'medium', land, { woodDrawnGround: true })).toBe(on);
  });

  it('terrain-heightmap: draws the plateau itself, stands every tree beyond the bank on it, and plans no kit hill', () => {
    const land = landscape(12);
    const r = toEngineRoute(makeRoute(), null, 'medium', land, { terrainHeightmap: true })!;
    expect(r.terrain).toBeDefined();
    expect(r.reliefSummary).toBeUndefined();
    let beyond = 0;
    for (const g of (r.sceneryGlbs ?? []).filter((s) => !s.id.includes('@') && !s.id.startsWith('c'))) {
      for (const { position: [x, y, z] } of g.instances) {
        if (r.terrain!.shoreAt(x, z).shoreM <= 60) continue;
        beyond += 1;
        expect(Math.abs(y - r.terrain!.groundHeightAt(x, z))).toBeLessThanOrEqual(0.5);
      }
    }
    expect(beyond).toBeGreaterThan(20);
  });

  it('terrain-heightmap: with no elevation, or a grid with holes, the layout is exactly today\'s', () => {
    const holed = landscape(8) as unknown as { elevation: { data: { complete: boolean } } };
    holed.elevation.data.complete = false;
    for (const land of [null, holed as never]) {
      const strip = (o: object) => JSON.stringify(toEngineRoute(makeRoute(), null, 'medium', land, o));
      expect(strip({ terrainHeightmap: true })).toBe(strip({}));
    }
  });

  it('leaves woodland trees at y=0 where the terrain is flat', () => {
    const route = toEngineRoute(makeRoute(), null, 'medium', landscape(0))!;
    const wooded = kitInsideWood(route);
    expect(wooded.length).toBeGreaterThan(0);
    for (const t of wooded) {
      expect(t.position[1]).toBe(0);
    }
  });
});

describe('toEngineRoute shoreline biomes (#725 FR10)', () => {
  it('hands the bank the measured shoreline biome along each side, and none without it', () => {
    const base = makeRoute();
    const enrichment = {
      waterWidthMeters: 40, segmentProfiles: [], elevations: [], buildings: null, crossings: null, waterBodyType: 'river',
      shoreBiomes: { stepMeters: 25, left: 'ssgg', right: 'rrkk' },
    } as unknown as Parameters<typeof toEngineRoute>[1];
    const route = toEngineRoute(base, enrichment);
    expect(route?.shoreForProgress?.(0.1, 'left')).toBe('sand');
    expect(route?.shoreForProgress?.(0.9, 'left')).toBe('grass');
    expect(route?.shoreForProgress?.(0.1, 'right')).toBe('reed');
    expect(route?.shoreForProgress?.(0.9, 'right')).toBe('rock');
    expect(toEngineRoute(base)?.shoreForProgress).toBeUndefined();
  });
});

describe('toEngineRoute towpaths (#1146 FR3)', () => {
  it('hands the engine the towpath on each bank, and none without it', () => {
    const base = makeRoute();
    const enrichment = {
      waterWidthMeters: 40, segmentProfiles: [], elevations: [], buildings: null, crossings: null, waterBodyType: 'river',
      towpaths: { stepMeters: 25, left: 'hh--', right: '--KK' },
      rowingClubs: [{ name: 'Club', alongMeters: 50, side: 'left', offsetMeters: 30, lat: 0, lng: 0 }],
    } as unknown as Parameters<typeof toEngineRoute>[1];
    const route = toEngineRoute(base, enrichment);
    expect(route?.towpathForProgress?.(0.1, 'left')).toEqual({ offsetMeters: 21, kind: 'foot' });
    expect(route?.towpathForProgress?.(0.9, 'left')).toBeNull();
    expect(route?.towpathForProgress?.(0.1, 'right')).toBeNull();
    expect(route?.towpathForProgress?.(1, 'right')).toEqual({ offsetMeters: 30, kind: 'cycle' });
    expect(toEngineRoute(base)?.towpathForProgress).toBeUndefined();
    // #1146 FR7 — the rowing clubs ride along, for a club start.
    expect(route?.rowingClubs?.map((c) => c.name)).toEqual(['Club']);
    expect(toEngineRoute(base)?.rowingClubs).toBeUndefined();
  });
});

describe('the fallback horizon (#1181 FR6)', () => {
  const route = makeRoute({
    coordinates: Array.from({ length: 30 }, (_, i) => ({ lat: 42.36, lng: -71.12 + i * 0.001 })),
  });
  const farIds = (r: ReturnType<typeof toEngineRoute>) =>
    (r?.sceneryGlbs ?? []).filter((g) => g.id.endsWith('@far') && g.instances.length > 0).map((g) => g.id);

  it('has no mountain silhouettes without relief data (an imported file with every map service down)', () => {
    const ids = farIds(toEngineRoute(route, null, 'medium'));
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.some((id) => id.startsWith('m-'))).toBe(false);
  });

  it('keeps the mountains where the real route climbs 300 m or more', () => {
    const elevations = route.coordinates.map((_, i) => i * 15);
    const enrichment = { routeId: 'r1', elevations, elevationSource: 'network', source: 'network', segmentProfiles: [] } as never;
    expect(farIds(toEngineRoute(route, enrichment, 'medium')).some((id) => id.startsWith('m-'))).toBe(true);
  });
});

describe('#1404 (RR-07) FR3 routeWaterEdgesMetres — the water the lanes fit, without the scenery', () => {
  it('matches the engine route’s own water edges', async () => {
    const { routeWaterEdgesMetres } = await import('../lib/ui/sceneryRoute');
    for (const route of [makeRoute(), makeRoute({ tags: ['coastal'] })]) {
      const engine = toEngineRoute(route)!;
      const edges = routeWaterEdgesMetres(route, null);
      for (const p of [0, 0.25, 0.5, 1]) {
        expect(edges(p).left).toBeCloseTo(engine.waterEdgesForProgress!(p).left, 6);
        expect(edges(p).right).toBeCloseTo(engine.waterEdgesForProgress!(p).right, 6);
      }
    }
  });
});

// `bank-grass` — the grass margin (`f48`) along each bare run of the
// waterline margin (`scenery/waterlineMargin.ts`).
describe('toEngineRoute (bank-grass)', () => {
  const margin = (r: ReturnType<typeof toEngineRoute>) =>
    (r?.sceneryGlbs ?? []).find((g) => g.id === 'f48-grass-margin')?.instances ?? [];

  const long = () => makeRoute({ coordinates: [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.02 }] });

  it('lines both banks with grass-margin pieces at the waterline', () => {
    expect(margin(toEngineRoute(long(), null, 'medium'))).toEqual([]);
    const pieces = margin(toEngineRoute(long(), null, 'medium', null, { bankGrass: true }));
    expect(pieces.length).toBeGreaterThan(20);
    const zs = pieces.map((i) => i.position[2]);
    expect(Math.min(...zs)).toBeLessThan(0);
    expect(Math.max(...zs)).toBeGreaterThan(0);
    // One line per bank, at the bank's inner edge.
    const offsets = pieces.map((i) => Math.abs(i.position[2]));
    expect(Math.max(...offsets) - Math.min(...offsets)).toBeLessThan(1);
    // As near the water as the footing margin (1 m) and the racing corridor
    // allow: the strip lies along the bank, so its half-depth (0.52 m), not
    // its 1.95 m radius, is what it keeps clear by.
    const nearest = Math.max(DEFAULT_WATER_WIDTH_METERS / 2 + 1, keepClearHalfWidth());
    expect(Math.max(...offsets)).toBeLessThan(nearest + 0.6);
  });

  it('leaves the trees as they were (the density floor counts the pieces as bank objects, so its fill thins)', () => {
    const trees = (r: ReturnType<typeof toEngineRoute>) =>
      JSON.stringify((r?.sceneryGlbs ?? []).filter((g) => /^e\d\d-/.test(g.id) && !/reed|grass/.test(g.id)));
    expect(trees(toEngineRoute(long(), null, 'medium', null, { bankGrass: true }))).toBe(trees(toEngineRoute(long(), null, 'medium')));
  });
});

// `town-furniture` — lamps, benches and bins along a town reach
// (`scenery/townFurniture.ts`).
describe('toEngineRoute (town-furniture)', () => {
  const long = () => makeRoute({ coordinates: [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.02 }] });
  const segment = {
    waterBodyType: 'river', waterWidthMeters: 40, leftShoreMeters: 20, rightShoreMeters: 20, waterBodyName: null,
    dragModifier: 1, elevationMeters: 0, windModifier: 1, onMappedWater: true, mappedWaterType: 'river',
    mappedWaterSource: 'overpass', sceneryProfile: 'residential',
  };
  const town = {
    source: 'overpass', enrichedAt: 0, waterWidthMeters: 40, segmentProfiles: [segment, segment],
    elevations: [], buildings: null, crossings: null, waterBodyType: 'river',
  } as unknown as Parameters<typeof toEngineRoute>[1];
  const ids = (r: ReturnType<typeof toEngineRoute>, id: string) =>
    (r?.sceneryGlbs ?? []).find((g) => g.id === id)?.instances ?? [];

  it('lights a town bank with lamps and sets benches and bins along it while the flag is on', () => {
    expect(ids(toEngineRoute(long(), town, 'medium'), 'f38-lamp-post')).toEqual([]);
    const on = toEngineRoute(long(), town, 'medium', null, { townFurniture: true });
    // 2.2 km a bank, a lamp every 30 m.
    expect(ids(on, 'f38-lamp-post').length).toBeGreaterThan(120);
    expect(ids(on, 'f37-park-bench').length).toBeGreaterThan(20);
    expect(ids(on, 'f39-litter-bin').length).toBeGreaterThan(10);
  });
});

// `regional-trees` — the kit trees follow the course's climate
// (`scenery/treeClimate.ts`): the Tiber plants olives and stone pines.
describe('toEngineRoute (regional-trees)', () => {
  const treeIds = (r: ReturnType<typeof toEngineRoute>): Set<string> =>
    new Set((r?.sceneryGlbs ?? []).filter((g) => /^e\d\d-/.test(g.id) && !/reed|grass|litter/.test(g.id) && g.instances.length > 0).map((g) => g.id.replace(/-autumn$/, '')));
  const at = (lat: number, lng: number) => makeRoute({ coordinates: [{ lat, lng }, { lat, lng: lng + 0.02 }] });
  const local = ['e29-olive', 'e28-mediterranean-stone-pine', 'e27-live-oak', 'e15-palm'];

  it('plants the local trees with the flag, and the generic ones without', () => {
    const plain = treeIds(toEngineRoute(at(41.92, 12.47), null, 'medium'));
    expect(plain.size).toBeGreaterThan(0);
    for (const id of local) expect(plain.has(id), id).toBe(false);
    const rome = treeIds(toEngineRoute(at(41.92, 12.47), null, 'medium', null, { regionalTrees: true }));
    expect(['e29-olive', 'e28-mediterranean-stone-pine'].some((id) => rome.has(id))).toBe(true);
    const texas = treeIds(toEngineRoute(at(30.26, -97.75), null, 'medium', null, { regionalTrees: true }));
    expect(['e27-live-oak', 'e15-palm'].some((id) => texas.has(id))).toBe(true);
  });

  it('changes nothing where it knows no climate (Karapiro, New Zealand)', () => {
    const json = (r: ReturnType<typeof toEngineRoute>) => JSON.stringify(r?.sceneryGlbs ?? []);
    expect(json(toEngineRoute(at(-37.93, 175.53), null, 'medium', null, { regionalTrees: true }))).toBe(json(toEngineRoute(at(-37.93, 175.53), null, 'medium')));
  });
});

// `ground-climate` — the route carries its climate's summer dryness for the
// bank to dry its grass by; a lush climate carries none.
describe('toEngineRoute (ground-climate)', () => {
  const at = (lat: number, lng: number) => makeRoute({ coordinates: [{ lat, lng }, { lat, lng: lng + 0.02 }] });
  it('carries the dryness of a dry climate, and none in a lush one', () => {
    const rome = toEngineRoute(at(41.92, 12.47), null, 'medium') as { groundDryness?: number } | null;
    expect(rome?.groundDryness).toBeGreaterThan(0.3);
    const london = toEngineRoute(at(51.48, -0.22), null, 'medium') as { groundDryness?: number } | null;
    expect(london?.groundDryness).toBeUndefined();
  });

  it('takes the lab\'s climate override over the map (GFX_CLIMATE)', () => {
    const win = window as unknown as Record<string, unknown>;
    win['__PLAYWRIGHT_TESTING'] = true;
    win['__ROWER3D_CLIMATE'] = 'southern-africa';
    try {
      const london = toEngineRoute(at(51.48, -0.22), null, 'medium') as { groundDryness?: number } | null;
      expect(london?.groundDryness).toBeCloseTo(0.65, 5);
    } finally {
      delete win['__PLAYWRIGHT_TESTING'];
      delete win['__ROWER3D_CLIMATE'];
    }
  });
});

// `bank-berm` — a grassy berm (f49) along the bare and wooded runs, its
// toe at the waterline, so the land does not meet the water flush.
describe('toEngineRoute (bank-berm)', () => {
  const ids = (r: ReturnType<typeof toEngineRoute>, id: string) =>
    (r?.sceneryGlbs ?? []).find((g) => g.id === id)?.instances ?? [];
  // Along the x axis at the equator: the banks are at ±z.
  const long = () => makeRoute({ coordinates: [{ lat: 0, lng: 0 }, { lat: 0, lng: 0.02 }] });
  // A 40 m river: a narrower one's banks lie in the racing corridor, where nothing stands.
  const wide = {
    waterWidthMeters: 40, segmentProfiles: [], elevations: [], buildings: null, crossings: null, waterBodyType: 'river',
  } as unknown as Parameters<typeof toEngineRoute>[1];

  it('lays berm tiles along both banks, their water edge just past the waterline', () => {
    expect(ids(toEngineRoute(long(), wide, 'medium'), 'f49-grassy-berm')).toEqual([]);
    const pieces = ids(toEngineRoute(long(), wide, 'medium', null, { bankBerm: true }), 'f49-grassy-berm');
    expect(pieces.length).toBeGreaterThan(40);
    const zs = pieces.map((i) => Math.abs(i.position[2]));
    // Every tile at one distance from the centre line, on both sides: the
    // waterline (20 m) plus its 1.5 m water-side reach less its 0.25 m toe.
    for (const z of zs) expect(z).toBeCloseTo(21.25, 6);
    expect(pieces.some((i) => i.position[2] < 0) && pieces.some((i) => i.position[2] > 0)).toBe(true);
    // At the water level, plus what the bank's relief ramp gives 1.25 m in
    // (the route's own relief, a few tenths of a metre here).
    expect(Math.max(...pieces.map((i) => Math.abs(i.position[1])))).toBeLessThan(0.25);
  });

  it('stands the grass margin on the crest', () => {
    const plain = ids(toEngineRoute(long(), wide, 'medium', null, { bankGrass: true }), 'f48-grass-margin');
    const both = ids(toEngineRoute(long(), wide, 'medium', null, { bankGrass: true, bankBerm: true }), 'f48-grass-margin');
    expect(both.length).toBe(plain.length);
    expect(both.every((i, k) => i.position[1] > plain[k]!.position[1] + 0.3)).toBe(true);
  });

  it('leaves every other model as it was', () => {
    const rest = (r: ReturnType<typeof toEngineRoute>) =>
      JSON.stringify((r?.sceneryGlbs ?? []).filter((g) => g.id !== 'f49-grassy-berm'));
    expect(rest(toEngineRoute(long(), wide, 'medium', null, { bankBerm: true }))).toBe(rest(toEngineRoute(long(), wide, 'medium')));
  });
});

