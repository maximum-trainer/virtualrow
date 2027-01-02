// #1181 — pre-baked landscape bundles for the rownative catalogue courses.
//
// Every real-world detail of a course (its traced centreline, the OSM water,
// buildings, bridges and land use, the elevation profile and the #762
// landscape record) used to come from Overpass and Open-Meteo at row time.
// The catalogue is static, so maximum-trainer/virtualrow-data's
// `landscape-bundles.yml` runs the app's own pipeline once per course on a
// GitHub runner (`scripts/bake-landscape-bundles.ts`, #1764 Phase 4) and
// publishes one JSON file per course to its Pages site under
// `/virtualrow-data/landscape/v<schema>/<courseId>.json`. The client reads
// the bundle first and goes to the network only for imported files, courses
// with no bundle, and bundles it cannot use.
//
// This module is the schema both sides share: the bundle's shape, the
// slimming the bake applies to the raw Overpass answers, and the checks the
// client runs before trusting a file. See docs/landscape-bundles.md.

import type { Coordinate } from '../types/index';
import type { OverpassElement } from './routeEnrichmentService';
import type { SerializedLandscapeRecord } from './demoRouteBundle';

export { demoCoordinatesKey as coordinatesKey } from './demoRouteBundle';

/** Bumped on any change a v1 reader could misread; the URL carries it too. */
export const LANDSCAPE_BUNDLE_SCHEMA_VERSION = 1;

/** FR7 — the client ignores a bundle baked longer ago than this. */
export const LANDSCAPE_BUNDLE_MAX_AGE_DAYS = 180;
export const LANDSCAPE_BUNDLE_MAX_AGE_MS = LANDSCAPE_BUNDLE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

/** Test case 6 — the most one course's bundle may take on the wire, gzipped. */
export const LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES = 400 * 1024;

/**
 * Courses allowed more than {@link LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES}. Charles
 * 142 (central Boston, the guest demo) bakes at about 760 kB with its
 * skyline; the maintainer 12-12: give it 800 kB rather than trim its buildings.
 */
export const LANDSCAPE_BUNDLE_COURSE_BUDGETS_GZ_BYTES: Readonly<Record<string, number>> = {
  '142': 800 * 1024,
};

/** The gzipped budget for one course's bundle (and for each of its chunks). */
export const landscapeBundleBudgetGzBytes = (courseId: string): number =>
  LANDSCAPE_BUNDLE_COURSE_BUDGETS_GZ_BYTES[courseId] ?? LANDSCAPE_BUNDLE_BUDGET_GZ_BYTES;

/** The traced centreline the waterway walk found, and the gates it walked. */
export interface LandscapeBundleWaterway {
  /** `coordinatesKey` of the gate chain `findPath` was asked about. */
  readonly gatesKey: string;
  /** What `findPath` answered: the line `resolveCourseGeometry` built the route from. */
  readonly path: Coordinate[];
}

export interface LandscapeBundleV1 {
  readonly schemaVersion: 1;
  /** rownative course id (the route's `externalId`). */
  readonly courseId: string;
  /** ISO time of the bake; FR7 freshness is measured from it. */
  readonly bakedAt: string;
  /** sha256 (first 16 hex) of the rownative course file the bake read. */
  readonly sourceSha: string;
  /** Null on a lake or the sea, or when the walk found no waterway. */
  readonly waterway: LandscapeBundleWaterway | null;
  /** `coordinatesKey` of the route's coordinates as the app holds them after the import. */
  readonly coordinatesKey: string;
  /** Overpass water query answer (`buildOverpassWaterQuery`), slimmed. */
  readonly water: OverpassElement[];
  /** Overpass scenery query answer (`buildOverpassSceneryQuery`), slimmed. */
  readonly scenery: OverpassElement[];
  /** Open-Meteo elevation, one value per route coordinate. */
  readonly elevation: Array<number | null>;
  /** The #762 landscape record for the line, or null when the bake got none. */
  readonly landscape: SerializedLandscapeRecord | null;
  /** What the bake left out to stay inside the budget; absent when nothing. */
  readonly trimmed?: { readonly buildings: number; readonly scenery?: number };
  /**
   * A course longer than {@link LANDSCAPE_BUNDLE_CHUNKED_OVER_M} keeps its
   * scenery answer (buildings, land use: the bulk) in 5 km chunk files beside
   * this one, `<courseId>.c<index>.json`, and `scenery` here is empty. The
   * client reads the first chunk with the bundle and streams the rest.
   */
  readonly chunks?: readonly LandscapeBundleChunkRef[];
  /**
   * #1194 FR1 — how true the course is, from the bake's own scenery answer
   * (`landmarkCoverage.ts`). The client ignores it;
   * virtualrow-data's `scripts/landmark-coverage.mjs` reads it from every
   * published bundle.
   */
  readonly coverage?: LandscapeBundleCoverage;
}

