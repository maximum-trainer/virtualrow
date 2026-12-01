/**
 * #973 D11-a — the tier-D / tier-d-osm model ids whose placements come
 * within 40 m of the rowed centreline on Boston (`fixture 61`) and
 * Stonehaven (`fixture 175`) are baked into `BUILDING_HERO_HQ_IDS`.
 *
 * This spec is the invariant for that set. On every run it walks the two
 * fixtures through `toEngineRoute(..., 'extra-high')`, enriched with the
 * fixture's recorded Overpass elements, and collects every `d-*` kit
 * instance whose scene-space position sits inside the 40 m near-cone of
 * the route centreline. The baked list must equal those ids, sorted.
 *
 * The capture is deterministic from the fixture JSON + the plan layer —
 * no GPU, no network — so the authoring aid, the ground truth and the
 * regression guard all live in one unit test. When the fixtures grow
 * building-rich OSM data the test flips red with the computed list in
 * the failure body for the author to bake and re-author with
 * `build_scenery.py --lod hq`.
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
import { BUILDING_HERO_HQ_IDS } from '../lib/scenery/heroHqIds';

/** #973 FR1 — the near cone within which HQ is drawn on high / extra-high. */
const NEAR_CONE_M = 40;

/** Upper bound on the hero list per D11-a. */
const HERO_LIMIT = 8;

const FIXTURES = [
  { id: 'rownative-61', name: 'Boston', file: 'osm/61.json' },
  { id: 'rownative-175', name: 'Stonehaven', file: 'osm/175.json' },
] as const;

const DIR = join(process.cwd(), 'src/__tests__/fixtures');

interface OsmFixture {
  route: Coordinate[];
  elements?: Parameters<typeof buildingsFromElements>[0];
}

const fixtureOf = (file: string): OsmFixture =>
  JSON.parse(readFileSync(join(DIR, file), 'utf8')) as OsmFixture;

const routeOf = (file: string): Coordinate[] => fixtureOf(file).route;

const enrichmentOf = (file: string): RouteEnrichmentData => {
  const raw = fixtureOf(file);
  return {
    buildings: buildingsFromElements(raw.elements ?? []),
    waterWidthMeters: 60,
    segmentProfiles: [],
    source: 'live',
  } as unknown as RouteEnrichmentData;
};

const lengthOf = (c: Coordinate[]): number =>
  c.slice(1).reduce((m, p, i) => {
    const a = c[i]!;
    const dy = (p.lat - a.lat) * 111_320;
    const dx = (p.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return m + Math.hypot(dx, dy);
  }, 0);

const routeFor = (fixture: (typeof FIXTURES)[number]): WaterRoute => {
  const coordinates = routeOf(fixture.file);
  return {
    id: fixture.id,
    name: fixture.name,
    description: '',
    distance: lengthOf(coordinates) / 1000,
    difficulty: 'easy',
    location: '',
    coordinates,
    elevationGain: 0,
    estimatedTime: 20,
    tags: [],
    createdAt: new Date(0),
  } as unknown as WaterRoute;
};

/** The route projected into scene XZ, using the same origin as `toEngineRoute`. */
const sceneCentrelineFor = (route: WaterRoute): Array<[number, number]> => {
  const origin = route.coordinates[0]!;
  return route.coordinates.map((p) => {
    const { x, y } = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
    return [x, -y] as [number, number];
  });
};

const distanceToCentreline = (
  xz: readonly [number, number],
  centreline: ReadonlyArray<readonly [number, number]>,
): number => {
  let best = Infinity;
  for (const p of centreline) {
    const d = Math.hypot(xz[0] - p[0], xz[1] - p[1]);
    if (d < best) best = d;
  }
  return best;
};

const isBuildingId = (id: string): boolean => id.startsWith('d-');

/** Nearest observed placement distance per building id across both fixtures. */
const captureNearest = (): Map<string, number> => {
  const nearest = new Map<string, number>();
  for (const fixture of FIXTURES) {
    const route = routeFor(fixture);
    const centreline = sceneCentrelineFor(route);
    const enrichment = enrichmentOf(fixture.file);
    const scene = toEngineRoute(route, enrichment, 'extra-high');
    for (const group of scene?.sceneryGlbs ?? []) {
      if (!isBuildingId(group.id)) continue;
      for (const instance of group.instances) {
        const xz: [number, number] = [instance.position[0], instance.position[2]];
        const d = distanceToCentreline(xz, centreline);
        if (d >= NEAR_CONE_M) continue;
        const prev = nearest.get(group.id);
        if (prev === undefined || d < prev) nearest.set(group.id, d);
      }
    }
  }
  return nearest;
};

const rankedIds = (nearest: Map<string, number>): string[] =>
  [...nearest.entries()]
    .sort(([a, da], [b, db]) => da - db || a.localeCompare(b))
    .slice(0, HERO_LIMIT)
    .map(([id]) => id);

describe('#973 D11-a BUILDING_HERO_HQ_IDS', () => {
  const nearest = captureNearest();
  const expected = rankedIds(nearest).slice().sort();

  it('matches the ids the plan layer places within 40 m on Boston + Stonehaven', () => {
    expect(
      [...BUILDING_HERO_HQ_IDS].sort(),
      `BUILDING_HERO_HQ_IDS does not match the capture.\n  expected (sorted): ${JSON.stringify(expected)}\n  nearest observed (m): ${JSON.stringify(
        Object.fromEntries(expected.map((id) => [id, nearest.get(id)])),
      )}`,
    ).toEqual(expected);
  });

  it('every baked id sits inside the 40 m near cone on at least one fixture', () => {
    for (const id of BUILDING_HERO_HQ_IDS) {
      const d = nearest.get(id);
      expect(d, `${id} nearest placement across fixtures 61/175`).toBeDefined();
      expect(d!, `${id} must sit inside the ${NEAR_CONE_M} m near cone`).toBeLessThan(NEAR_CONE_M);
    }
  });
});
