// @vitest-environment node
import { Effect, Either } from 'effect';
import fc from 'fast-check';
import { describe, expect, it, vi } from 'vitest';
import { courseBuildingsIn, courseBuildingStretches, landscapeWithBuildings, parseCourseBuildings, type CourseBuildingsFile } from '../lib/adapters/courseBuildings';
import { packCourseBuildings } from '../../scripts/courseBuildingsPack';
import { stretchRuns } from '../../scripts/seenStretchRuns';
import { CourseBuildingsLoader } from '../lib/adapters/courseBuildingsLoader';
import type { BuiltFootprint, Landscape } from '../lib/adapters/landscapeService';
import { createFallbackRouteEnrichment, type RouteEnrichmentData } from '../lib/adapters/routeEnrichmentService';
import type { WaterRoute } from '../lib/types';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import { inventedBuildingIds } from '../lib/scenery/inventedBuildings';
import { COURSE_BUILDINGS_BUDGET_GZ_BYTES, courseBuildingsWithin } from '../../scripts/courseBuildingsPack';
import { gzBytes, serializeBundleFile } from '../../scripts/landscapeBundlePack';

const ORIGIN = { lat: 53.56, lng: 10 };
const HEAD = { courseId: '124', coordinatesKey: 'k', bakedAt: '2027-01-01T00:00:00Z', sourceSha: 's', origin: ORIGIN };
const overTheWire = (file: CourseBuildingsFile): CourseBuildingsFile => parseCourseBuildings(JSON.parse(JSON.stringify(file)), '124')!;

const maybe = <T>(value: fc.Arbitrary<T>) => fc.option(value, { nil: undefined });
const metres = fc.integer({ min: -60_000, max: 60_000 }).map((v) => v / 4);
const footprint: fc.Arbitrary<BuiltFootprint> = fc
  .record({
    kind: fc.constantFrom('house', 'apartments', 'church'),
    points: fc.array(fc.tuple(metres, metres), { minLength: 3, maxLength: 9 }),
    height: maybe(fc.record({ heightM: fc.integer({ min: 1, max: 400 }).map((v) => v / 2), guessed: fc.boolean() })),
    seenDeg2: maybe(fc.constantFrom(0.03, 1.2, 15, 340)),
    shore: maybe(fc.record({ shoreM: fc.integer({ min: 0, max: 150 }), shoreBearing: fc.integer({ min: 0, max: 71 }).map((v) => v * 5) })),
    stretches: maybe(fc.uniqueArray(fc.integer({ min: 0, max: 240 }), { minLength: 1, maxLength: 30 })),
    facts: fc.record({ roofShape: fc.constantFrom('gabled', 'flat'), year: fc.integer({ min: 1200, max: 2027 }), heritage: fc.constant(true as const), name: fc.string({ minLength: 1 }) }, { requiredKeys: [] }),
  })
  .map(({ kind, points, height, seenDeg2, shore, stretches, facts }) => ({
    kind,
    points,
    ...(stretches ? { seenStretches: stretchRuns(stretches) } : {}),
    ...(height ? { heightM: height.heightM, ...(height.guessed ? { heightGuessed: true as const } : {}) } : {}),
    ...(seenDeg2 === undefined ? {} : { seenDeg2 }),
    ...shore,
    ...facts,
  }));
const byPlace = (a: BuiltFootprint, b: BuiltFootprint): number => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1;
const sorted = (footprints: readonly BuiltFootprint[]): unknown[] =>
  footprints.map((f) => Object.fromEntries(Object.entries(f).sort(([a], [b]) => (a < b ? -1 : 1))) as unknown as BuiltFootprint).sort(byPlace);