/** #1194 FR1 — a bundle's coverage summary (the `CoverageReport` shape). */
export interface LandscapeBundleCoverage {
  readonly counts: Readonly<Record<'authored' | 'typed' | 'generic' | 'missing', number>>;
  readonly features: ReadonlyArray<{
    readonly osm: string;
    readonly kind: string;
    readonly name?: string;
    readonly alongMetres: number;
    readonly distanceMetres: number;
    readonly model?: string;
    readonly quality: 'authored' | 'typed' | 'generic' | 'missing';
    readonly heightErrorMetres?: number;
  }>;
}

/** A course longer than this (metres) is baked in chunks (#1181 edge case). */
export const LANDSCAPE_BUNDLE_CHUNKED_OVER_M = 20_000;
/** The stretch of course one chunk covers, metres. */
export const LANDSCAPE_BUNDLE_CHUNK_M = 5_000;

export interface LandscapeBundleChunkRef {
  readonly index: number;
  /** Distance along the course the chunk starts and ends, metres. */
  readonly fromM: number;
  readonly toM: number;
}

/** One 5 km stretch of a chunked course's scenery answer. */
export interface LandscapeBundleChunk extends LandscapeBundleChunkRef {
  readonly schemaVersion: 1;
  readonly courseId: string;
  /** The head bundle's `coordinatesKey`: a chunk of another bake is not used. */
  readonly coordinatesKey: string;
  readonly scenery: OverpassElement[];
  readonly trimmed?: { readonly buildings: number; readonly scenery?: number };
}

const metresBetween = (a: Coordinate, b: Coordinate): number =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));

/** Cumulative distance along `route` at each of its points, metres. */
export const distancesAlong = (route: readonly Coordinate[]): number[] => {
  const out: number[] = [];
  let total = 0;
  route.forEach((point, i) => {
    const previous = route[i - 1];
    if (previous) total += metresBetween(previous, point);
    out.push(total);
  });
  return out;
};

const elementCentre = (element: OverpassElement): Coordinate | null => {
  if (element.lat !== undefined && element.lon !== undefined) return { lat: element.lat, lng: element.lon };
  const points = element.geometry ?? element.members?.flatMap((m) => m.geometry ?? []) ?? [];
  if (points.length === 0) return null;
  const sum = points.reduce((acc, p) => ({ lat: acc.lat + p.lat, lng: acc.lng + p.lon }), { lat: 0, lng: 0 });
  return { lat: sum.lat / points.length, lng: sum.lng / points.length };
};

/**
 * Split a scenery answer into the 5 km stretches of `route` its elements lie
 * beside: each element goes to the chunk of the route point nearest its
 * centre. Every element lands in exactly one chunk.
 */
