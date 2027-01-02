// #1181 — bake one landscape bundle per rownative catalogue course.
//
//   npx vite-node scripts/bake-landscape-bundles.ts -- [options]
//
//     --courses 142,1,102     bake these course ids (default: every course in
//                             public/assets/rownative/rownative-index.json)
//     --shard 3/8             bake the 3rd of 8 equal slices of that list
//     --out DIR               where to write <id>.json (default
//                             dist/landscape-bundles/v1)
//     --existing DIR          bundles already published (and their index.json).
//                             The daily refresh (maintainer 12-13) then bakes, in
//                             order: new courses, courses with no published
//                             bundle, edited courses. A course refreshed in the
//                             past --fresh-days is left out, and an unchanged
//                             course keeps its bundle.
//     --fresh-days 90         how recent a refresh leaves a course out
//     --force                 re-bake every course regardless, in catalogue order
//     --report FILE           write the per-course report as JSON
//     --budget-kb 2000        pack into this much instead of the course's budget,
//                             to see in the graphics lab what the budget costs
//     --osm-source SOURCE     geofabrik (default): answer the Overpass queries
//                             from Geofabrik extracts cut with osmium, and ask
//                             a live Overpass server only for what that cannot
//                             answer. overpass: live servers only, as before.
//     --osm-cache DIR         where the Geofabrik downloads and extracts go
//                             (default .osm-cache)
//     --terrain DIR           where the courses' 30 m terrain files
//                             (<id>.terrain.json) are read from for the
//                             buildings' sight sweep (default: --existing,
//                             then --out); without one for the line, the
//                             bundle's own elevation grid stands in
//     --course-files DIR      #1713 FR4: bake the course files in DIR instead of
//                             mirror ids, each `built-<courseKey>.json` as
//                             scripts/user-bundles.mjs writes them; the file
//                             name is the bundle's courseId. Every file is
//                             baked (no refresh plan), and nothing is fetched
//                             from the mirror.
//
// For each course this runs the app's own code, exactly as a signed-in import
// then a row of that course would: RownativeService imports the course file
// from the rownative mirror and walks the mapped waterway for a gates-only
// course (#750), RouteService resamples the line, RouteEnrichmentService's two
// Overpass queries and Open-Meteo give the water, scenery and elevation, and
// LandscapeService (#762) gives the terrain grid, land cover and skyline. The
// raw answers are slimmed (landscapeBundle.ts) and written as one JSON file
// per course, the schema in src/lib/adapters/landscapeBundle.ts.
//
// the maintainer 12-13 (Overpass fallback, option 1): the public Overpass servers are
// often down or refusing, so by default every Overpass query (the waterway
// walk's, the enrichment's two, the landscape's three) is answered from the
// OSM data itself: the Geofabrik extract of the course's region, filtered and
// cut with osmium and evaluated locally (scripts/osmLocal/). Same OSM data,
// at most a day old, no rate limit. A query the local path cannot answer
// (no osmium, no region, a download failing) still goes to the live rotation.
//
// Geofabrik, Overpass and Open-Meteo are proxy-denied from the cloud session
// and the laptop RC VM, so this runs on GitHub Actions:
// .github/workflows/landscape-bundles.yml. See docs/landscape-bundles.md.

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { RownativeService } from '../src/lib/adapters/rownativeService';
import { RouteService } from '../src/lib/adapters/routeService';
import { OsmWaterwayPathProvider } from '../src/lib/adapters/osmWaterwayPathProvider';
import { WaterwayPathCache } from '../src/lib/adapters/waterwayPathCache';
import { LandscapeService, OVERPASS_BAKE_TIMEOUT_S } from '../src/lib/adapters/landscapeService';
import { readOverpassElements } from '../src/lib/adapters/overpassReply';
import { OVERPASS_SERVERS, createOverpassRotation, geofabrikServer } from '../src/lib/adapters/overpassEndpoints';
import { LandscapeCache, memoryLandscapeStore } from '../src/lib/adapters/landscapeCache';
import { serializeLandscapeRecord } from '../src/lib/adapters/demoRouteBundle';
import type { WaterwayPathProvider } from '../src/lib/adapters/rownativeGeometry';
import { gzBytes, packBundle, serializeBundleFile } from './landscapeBundlePack';
import { courseBuildingsWithin } from './courseBuildingsPack';
import { drawnBuildingIds, sightGround } from './bundleBuildings';
import { bundleLineProblem } from './landscapeBundleGuard';
import {
  LANDSCAPE_BUNDLE_MAX_AGE_DAYS,
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  coordinatesKey,
  landscapeBundleBudgetGzBytes,
  slimLandscapeRecord,
  slimOverpassElements,
  type LandscapeBundleV1,
  type LandscapeBundleWaterway,
} from '../src/lib/adapters/landscapeBundle';
import {
  ELEVATION_API_URL,
  buildOverpassSceneryQuery,
  buildOverpassWaterQuery,
  splitCoordinatesIntoElevationBatches,
  type OverpassElement,
} from '../src/lib/adapters/routeEnrichmentService';
import type { Coordinate } from '../src/lib/types/index';
import type { ElevationGrid } from '../src/lib/adapters/landscapeService';
import { parseTerrainGrid, terrainElevation } from '../src/lib/adapters/terrainGrid';
import { anchorsForCourse, landmarkCoverage, type CoverageReport } from '../src/lib/scenery/landmarkCoverage';
import { bakeError, pushBakeError } from './landscapeBakeLog.mjs';
import { LocalOsmError, LocalOsmSource, courseBounds, courseGatePoints } from './osmLocal/localOsmSource';
import { REFRESH_FRESH_DAYS, refreshPlan, type PublishedBundle } from './landscapeCatalogue.mjs';
import { fetchElevationBatch, reusablePublishedElevation } from './elevationRetry';