describe('a course\'s buildings file', () => {
  it('gives back every building, to a quarter of a metre', () => {
    fc.assert(
      fc.property(fc.array(footprint, { maxLength: 12 }), (footprints) => {
        // Without the course's length the stretches mean nothing, and are not kept.
        const unstretched = footprints.map(({ seenStretches: _, ...f }) => f);
        expect(sorted(courseBuildingsIn(overTheWire(packCourseBuildings(footprints, HEAD)), ORIGIN))).toEqual(sorted(unstretched));
      }),
    );
  });

  it('gives back the stretches each building is seen from, and the course they lie on', () => {
    const course = { courseM: 24_050 };
    fc.assert(
      fc.property(fc.array(footprint, { maxLength: 12 }), (footprints) => {
        const file = overTheWire(packCourseBuildings(footprints, { ...HEAD, ...course }));
        expect(sorted(courseBuildingsIn(file, ORIGIN))).toEqual(sorted(footprints));
        const any = footprints.some((f) => f.points.length > 0 && f.seenStretches);
        expect(courseBuildingStretches(file)).toEqual(any ? { stretchM: 100, courseM: 24_050 } : null);
      }),
    );
  });

  it('keeps runs as small numbers: a count each building, then each run\'s gap and length', () => {
    const houses: BuiltFootprint[] = [
      { kind: 'house', points: [[0, 0], [9, 0], [9, 9]], seenStretches: [[3, 2], [9, 1]] },
      { kind: 'house', points: [[0, 500], [9, 500], [9, 509]] },
      { kind: 'house', points: [[0, 900], [9, 900], [9, 909]], seenStretches: [[40, 6]] },
    ];
    expect(packCourseBuildings(houses, { ...HEAD, courseM: 5_000 }).stretches).toEqual({ stretchM: 100, courseM: 5_000, runs: [2, 0, 1], first: [3, 4, 40], length: [2, 1, 6] });
    expect(packCourseBuildings(houses, HEAD)).not.toHaveProperty('stretches');
  });

  it('reads a file from before the stretches, and refuses stretches that do not add up', () => {
    const file = packCourseBuildings([{ kind: 'house', points: [[0, 0], [9, 0], [9, 9]], seenStretches: [[2, 3]] }], { ...HEAD, courseM: 900 });
    const { stretches, ...old } = file;
    expect(stretches).toBeDefined();
    expect(courseBuildingStretches(parseCourseBuildings(old, '124')!)).toBeNull();
    expect(courseBuildingsIn(parseCourseBuildings(old, '124')!, ORIGIN)[0]).not.toHaveProperty('seenStretches');
    const bad = [{ runs: [2] }, { first: [-1] }, { length: [0] }, { courseM: 0 }, { stretchM: 'x' }, { runs: [1e9] }];
    for (const change of bad) expect(parseCourseBuildings({ ...file, stretches: { ...stretches, ...change } }, '124')).toBeNull();
    expect(parseCourseBuildings({ ...file, stretches: { ...stretches, stretchM: undefined } }, '124')).toBeNull();
  });

  it('takes the stretch length from the file, whatever the bake chose', () => {
    const file = packCourseBuildings([{ kind: 'house', points: [[0, 0], [9, 0], [9, 9]], seenStretches: [[2, 3]] }], { ...HEAD, courseM: 900 }, 250);
    const read = parseCourseBuildings(overTheWire(file), '124')!;
    expect(courseBuildingStretches(read)).toEqual({ stretchM: 250, courseM: 900 });
    expect(courseBuildingsIn(read, ORIGIN)[0]?.seenStretches).toEqual([[2, 3]]);
  });

  it('stands them where they are in a scene that begins elsewhere', () => {
    const house: BuiltFootprint = { kind: 'house', points: [[10, 20], [20, 20], [20, 30]] };
    const [moved] = courseBuildingsIn(packCourseBuildings([house], HEAD), { lat: ORIGIN.lat + 100 / 111_195, lng: ORIGIN.lng });
    expect(moved!.points[0]![0]).toBeCloseTo(10, 0);
    expect(moved!.points[0]![1]).toBeCloseTo(120, 0);
  });

  it('refuses a damaged file, a newer one and another course\'s', () => {
    const file = packCourseBuildings([{ kind: 'house', heightM: 6, points: [[0, 0], [9, 0], [9, 9]] }], HEAD);
    const bad = [null, {}, { ...file, schemaVersion: 2 }, { ...file, xy: file.xy.slice(1) }, { ...file, corners: [1e9] }, { ...file, kind: [7] }, { ...file, height: [] }, { ...file, xy: file.xy.map(String) }, { ...file, facts: { name: [[5], ['x']] } }, { ...file, origin: { lat: 'a', lng: 0 } }];
    for (const raw of bad) expect(parseCourseBuildings(raw, '124')).toBeNull();
    expect(parseCourseBuildings(file, '7')).toBeNull();
    expect(parseCourseBuildings(file, '124')).toEqual(file);
  });

  it('holds its budget by leaving out the least visible', () => {
    const many = Array.from({ length: 4_000 }, (_, i): BuiltFootprint => {
      const x = (i * 7919) % 5003;
      const z = (i * 104_729) % 7001;
      return { kind: 'house', heightM: 6 + (i % 9), seenDeg2: i + 1, points: [[x, z], [x + 9 + (i % 5), z + 1], [x + 8, z + 11 + (i % 3)], [x, z + 10]] };
    });
    const { file, trimmed } = courseBuildingsWithin(many, HEAD, 8 * 1024);
    expect(gzBytes(serializeBundleFile(file))).toBeLessThanOrEqual(8 * 1024);
    expect(trimmed).toBeGreaterThan(0);
    const kept = courseBuildingsIn(file, ORIGIN).map((f) => f.seenDeg2!);
    expect(Math.min(...kept)).toBe(trimmed + 1);
    expect(courseBuildingsWithin(many.slice(0, 50), HEAD, COURSE_BUILDINGS_BUDGET_GZ_BYTES).trimmed).toBe(0);
  });
});

