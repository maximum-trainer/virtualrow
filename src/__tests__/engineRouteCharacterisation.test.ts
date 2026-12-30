/**
 * Pins `toEngineRoute` (the `engineRouteSteps` layout run to the end) on real
 * and synthetic courses: three recorded rownative courses at three tiers with
 * every layout flag off and on, the bundled demo with its enrichment, lake and
 * coastal tags with no map data, and a synthetic map landscape (terrain, land
 * cover and built form). Each layout is reduced to a digest of its whole
 * output, typed arrays included and its per-progress functions sampled,
 * plus a few counts so a change reads at a
 * glance. Recorded before the generator was split into stage functions, so
 * the split can be shown to change no output.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { Coordinate, WaterRoute } from '../lib/types/index';
import type { Landscape } from '../lib/adapters/landscapeService';
import type { PerformanceMode } from '../lib/scenery/sceneryPlacement';
import { toEngineRoute, type EngineRouteOptions } from '../lib/ui/sceneryRoute';
import { RouteService } from '../lib/adapters/routeService';
import { buildingsFromElements, createFallbackRouteEnrichment, type RouteEnrichmentData } from '../lib/adapters/routeEnrichmentService';
import { DEMO_ROUTE_ID } from '../data/demoRouteCoordinates';

const DIR = join(process.cwd(), 'src/__tests__/fixtures');
const routeOf = (file: string): Coordinate[] => JSON.parse(readFileSync(join(DIR, file), 'utf8')).route;
const lengthOf = (c: Coordinate[]) =>
  c.slice(1).reduce((m, p, i) => {
    const a = c[i]!;
    const dy = (p.lat - a.lat) * 111_320;
    const dx = (p.lng - a.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
    return m + Math.hypot(dx, dy);
  }, 0);

const routeFor = (id: string, coordinates: Coordinate[], tags: string[] = []): WaterRoute =>
  ({
    id,
    name: id,
    description: '',
    distance: lengthOf(coordinates) / 1000,
    difficulty: 'easy',
    location: '',
    coordinates,
    elevationGain: 0,
    estimatedTime: 20,
    tags,
    createdAt: new Date(0),
  }) as unknown as WaterRoute;

const ALL_FLAGS: EngineRouteOptions = {
  reliefWooded: true,
  osmTerraces: true,
  woodDrawnGround: true,
  bankGrass: true,
  townFurniture: true,
  townscapeRing: true,
  skylineHeights: true,
  landmarkKit: true,
  regionalBuildings: true,
  buildingVariety: true,
  terracesNear: true,
  regionalRoofs: true,
  regionalReeds: true,
  gardenBoundaries: true,
  bankFooting: true,
  marginVariants: true,
  woodlandStands: true,
  treelineVariants: true,
  townscapeVariants: true,
  shoreFillEdge: true,
  shoreTreeline: true,
  regionalTrees: true,
  bankBerm: true,
};

/** A map landscape around a short course along z = 0: a ridge, a wood and a block of houses. */
function syntheticLandscape(): Landscape {
  const cols = 61;
  const heights = new Float32Array(cols * cols);
  for (let r = 0; r < cols; r += 1) {
    for (let c = 0; c < cols; c += 1) heights[r * cols + c] = 90 * Math.exp(-((((1500 - r * 50) + 600) / 200) ** 2));
  }
  return {
    origin: { lat: 0, lng: 0 },
    key: 'characterisation',
    elevation: {
      source: 'network',
      ms: 0,
      count: cols * cols,
      data: { originX: -1500, originZ: 1500, stepX: 50, stepZ: -50, spacingM: 50, cols, rows: cols, heights, complete: true },
    },
    landCover: {
      source: 'network',
      ms: 0,
      count: 1,
      data: [{ kind: 'wood', shape: 'polygon', points: [[-50, -300], [250, -300], [250, -600], [-50, -600], [-50, -300]] }],
    },
    built: { source: 'unavailable', ms: 0, count: 0, data: null },
  } as unknown as Landscape;
}

/**
 * A canonical JSON of the layout: typed arrays as plain arrays, functions
 * left out, and every non-integer rounded to 6 significant digits. Node
 * versions differ in the last bits of Math.sin and friends, so a raw float
 * digest changes with the runtime rather than with the code.
 */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === 'number' && !Number.isInteger(v) && Number.isFinite(v)) return Number(v.toPrecision(6));
    if (ArrayBuffer.isView(v)) return Array.from(v as unknown as ArrayLike<number>);
    if (typeof v === 'function') return '<fn>';
    if (v instanceof Map) return Array.from(v.entries());
    if (v instanceof Set) return Array.from(v.values());
    if (v === undefined) return '<undefined>';
    return v;
  });
}

