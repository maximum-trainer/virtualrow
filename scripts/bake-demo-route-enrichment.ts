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
import { LandscapeService, OVERPASS_BAKE_TIMEOUT_S } from '../src/lib/adapters/landscapeService';
import { readOverpassElements } from '../src/lib/adapters/overpassReply';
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
        // #1233 — a 200 carrying a "runtime error" remark throws here and
        // the catch below tries the next server.
        if (response.ok) return await readOverpassElements(response);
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
// The app's LandscapeService, with a fetch that logs each answer: an Overpass
// 200 can still carry an error `remark` and no elements.
const loggingFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', 'virtualrow-fixture-recorder (github.com/maximum-trainer/virtualrow)');
  const response = await fetch(input, { ...init, headers });
  const url = String(input);
  if (!url.includes('open-meteo')) {
    const text = await response.clone().text();
    const remark = /"remark"\s*:\s*"([^"]*)"/.exec(text)?.[1];
    console.log(`  ${url} → HTTP ${response.status}, ${text.length} bytes${remark ? `, remark: ${remark}` : ''}`);
  }
  return response;
};
const store = memoryLandscapeStore();
const cache = new LandscapeCache(store);
let landscape: Awaited<ReturnType<LandscapeService['load']>> | null = null;
for (let attempt = 1; attempt <= 4; attempt += 1) {
  landscape = await new LandscapeService({
    fetchImpl: loggingFetch,
    cache,
    publish: false,
    // Far beyond the app's per-layer budget: the bake must finish every layer.
    layerBudgetMs: 15 * 60_000,
    // #1233 D1 — the bake can wait for Overpass far longer than a browser.
    overpassTimeoutS: OVERPASS_BAKE_TIMEOUT_S,
  }).load(demoRouteCoordinates);
  const layers = { elevation: landscape.elevation, landCover: landscape.landCover, built: landscape.built };
  for (const [name, layer] of Object.entries(layers)) {
    console.log(`  ${name}: ${layer.source}, ${layer.count} in ${Math.round(layer.ms)} ms`);
  }
  // A 2 km reach of central Boston/Cambridge always has woods, parks and
  // buildings: an empty layer is an Overpass refusal, not the map.
  // #1233 — the built form counts only once the record keeps it: a skyline
  // with one of its two queries timed out is drawn live but never stored.
  const [kept] = await store.all();
  if (landscape.landCover.count > 0 && kept?.built !== undefined && landscape.built.count > 0) break;
  // #1233 — a built form whose queries timed out on the Overpass server
  // is `unavailable` and absent from the record (never an empty success),
  // so the app asks for it live. After two tries the bake ships without it
  // and says so.
  if (landscape.landCover.count > 0 && attempt >= 2) {
    console.warn(`  ::warning::built form ${landscape.built.source} after ${attempt} tries; the record leaves it out and the app asks live`);
    break;
  }
  if (attempt === 4) throw new Error('landscape land cover came back empty four times');
  const [partial] = await store.all();
  if (partial) {
    if (!(landscape.landCover.count > 0)) delete partial.landCover;
    if (!(landscape.built.count > 0)) delete partial.built;
    await store.put(partial);
  }
  console.log(`  retrying the empty layers in ${attempt * 60} s…`);
  await pause(attempt * 60_000);
}
if (!landscape) throw new Error('no landscape');
if (landscape.elevation.data && !landscape.elevation.data.complete) throw new Error('landscape elevation grid incomplete');
const [record] = await store.all();
if (!record) throw new Error('LandscapeService cached no record');
writeFileSync(
  join(OUT, 'charles-demo-landscape.json'),
  `${JSON.stringify({ ...serializeLandscapeRecord(record), bake: meta })}\n`,
);
console.log('done.');