describe('the landscape with them', () => {
  const seen: BuiltFootprint = { kind: 'house', points: [[0, 0], [9, 0], [9, 9]] };
  const landscape = {
    origin: ORIGIN, key: 'k', elevation: { source: 'unavailable', ms: 0, count: 0, data: null }, landCover: { source: 'unavailable', ms: 0, count: 0, data: null },
    built: { source: 'bundle', ms: 0, count: 0, data: { footprints: [], places: [], landmarks: [] } },
    buildings: [seen],
  } as Landscape;

  it('draws the file\'s buildings in place of the bundle\'s, and is one object for one landscape', () => {
    const on = landscapeWithBuildings(landscape, true);
    expect(on!.built.data!.footprints).toEqual([seen]);
    expect(landscapeWithBuildings(landscape, true)).toBe(on);
  });

  it('leaves out on a lower tier what is only a speck there', () => {
    const sizes = [0.03, 0.3, 0.5, 1, 2, 9].map((seenDeg2): BuiltFootprint => ({ ...seen, seenDeg2 }));
    const city: Landscape = { ...landscape, buildings: [...sizes, seen] };
    const counts = (['basic', 'low', 'medium', 'high', 'extra-high', 'ultra'] as const).map((tier) => landscapeWithBuildings(city, true, tier)!.built.data!.footprints.length);
    expect(counts).toEqual([2, 3, 4, 5, 6, 7]);
    expect(landscapeWithBuildings(city, true, 'high')).toBe(landscapeWithBuildings(city, true, 'high'));
  });

  it('leaves a landscape alone with the flag off, without the file, or without a built form', () => {
    expect(landscapeWithBuildings(landscape, false)).toBe(landscape);
    const bare: Landscape = { ...landscape, buildings: undefined };
    for (const l of [bare, { ...landscape, built: { ...landscape.built, data: null } }, null, undefined]) {
      expect(landscapeWithBuildings(l, true)).toBe(l);
    }
  });

  it('knows the region\'s invented town buildings from the map\'s', () => {
    expect(inventedBuildingIds(['d-ce-02-panelak-block', 'd-ce-01-baroque-church-onion', 'd-gb-01-terrace', 'b01-boathouse'])).toEqual(['d-ce-02-panelak-block', 'd-ce-01-baroque-church-onion', 'd-gb-01-terrace']);
  });
});

