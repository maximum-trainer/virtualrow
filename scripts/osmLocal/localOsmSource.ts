// Overpass fallback (option 1, the maintainer 12-13): the bake's Overpass queries
// answered from Geofabrik extracts on disk, so a bake no longer depends on a
// live Overpass server being up.
//
// For each query: parse it (overpassLocal.ts), work out the box it reaches,
// and if no area already loaded covers that box, load one:
//
//   1. pick the smallest Geofabrik region holding the box (geofabrikRegions.ts)
//   2. download its .osm.pbf once per run and keep only the tags the bake's
//      queries read (`osmium tags-filter`, OSM_FILTER_EXPRESSIONS)
//   3. cut the box plus LOCAL_AREA_MARGIN_M out of it (`osmium extract
//      --strategy smart`, which keeps multipolygons whole, as Overpass's
//      `out geom` returns them)
//   4. read it as OPL into memory (opl.ts)
//
// then evaluate the query against that area. One extract usually serves a
// whole course: the margin covers the 2 km landscape reach around the line.
//
// The data is the same OSM as Overpass serves, up to a day old (Geofabrik
// rebuilds its extracts daily). Needs `osmium` (osmium-tool) on the PATH.

import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as WebReadableStream } from 'node:stream/web';
import { addOplLine, emptyStore, type OsmStore } from './opl';
import { evaluateOverpassQuery, parseOverpassQuery, queryReach, UnsupportedOverpassQuery, type Bounds, type LocalOverpassElement } from './overpassLocal';
import { GEOFABRIK_INDEX_URL, regionsFromIndex, smallestRegionFor, type GeofabrikRegion } from './geofabrikRegions';

/**
 * What `osmium tags-filter` keeps from a region: every tag the bake's queries
 * filter on (`buildWaterQueryForBox`, `buildOverpassSceneryQuery`,
 * `buildLandCoverQuery`, `buildBuiltFootprintQuery`, `buildBuiltLandmarkQuery`).
 * Members and nodes of what matches come along. `osmLocalQueries.test.ts`
 * fails when a query starts filtering on a key missing here.
 */
export const OSM_FILTER_EXPRESSIONS: readonly string[] = [
  'nwr/natural',
  'nwr/waterway',
  'nwr/landuse',
  'nwr/place',
  'nwr/man_made',
  'nwr/building',
  'nwr/bridge',
  'w/highway',
  'w/railway',
  'nwr/sport',
  'nwr/historic',
  'nwr/tourism=attraction',
  'nwr/amenity=place_of_worship',
  'w/amenity=parking',
  'nwr/amenity=grave_yard',
  'nwr/leisure',
  'nwr/power=tower',
  'nwr/generator:source',
  'nwr/height',
  'w/barrier=hedge',
  'w/barrier=retaining_wall',
];

/** Every gate point of a rownative course file; empty when it cannot be read. */
export const courseGatePoints = (raw: string): { lat: number; lng: number }[] => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  const polygons = (parsed as { polygons?: unknown } | null)?.polygons;
  if (!Array.isArray(polygons)) return [];
  const out: { lat: number; lng: number }[] = [];
  for (const polygon of polygons) {
    const points = (polygon as { points?: unknown } | null)?.points;
    if (!Array.isArray(points)) continue;
    for (const p of points) {
      const { lat, lon } = (p ?? {}) as { lat?: unknown; lon?: unknown };
      if (typeof lat === 'number' && typeof lon === 'number') out.push({ lat, lng: lon });
    }
  }
  return out;
};

/** The box around a course's points, widened by `marginM` on every side. */
export const courseBounds = (points: readonly { lat: number; lng: number }[], marginM: number): Bounds =>
  expandBounds(
    {
      south: Math.min(...points.map((p) => p.lat)),
      west: Math.min(...points.map((p) => p.lng)),
      north: Math.max(...points.map((p) => p.lat)),
      east: Math.max(...points.map((p) => p.lng)),
    },
    marginM,
  );

/** How far past the box a query reaches the loaded area extends, so the next queries of the course fit in it. */
export const LOCAL_AREA_MARGIN_M = 3000;

/** A failure of the local path; `url` says where, for the bake's error log. */
export class LocalOsmError extends Error {
  override readonly name = 'LocalOsmError';
  readonly url: string;
  constructor(message: string, url: string) {
    super(message);
    this.url = url;
  }
}

export type CommandRunner = (command: string, args: readonly string[]) => Promise<void>;