const ROOT = process.cwd();
const COURSE_BASE_URL = 'https://raw.githubusercontent.com/rownative/courses/main/courses';
const USER_AGENT = 'virtualrow-landscape-bake (github.com/maximum-trainer/virtualrow)';

// ── arguments ─────────────────────────────────────────────────────────────

const argv = process.argv.slice(2).filter((a) => a !== '--');
const option = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name: string): boolean => argv.includes(`--${name}`);

const outDir = option('out') ?? join(ROOT, `dist/landscape-bundles/v${LANDSCAPE_BUNDLE_SCHEMA_VERSION}`);
const existingDir = option('existing');
// Published bundles whose elevation stands in when Open-Meteo refuses (defaults to --existing).
const elevationFallbackDir = option('elevation-fallback') ?? existingDir;
const freshDays = Number(option('fresh-days') ?? String(REFRESH_FRESH_DAYS));
const force = flag('force');
const reportPath = option('report');
const budgetKb = option('budget-kb');
const osmSource = option('osm-source') ?? 'geofabrik';
if (osmSource !== 'geofabrik' && osmSource !== 'overpass') throw new Error(`bad --osm-source ${osmSource}`);
const osmCacheDir = option('osm-cache') ?? join(ROOT, '.osm-cache');
const courseFilesDir = option('course-files');
const terrainDirs = [option('terrain') ?? existingDir, outDir].filter((dir): dir is string => dir !== undefined);

/** #1713 FR4 — the built-course files to bake, by courseId (the file name). */
const courseFiles = (): Map<string, string> => {
  const files = new Map<string, string>();
  if (!courseFilesDir) return files;
  for (const name of readdirSync(courseFilesDir).sort()) {
    const id = /^(built-[0-9a-f]{64})\.json$/.exec(name)?.[1];
    if (id) files.set(id, readFileSync(join(courseFilesDir, name), 'utf8'));
  }
  return files;
};

const catalogue = (): string[] => {
  const raw = JSON.parse(readFileSync(join(ROOT, 'public/assets/rownative/rownative-index.json'), 'utf8')) as unknown;
  const rows = Array.isArray(raw) ? (raw as Array<{ id?: unknown }>) : [];
  return rows.map((row) => row.id).filter((id): id is string => typeof id === 'string');
};

const requestedCourses = (): string[] => {
  const listed = option('courses');
  return listed ? listed.split(',').map((s) => s.trim()).filter(Boolean) : catalogue();
};