function describeLayout(route: ReturnType<typeof toEngineRoute>): string {
  if (!route) return 'null';
  // The route's per-progress functions are sampled, so what they answer is pinned too.
  const samples: Record<string, unknown[]> = {};
  for (const [key, value] of Object.entries(route)) {
    if (typeof value !== 'function') continue;
    const fn = value as (progress: number, side: 'left' | 'right') => unknown;
    samples[key] = [0, 0.13, 0.5, 0.87, 1].flatMap((p) => [fn(p, 'left'), fn(p, 'right')]);
  }
  const digest = createHash('sha256').update(canonical(route)).update(canonical(samples)).digest('hex').slice(0, 16);
  const pools = route.pools.length;
  const glbs = route.sceneryGlbs?.length ?? 0;
  const instances = (route.sceneryGlbs ?? []).reduce((n, g) => n + (g.instances?.length ?? 0), 0);
  return `${digest} pools=${pools} glbGroups=${glbs} instances=${instances}`;
}

const COURSES = [
  { id: 'rownative-180', file: 'landscape/180.json' },
  { id: 'rownative-277', file: 'osm/277.json' },
  { id: 'rownative-175', file: 'osm/175.json' },
];
const TIERS: PerformanceMode[] = ['basic', 'medium', 'extra-high'];

describe('engine route layout — characterisation', () => {
  it('gives the recorded layout on every scenario', () => {
    const lines: string[] = [];
    for (const course of COURSES) {
      const route = routeFor(course.id, routeOf(course.file));
      for (const tier of TIERS) {
        lines.push(`${course.id} ${tier} off: ${describeLayout(toEngineRoute(route, null, tier))}`);
        lines.push(`${course.id} ${tier} all: ${describeLayout(toEngineRoute(route, null, tier, null, ALL_FLAGS))}`);
      }
    }

    const demo = new RouteService().getRouteById(DEMO_ROUTE_ID)!;
    const demoEnrichment = createFallbackRouteEnrichment(demo);
    for (const tier of TIERS) {
      lines.push(`demo ${tier} off: ${describeLayout(toEngineRoute(demo, demoEnrichment, tier))}`);
      lines.push(`demo ${tier} all: ${describeLayout(toEngineRoute(demo, demoEnrichment, tier, null, ALL_FLAGS))}`);
    }

    // A recorded Overpass answer's buildings, on the canal they stand along.
    const canal = JSON.parse(readFileSync(join(DIR, 'osm/277.json'), 'utf8'));
    const osmEnrichment = {
      source: 'overpass',
      enrichedAt: 0,
      elevations: [],
      segmentProfiles: [],
      waterBodyType: 'canal',
      waterWidthMeters: 18,
      buildings: buildingsFromElements(canal.elements),
    } as unknown as RouteEnrichmentData;
    const canalRoute = routeFor('rownative-277', canal.route);
    for (const tier of TIERS) {
      lines.push(`osm-buildings ${tier} off: ${describeLayout(toEngineRoute(canalRoute, osmEnrichment, tier))}`);
      lines.push(`osm-buildings ${tier} all: ${describeLayout(toEngineRoute(canalRoute, osmEnrichment, tier, null, ALL_FLAGS))}`);
    }

    const short = [
      { lat: 0, lng: 0 },
      { lat: 0, lng: 0.01 },
    ];
    for (const tag of ['lake', 'coastal', 'canal']) {
      const tagged = routeFor(`tagged-${tag}`, short, [tag]);
      lines.push(`tag ${tag} medium off: ${describeLayout(toEngineRoute(tagged, null, 'medium'))}`);
      lines.push(`tag ${tag} medium all: ${describeLayout(toEngineRoute(tagged, null, 'medium', null, ALL_FLAGS))}`);
    }

    const landscape = syntheticLandscape();
    const mapped = routeFor('synthetic-landscape', short);
    for (const tier of TIERS) {
      lines.push(`landscape ${tier} off: ${describeLayout(toEngineRoute(mapped, null, tier, landscape))}`);
      lines.push(`landscape ${tier} all: ${describeLayout(toEngineRoute(mapped, null, tier, landscape, ALL_FLAGS))}`);
    }

    lines.push(`no route: ${describeLayout(toEngineRoute(null))}`);
    lines.push(`one point: ${describeLayout(toEngineRoute(routeFor('one-point', [{ lat: 1, lng: 1 }])))}`);
    expect(lines.join('\n')).toMatchSnapshot();
  }, 300_000);
});
