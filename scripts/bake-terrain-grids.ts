// `terrain-heightmap` — bake the terrain files of courses that have a landscape bundle.
//
//   npx vite-node scripts/bake-terrain-grids.ts -- --bundles DIR
//     --out DIR        where to write (default: the bundles' folder)
//     --courses 1,14   only these; default every bundle in DIR
//     --force          also courses whose terrain file is current
//     --limit N        at most N courses
//
// Runs after the bundles are merged, and only reads them: the line is the one
// the bundle's waterway gives, so an existing bundle needs no new bake. A
// course whose file changed since (`sourceSha`), or whose cliffs no Overpass
// server answered, is baked again.

import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { LandscapeBundleV1 } from '../src/lib/adapters/landscapeBundle';
import { OVERPASS_SERVERS, createOverpassRotation } from '../src/lib/adapters/overpassEndpoints';
import { readOverpassElements } from '../src/lib/adapters/overpassReply';
import type { PackedCliff } from '../src/lib/adapters/terrainGrid';
import type { WaterwayPathProvider } from '../src/lib/adapters/rownativeGeometry';
import { RouteService } from '../src/lib/adapters/routeService';
import { RownativeService } from '../src/lib/adapters/rownativeService';
import { WaterwayPathCache } from '../src/lib/adapters/waterwayPathCache';
import type { Coordinate } from '../src/lib/types/index';
import { glo30Sampler } from './glo30';
import { gzBytes, serializeBundleFile } from './landscapeBundlePack';
import { bakeTerrainGrid, buildCliffQuery, packCliffs } from './terrainGridBake';

const argv = process.argv.slice(2).filter((a) => a !== '--');
const option = (name: string): string | undefined => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};

/** The course's line as the app imports it: the file's own, or the one the bundle traced. */
const lineOf = async (bundle: LandscapeBundleV1): Promise<Coordinate[]> => {
  const routes = new RouteService();
  const traced: WaterwayPathProvider = {
    waterAround: () => null,
    findPath: () => Promise.resolve(bundle.waterway?.path ?? null),
  };
  const service = new RownativeService(fetch, (data) => routes.importRouteFromRownative(data), traced, {
    replaceGeometry: (id, update) => routes.replaceRownativeGeometry(id, update),
    findRoute: (id) => routes.getRouteById(id),
    pathCache: new WaterwayPathCache(() => null),
  });
  const route = await service.importCourseById(bundle.courseId);
  await service.geometrySettled(route.id);
  return routes.getRouteById(route.id)?.coordinates ?? [];
};

const rotation = createOverpassRotation(OVERPASS_SERVERS);
/** The course's cliffs, or undefined when no server answers: the next run asks again. */
const cliffsNear = async (line: Coordinate[]): Promise<PackedCliff[] | undefined> => {
  const query = buildCliffQuery(line);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    for (const url of rotation.next(query)) {
      try {
        const response = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8', 'User-Agent': 'virtualrow-landscape-bake/1.0' },
          body: `data=${encodeURIComponent(query)}`,
          signal: AbortSignal.timeout(200_000),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const elements = await readOverpassElements(response);
        if (elements.length === 0 && !rotation.trustsEmpty(url)) throw new Error('empty answer from a regional mirror');
        rotation.report(url, true);
        return packCliffs(elements);
      } catch (error) {
        rotation.report(url, false);
        console.warn(`  cliffs: ${url}: ${String(error)}`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 10_000 * (attempt + 1)));
  }
  return undefined;
};

const readJson = (path: string): { sourceSha?: string; cliffs?: unknown } | null => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as { sourceSha?: string; cliffs?: unknown };
  } catch {
    return null;
  }
};

const bundlesDir = option('bundles');
if (!bundlesDir) throw new Error('usage: bake-terrain-grids.ts --bundles DIR [--out DIR] [--courses 1,14] [--force] [--limit N]');
const outDir = option('out') ?? bundlesDir;
mkdirSync(outDir, { recursive: true });
const wanted = option('courses')?.split(',').map((s) => s.trim()).filter(Boolean)
  ?? readdirSync(bundlesDir).filter((n) => /^[\w-]+\.json$/.test(n) && n !== 'index.json').map((n) => n.slice(0, -'.json'.length));
const due = wanted.filter((id) => {
  const bundle = readJson(join(bundlesDir, `${id}.json`));
  if (!bundle) return false;
  const have = existsSync(join(outDir, `${id}.terrain.json`)) ? readJson(join(outDir, `${id}.terrain.json`)) : null;
  return argv.includes('--force') || have === null || have.sourceSha !== bundle.sourceSha || have.cliffs === undefined;
}).slice(0, Number(option('limit') ?? Infinity));

let failed = 0;
for (const id of due) {
  const started = Date.now();
  try {
    const bundle = JSON.parse(readFileSync(join(bundlesDir, `${id}.json`), 'utf8')) as LandscapeBundleV1;
    // A sampler a course: neighbouring courses share little, and its blocks are large.
    const line = await lineOf(bundle);
    const file = await bakeTerrainGrid(id, line, glo30Sampler(), { sourceSha: bundle.sourceSha, cliffs: await cliffsNear(line) });
    const text = serializeBundleFile(file);
    writeFileSync(join(outDir, `${id}.terrain.json`), text);
    console.log(`${id}: near ${file.near.heights.length} points at ${file.near.spacingM} m, far ${file.far.heights.length} at ${file.far.spacingM} m, ${Math.round(gzBytes(text) / 1024)} kB gzipped, ${file.cliffs?.length ?? 'no answer about'} cliffs, ${Math.round((Date.now() - started) / 1000)} s`);
  } catch (error) {
    failed += 1;
    console.warn(`::warning::course ${id}: no terrain (${String(error)})`);
  }
}
console.log(`${due.length - failed} terrain file(s) baked, ${failed} failed, ${wanted.length - due.length} left as they are`);