/** This shard's slice of an ordered list: every count-th entry, so each shard gets its share of each priority. */
const shardSlice = <T>(items: readonly T[]): T[] => {
  const shard = option('shard');
  if (!shard) return [...items];
  const [index, count] = shard.split('/').map(Number);
  if (!index || !count || index < 1 || index > count) throw new Error(`bad --shard ${shard}`);
  return items.filter((_, i) => i % count === index - 1);
};

// ── network, with the retries a busy Overpass needs ───────────────────────

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// the maintainer 12-13 — every failed request of the course being baked, for the error
// log issue (scripts/landscapeBakeLog.mjs). Reset per course.
interface BakeError { source: string; endpoint: string; status?: number; message: string; stage?: string }
let courseErrors: BakeError[] = [];
let stage = '';
const geofabrikKey = process.env['OVERPASS_GEOFABRIK_KEY']?.trim();
/** Never print the Geofabrik account key in a log. */
const redactKey = (url: string): string => (geofabrikKey ? url.split(encodeURIComponent(geofabrikKey)).join('<key>').split(geofabrikKey).join('<key>') : url);
// The Geofabrik key is part of its URL: keep it out of the report and the public log issue.
const recordError = (url: string, status: number | undefined, message: string) =>
  pushBakeError(courseErrors, bakeError({ url: redactKey(url), status, message, stage }) as BakeError);

/** A request with the bake's own name (Overpass refuses bare Node), its failures recorded for the log. */
const plainFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', USER_AGENT);
  const url = input instanceof Request ? input.url : String(input);
  try {
    const response = await fetch(input, { ...init, headers });
    if (!response.ok) {
      const snippet = await response.clone().text().then((t) => t.replace(/\s+/g, ' ').slice(0, 160), () => '');
      recordError(url, response.status, `HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`);
    } else if (/overpass/i.test(url) && !/json/i.test(response.headers.get('content-type') ?? '')) {
      // kumi's "no database" page is a 200 in XML/HTML: the app reads it as a failure.
      const snippet = await response.clone().text().then((t) => t.replace(/\s+/g, ' ').slice(0, 160), () => '');
      recordError(url, response.status, `non-JSON reply (${response.headers.get('content-type') ?? 'no content-type'}): ${snippet}`);
    }
    return response;
  } catch (error) {
    recordError(url, undefined, String((error as { cause?: unknown })?.cause ?? error));
    throw error;
  }
};

// ── Overpass from Geofabrik extracts (maintainer 12-13, option 1) ────────────────

const osmiumWorks = (() => {
  if (osmSource !== 'geofabrik') return false;
  try {
    execFileSync('osmium', ['--version'], { stdio: 'ignore' });
    return true;
  } catch {
    console.warn('::warning::osmium is not installed: every Overpass query goes to the live servers. Install osmium-tool.');
    return false;
  }
})();
const localOsm = osmiumWorks ? new LocalOsmSource({ cacheDir: osmCacheDir, fetchImpl: plainFetch, log: (m) => console.log(m) }) : null;
console.log(`OSM source: ${localOsm ? `Geofabrik extracts (cache ${osmCacheDir}), live Overpass for the rest` : 'live Overpass'}`);

/** Per course: how many Overpass queries the extracts answered, how many went live, and from which regions. */
let osmTally = { geofabrik: 0, overpass: 0, regions: new Set<string>() };

const overpassQueryOf = (url: string, init: RequestInit | undefined): string | null => {
  if (!/overpass|\/interpreter/i.test(url) || typeof init?.body !== 'string') return null;
  const match = /(?:^|&)data=([^&]*)/.exec(init.body);
  return match ? decodeURIComponent((match[1] ?? '').replace(/\+/g, ' ')) : null;
};

/** The query answered from the extracts, or null to ask a live server (the reason goes in the error log). */
/** Queries the extracts could not answer this course: their retries go straight to the live servers. */
let localRefused = new Set<string>();

const answerLocally = async (query: string): Promise<OverpassElement[] | null> => {
  if (!localOsm || localRefused.has(query)) return null;
  try {
    const answer = await localOsm.answer(query);
    osmTally.geofabrik += 1;
    osmTally.regions.add(answer.region);
    return answer.elements as OverpassElement[];
  } catch (error) {
    const url = error instanceof LocalOsmError ? error.url : 'osmium:query';
    localRefused.add(query);
    recordError(url, undefined, `Geofabrik path: ${String(error)}`);
    console.warn(`    [geofabrik] ${String(error)}: asking a live Overpass server`);
    return null;
  }
};