export const chunkScenery = (
  scenery: readonly OverpassElement[],
  route: readonly Coordinate[],
  chunkM: number = LANDSCAPE_BUNDLE_CHUNK_M,
): Array<LandscapeBundleChunkRef & { scenery: OverpassElement[] }> => {
  const along = distancesAlong(route);
  const length = along[along.length - 1] ?? 0;
  const count = Math.max(1, Math.ceil(length / chunkM));
  const chunks = Array.from({ length: count }, (_, index) => ({
    index,
    fromM: index * chunkM,
    toM: Math.min(length, (index + 1) * chunkM),
    scenery: [] as OverpassElement[],
  }));
  // Every fourth point is plenty to find the nearest stretch.
  const probes = route.map((point, i) => ({ point, at: along[i] ?? 0 })).filter((_, i) => i % 4 === 0 || i === route.length - 1);
  for (const element of scenery) {
    const centre = elementCentre(element);
    let at = 0;
    if (centre) {
      let best = Infinity;
      for (const probe of probes) {
        const d = metresBetween(centre, probe.point);
        if (d < best) {
          best = d;
          at = probe.at;
        }
      }
    }
    const index = Math.min(count - 1, Math.floor(at / chunkM));
    chunks[index]?.scenery.push(element);
  }
  return chunks;
};

/** The chunk refs a parse accepts: whole, ordered from 0, non-overlapping. */
const isChunkRefs = (value: unknown): value is LandscapeBundleChunkRef[] =>
  Array.isArray(value) &&
  value.length > 0 &&
  value.every(
    (ref, i) =>
      isRecord(ref) &&
      ref['index'] === i &&
      typeof ref['fromM'] === 'number' &&
      typeof ref['toM'] === 'number' &&
      ref['toM'] >= ref['fromM'],
  );

/**
 * Tag keys (before any `:`) that no code under `src/` reads: addresses,
 * cross-references and road furniture. Dropping them roughly halves a
 * city course's scenery answer. Everything else is kept verbatim, so a tag a
 * future rule starts reading is still there after a re-bake.
 */
export const BUNDLE_DROPPED_TAG_PREFIXES: ReadonlySet<string> = new Set([
  'access', 'addr', 'attribution', 'check_date', 'condition', 'contact', 'denotation', 'description',
  'ele', 'email', 'fax', 'fixme', 'gnis', 'image', 'lanes', 'leaf_cycle', 'lit', 'massgis', 'maxspeed',
  'note', 'oneway', 'opening_hours', 'operator', 'owner', 'ownership', 'phone', 'ref',
  'sidewalk', 'source', 'survey', 'tiger', 'url', 'website', 'wheelchair', 'wikidata',
  'wikipedia',
]);

/** Six decimals of a degree is about 11 cm: far finer than anything drawn from it. */
const BUNDLE_COORDINATE_DECIMALS = 6;
const SCALE = 10 ** BUNDLE_COORDINATE_DECIMALS;
const round = (value: number): number => Math.round(value * SCALE) / SCALE;
const roundPoint = (point: { lat: number; lon: number }) => ({ lat: round(point.lat), lon: round(point.lon) });

const slimTags = (tags: Record<string, string> | undefined): Record<string, string> | undefined => {
  if (!tags) return undefined;
  const kept = Object.entries(tags).filter(([key]) => !BUNDLE_DROPPED_TAG_PREFIXES.has(key.split(':')[0] ?? key));
  return kept.length > 0 ? Object.fromEntries(kept) : undefined;
};

/** The raw Overpass answer with unread tags dropped and coordinates rounded. */
export const slimOverpassElements = (elements: readonly OverpassElement[]): OverpassElement[] =>
  elements.map((element) => {
    const tags = slimTags(element.tags);
    const slim: OverpassElement = { type: element.type };
    if (element.id !== undefined) slim.id = element.id;
    if (element.lat !== undefined) slim.lat = round(element.lat);
    if (element.lon !== undefined) slim.lon = round(element.lon);
    if (element.bounds) {
      slim.bounds = {
        minlat: round(element.bounds.minlat),
        minlon: round(element.bounds.minlon),
        maxlat: round(element.bounds.maxlat),
        maxlon: round(element.bounds.maxlon),
      };
    }
    if (tags) slim.tags = tags;
    if (element.geometry) slim.geometry = element.geometry.map(roundPoint);
    if (element.members) {
      slim.members = element.members.map((member) => ({
        type: member.type,
        ref: member.ref,
        role: member.role,
        ...(member.geometry ? { geometry: member.geometry.map(roundPoint) } : {}),
      }));
    }
    return slim;
  });

