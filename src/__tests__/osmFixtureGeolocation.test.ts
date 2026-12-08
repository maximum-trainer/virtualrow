/**
 * Real-world OSM fixture geolocation coverage.
 *
 * `buildingHeroHqIds.test.ts` locks the Boston + Stonehaven hero-cone
 * invariant; this file widens the net to every OSM fixture that ships
 * in `src/__tests__/fixtures/osm/` (1, 61, 153, 175, 179, 237, 257,
 * 277). For each one we project the recorded Overpass elements through
 * `toEngineRoute('extra-high')` and assert that every placed scenery
 * instance lands in a finite spot, within a sensible radius of the
 * route bounding box, and — for the fixtures that actually carry
 * OSM building tags — that the kit draws buildings.
 *
 * The point is to catch a geolocation regression on a real course
 * (projection sign flip, origin drift, a unit mix-up that lands
 * buildings in the next country) without having to re-record a
 * visual baseline. It is deterministic from the JSON fixtures.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Coordinate, WaterRoute } from '../lib/types/index';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import { latLngToMeters } from '../lib/utils/geoUtils';
import {
  buildingsFromElements,
  type RouteEnrichmentData,
} from '../lib/adapters/routeEnrichmentService';

interface Fixture {
  readonly id: string;
  readonly file: string;
  readonly expectBuildings: boolean;
}

const FIXTURES: readonly Fixture[] = [
  { id: '1', file: 'osm/1.json', expectBuildings: false },
  { id: '61', file: 'osm/61.json', expectBuildings: true },
  { id: '153', file: 'osm/153.json', expectBuildings: false },
  { id: '175', file: 'osm/175.json', expectBuildings: true },
  { id: '179', file: 'osm/179.json', expectBuildings: true },
  { id: '237', file: 'osm/237.json', expectBuildings: false },
  { id: '257', file: 'osm/257.json', expectBuildings: false },
  { id: '277', file: 'osm/277.json', expectBuildings: false },
] as const;

const DIR = join(process.cwd(), 'src/__tests__/fixtures');

interface OsmFixture {
  readonly route: Coordinate[];
  readonly elements?: Parameters<typeof buildingsFromElements>[0];
}

const readFixture = (file: string): OsmFixture =>
  JSON.parse(readFileSync(join(DIR, file), 'utf8')) as OsmFixture;

const routeLengthMeters = (c: Coordinate[]): number =>
  c.slice(1).reduce((m, p, i) => {
    const a = c[i]!;
    const dy = (p.lat - a.lat) * 111_320;
    const dx = (p.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return m + Math.hypot(dx, dy);
  }, 0);

const toWaterRoute = (fixture: Fixture, coords: Coordinate[]): WaterRoute =>
  ({
    id: `rownative-${fixture.id}`,
    name: fixture.id,
    description: '',
    distance: routeLengthMeters(coords) / 1000,
    difficulty: 'easy',
    location: '',
    coordinates: coords,
    elevationGain: 0,
    estimatedTime: 20,
    tags: [],
    createdAt: new Date(0),
  }) as unknown as WaterRoute;

const enrichmentFor = (raw: OsmFixture): RouteEnrichmentData =>
  ({
    buildings: buildingsFromElements(raw.elements ?? []),
    waterWidthMeters: 60,
    segmentProfiles: [],
    source: 'live',
  }) as unknown as RouteEnrichmentData;

/** Scene-XZ centreline against the fixture's own origin — matches `toEngineRoute`. */
const centrelineXZ = (coords: readonly Coordinate[]): Array<[number, number]> => {
  const origin = coords[0]!;
  return coords.map((p) => {
    const m = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
    return [m.x, -m.y] as [number, number];
  });
};

const boundsOf = (
  centreline: ReadonlyArray<readonly [number, number]>,
): { minX: number; maxX: number; minZ: number; maxZ: number } => {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of centreline) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
};

/**
 * Upper bound on how far a scenery instance can sit from the route's
 * bounding box before we call it geolocation-broken. The engine lays out
 * scenery up to ~1 km from the water on extra-high, and some kit models
 * (hills, mountains) are placed further out; give it 5 km of slack so the
 * test catches the pathological failures (km → wrong hemisphere, sign
 * flip, metres-vs-degrees mix-up) without flagging legitimate distant
 * props.
 */
const MAX_OFFSET_FROM_BOUNDS_M = 5_000;

const isBuildingId = (id: string): boolean =>
  id.startsWith('d-osm-') || /^d-\d+/.test(id);

describe('OSM fixture geolocation (real-world courses)', () => {
  for (const fixture of FIXTURES) {
    describe(`fixture ${fixture.id}`, () => {
      const raw = readFixture(fixture.file);
      const route = toWaterRoute(fixture, raw.route);
      const enrichment = enrichmentFor(raw);
      const scene = toEngineRoute(route, enrichment, 'extra-high');

      it('produces a scene without NaN or Infinite instance positions', () => {
        expect(scene).not.toBeNull();
        for (const group of scene?.sceneryGlbs ?? []) {
          for (const instance of group.instances) {
            for (const component of instance.position) {
              expect(
                Number.isFinite(component),
                `${group.id} position ${JSON.stringify(instance.position)}`,
              ).toBe(true);
            }
          }
        }
      });

      it('places every scenery instance within a sensible radius of the route bounds', () => {
        const centreline = centrelineXZ(raw.route);
        const bounds = boundsOf(centreline);
        for (const group of scene?.sceneryGlbs ?? []) {
          for (const instance of group.instances) {
            const x = instance.position[0]!;
            const z = instance.position[2]!;
            const dx = Math.max(0, Math.max(bounds.minX - x, x - bounds.maxX));
            const dz = Math.max(0, Math.max(bounds.minZ - z, z - bounds.maxZ));
            const offset = Math.hypot(dx, dz);
            expect(
              offset,
              `${group.id} at (${x.toFixed(0)}, ${z.toFixed(0)}) is ${offset.toFixed(0)} m off the route bounds`,
            ).toBeLessThan(MAX_OFFSET_FROM_BOUNDS_M);
          }
        }
      });

      if (fixture.expectBuildings) {
        it('emits at least one OSM building kit instance', () => {
          const buildingInstances = (scene?.sceneryGlbs ?? [])
            .filter((g) => isBuildingId(g.id))
            .reduce((n, g) => n + g.instances.length, 0);
          expect(
            buildingInstances,
            `fixture ${fixture.id} has building elements but no building instances landed`,
          ).toBeGreaterThan(0);
        });
      }
    });
  }
});