/** Every request the app's code makes. An Overpass query is answered from the extracts first. */
const namedFetch: typeof fetch = async (input, init) => {
  const url = input instanceof Request ? input.url : String(input);
  const query = overpassQueryOf(url, init);
  if (query !== null) {
    const elements = await answerLocally(query);
    if (elements) {
      return new Response(JSON.stringify({ version: 0.6, generator: 'virtualrow bake: Geofabrik extract', elements }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    osmTally.overpass += 1;
  }
  return plainFetch(input, init);
};

// #1327 FR4 (maintainer 12-13) — the public servers take the first try in turn,
// one query to the next; a failure moves straight to the next server and
// cools the failed one down. Geofabrik's paid server joins only when its key
// is set (repo secret OVERPASS_GEOFABRIK_KEY), and the UK mirror only for
// courses in Britain and Ireland.
const overpassRotation = createOverpassRotation(geofabrikKey ? [...OVERPASS_SERVERS, geofabrikServer(geofabrikKey)] : OVERPASS_SERVERS);
console.log(`Overpass servers: ${OVERPASS_SERVERS.length}${geofabrikKey ? ' + Geofabrik' : ''}`);

const postOverpass = async (query: string): Promise<OverpassElement[]> => {
  const local = await answerLocally(query);
  if (local) return local;
  osmTally.overpass += 1;
  const order = overpassRotation.next(query);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    for (const url of order) {
      try {
        const response = await plainFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
        });
        // #1233 — a 200 can still be a server-side timeout: the shared
        // reader throws for it, and the catch below tries the next server.
        if (response.ok) {
          let elements: OverpassElement[];
          try {
            elements = await readOverpassElements(response);
          } catch (error) {
            // A 200 that is not the answer (#1233): log what it said.
            recordError(url, response.status, String(error));
            throw error;
          }
          // A regional mirror's empty answer may only mean "not my region".
          if (elements.length === 0 && !overpassRotation.trustsEmpty(url)) throw new Error('empty answer from a regional mirror');
          overpassRotation.report(url, true);
          return elements;
        }
        overpassRotation.report(url, false);
        console.warn(`    ${redactKey(url)} HTTP ${response.status} (attempt ${attempt})`);
      } catch (error) {
        overpassRotation.report(url, false);
        console.warn(`    ${redactKey(url)} failed: ${String(error)} (attempt ${attempt})`);
      }
    }
    await pause(attempt * 15_000);
  }
  throw new Error(`Overpass failed on all ${order.length} servers three times`);
};

const fetchElevations = async (coordinates: Coordinate[]): Promise<Array<number | null>> => {
  const out: Array<number | null> = [];
  for (const batch of splitCoordinatesIntoElevationBatches(coordinates)) {
    const latitude = batch.map((c) => c.lat).join(',');
    const longitude = batch.map((c) => c.lng).join(',');
    const values = await fetchElevationBatch(`${ELEVATION_API_URL}?latitude=${latitude}&longitude=${longitude}`, {
      fetch: (url) => namedFetch(url),
      pause,
      warn: (message) => console.warn(message),
    });
    if (!values || values.length !== batch.length) throw new Error('Open-Meteo elevation batch failed');
    out.push(...values);
    await pause(1_000);
  }
  return out;
};

// ── one course ────────────────────────────────────────────────────────────

interface CourseReport {
  courseId: string;
  status: 'baked' | 'skipped' | 'failed';
  reason?: string;
  bytes?: number;
  gzBytes?: number;
  points?: number;
  water?: number;
  scenery?: number;
  buildings?: number;
  trimmedBuildings?: number;
  /** Courses over 20 km: how many 5 km chunks, and the largest one gzipped. */
  chunks?: number;
  chunkGzBytes?: number;
  /** Buildings the scene draws, and those left out because nothing of them shows from the course. */
  footprints?: number;
  unseenBuildings?: number;
  waterway?: boolean;
  landscape?: { elevation: string; landCover: number; built: number } | null;
  elevation?: boolean;
  seconds?: number;
  /** #1194 FR1 — named features within 300 m and how the scene draws each. */
  coverage?: CoverageReport['counts'];
  /** the maintainer 12-13 — the failed requests behind a failure or a gap, for the error log issue. */
  errors?: BakeError[];
  /** the maintainer 12-13 (option 1) — Overpass queries answered from Geofabrik extracts, and sent to live servers. */
  osm?: { geofabrik: number; overpass: number; regions: string[] };
}

