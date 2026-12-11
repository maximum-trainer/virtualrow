// #1181 — bake one landscape bundle per rownative catalogue course.
//
//   npx vite-node scripts/bake-landscape-bundles.ts -- [options]
//
//     --courses 142,1,102     bake these course ids (default: every course in
//                             public/assets/rownative/rownative-index.json)
//     --shard 3/8             bake the 3rd of 8 equal slices of that list
//     --out DIR               where to write <id>.json (default
//                             dist/landscape-bundles/v1)
//     --existing DIR          bundles already published: a course whose
//                             source is unchanged and whose bundle is younger
//                             than --max-age-days is skipped
//     --max-age-days 30       re-bake anything older than this (FR7: monthly)
//     --force                 re-bake every course regardless
//     --report FILE           write the per-course report as JSON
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
// Overpass and Open-Meteo are proxy-denied from the cloud session and the
// laptop RC VM, so this runs on GitHub Actions:
// .github/workflows/landscape-bundles.yml. See docs/landscape-bundles.md.

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { RownativeService } from '../src/lib/adapters/rownativeService';
import { RouteService } from '../src/lib/adapters/routeService';
import { OsmWaterwayPathProvider } from '../src/lib/adapters/osmWaterwayPathProvider';
import { WaterwayPathCache } from '../src/lib/adapters/waterwayPathCache';
import { TrackAttachmentStore } from '../src/lib/adapters/trackAttachmentStore';
import { LandscapeService } from '../src/lib/adapters/landscapeService';
import { LandscapeCache, memoryLandscapeStore } from '../src/lib/adapters/landscapeCache';
import { serializeLandscapeRecord } from '../src/lib/adapters/demoRouteBundle';
import type { WaterwayPathProvider } from '../src/lib/adapters/rownativeGeometry';
import {
  LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES,
  LANDSCAPE_BUNDLE_SCHEMA_VERSION,
  coordinatesKey,
  slimOverpassElements,
  type LandscapeBundleV1,
  type LandscapeBundleWaterway,
} from '../src/lib/adapters/landscapeBundle';
import {
  ELEVATION_API_URL,
  OVERPASS_API_URL,
  OVERPASS_MIRROR_URL,
  buildOverpassSceneryQuery,
  buildOverpassWaterQuery,
  splitCoordinatesIntoElevationBatches,
  type OverpassElement,
} from '../src/lib/adapters/routeEnrichmentService';
import type { Coordinate } from '../src/lib/types/index';

const ROOT = process.cwd();
const COURSE_BASE_URL = 'https://raw.githubusercontent.com/rownative/courses/main/courses';
const USER_AGENT = 'virtualrow-landscape-bake (github.com/maximum-trainer/virtualrow)';
const DAY_MS = 24 * 60 * 60 * 1000;

// ── arguments ─────────────────────────────────────────────────────────────

const argv = process.argv.slice(2).filter((a) => a !== '--');
const option = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const flag = (name: string): boolean => argv.includes(`--${name}`);

const outDir = option('out') ?? join(ROOT, `dist/landscape-bundles/v${LANDSCAPE_BUNDLE_SCHEMA_VERSION}`);
const existingDir = option('existing');
const maxAgeDays = Number(option('max-age-days') ?? '30');
const force = flag('force');
const reportPath = option('report');

const catalogue = (): string[] => {
  const raw = JSON.parse(readFileSync(join(ROOT, 'public/assets/rownative/rownative-index.json'), 'utf8')) as unknown;
  const rows = Array.isArray(raw) ? (raw as Array<{ id?: unknown }>) : [];
  return rows.map((row) => row.id).filter((id): id is string => typeof id === 'string');
};

const selectCourses = (): string[] => {
  const listed = option('courses');
  const all = listed ? listed.split(',').map((s) => s.trim()).filter(Boolean) : catalogue();
  const shard = option('shard');
  if (!shard) return all;
  const [index, count] = shard.split('/').map(Number);
  if (!index || !count || index < 1 || index > count) throw new Error(`bad --shard ${shard}`);
  return all.filter((_, i) => i % count === index - 1);
};

// ── network, with the retries a busy Overpass needs ───────────────────────

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Every request the app's code makes, named as a browser would name itself (Overpass refuses bare Node). */
const namedFetch: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  headers.set('User-Agent', USER_AGENT);
  return fetch(input, { ...init, headers });
};

