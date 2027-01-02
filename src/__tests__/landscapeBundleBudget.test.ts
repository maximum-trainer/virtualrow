// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  coordinatesKey,
  parseLandscapeBundle,
  slimLandscapeRecord,
  type LandscapeBundleV1,
} from '../lib/adapters/landscapeBundle';
import type { SerializedLandscapeRecord } from '../lib/adapters/demoRouteBundle';
import { demoRouteCoordinates } from '../data/demoRouteCoordinates';
import { gzBytes, packBundle, serializeBundleFile, withinBudget } from '../../scripts/landscapeBundlePack';
import { latLngToMeters } from '../lib/utils/geoUtils';

/**
 * #1181 — since #1233 the built-form query no longer times out over central
 * Boston, so course 142's landscape record carries every footprint within
 * 600 m and the bundle baked at ~760 kB against its 400 kB budget. The bake
 * now rounds the record's scene points and, if still over, drops the
 * landscape footprints farthest from the route along with the scenery ones.
 */
const route = demoRouteCoordinates;
const origin = route[0]!;
const scene = (i: number) => {
  const p = route[i % route.length]!;
  const m = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
  return [m.x, -m.y] as [number, number];
};
// A noisy, unrounded footprint `offset` metres off the route at point i.
const footprint = (i: number, offset: number) => {
  const [x, z] = scene(i);
  const jitter = () => Math.random() * 1e-3;
  return {
    kind: 'yes',
    heightM: 12.300000190734863,
    points: [
      [x + offset + jitter(), z + jitter()],
      [x + offset + 9.87654321 + jitter(), z + jitter()],
      [x + offset + 9.87654321 + jitter(), z + 7.123456789 + jitter()],
      [x + offset + jitter(), z + 7.123456789 + jitter()],
    ] as Array<[number, number]>,
  };
};
const record = (count: number): SerializedLandscapeRecord => ({
  key: 'k',
  savedAt: 1,
  elevation: {
    spacingM: 90,
    lat0Index: 0,
    lng0Index: 0,
    heights: Array.from({ length: 400 }, (_, i) => (i % 50 === 0 ? null : 3.299999952316284 + i / 7)),
    water: Array.from({ length: 400 }, () => null),
  },
  landCover: [{ kind: 'wood', shape: 'polygon', points: [scene(1), scene(5), scene(9), scene(1)] }],
  built: {
    footprints: Array.from({ length: count }, (_, i) => footprint(i, 30 + (i % 20) * 30)),
    places: [{ kind: 'city', name: 'Boston', x: 1234.56789, z: -98.7654321 }],
    landmarks: [{ kind: 'tall', heightM: 200.123, x: 345.6789, z: 12.3456 }],
  },
});
const bundle = (landscape: SerializedLandscapeRecord): LandscapeBundleV1 => ({
  schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  courseId: '142',
  bakedAt: new Date().toISOString(),
  sourceSha: '0123456789abcdef',
  waterway: null,
  coordinatesKey: coordinatesKey(route),
  water: [],
  scenery: [],
  elevation: [],
  landscape,
});

describe('landscape record slimming (#1181)', () => {
  it('rounds scene points, heights and the terrain lattice to 0.1 m', () => {
    const slim = slimLandscapeRecord(record(3));
    const [first] = slim.built!.footprints;
    for (const [x, z] of first!.points) {
      expect(Math.round(x * 10) / 10).toBe(x);
      expect(Math.round(z * 10) / 10).toBe(z);
    }
    expect(first!.heightM).toBe(12.3);
    expect(slim.built!.places[0]).toMatchObject({ x: 1234.6, z: -98.8, name: 'Boston' });
    expect(slim.built!.landmarks[0]).toMatchObject({ x: 345.7, z: 12.3, heightM: 200.1 });
    expect(slim.elevation!.heights[0]).toBeNull();
    expect(slim.elevation!.heights[1]).toBe(Math.round((3.299999952316284 + 1 / 7) * 10) / 10);
    expect(slim.landCover![0]!.points.every(([x]) => Math.round(x * 10) === x * 10)).toBe(true);
    expect(slim.key).toBe('k');
  });

  it('is much smaller gzipped', () => {
    const raw = record(2_000);
    expect(gzBytes(serializeBundleFile(slimLandscapeRecord(raw)))).toBeLessThan(gzBytes(serializeBundleFile(raw)) * 0.6);
  });
});

describe('the budget reaches the landscape footprints (#1181)', () => {
  it('drops the landscape footprints farthest from the route first', () => {
    const doc = bundle(slimLandscapeRecord(record(6_000)));
    const budget = Math.floor(gzBytes(serializeBundleFile(doc)) / 2);
    const fitted = withinBudget(doc, route, budget);
    expect(gzBytes(serializeBundleFile(fitted.doc))).toBeLessThanOrEqual(budget);
    expect(fitted.trimmed).toBeGreaterThan(0);
    const kept = fitted.doc.landscape!.built!.footprints;
    expect(kept.length).toBe(6_000 - fitted.trimmed);
    expect(fitted.doc.trimmed).toEqual({ buildings: fitted.trimmed, scenery: 0 });
    // The nearest footprints (30 m off the line) all stay.
    const nearKept = doc.landscape!.built!.footprints.filter((_, i) => i % 20 === 0).every((f) => kept.includes(f));
    expect(nearKept).toBe(true);
    expect(parseLandscapeBundle(JSON.parse(serializeBundleFile(fitted.doc)) as unknown, '142').ok).toBe(true);
  });

  // `seen-stretches` looks at 1,500 buildings from three places and two eyes
  // every 25 m: seconds, more under a loaded pre-commit run.
  it('holds a chunked course\'s head to the budget too', { timeout: 20_000 }, () => {
    const doc = bundle(slimLandscapeRecord(record(1_500)));
    const budget = Math.floor(gzBytes(serializeBundleFile(doc)) / 2);
    const packed = packBundle(doc, route, { chunkedOverM: 1_000, chunkM: 1_000, budget });
    expect(gzBytes(serializeBundleFile(packed.head))).toBeLessThanOrEqual(budget);
    expect(packed.trimmed).toBeGreaterThan(0);
    expect(packed.seen.length).toBeGreaterThan(0);
  });

  it('leaves a bundle inside the budget as it is', () => {
    const doc = bundle(slimLandscapeRecord(record(50)));
    expect(withinBudget(doc, route)).toEqual({ doc, trimmed: 0 });
  });
});