/** #1194 FR1 — the authored venue models, for the coverage report. */
const placementsRegistry = JSON.parse(readFileSync('public/assets/scenery/route-placements.json', 'utf8')) as Parameters<
  typeof anchorsForCourse
>[0];

const readExisting = (courseId: string): LandscapeBundleV1 | null => readPublished(existingDir, courseId);

function readPublished(dir: string | undefined, courseId: string): LandscapeBundleV1 | null {
  if (!dir) return null;
  const path = join(dir, `${courseId}.json`);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as LandscapeBundleV1;
  } catch {
    return null;
  }
}

/** `seen-buildings` — the course's terrain file in the scene of `line`; null without one, or with one baked for another line. */
const terrainGridFor = (courseId: string, line: readonly Coordinate[]): ElevationGrid | null => {
  const path = terrainDirs.map((dir) => join(dir, `${courseId}.terrain.json`)).find((candidate) => existsSync(candidate));
  const origin = line[0];
  if (!path || !origin) return null;
  try {
    const file = parseTerrainGrid(JSON.parse(readFileSync(path, 'utf8')), courseId);
    return file ? terrainElevation(file, origin, line) : null;
  } catch {
    return null;
  }
};

/** Import the course the way the app does, and keep what the waterway walk was asked and answered. */
const importLine = async (courseId: string, courseRaw: string) => {
  const routes = new RouteService();
  let walked: LandscapeBundleWaterway | null = null;
  const osm = new OsmWaterwayPathProvider(namedFetch, { budgetMs: 180_000 });
  const recording: WaterwayPathProvider = {
    waterAround: (gates) => osm.waterAround?.(gates) ?? null,
    async findPath(gates, options) {
      const path = await osm.findPath(gates, options);
      walked = path && path.length >= 2 ? { gatesKey: coordinatesKey(gates), path } : null;
      return path;
    },
  };
  const coursePattern = new RegExp(`/courses/${courseId.replace(/[^\w-]/g, '')}\\.json$`);
  const fetchImpl: typeof fetch = async (input, init) =>
    coursePattern.test(String(input))
      ? new Response(courseRaw, { status: 200, headers: { 'Content-Type': 'application/json' } })
      : namedFetch(input, init);
  const service = new RownativeService(fetchImpl, (data) => routes.importRouteFromRownative(data), recording, {
    replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
  });
  const route = await service.importCourseById(courseId);
  await service.geometrySettled(route.id);
  const held = routes.getRouteById(route.id);
  if (!held) throw new Error('the import kept no route');
  const waterway = walked as LandscapeBundleWaterway | null;
  return {
    coordinates: held.coordinates,
    geometrySource: held.geometrySource,
    waterway: held.geometrySource === 'osm-derived' ? waterway : null,
  };
};

const loadLandscape = async (coordinates: Coordinate[]) => {
  const store = memoryLandscapeStore();
  const cache = new LandscapeCache(store);
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    const landscape = await new LandscapeService({
      fetchImpl: namedFetch,
      cache,
      publish: false,
      layerBudgetMs: 10 * 60_000,
      overpassTimeoutS: OVERPASS_BAKE_TIMEOUT_S,
    }).load(coordinates);
    const [record] = await store.all();
    const summary = {
      elevation: landscape.elevation.source,
      landCover: landscape.landCover.count,
      built: landscape.built.count,
    };
    // An empty layer is usually an Overpass refusal, not the map: try once more,
    // keeping what the first try got (the cache resumes it).
    // #1233 — a built form counts once the record keeps it (both queries answered).
    if ((summary.landCover > 0 && summary.built > 0 && record?.built !== undefined) || attempt === 2) return { record: record ?? null, summary, grid: landscape.elevation.data };
    if (record) {
      if (!(summary.landCover > 0)) delete record.landCover;
      if (!(summary.built > 0)) delete record.built;
      await store.put(record);
    }
    await pause(30_000);
  }
  return { record: null, summary: null, grid: null };
};