const postOverpass = async (query: string): Promise<OverpassElement[]> => {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    for (const url of [OVERPASS_API_URL, OVERPASS_MIRROR_URL]) {
      try {
        const response = await namedFetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
          body: `data=${encodeURIComponent(query)}`,
        });
        if (response.ok) {
          const body = (await response.json()) as { elements?: OverpassElement[]; remark?: string };
          // A 200 can still be a server-side timeout with no elements.
          if (body.remark && /timed out|runtime error/i.test(body.remark)) {
            console.warn(`    ${url}: ${body.remark} (attempt ${attempt})`);
            continue;
          }
          return body.elements ?? [];
        }
        console.warn(`    ${url} HTTP ${response.status} (attempt ${attempt})`);
      } catch (error) {
        console.warn(`    ${url} failed: ${String(error)} (attempt ${attempt})`);
      }
    }
    await pause(attempt * 15_000);
  }
  throw new Error('Overpass failed on both endpoints three times');
};

const fetchElevations = async (coordinates: Coordinate[]): Promise<Array<number | null>> => {
  const out: Array<number | null> = [];
  for (const batch of splitCoordinatesIntoElevationBatches(coordinates)) {
    const latitude = batch.map((c) => c.lat).join(',');
    const longitude = batch.map((c) => c.lng).join(',');
    let values: Array<number | null> | null = null;
    for (let attempt = 1; attempt <= 3 && !values; attempt += 1) {
      const response = await namedFetch(`${ELEVATION_API_URL}?latitude=${latitude}&longitude=${longitude}`);
      if (response.ok) values = ((await response.json()) as { elevation?: Array<number | null> }).elevation ?? [];
      else {
        console.warn(`    Open-Meteo HTTP ${response.status} (attempt ${attempt})`);
        await pause(attempt * 5_000);
      }
    }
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
  waterway?: boolean;
  landscape?: { elevation: string; landCover: number; built: number } | null;
  elevation?: boolean;
  seconds?: number;
}

const readExisting = (courseId: string): LandscapeBundleV1 | null => {
  if (!existingDir) return null;
  const path = join(existingDir, `${courseId}.json`);
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as LandscapeBundleV1;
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
  const service = new RownativeService(fetchImpl, (data) => routes.importRouteFromRownative(data), new TrackAttachmentStore(), recording, {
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
    const landscape = await new LandscapeService({ fetchImpl: namedFetch, cache, publish: false, layerBudgetMs: 10 * 60_000 }).load(coordinates);
    const [record] = await store.all();
    const summary = {
      elevation: landscape.elevation.source,
      landCover: landscape.landCover.count,
      built: landscape.built.count,
    };
    // An empty layer is usually an Overpass refusal, not the map: try once more,
    // keeping what the first try got (the cache resumes it).
    if ((summary.landCover > 0 && summary.built > 0) || attempt === 2) return { record: record ?? null, summary };
    if (record) {
      if (!(summary.landCover > 0)) delete record.landCover;
      if (!(summary.built > 0)) delete record.built;
      await store.put(record);
    }
    await pause(30_000);
  }
  return { record: null, summary: null };
};

const metres = (a: Coordinate, b: Coordinate) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

const elementCentre = (element: OverpassElement): Coordinate | null => {
  const points = element.geometry ?? element.members?.flatMap((m) => m.geometry ?? []) ?? [];
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lon }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
};

const serialize = (bundle: LandscapeBundleV1) => `${JSON.stringify(bundle)}\n`;
const gzBytes = (text: string) => gzipSync(text, { level: 9 }).length;

/**
 * Test case 6 — a bundle over the budget loses the buildings farthest from the
 * route first, the way the enrichment cache already trims (#1040 FR7).
 */
const withinBudget = (bundle: LandscapeBundleV1, route: Coordinate[]): { bundle: LandscapeBundleV1; trimmed: number } => {
  let text = serialize(bundle);
  if (gzBytes(text) <= LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES) return { bundle, trimmed: 0 };
  const thinned = route.filter((_, i) => i % 4 === 0);
  const distance = (element: OverpassElement) => {
    const centre = elementCentre(element);
    return centre ? Math.min(...thinned.map((p) => metres(centre, p))) : 0;
  };
  const buildings = bundle.scenery
    .filter((e) => e.tags?.['building'] !== undefined)
    .map((e) => ({ e, d: distance(e) }))
    .sort((a, b) => b.d - a.d)
    .map(({ e }) => e);
  const dropped = new Set<OverpassElement>();
  let current = bundle;
  while (gzBytes(text) > LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES && dropped.size < buildings.length) {
    const step = Math.max(1, Math.ceil((buildings.length - dropped.size) / 10));
    for (const e of buildings.slice(dropped.size, dropped.size + step)) dropped.add(e);
    current = { ...bundle, scenery: bundle.scenery.filter((e) => !dropped.has(e)), trimmed: { buildings: dropped.size } };
    text = serialize(current);
  }
  return { bundle: current, trimmed: dropped.size };
};

const bakeCourse = async (courseId: string): Promise<CourseReport> => {
  const started = Date.now();
  const response = await namedFetch(`${COURSE_BASE_URL}/${encodeURIComponent(courseId)}.json`);
  if (!response.ok) return { courseId, status: 'failed', reason: `course file HTTP ${response.status}` };
  const courseRaw = await response.text();
  const sourceSha = createHash('sha256').update(courseRaw).digest('hex').slice(0, 16);

  const existing = readExisting(courseId);
  if (!force && existing && existing.sourceSha === sourceSha && Date.now() - Date.parse(existing.bakedAt) < maxAgeDays * DAY_MS) {
    return { courseId, status: 'skipped', reason: `unchanged, baked ${existing.bakedAt}` };
  }

  console.log(`  [line] import + waterway walk…`);
  const line = await importLine(courseId, courseRaw);
  console.log(`    ${line.geometrySource}, ${line.coordinates.length} points${line.waterway ? ', traced' : ''}`);
  await pause(5_000);
  console.log(`  [water]…`);
  const water = await postOverpass(buildOverpassWaterQuery(line.coordinates));
  await pause(5_000);
  console.log(`  [scenery]…`);
  const scenery = await postOverpass(buildOverpassSceneryQuery(line.coordinates));
  console.log(`  [elevation]…`);
  const elevation = await fetchElevations(line.coordinates).catch((error: unknown) => {
    console.warn(`    ::warning::course ${courseId}: no elevation (${String(error)})`);
    return [] as Array<number | null>;
  });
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
    landscape: landscape.record ? serializeLandscapeRecord(landscape.record) : null,
  };
  const { bundle, trimmed } = withinBudget(baked, line.coordinates);
  const text = serialize(bundle);
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, `${courseId}.json`), text);
  return {
    courseId,
    status: 'baked',
    bytes: Buffer.byteLength(text),
    gzBytes: gzBytes(text),
    points: line.coordinates.length,
    water: bundle.water.length,
    scenery: bundle.scenery.length,
    buildings: bundle.scenery.filter((e) => e.tags?.['building'] !== undefined).length,
    trimmedBuildings: trimmed,
    waterway: line.waterway !== null,
    landscape: landscape.summary,
    elevation: elevation.length === line.coordinates.length,
    seconds: Math.round((Date.now() - started) / 1000),
  };
};