/**
 * Course 179 (Castle to Crane, the Clyde) baked at 1,985 kB against 400 kB:
 * the budget dropped all 10,642 buildings, the only kind it knew, and was
 * still five times over, the bulk being land use, parks and 28,683 tree
 * nodes (which it also took to stand on the route: a node has no geometry).
 * Glasgow rowed past no building.
 */
describe('the budget weighs every kind by distance (course 179)', () => {
  const north = (i: number, metres: number) => {
    const p = route[i % route.length]!;
    return { lat: p.lat + metres / 111_320, lon: p.lng };
  };
  const square = (i: number, metres: number) => {
    const c = north(i, metres);
    const d = 20 / 111_320;
    return [c, { lat: c.lat + d, lon: c.lon }, { lat: c.lat + d, lon: c.lon + d }, { lat: c.lat, lon: c.lon + d }, c];
  };
  const way = (tags: Record<string, string>, i: number, metres: number) => ({ type: 'way' as const, tags, geometry: square(i, metres) });
  const tree = (i: number, metres: number) => ({ type: 'node' as const, tags: { natural: 'tree' }, ...north(i, metres) });
  const doc = (scenery: LandscapeBundleV1['scenery']): LandscapeBundleV1 => ({ ...bundle(slimLandscapeRecord(record(0))), scenery });

  const nearBuildings = Array.from({ length: 300 }, (_, i) => way({ building: 'yes' }, i, 40));
  const farLand = Array.from({ length: 3_000 }, (_, i) => way({ landuse: 'residential', name: `estate ${i}` }, i, 1_500 + (i % 7) * 50));
  const farTrees = Array.from({ length: 3_000 }, (_, i) => tree(i, 1_200 + (i % 9) * 40));
  const farKeep = [
    way({ bridge: 'yes', highway: 'primary' }, 3, 1_900),
    way({ waterway: 'river' }, 4, 1_900),
    way({ highway: 'footway' }, 5, 1_900),
    way({ leisure: 'sports_centre', sport: 'rowing' }, 6, 1_900),
  ];

  it('drops far land use and trees before the buildings beside the route', () => {
    const full = doc([...nearBuildings, ...farLand, ...farTrees, ...farKeep]);
    const budget = Math.floor(gzBytes(serializeBundleFile(full)) / 3);
    const fitted = withinBudget(full, route, budget);
    expect(gzBytes(serializeBundleFile(fitted.doc))).toBeLessThanOrEqual(budget);
    const kept = new Set(fitted.doc.scenery);
    expect(nearBuildings.every((b) => kept.has(b))).toBe(true);
    expect(farLand.filter((e) => kept.has(e)).length).toBeLessThan(farLand.length);
    expect(fitted.trimmed).toBe(0);
    expect(fitted.doc.trimmed?.scenery).toBeGreaterThan(0);
  });

  it('measures a node by its own position, so a far tree goes before a near one', () => {
    const near = Array.from({ length: 500 }, (_, i) => tree(i, 20));
    const full = doc([...near, ...farTrees]);
    const fitted = withinBudget(full, route, Math.floor(gzBytes(serializeBundleFile(full)) / 2));
    const kept = new Set(fitted.doc.scenery);
    expect(near.every((t) => kept.has(t))).toBe(true);
  });

  it('drops far streets and car parks, but never one that leads onto a bridge', () => {
    const line = (tags: Record<string, string>, from: number, to: number) => ({ type: 'way' as const, tags, geometry: [north(3, from), north(3, to)] });
    const deck = line({ highway: 'primary', bridge: 'yes' }, 1_900, 1_950);
    const approach = line({ highway: 'primary' }, 1_950, 2_100);
    const streets = Array.from({ length: 200 }, (_, i) => way({ highway: 'residential', name: `street ${i}` }, i, 1_500));
    const lots = Array.from({ length: 50 }, (_, i) => way({ amenity: 'parking' }, i, 1_600));
    const full = doc([deck, approach, ...streets, ...lots]);
    const kept = new Set(withinBudget(full, route, 1).doc.scenery);
    expect(kept.has(deck) && kept.has(approach)).toBe(true);
    expect([...streets, ...lots].some((e) => kept.has(e))).toBe(false);
  });

  it('never drops a bridge, the water, a path or a rowing club, however far', () => {
    const full = doc([...farLand, ...farKeep]);
    const fitted = withinBudget(full, route, 1);
    for (const e of farKeep) expect(fitted.doc.scenery).toContain(e);
  });
});

describe('the bake and the contract measure alike (#1181)', () => {
  it('reads a file at the default zlib level, as the contract does', async () => {
    const { gzipSync } = await import('node:zlib');
    const text = serializeBundleFile(bundle(slimLandscapeRecord(record(500))));
    expect(gzBytes(text)).toBe(gzipSync(text).length);
  });
});