describe('the scene with them', () => {
  const coordinates = Array.from({ length: 41 }, (_, i) => ({ lat: 50.05 + (i * 50) / 111_320, lng: 14.41 }));
  const route: WaterRoute = { id: 'r', name: 'River', description: '', distance: 2, difficulty: 'easy', location: '', coordinates, elevationGain: 0, estimatedTime: 0, tags: [], createdAt: new Date(0) };
  const enrichment: RouteEnrichmentData = { ...createFallbackRouteEnrichment(route), segmentProfiles: Array.from({ length: 20 }, (_, index) => ({ index, startMeters: index * 100, endMeters: index * 100 + 100, sceneryProfile: 'town' as const, treeDensity: 0.3, vegetationDensity: 0.3, buildingDensity: 1, objectScale: 1, waterWidthMeters: 40, dragMultiplier: 1, bearing: 0, bearingDelta: 0 })) };
  const unknown = { source: 'unavailable' as const, ms: 0, count: 0, data: null };
  const house: BuiltFootprint = { kind: 'house', heightM: 8, points: [[90, -500], [104, -500], [104, -512], [90, -512]] };
  const landscape: Landscape = { origin: coordinates[0]!, key: 'k', elevation: unknown, landCover: unknown, built: { source: 'bundle', ms: 0, count: 0, data: { footprints: [house], places: [], landmarks: [] } }, buildings: [house] };
  const invented = (from: Landscape, seenBuildings: boolean): string[] =>
    inventedBuildingIds(toEngineRoute(route, enrichment, 'high', from, { seenBuildings })!.sceneryGlbs!.map((g) => g.id));

  it('has none of the region\'s invented buildings beside them, and keeps those where the file is missing', () => {
    expect(invented(landscape, false)).not.toEqual([]);
    expect(invented({ ...landscape, buildings: undefined }, true)).not.toEqual([]);
    expect(invented(landscape, true)).toEqual([]);
  });

  it('seen-stretches — hands each kit piece of a house the stretches it is seen from, and the route how they lie', () => {
    const seenFrom: BuiltFootprint = { ...house, seenStretches: [[3, 2]] };
    const stretched: Landscape = { ...landscape, buildings: [seenFrom], built: { ...landscape.built, data: { footprints: [seenFrom], places: [], landmarks: [] } }, buildingStretches: { stretchM: 100, courseM: 2_000 } };
    const engine = toEngineRoute(route, enrichment, 'high', stretched, { seenBuildings: true })!;
    const pieces = engine.sceneryGlbs!.filter((g) => g.id.startsWith('d-osm')).flatMap((g) => g.instances);
    expect(pieces.length).toBeGreaterThan(0);
    expect(pieces.every((i) => i.seen?.[0]?.[0] === 3)).toBe(true);
    expect(engine.seenStretches).toEqual({ stretchM: 100, courseM: 2_000 });
    expect(toEngineRoute(route, enrichment, 'high', landscape, { seenBuildings: true })!.seenStretches).toBeUndefined();
  });

  it('draws no house in the water of the course', () => {
    const wide = { ...enrichment, segmentProfiles: enrichment.segmentProfiles.map((s) => ({ ...s, leftShoreMeters: 20, rightShoreMeters: s.index === 5 ? 130 : 40 })) };
    const houses = (data: RouteEnrichmentData): number =>
      toEngineRoute(route, data, 'high', landscape, { seenBuildings: true })!.sceneryGlbs!.filter((g) => g.id.startsWith('d-osm')).reduce((n, g) => n + g.instances.length, 0);
    expect(houses(enrichment)).toBe(1);
    expect(houses(wide)).toBe(0);
  });
});

describe('CourseBuildingsLoader', () => {
  const file = packCourseBuildings([{ kind: 'house', points: [[0, 0], [9, 0], [9, 9]] }], HEAD);
  const reason = async (options: ConstructorParameters<typeof CourseBuildingsLoader>[0]): Promise<string> => {
    const got = await Effect.runPromise(Effect.either(new CourseBuildingsLoader({ enabled: () => true, ...options }).load('124')));
    return Either.isLeft(got) ? got.left.reason : 'loaded';
  };

  it('asks once for the file beside the bundles', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(file)));
    const loader = new CourseBuildingsLoader({ fetchImpl, enabled: () => true, baseUrl: '/virtualrow/app/' });
    expect(await Effect.runPromise(loader.load('124'))).toEqual(file);
    await Effect.runPromise(loader.load('124'));
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual(['/virtualrow/landscape/v1/124.buildings.json']);
  });

  it('says why there is none, and never waits long', async () => {
    expect(await reason({ fetchImpl: async () => new Response('', { status: 404 }) })).toBe('missing');
    expect(await reason({ fetchImpl: () => Promise.reject(new TypeError('offline')) })).toBe('unreachable');
    expect(await reason({ fetchImpl: async () => new Response('{}') })).toBe('malformed');
    expect(await reason({ fetchImpl: () => new Promise<Response>(() => undefined), waitMs: 5 })).toBe('unreachable');
    expect(await reason({ enabled: () => false })).toBe('off');
  });
});