const runCommand: CommandRunner = (command, args) =>
  new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk: Buffer) => {
      stderr = (stderr + chunk.toString()).slice(-2000);
    });
    child.on('error', (error) => reject(new LocalOsmError(`${command} could not start: ${String(error)}`, `osmium:${args[0] ?? ''}`)));
    child.on('close', (code) =>
      code === 0 ? resolve() : reject(new LocalOsmError(`${command} ${args[0] ?? ''} exited ${code}: ${stderr.trim().slice(-300)}`, `osmium:${args[0] ?? ''}`)),
    );
  });

export interface LocalOsmOptions {
  /** Where downloads, filtered regions and extracts are kept for the run. */
  readonly cacheDir: string;
  readonly fetchImpl?: typeof fetch;
  readonly indexUrl?: string;
  readonly osmium?: string;
  readonly marginM?: number;
  readonly run?: CommandRunner;
  readonly log?: (message: string) => void;
  /** How many loaded areas stay in memory; a shard bakes one course at a time. */
  readonly keepAreas?: number;
}

interface LoadedArea {
  readonly bounds: Bounds;
  readonly region: string;
  readonly store: OsmStore;
}

const covers = (outer: Bounds, inner: Bounds): boolean =>
  outer.south <= inner.south && outer.west <= inner.west && outer.north >= inner.north && outer.east >= inner.east;

const METRES_PER_DEGREE = 111_320;
export const expandBounds = (b: Bounds, metres: number): Bounds => {
  const dLat = metres / METRES_PER_DEGREE;
  const midLat = (b.south + b.north) / 2;
  const dLng = metres / (METRES_PER_DEGREE * Math.max(0.01, Math.cos((midLat * Math.PI) / 180)));
  return { south: b.south - dLat, west: b.west - dLng, north: b.north + dLat, east: b.east + dLng };
};

const fileSafe = (id: string) => id.replace(/[^\w.-]+/g, '_');
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

export interface LocalAnswer {
  readonly elements: LocalOverpassElement[];
  /** The Geofabrik region the answer came from. */
  readonly region: string;
}

export class LocalOsmSource {
  readonly #options: Required<Omit<LocalOsmOptions, 'fetchImpl'>> & { fetchImpl: typeof fetch };
  #regions: Promise<GeofabrikRegion[]> | null = null;
  readonly #filtered = new Map<string, Promise<string>>();
  #areas: LoadedArea[] = [];
  #pending: Array<{ bounds: Bounds; promise: Promise<LoadedArea> }> = [];
  #extracts = 0;

