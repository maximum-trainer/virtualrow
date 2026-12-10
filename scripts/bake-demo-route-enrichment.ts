// #1203 — bake the bundled demo route's OSM + elevation inputs.
//
//   npx vite-node scripts/bake-demo-route-enrichment.ts [--dry-run]
//
// Sends exactly what RouteEnrichmentService sends for a signed-in route, for
// exactly the coordinates the demo route enriches (routeService's route '1',
// so run scripts/bake-demo-route-geometry.ts first): the water query and the
// scenery query from routeEnrichmentService.ts (Overpass, with the same
// mirror fallback), and Open-Meteo elevation in the same 100-point batches.
// Writes the raw answers to public/assets/rownative/charles-demo-*.json; the
// app runs its normal pipeline over them at runtime, so the guest demo is
// dressed by the same rules as a logged-in import of rownative course 142.
//
// Then runs the app's own LandscapeService (#762: terrain lattice, land cover,
// built form) for the same line and writes the record it would have cached to
// charles-demo-landscape.json, which the guest demo loads offline.
//
// Overpass and Open-Meteo are proxy-denied from the cloud session and the
// laptop RC VM, so this runs in .github/workflows/osm-fixtures.yml.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DEMO_ROUTE_ID, DEMO_ROUTE_RN_ID, DEMO_ROUTE_SOURCE_SHA } from '../src/data/demoRouteCoordinates';
import { RouteService } from '../src/lib/adapters/routeService';
import { LandscapeService } from '../src/lib/adapters/landscapeService';
import { LandscapeCache, memoryLandscapeStore } from '../src/lib/adapters/landscapeCache';
import { demoCoordinatesKey, serializeLandscapeRecord } from '../src/lib/adapters/demoRouteBundle';
import {
  ELEVATION_API_URL,
  OVERPASS_API_URL,
  OVERPASS_MIRROR_URL,
  buildOverpassSceneryQuery,
  buildOverpassWaterQuery,
  splitCoordinatesIntoElevationBatches,
  type OverpassElement,
} from '../src/lib/adapters/routeEnrichmentService';

const OUT = join(process.cwd(), 'public/assets/rownative');
const demoRouteCoordinates = new RouteService().getRouteById(DEMO_ROUTE_ID)!.coordinates;
const dryRun = process.argv.includes('--dry-run');
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const postOverpass = async (query: string): Promise<OverpassElement[]> => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    for (const url of [OVERPASS_API_URL, OVERPASS_MIRROR_URL]) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)',
          },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (response.ok) return ((await response.json()) as { elements?: OverpassElement[] }).elements ?? [];
        console.warn(`  ${url} HTTP ${response.status} (attempt ${attempt})`);
      } catch (error) {
        console.warn(`  ${url} failed: ${String(error)} (attempt ${attempt})`);
      }
    }
    await pause(attempt * 15_000);
  }
  throw new Error('Overpass failed on both endpoints three times');
};

const fetchElevations = async (): Promise<Array<number | null>> => {
  const out: Array<number | null> = [];
  for (const batch of splitCoordinatesIntoElevationBatches(demoRouteCoordinates)) {
    const latitude = batch.map((c) => c.lat).join(',');
    const longitude = batch.map((c) => c.lng).join(',');
    let values: Array<number | null> | null = null;
    for (let attempt = 1; attempt <= 3 && !values; attempt += 1) {
      const response = await fetch(`${ELEVATION_API_URL}?latitude=${latitude}&longitude=${longitude}`);
      if (response.ok) values = ((await response.json()) as { elevation?: Array<number | null> }).elevation ?? [];
      else {
        console.warn(`  Open-Meteo HTTP ${response.status} (attempt ${attempt})`);
        await pause(attempt * 5_000);
      }
    }
    if (!values || values.length !== batch.length) throw new Error('Open-Meteo elevation batch failed');
    out.push(...values);
    await pause(1_000);
  }
  return out;
};

const waterQuery = buildOverpassWaterQuery(demoRouteCoordinates);
const sceneryQuery = buildOverpassSceneryQuery(demoRouteCoordinates);

if (dryRun) {
  console.log(`course ${DEMO_ROUTE_RN_ID}, ${demoRouteCoordinates.length} coordinates`);
  console.log('--- water query ---', waterQuery);
  console.log('--- scenery query ---', sceneryQuery);
  process.exit(0);
}

const meta = {
  courseId: DEMO_ROUTE_RN_ID,
  sourceSha: DEMO_ROUTE_SOURCE_SHA,
  coordinateCount: demoRouteCoordinates.length,
  coordinatesKey: demoCoordinatesKey(demoRouteCoordinates),
  bakedAt: new Date().toISOString(),
};

console.log('[1/4] Overpass water…');
const water = await postOverpass(waterQuery);
console.log(`  ${water.length} elements`);
await pause(5_000);
console.log('[2/4] Overpass scenery…');
const scenery = await postOverpass(sceneryQuery);
console.log(`  ${scenery.length} elements`);
console.log('[3/4] Open-Meteo elevation…');
const elevation = await fetchElevations();
console.log(`  ${elevation.length} samples`);

mkdirSync(OUT, { recursive: true });
writeFileSync(join(OUT, 'charles-demo-osm-water.json'), `${JSON.stringify({ ...meta, elements: water })}\n`);
writeFileSync(join(OUT, 'charles-demo-osm-scenery.json'), `${JSON.stringify({ ...meta, elements: scenery })}\n`);
writeFileSync(join(OUT, 'charles-demo-elevation.json'), `${JSON.stringify({ ...meta, elevation })}\n`);
console.log('[4/4] Landscape (terrain, land cover, built form)…');
const store = memoryLandscapeStore();
const landscape = await new LandscapeService({
  cache: new LandscapeCache(store),
  publish: false,
  // Far beyond the app's per-layer budget: the bake must finish every layer.
  layerBudgetMs: 15 * 60_000,
}).load(demoRouteCoordinates);
for (const [name, layer] of Object.entries({
  elevation: landscape.elevation,
  landCover: landscape.landCover,
  built: landscape.built,
})) {
  console.log(`  ${name}: ${layer.source}, ${layer.count} in ${Math.round(layer.ms)} ms`);
  if (layer.source !== 'network') throw new Error(`landscape layer ${name} did not load (${layer.source})`);
}
if (landscape.elevation.data && !landscape.elevation.data.complete) throw new Error('landscape elevation grid incomplete');
const [record] = await store.all();
if (!record) throw new Error('LandscapeService cached no record');
writeFileSync(
  join(OUT, 'charles-demo-landscape.json'),
  `${JSON.stringify({ ...serializeLandscapeRecord(record), bake: meta })}\n`,
);
console.log('done.');