// ── run ───────────────────────────────────────────────────────────────────

const courses = selectCourses();
console.log(`baking ${courses.length} course(s) into ${outDir}${existingDir ? ` (existing: ${existingDir})` : ''}`);
const reports: CourseReport[] = [];
for (const [i, courseId] of courses.entries()) {
  console.log(`[${i + 1}/${courses.length}] course ${courseId}`);
  let report: CourseReport;
  try {
    report = await bakeCourse(courseId);
  } catch (error) {
    report = { courseId, status: 'failed', reason: String(error) };
  }
  if (report.status === 'failed') console.warn(`  ::warning::course ${courseId} failed: ${report.reason}`);
  else console.log(`  ${report.status}${report.gzBytes ? `, ${Math.round(report.gzBytes / 1024)} kB gzipped` : ''}`);
  reports.push(report);
  if (report.status === 'baked') await pause(5_000);
}

if (reportPath) writeFileSync(reportPath, `${JSON.stringify(reports, null, 2)}\n`);
const count = (s: CourseReport['status']) => reports.filter((r) => r.status === s).length;
console.log(`done: ${count('baked')} baked, ${count('skipped')} skipped, ${count('failed')} failed`);
// A shard where every course failed is a broken run, not a busy Overpass.
if (reports.length > 0 && count('failed') === reports.length) process.exit(1);
