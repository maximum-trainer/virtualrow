/**
 * `seen-buildings` — a course's own buildings file, `<courseId>.buildings.json`
 * beside its landscape bundle: every building a rower sees, with what the map
 * says of it and what the bake worked out (`scripts/bundleBuildings.ts`).
 *
 * The bundle holds its buildings one object each, and a city's budget ends
 * after about a thousand. Here they are columns of small numbers: Hamburg's
 * 7,005 take 153 kB gzipped where the bundle's form takes 324. A file of its
 * own, with its own version and budget, so bundles stay as they are and a
 * client that finds none draws the bundle's. See docs/landscape-bundles.md.
 *
 * The app only reads the file; the bake writes it (`scripts/courseBuildingsPack.ts`),
 * and the format both follow is `types/courseBuildings.ts`.
 */
import type { PerformanceMode } from '../domain/performanceTier';
import type { Coordinate } from '../types/index';
import { latLngToMeters } from '../utils/geoUtils';
import type { StretchCourse, StretchRun } from '../scenery/seenStretches';
import { landscapeBundleBaseUrl } from './landscapeBundle';
import type { BuildingFacts, BuiltFootprint, Landscape, ScenePoint } from '../types/landscape';
import {
  CORNER_STEP_M,
  COURSE_BUILDINGS_SCHEMA_VERSION,
  FACT_KEYS,
  HEIGHT_STEP_M,
  SHORE_BEARING_STEP_DEG,
  type CourseBuildingsFile,
} from '../types/courseBuildings';

export { COURSE_BUILDINGS_SCHEMA_VERSION };
export type { CourseBuildingsFile, CourseBuildingsHead, CourseBuildingStretches } from '../types/courseBuildings';

export const courseBuildingsUrl = (courseId: string, baseUrl?: string): string =>
  `${landscapeBundleBaseUrl(baseUrl)}${encodeURIComponent(courseId)}.buildings.json`;

type Json = Record<string, unknown>;
const isRecord = (v: unknown): v is Json => typeof v === 'object' && v !== null && !Array.isArray(v);
const isNumbers = (v: unknown, length?: number): v is number[] =>
  Array.isArray(v) && (length === undefined || v.length === length) && v.every((n) => typeof n === 'number' && Number.isFinite(n));
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((s) => typeof s === 'string');
/** No course has more; a damaged file must not allocate them. */
const MAX_BUILDINGS = 100_000;

const isFactColumn = (v: unknown, buildings: number): boolean => {
  if (!Array.isArray(v) || v.length !== 2) return false;
  const [which, values]: unknown[] = v;
  return isNumbers(which) && Array.isArray(values) && values.length === which.length
    && which.every((i) => Number.isInteger(i) && i >= 0 && i < buildings)
    && values.every((value) => typeof value === 'string' || typeof value === 'number' || value === true);
};

const isHeaded = (raw: Json): boolean => {
  const origin = raw['origin'];
  return ['courseId', 'coordinatesKey', 'bakedAt', 'sourceSha'].every((key) => typeof raw[key] === 'string')
    && isRecord(origin) && Number.isFinite(origin['lat']) && Number.isFinite(origin['lng']);
};

const isCounts = (v: unknown, least: number, length?: number): v is number[] =>
  isNumbers(v, length) && v.every((n) => Number.isInteger(n) && n >= least && n <= MAX_STRETCHES);
/** No course has more stretches; a damaged file must not walk them. */
const MAX_STRETCHES = 10_000;

/** Absent, or runs that add up: a count each building, and a gap and a length each run. */
const isStretches = (v: unknown, buildings: number): boolean => {
  if (v === undefined) return true;
  if (!isRecord(v)) return false;
  const { stretchM, courseM, runs, first, length } = v;
  if (typeof stretchM !== 'number' || !(stretchM > 0) || typeof courseM !== 'number' || !(courseM > 0) || !Number.isFinite(courseM)) return false;
  if (!isCounts(runs, 0, buildings)) return false;
  const total = runs.reduce((sum, n) => sum + n, 0);
  return isCounts(first, 0, total) && isCounts(length, 1, total);
};

const isBuildingsFile = (raw: unknown): raw is CourseBuildingsFile => {
  if (!isRecord(raw) || raw['schemaVersion'] !== COURSE_BUILDINGS_SCHEMA_VERSION || !isHeaded(raw)) return false;
  const { kinds, kind, corners, xy, facts } = raw;
  if (!isStrings(kinds) || !isNumbers(kind) || kind.length > MAX_BUILDINGS) return false;
  const n = kind.length;
  if (!kind.every((k) => kinds[k] !== undefined)) return false;
  if (!['height', 'seen', 'shore', 'shoreBearing'].every((key) => isNumbers(raw[key], n))) return false;
  if (!isNumbers(corners, n) || !corners.every((c) => Number.isInteger(c) && c > 0)) return false;
  if (!isNumbers(xy, 2 * corners.reduce((sum, c) => sum + c, 0))) return false;
  return isRecord(facts) && Object.values(facts).every((column) => isFactColumn(column, n)) && isStretches(raw['stretches'], n);
};