/** Scene points, heights and the terrain lattice keep a tenth of a metre. */
const tenth = (value: number): number => Math.round(value * 10) / 10;
const tenthPoints = <P extends readonly [number, number]>(points: readonly P[]): Array<[number, number]> =>
  points.map(([x, z]) => [tenth(x), tenth(z)]);

/**
 * #1181 — the landscape record with its scene points, heights and terrain
 * lattice rounded to 0.1 m. Unrounded float32 and projected doubles print
 * as 17 digits each; since #1233 a city course's record holds thousands of
 * footprints, which put course 142 at twice the bundle budget.
 */
export const slimLandscapeRecord = (record: SerializedLandscapeRecord): SerializedLandscapeRecord => {
  const { elevation, landCover, built, ...rest } = record;
  const nullable = (v: number | null) => (v === null ? null : tenth(v));
  return {
    ...rest,
    ...(elevation
      ? { elevation: { ...elevation, heights: elevation.heights.map(nullable), water: elevation.water.map(nullable) } }
      : {}),
    ...(landCover ? { landCover: landCover.map((f) => ({ ...f, points: tenthPoints(f.points) })) } : {}),
    ...(built
      ? {
          built: {
            footprints: built.footprints.map((f) => ({
              ...f,
              ...(f.heightM !== undefined ? { heightM: tenth(f.heightM) } : {}),
              points: tenthPoints(f.points),
            })),
            places: built.places.map((p) => ({ ...p, x: tenth(p.x), z: tenth(p.z) })),
            landmarks: built.landmarks.map((l) => ({
              ...l,
              x: tenth(l.x),
              z: tenth(l.z),
              ...(l.heightM !== undefined ? { heightM: tenth(l.heightM) } : {}),
            })),
          },
        }
      : {}),
  };
};

/** Why the client set a bundle aside (test cases 2–4 and the edge cases). */
export type LandscapeBundleRejection =
  | 'missing'
  | 'corrupt'
  | 'schema-newer'
  | 'stale'
  | 'course-mismatch';

export type LandscapeBundleParse =
  | { readonly ok: true; readonly bundle: LandscapeBundleV1 }
  | { readonly ok: false; readonly reason: LandscapeBundleRejection };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isCoordinate = (value: unknown): value is Coordinate =>
  isRecord(value) && Number.isFinite(value['lat']) && Number.isFinite(value['lng']);

const isWaterway = (value: unknown): value is LandscapeBundleWaterway =>
  isRecord(value) &&
  typeof value['gatesKey'] === 'string' &&
  Array.isArray(value['path']) &&
  (value['path'] as unknown[]).every(isCoordinate);

/**
 * Check a fetched file before anything reads it. A newer schema, a bundle
 * past FR7's age limit, one baked for another course, and anything that does
 * not have the v1 shape are all set aside, and the caller goes live.
 */