const shaOf = (courseRaw: string): string => createHash('sha256').update(courseRaw).digest('hex').slice(0, 16);

/** The course file, or its HTTP status when the mirror would not serve it. */
const fetchCourseFile = async (courseId: string): Promise<{ raw: string } | { status: number }> => {
  const response = await namedFetch(`${COURSE_BASE_URL}/${encodeURIComponent(courseId)}.json`);
  return response.ok ? { raw: await response.text() } : { status: response.status };
};

const bakeCourse = async (courseId: string, prefetched?: string): Promise<CourseReport> => {
  const started = Date.now();
  let courseRaw = prefetched;
  if (courseRaw === undefined) {
    const file = await fetchCourseFile(courseId);
    if (!('raw' in file)) return { courseId, status: 'failed', reason: `course file HTTP ${file.status}` };
    courseRaw = file.raw;
  }
  const sourceSha = shaOf(courseRaw);

  // Load the course's OSM area before the waterway walk: its budget must
  // not be spent on the region's download (course 179, Scotland, 582 s).
  const gates = courseGatePoints(courseRaw);
  if (localOsm && gates.length > 0) {
    try {
      await localOsm.prepare(courseBounds(gates, 2_000));
    } catch (error) {
      console.warn(`    [geofabrik] ${String(error)}: the queries will ask a live Overpass server`);
    }
  }

  stage = 'line';
  console.log(`  [line] import + waterway walk…`);
  const line = await importLine(courseId, courseRaw);
  console.log(`    ${line.geometrySource}, ${line.coordinates.length} points${line.waterway ? ', traced' : ''}`);
  await pause(5_000);
  stage = 'water';
  console.log(`  [water]…`);
  const water = await postOverpass(buildOverpassWaterQuery(line.coordinates));
  await pause(5_000);
  stage = 'scenery';
  console.log(`  [scenery]…`);
  const scenery = await postOverpass(buildOverpassSceneryQuery(line.coordinates));
  stage = 'elevation';
  console.log(`  [elevation]…`);
  const elevation = await fetchElevations(line.coordinates).catch((error: unknown) => {
    const reused = reusablePublishedElevation(readPublished(elevationFallbackDir, courseId), coordinatesKey(line.coordinates));
    if (reused) {
      console.warn(`    ::warning::course ${courseId}: Open-Meteo refused (${String(error)}); reusing the published elevation for the same line`);
      return reused;
    }
    console.warn(`    ::warning::course ${courseId}: no elevation (${String(error)})`);
    recordError(ELEVATION_API_URL, undefined, `no elevation: ${String(error)}`);
    return [] as Array<number | null>;
  });
  stage = 'landscape';
  console.log(`  [landscape]…`);
  const landscape = await loadLandscape(line.coordinates);

  const baked: LandscapeBundleV1 = {
    schemaVersion: LANDSCAPE_BUNDLE_SCHEMA_VERSION,
    courseId,
    bakedAt: new Date().toISOString(),
    sourceSha,
    waterway: line.waterway,
    coordinatesKey: coordinatesKey(line.coordinates),
    water: slimOverpassElements(water),
    scenery: slimOverpassElements(scenery),
    elevation,
    landscape: landscape.record ? slimLandscapeRecord(serializeLandscapeRecord(landscape.record)) : null,
  };
  // The coverage report goes into the file after the packing: its room is kept.
  const wholeCoverage = landmarkCoverage(line.coordinates, scenery, anchorsForCourse(placementsRegistry, courseId));
  const budget = (budgetKb ? Number(budgetKb) * 1024 : landscapeBundleBudgetGzBytes(courseId)) - gzBytes(JSON.stringify(wholeCoverage));
  // The buildings' raised scene stands on the 30 m terrain where there is one: the bundle's grid can be all empty.
  const grid = sightGround(terrainGridFor(courseId, line.coordinates), landscape.grid);
  const packed = packBundle(baked, line.coordinates, { budget, grid });
  // #1744: never publish a line over land, or one the app would not row.
  const problem = await bundleLineProblem(courseRaw, packed.head);
  if (problem) throw new Error(`refused: ${problem}; the published bundle stays`);
  // #1194 FR1 — graded against what the packed bundle kept (a trimmed building is missing).
  const drawnIds = new Set([packed.head, ...packed.chunks].flatMap((doc) => doc.scenery.map((e) => `${e.type}/${e.id ?? '?'}`)));
  // A building is drawn from its footprint too, where its raw copy was the one left out.
  const footprints = packed.head.landscape?.built?.footprints ?? [];
  if (line.coordinates[0]) for (const id of drawnBuildingIds(scenery, footprints, line.coordinates[0])) drawnIds.add(id);
  const coverage = landmarkCoverage(line.coordinates, scenery, anchorsForCourse(placementsRegistry, courseId), drawnIds);
  console.log(`    coverage: ${Object.entries(coverage.counts).map(([q, n]) => `${n} ${q}`).join(', ')}`);
  const bundle: LandscapeBundleV1 = { ...packed.head, coverage };
  const trimmed = packed.trimmed;
  const text = serializeBundleFile(bundle);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${courseId}.json`), text);
  // `seen-buildings`: every building seen from the course, in a file of their own.
  if (line.coordinates[0] && packed.seen.length > 0) {
    const { coordinatesKey: key, bakedAt } = baked;
    const seen = courseBuildingsWithin(packed.seen, { courseId, coordinatesKey: key, bakedAt, sourceSha, origin: line.coordinates[0], courseM: packed.courseM });
    const own = serializeBundleFile(seen.file);
    writeFileSync(join(outDir, `${courseId}.buildings.json`), own);
    console.log(`    ${seen.file.kind.length} buildings seen, ${Math.round(gzBytes(own) / 1024)} kB gzipped${seen.trimmed > 0 ? `, ${seen.trimmed} more over the budget` : ''}`);
  }
  // A course over 20 km: its scenery in 5 km chunks beside the bundle.
  for (const chunk of packed.chunks) {
    writeFileSync(join(outDir, `${courseId}.c${chunk.index}.json`), serializeBundleFile(chunk));
  }
  if (packed.chunks.length > 0) console.log(`    ${(packed.lengthM / 1000).toFixed(1)} km: ${packed.chunks.length} chunks of 5 km`);
  return {
    courseId,
    status: 'baked',
    bytes: Buffer.byteLength(text),
    gzBytes: gzBytes(text),
    points: line.coordinates.length,
    water: bundle.water.length,
    scenery: scenery.length,
    buildings: [bundle, ...packed.chunks].reduce(
      (n, doc) => n + doc.scenery.filter((e) => e.tags?.['building'] !== undefined).length,
      0,
    ),
    ...(packed.chunks.length > 0 ? { chunks: packed.chunks.length, chunkGzBytes: Math.max(...packed.chunks.map((c) => gzBytes(serializeBundleFile(c)))) } : {}),
    trimmedBuildings: trimmed,
    footprints: footprints.length,
    unseenBuildings: packed.unseen,
    waterway: line.waterway !== null,
    landscape: landscape.summary,
    elevation: elevation.length === line.coordinates.length,
    seconds: Math.round((Date.now() - started) / 1000),
    coverage: coverage.counts,
  };
};

// ── run ───────────────────────────────────────────────────────────────────

type PublishedIndex = { courses?: Record<string, { trimmed?: PublishedBundle['trimmed'] }>; missing?: Record<string, unknown> };

/** The last published index.json; null when there is none. */
const publishedIndex = (): PublishedIndex | null => {
  if (!existingDir) return null;
  const path = join(existingDir, 'index.json');
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as PublishedIndex;
  } catch {
    return null;
  }
};

/** The ids the last published index.json listed, bundled or missing; null when there is none. */
const knownCourses = (): string[] | null => {
  const index = publishedIndex();
  return index ? [...Object.keys(index.courses ?? {}), ...Object.keys(index.missing ?? {})] : null;
};

const builtFiles = courseFiles();
const requested = courseFilesDir ? [...builtFiles.keys()] : requestedCourses();
const reports: CourseReport[] = [];
const prefetched = new Map<string, string>(builtFiles);
let courses: string[];
if (force || courseFilesDir) {
  courses = shardSlice(requested);
} else {
  // the maintainer 12-13 — read every requested course file once to see which changed,
  // then refresh new → unpublished → edited, leaving out recent refreshes.
  const published: Record<string, PublishedBundle> = {};
  const sourceShas: Record<string, string> = {};
  // The index says what each bundle's trim left out: one the buildings-only trim packed is re-baked.
  const indexed = publishedIndex()?.courses ?? {};
  for (const courseId of requested) {
    const existing = readExisting(courseId);
    const trimmed = indexed[courseId]?.trimmed;
    if (existing) published[courseId] = { bakedAt: existing.bakedAt, sourceSha: existing.sourceSha, ...(trimmed ? { trimmed } : {}) };
    try {
      const file = await fetchCourseFile(courseId);
      if ('raw' in file) {
        prefetched.set(courseId, file.raw);
        sourceShas[courseId] = shaOf(file.raw);
      }
    } catch {
      // Unreadable now: a course with no bundle is still tried, and its bake reports why.
    }
  }
  const plan = refreshPlan({ catalogue: requested, published, known: knownCourses(), sourceShas, freshDays, staleDays: LANDSCAPE_BUNDLE_MAX_AGE_DAYS - 30 });
  const reasons = new Map(plan.order.map(({ id, reason }) => [id, reason]));
  courses = shardSlice(plan.order.map(({ id }) => id));
  const mine = new Set(shardSlice(requested));
  for (const [courseId, reason] of Object.entries(plan.omitted)) {
    if (mine.has(courseId)) reports.push({ courseId, status: 'skipped', reason });
  }
  const tally = (r: string) => plan.order.filter((o) => o.reason === r).length;
  console.log(`refresh plan: ${tally('new')} new, ${tally('unpublished')} unpublished, ${tally('edited')} edited, ${tally('trimmed')} trimmed, ${tally('stale')} stale; ${Object.keys(plan.omitted).length} left out`);
  for (const courseId of courses) console.log(`  ${courseId}: ${reasons.get(courseId)}`);
}
console.log(`baking ${courses.length} course(s) into ${outDir}${existingDir ? ` (existing: ${existingDir})` : ''}`);
for (const [i, courseId] of courses.entries()) {
  console.log(`[${i + 1}/${courses.length}] course ${courseId}`);
  let report: CourseReport;
  courseErrors = [];
  osmTally = { geofabrik: 0, overpass: 0, regions: new Set() };
  localRefused = new Set();
  stage = 'course file';
  try {
    report = await bakeCourse(courseId, prefetched.get(courseId));
  } catch (error) {
    report = { courseId, status: 'failed', reason: String(error) };
  }
  if (courseErrors.length > 0 && report.status !== 'skipped') report = { ...report, errors: courseErrors };
  if (osmTally.geofabrik + osmTally.overpass > 0) {
    report = { ...report, osm: { geofabrik: osmTally.geofabrik, overpass: osmTally.overpass, regions: [...osmTally.regions] } };
    console.log(`  Overpass queries: ${osmTally.geofabrik} from Geofabrik (${[...osmTally.regions].join(', ') || '-'}), ${osmTally.overpass} live`);
  }
  if (report.status === 'failed') console.warn(`  ::warning::course ${courseId} failed: ${report.reason}`);
  else console.log(`  ${report.status}${report.gzBytes ? `, ${Math.round(report.gzBytes / 1024)} kB gzipped` : ''}`);
  reports.push(report);
  if (report.status === 'baked') await pause(5_000);
}

// The report is written even when no course baked (out/ then does not exist
// yet), so the job shows the Overpass failure rather than an ENOENT.
if (reportPath) {
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, `${JSON.stringify(reports, null, 2)}\n`);
}
const count = (s: CourseReport['status']) => reports.filter((r) => r.status === s).length;
console.log(`done: ${count('baked')} baked, ${count('skipped')} skipped, ${count('failed')} failed`);
// A shard where every course failed is a broken run, not a busy Overpass.
if (reports.length > 0 && count('failed') === reports.length) process.exit(1);