  constructor(options: LocalOsmOptions) {
    this.#options = {
      fetchImpl: options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init)),
      indexUrl: options.indexUrl ?? GEOFABRIK_INDEX_URL,
      osmium: options.osmium ?? 'osmium',
      marginM: options.marginM ?? LOCAL_AREA_MARGIN_M,
      run: options.run ?? runCommand,
      log: options.log ?? (() => {}),
      keepAreas: options.keepAreas ?? 2,
      cacheDir: options.cacheDir,
    };
    mkdirSync(this.#options.cacheDir, { recursive: true });
  }

  /**
   * Load the area around a course before its first query, and name the
   * region it came from. Course 179's waterway walk was Scotland's first
   * query: its 180 s budget ran out on the 582 s download and the course
   * baked as a straight gate chain. Throws `LocalOsmError`.
   */
  async prepare(bounds: Bounds): Promise<string> {
    return (await this.#areaCovering(bounds)).region;
  }

  /** Answer one Overpass query from the extracts. Throws `UnsupportedOverpassQuery` or `LocalOsmError`. */
  async answer(query: string): Promise<LocalAnswer> {
    const parsed = parseOverpassQuery(query);
    const reach = queryReach(parsed);
    if (!reach) throw new UnsupportedOverpassQuery('the query has no area');
    const area = await this.#areaCovering(reach);
    return { elements: evaluateOverpassQuery(parsed, area.store), region: area.region };
  }

  async #areaCovering(reach: Bounds): Promise<LoadedArea> {
    const loaded = this.#areas.find((a) => covers(a.bounds, reach));
    if (loaded) return loaded;
    const pending = this.#pending.find((p) => covers(p.bounds, reach));
    if (pending) return pending.promise;
    const bounds = expandBounds(reach, this.#options.marginM);
    const promise = this.#load(bounds);
    this.#pending.push({ bounds, promise });
    try {
      const area = await promise;
      this.#areas = [area, ...this.#areas].slice(0, this.#options.keepAreas);
      return area;
    } finally {
      this.#pending = this.#pending.filter((p) => p.promise !== promise);
    }
  }

  async #load(bounds: Bounds): Promise<LoadedArea> {
    const regions = await this.#regionList();
    const region = smallestRegionFor(regions, bounds);
    if (!region) throw new LocalOsmError(`no Geofabrik region holds ${JSON.stringify(bounds)}`, this.#options.indexUrl);
    const filtered = await this.#filteredRegion(region);
    this.#extracts += 1;
    const base = join(this.#options.cacheDir, `area-${this.#extracts}`);
    const { osmium, run } = this.#options;
    const box = [bounds.west, bounds.south, bounds.east, bounds.north].map(round6).join(',');
    const started = Date.now();
    await run(osmium, ['extract', '--bbox', box, '--strategy', 'smart', '--overwrite', '-o', `${base}.osm.pbf`, filtered]);
    await run(osmium, ['cat', '--overwrite', '-f', 'opl,add_metadata=false', '-o', `${base}.opl`, `${base}.osm.pbf`]);
    const store = emptyStore();
    const lines = createInterface({ input: createReadStream(`${base}.opl`, 'utf8'), crlfDelay: Infinity });
    for await (const line of lines) addOplLine(store, line);
    rmSync(`${base}.osm.pbf`, { force: true });
    rmSync(`${base}.opl`, { force: true });
    this.#options.log(
      `    [geofabrik] ${region.id}: ${box} → ${store.nodes.size} nodes, ${store.ways.size} ways, ${store.relations.size} relations (${Math.round((Date.now() - started) / 100) / 10} s)`,
    );
    return { bounds, region: region.id, store };
  }

  /** A fetch whose network failure names the URL, for the error log. */
  async #fetch(url: string): Promise<Response> {
    try {
      return await this.#options.fetchImpl(url);
    } catch (error) {
      throw new LocalOsmError(`${url}: ${String((error as { cause?: unknown })?.cause ?? error)}`, url);
    }
  }

  #regionList(): Promise<GeofabrikRegion[]> {
    this.#regions ??= (async () => {
      const path = join(this.#options.cacheDir, 'geofabrik-index-v1.json');
      const fresh = existsSync(path) && Date.now() - statSync(path).mtimeMs < 24 * 3600_000;
      if (!fresh) {
        const response = await this.#fetch(this.#options.indexUrl);
        if (!response.ok) throw new LocalOsmError(`Geofabrik index HTTP ${response.status}`, this.#options.indexUrl);
        writeFileSync(path, await response.text());
      }
      return regionsFromIndex(JSON.parse(readFileSync(path, 'utf8')) as unknown);
    })();
    // A failed index read is tried again on the next query, not remembered.
    this.#regions.catch(() => {
      this.#regions = null;
    });
    return this.#regions;
  }

  #filteredRegion(region: GeofabrikRegion): Promise<string> {
    let promise = this.#filtered.get(region.id);
    if (!promise) {
      promise = this.#downloadAndFilter(region);
      this.#filtered.set(region.id, promise);
      promise.catch(() => this.#filtered.delete(region.id));
    }
    return promise;
  }

  async #downloadAndFilter(region: GeofabrikRegion): Promise<string> {
    const dir = this.#options.cacheDir;
    const filtered = join(dir, `${fileSafe(region.id)}.filtered.osm.pbf`);
    if (existsSync(filtered)) return filtered;
    const raw = join(dir, `${fileSafe(region.id)}.osm.pbf`);
    const started = Date.now();
    if (!existsSync(raw)) {
      const response = await this.#fetch(region.pbf);
      if (!response.ok || !response.body) throw new LocalOsmError(`${region.id} download HTTP ${response.status}`, region.pbf);
      const partial = `${raw}.part`;
      try {
        await pipeline(Readable.fromWeb(response.body as unknown as WebReadableStream<Uint8Array>), createWriteStream(partial));
      } catch (error) {
        rmSync(partial, { force: true });
        throw new LocalOsmError(`${region.id} download failed: ${String(error)}`, region.pbf);
      }
      renameSync(partial, raw);
    }
    const megabytes = Math.round(statSync(raw).size / 1e6);
    const downloaded = Date.now();
    await this.#options.run(this.#options.osmium, ['tags-filter', '--overwrite', '-o', filtered, raw, ...OSM_FILTER_EXPRESSIONS]);
    rmSync(raw, { force: true });
    this.#options.log(
      `    [geofabrik] ${region.id}: ${megabytes} MB downloaded (${Math.round((downloaded - started) / 1000)} s), ${Math.round(statSync(filtered).size / 1e6)} MB after filtering (${Math.round((Date.now() - downloaded) / 1000)} s)`,
    );
    return filtered;
  }
}