/** A fetched file, checked; null when this app cannot read it or it is another course's. */
export const parseCourseBuildings = (raw: unknown, courseId: string): CourseBuildingsFile | null =>
  isBuildingsFile(raw) && raw.courseId === courseId ? raw : null;

/** Each building's rarer facts, by its place in the file. */
const factsOf = (file: CourseBuildingsFile): BuildingFacts[] => {
  const facts = file.kind.map((): BuildingFacts => ({}));
  for (const key of FACT_KEYS) {
    const [which = [], values = []] = file.facts[key] ?? [];
    which.forEach((i, k) => Object.assign(facts[i]!, { [key]: values[k] }));
  }
  return facts;
};

const cornersOf = (file: CourseBuildingsFile, eastM: number, southM: number): ScenePoint[][] => {
  let [x, z, next] = [0, 0, 0];
  return file.corners.map((count) =>
    Array.from({ length: count }, (): ScenePoint => {
      x += file.xy[next]!;
      z += file.xy[next + 1]!;
      next += 2;
      return [x * CORNER_STEP_M + eastM, z * CORNER_STEP_M + southM];
    }),
  );
};

/** `seen-stretches` — how the file's stretches lie on its course; null in a file without them. */
export const courseBuildingStretches = (file: CourseBuildingsFile): StretchCourse | null =>
  file.stretches ? { stretchM: file.stretches.stretchM, courseM: file.stretches.courseM } : null;

/** Each building's runs of stretches, by its place in the file; empty without them. */
const stretchesOf = (file: CourseBuildingsFile): StretchRun[][] => {
  const { stretches } = file;
  if (!stretches) return [];
  let next = 0;
  return stretches.runs.map((count) => {
    let end = 0;
    return Array.from({ length: count }, (): StretchRun => {
      const from = end + stretches.first[next]!;
      const run: StretchRun = [from, stretches.length[next]!];
      end = from + run[1];
      next += 1;
      return run;
    });
  });
};

/** The file's buildings in the scene of a route whose origin is `origin`. */
export const courseBuildingsIn = (file: CourseBuildingsFile, origin: Coordinate): BuiltFootprint[] => {
  const from = latLngToMeters(file.origin.lat, file.origin.lng, origin.lat, origin.lng);
  const outlines = cornersOf(file, from.x, from.y === 0 ? 0 : -from.y);
  const facts = factsOf(file);
  const stretches = stretchesOf(file);
  return file.kind.map((kind, i) => {
    const runs = stretches[i] ?? [];
    const height = file.height[i]!;
    const seen = file.seen[i]!;
    const shore = file.shore[i]!;
    return {
      kind: file.kinds[kind]!,
      ...(height === 0 ? {} : { heightM: Math.abs(height) * HEIGHT_STEP_M }),
      ...(height < 0 ? { heightGuessed: true as const } : {}),
      ...(seen > 0 ? { seenDeg2: seen } : {}),
      ...(shore < 0 ? {} : { shoreM: shore, shoreBearing: file.shoreBearing[i]! * SHORE_BEARING_STEP_DEG }),
      ...facts[i],
      ...(runs.length > 0 ? { seenStretches: runs } : {}),
      points: outlines[i]!,
    };
  });
};

/**
 * The smallest a building must be seen to stand on a tier, square degrees: 1 is
 * about 36 x 36 pixels of a 4K frame. The far crumbs of a city cost the lower
 * tiers draws for a few pixels each.
 */
export const SEEN_MIN_DEG2: Readonly<Record<PerformanceMode, number>> = { basic: 3, low: 1.6, medium: 0.8, high: 0.4, 'extra-high': 0.2, ultra: 0 };

const withThem = new WeakMap<Landscape, Map<number, Landscape>>();

/**
 * The landscape with its course's own buildings in the bundle's place, as many
 * as `tier` draws, when `on` and there are any. One landscape always gives the
 * same object a tier: the route cache matches landscapes by identity.
 */
export const landscapeWithBuildings = <T extends Landscape | null | undefined>(landscape: T, on: boolean, tier: PerformanceMode = 'ultra'): T | Landscape => {
  if (!on || !landscape?.buildings || !landscape.built.data) return landscape;
  const least = SEEN_MIN_DEG2[tier];
  const made = withThem.get(landscape) ?? new Map<number, Landscape>();
  withThem.set(landscape, made);
  const known = made.get(least);
  if (known) return known;
  const { built } = landscape;
  const footprints = landscape.buildings.filter((f) => (f.seenDeg2 ?? Infinity) >= least);
  const result: Landscape = { ...landscape, built: { ...built, data: { ...landscape.built.data, footprints } } };
  made.set(least, result);
  return result;
};