export const parseLandscapeBundle = (
  raw: unknown,
  expectedCourseId: string,
  now: number = Date.now(),
): LandscapeBundleParse => {
  if (!isRecord(raw)) return { ok: false, reason: 'corrupt' };
  const version = raw['schemaVersion'];
  if (typeof version !== 'number' || !Number.isInteger(version)) return { ok: false, reason: 'corrupt' };
  if (version > LANDSCAPE_BUNDLE_SCHEMA_VERSION) return { ok: false, reason: 'schema-newer' };
  if (version !== LANDSCAPE_BUNDLE_SCHEMA_VERSION) return { ok: false, reason: 'corrupt' };
  const bakedAt = typeof raw['bakedAt'] === 'string' ? Date.parse(raw['bakedAt']) : Number.NaN;
  const waterway = raw['waterway'];
  const landscape = raw['landscape'];
  const shaped =
    typeof raw['courseId'] === 'string' &&
    Number.isFinite(bakedAt) &&
    typeof raw['sourceSha'] === 'string' &&
    typeof raw['coordinatesKey'] === 'string' &&
    Array.isArray(raw['water']) &&
    Array.isArray(raw['scenery']) &&
    Array.isArray(raw['elevation']) &&
    (raw['elevation'] as unknown[]).every((v) => v === null || typeof v === 'number') &&
    (waterway === null || isWaterway(waterway)) &&
    (landscape === null || (isRecord(landscape) && typeof landscape['key'] === 'string')) &&
    (raw['chunks'] === undefined || isChunkRefs(raw['chunks']));
  if (!shaped) return { ok: false, reason: 'corrupt' };
  if (raw['courseId'] !== expectedCourseId) return { ok: false, reason: 'course-mismatch' };
  if (now - bakedAt > LANDSCAPE_BUNDLE_MAX_AGE_MS) return { ok: false, reason: 'stale' };
  return { ok: true, bundle: raw as unknown as LandscapeBundleV1 };
};

/** The repository whose Pages site serves the bundles (#1764 Phase 4). */
export const LANDSCAPE_BUNDLE_SITE = 'virtualrow-data';

/**
 * Where bundles are served: by the virtualrow-data Pages site, beside the
 * deploy's own site, so the production app (`/virtualrow/app/`) and the dev
 * tree (`/virtualrow/dev/`) read the same files at
 * `/virtualrow-data/landscape/v1/`. A build at the root (local dev,
 * Playwright) looks under `/landscape/v1/`, where nothing is served unless a
 * spec routes it, so every course goes live as before.
 */
export const landscapeBundleBaseUrl = (baseUrl: string = import.meta.env.BASE_URL ?? '/'): string => {
  const trimmed = baseUrl.replace(/\/+$/, '');
  const deployTree = /\/(app|dev)$/;
  const parent = deployTree.test(trimmed)
    ? `${trimmed.replace(deployTree, '').replace(/\/[^/]*$/, '')}/${LANDSCAPE_BUNDLE_SITE}`
    : trimmed;
  return `${parent}/landscape/v${LANDSCAPE_BUNDLE_SCHEMA_VERSION}/`;
};

export const landscapeBundleUrl = (courseId: string, baseUrl?: string): string =>
  `${landscapeBundleBaseUrl(baseUrl)}${encodeURIComponent(courseId)}.json`;

/** Where a chunked course's chunk `index` is served, beside its bundle. */
export const landscapeBundleChunkUrl = (courseId: string, index: number, baseUrl?: string): string =>
  `${landscapeBundleBaseUrl(baseUrl)}${encodeURIComponent(courseId)}.c${index}.json`;

export type LandscapeBundleChunkParse =
  | { readonly ok: true; readonly chunk: LandscapeBundleChunk }
  | { readonly ok: false; readonly reason: 'corrupt' | 'schema-newer' | 'course-mismatch' };

/** A chunk is used only with the bundle it was baked with: same course, same line, same index. */
export const parseLandscapeBundleChunk = (
  raw: unknown,
  bundle: Pick<LandscapeBundleV1, 'courseId' | 'coordinatesKey'>,
  index: number,
): LandscapeBundleChunkParse => {
  if (!isRecord(raw)) return { ok: false, reason: 'corrupt' };
  const version = raw['schemaVersion'];
  if (typeof version !== 'number') return { ok: false, reason: 'corrupt' };
  if (version > LANDSCAPE_BUNDLE_SCHEMA_VERSION) return { ok: false, reason: 'schema-newer' };
  if (version !== LANDSCAPE_BUNDLE_SCHEMA_VERSION || !Array.isArray(raw['scenery'])) return { ok: false, reason: 'corrupt' };
  if (raw['courseId'] !== bundle.courseId || raw['coordinatesKey'] !== bundle.coordinatesKey || raw['index'] !== index) {
    return { ok: false, reason: 'course-mismatch' };
  }
  return { ok: true, chunk: raw as unknown as LandscapeBundleChunk };
};
