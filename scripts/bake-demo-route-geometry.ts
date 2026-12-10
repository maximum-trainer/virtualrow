// #1203 — bake the bundled demo route's line the way a signed-in import gets it.
//
//   npx vite-node scripts/bake-demo-route-geometry.ts [--allow-gate-chain]
//
// Runs the app's own rownative import of course 142 (RownativeService →
// resolveCourseGeometry → the OSM waterway walk in the background, exactly as
// the signed-in "Import" button does), fed the vendored course file
// vendored/rownative-142.json instead of the mirror so the result is pinned to
// a known source. Writes src/data/demoRouteCoordinates.ts with the resolved
// line and its provenance; routeService derives distance, tags, difficulty and
// the 50 m resampling from it with the same rownativeGeometryFields an import
// uses.
//
// The waterway walk asks Overpass, which is proxy-denied from the cloud session
// and the laptop RC VM, so this runs in .github/workflows/osm-fixtures.yml. It
// fails unless the walk succeeded; --allow-gate-chain writes the gate chain
// (for an offline regeneration after bumping the vendored file).

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { RownativeService, type GeometryUpdate } from '../src/lib/adapters/rownativeService';
import { RouteService, type RownativeRouteImportData } from '../src/lib/adapters/routeService';
import { OsmWaterwayPathProvider } from '../src/lib/adapters/osmWaterwayPathProvider';
import { WaterwayPathCache } from '../src/lib/adapters/waterwayPathCache';
import { TrackAttachmentStore } from '../src/lib/adapters/trackAttachmentStore';
import type { Coordinate } from '../src/lib/types/index';

const ROOT = process.cwd();
const SOURCE = join(ROOT, 'vendored/rownative-142.json');
const OUT = join(ROOT, 'src/data/demoRouteCoordinates.ts');
const allowGateChain = process.argv.includes('--allow-gate-chain');

const raw = readFileSync(SOURCE, 'utf8');
const course = JSON.parse(raw) as { id: string; name: string; distance_m: number; polygons: unknown[] };
const sha = createHash('sha256').update(raw).digest('hex').slice(0, 16);

// The vendored file stands in for the mirror; every other request (Overpass)
// goes to the network as it would in the app, with the User-Agent a browser
// would send (Overpass refuses a bare Node client).
const fetchImpl: typeof fetch = async (input, init) => {
  const url = String(input);
  if (/raw\.githubusercontent\.com\/rownative\/courses\/.*\/142\.json$/.test(url)) {
    return new Response(raw, { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)');
  const started = Date.now();
  try {
    const response = await globalThis.fetch(input, { ...init, headers });
    console.log(`  ${init?.method ?? 'GET'} ${url} → HTTP ${response.status} in ${Date.now() - started} ms`);
    return response;
  } catch (error) {
    console.log(`  ${init?.method ?? 'GET'} ${url} → ${String(error)} after ${Date.now() - started} ms`);
    throw error;
  }
};

const routes = new RouteService();
let imported: RownativeRouteImportData | null = null;
let traced: GeometryUpdate | null = null;
const service = new RownativeService(
  fetchImpl,
  (data) => {
    imported = data;
    return routes.importRouteFromRownative(data);
  },
  new TrackAttachmentStore(),
  // A longer budget than the app's 40 s: a busy Overpass on a CI runner
  // should not decide which line ships.
  new OsmWaterwayPathProvider(fetchImpl, { budgetMs: 180_000 }),
  {
    replaceGeometry: (id, update) => {
      traced = update;
      return routes.replaceRownativeGeometry(id, update);
    },
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
  },
);

console.log(`[geometry] importing rownative course ${course.id} (${course.name})…`);
const route = await service.importCourseById(course.id);
await service.geometrySettled(route.id);

const first = imported as RownativeRouteImportData | null;
if (!first) throw new Error('the import never reached importRoute');
const update = traced as GeometryUpdate | null;
const line = {
  coordinates: update?.coordinates ?? first.coordinates,
  geometrySource: update?.geometrySource ?? first.geometrySource,
  geometryWarnings: update ? (update.geometryWarnings ?? []) : (first.geometryWarnings ?? []),
  landCrossings: update?.landCrossings ?? [],
  stakeTurns: first.stakeTurns ?? [],
  status: first.status ?? null,
};
// The line as the app stores it after the import: resampled to 50 m.
const stored = routes.getRouteById(route.id)!.coordinates;
console.log(`  ${line.geometrySource}, ${line.coordinates.length} points, ${line.landCrossings.length} land crossings`);
if (line.geometrySource !== 'osm-derived' && !allowGateChain) {
  throw new Error(`the waterway walk did not succeed (${line.geometrySource}); rerun, or pass --allow-gate-chain`);
}

const fmt = (c: Coordinate) => `{ lat: ${Number(c.lat.toFixed(7))}, lng: ${Number(c.lng.toFixed(7))} }`;
const list = (cs: readonly Coordinate[], indent: string) =>
  cs.length === 0 ? '[]' : `[\n${cs.map((c) => `${indent}  ${fmt(c)},`).join('\n')}\n${indent}]`;

const body = `// AUTO-GENERATED by scripts/bake-demo-route-geometry.ts — do not edit by hand.
// Source: rownative course ${course.id} (${course.name}), vendored/rownative-142.json
// Source SHA (sha256, first 16 hex): ${sha}
// Line: ${line.geometrySource}, ${line.coordinates.length} points, as the signed-in import resolves it.
//
// Guests never reach the network for this route: the line and its provenance
// are bundled with the app (#1203). routeService derives distance, tags,
// difficulty and the 50 m resampling from it exactly as an import does.

import type { Coordinate, GeometrySource, LandCrossing } from '../lib/types/index';

/** App route id of the bundled demo. Kept as '1' so persisted guest sessions still resolve. */
export const DEMO_ROUTE_ID = '1';

/** rownative course id this geometry was built from (#1203). */
export const DEMO_ROUTE_RN_ID = '${course.id}';

/** Human-readable name copied verbatim from the rownative mirror. */
export const DEMO_ROUTE_NAME = ${JSON.stringify(course.name)};

/** Rownative's own \`distance_m\` on course ${course.id}. */
export const DEMO_ROUTE_RN_DISTANCE_M = ${course.distance_m};

/** sha256 (first 16 hex) of the rownative source JSON this was built from. */
export const DEMO_ROUTE_SOURCE_SHA = '${sha}';

/** The line the import resolved, before routeService resamples it. */
export const DEMO_ROUTE_GEOMETRY: {
  readonly coordinates: Coordinate[];
  readonly geometrySource: GeometrySource;
  readonly geometryWarnings: string[];
  readonly landCrossings: LandCrossing[];
  readonly stakeTurns: Coordinate[];
  readonly status: string | null;
} = {
  geometrySource: '${line.geometrySource}',
  status: ${JSON.stringify(line.status)},
  geometryWarnings: ${JSON.stringify(line.geometryWarnings)},
  landCrossings: ${JSON.stringify(line.landCrossings)},
  stakeTurns: ${list(line.stakeTurns, '  ')},
  coordinates: ${list(line.coordinates, '  ')},
};

/**
 * The route's coordinates as the app holds them: DEMO_ROUTE_GEOMETRY resampled
 * to 50 m by routeService, written out for tests and tools (7 decimal places).
 */
export const demoRouteCoordinates: Coordinate[] = ${list(stored, '')};
`;

writeFileSync(OUT, body);
console.log(`[geometry] wrote ${OUT}`);
