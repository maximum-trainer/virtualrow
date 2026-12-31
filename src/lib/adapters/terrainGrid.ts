/**
 * `terrain-heightmap` — a course's own terrain file, `<courseId>.terrain.json`
 * beside its landscape bundle: Copernicus GLO-30 heights over the water, on a
 * 30 m grid near the course and a 90 m one out to the landscape's reach.
 *
 * A file of its own, with its own version and budget, so existing bundles
 * stay as they are and a client that finds none keeps the bundle's grid.
 * `scripts/terrainGridBake.ts` writes it. See docs/landscape-bundles.md.
 */
import type { Coordinate } from '../types/index';
import { landscapeBundleBaseUrl } from './landscapeBundle';
import { latticeSceneXZ } from './landscapeArea';
import type { ElevationGrid, LandCoverFeature, ScenePoint } from './landscapeService';
import { latLngToMeters } from '../utils/geoUtils';

export const TERRAIN_GRID_SCHEMA_VERSION = 1;
/** The most one course's terrain file may take on the wire, gzipped. */
export const TERRAIN_GRID_BUDGET_GZ_BYTES = 100 * 1024;
export const TERRAIN_DATASET = 'GLO-30';
/** Land that rises this far over the water within the landscape's reach makes a high-relief course: it is drawn out to {@link OUTER_REACH_M}. */
export const HIGH_RELIEF_M = 250;
/** How far a high-relief course's land reaches: the camera's far plane. */
export const OUTER_REACH_M = 5000;
/** Heights are stored in steps of this, metres. */
export const TERRAIN_HEIGHT_STEP_M = 0.25;

/** One lattice of heights. Row 0 is the southernmost; a point is at `(index0 + n) * d` degrees. */
export interface PackedTerrainGrid {
  readonly spacingM: number;
  readonly dLat: number;
  readonly dLng: number;
  readonly lat0Index: number;
  readonly lng0Index: number;
  readonly cols: number;
  readonly rows: number;
  /** Runs of known points: row, first column, count, three numbers a run. */
  readonly runs: readonly number[];
  /** Each known point's height over the water in {@link TERRAIN_HEIGHT_STEP_M}, as the difference from the one before. */
  readonly heights: readonly number[];
}

export interface TerrainGridFile {
  readonly schemaVersion: 1;
  readonly courseId: string;
  readonly bakedAt: string;
  /** The bundle's `sourceSha` when this was baked: another one, and the bake runs again. */
  readonly sourceSha: string;
  readonly dataset: typeof TERRAIN_DATASET;
  /** Out to the landscape's reach. */
  readonly far: PackedTerrainGrid;
  /** Near the course. */
  readonly near: PackedTerrainGrid;
  /** On a high-relief course: out to {@link OUTER_REACH_M}, coarser. */
  readonly outer?: PackedTerrainGrid;
  /** `terrain-cliffs` — OSM's `natural=cliff` ways; absent when the bake could not ask for them. */
  readonly cliffs?: readonly PackedCliff[];
}

export interface PackedCliff {
  /** Latitude, longitude, latitude, longitude, … with the low ground on the right. */
  readonly line: readonly number[];
  readonly heightM?: number;
}

export const terrainGridUrl = (courseId: string, baseUrl?: string): string =>
  `${landscapeBundleBaseUrl(baseUrl)}${encodeURIComponent(courseId)}.terrain.json`;

/** `heights` (row-major, NaN where not known) as the file keeps them. */
export const packTerrainGrid = (
  lattice: Omit<PackedTerrainGrid, 'runs' | 'heights'>,
  heights: ArrayLike<number>,
): PackedTerrainGrid => {
  const runs: number[] = [];
  const packed: number[] = [];
  let before = 0;
  for (let row = 0; row < lattice.rows; row += 1) {
    let start = -1;
    for (let col = 0; col <= lattice.cols; col += 1) {
      const h = col < lattice.cols ? heights[row * lattice.cols + col]! : NaN;
      if (Number.isFinite(h)) {
        if (start < 0) start = col;
        const step = Math.round(h / TERRAIN_HEIGHT_STEP_M);
        packed.push(step - before);
        before = step;
      } else if (start >= 0) {
        runs.push(row, start, col - start);
        start = -1;
      }
    }
  }
  const { spacingM, dLat, dLng, lat0Index, lng0Index, cols, rows } = lattice;
  return { spacingM, dLat, dLng, lat0Index, lng0Index, cols, rows, runs, heights: packed };
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const isInteger = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);
/** No course needs a side or a grid larger than this; a corrupt file must not allocate one. */
const MAX_POINTS = 4_000_000;
/** No grid is coarser than this, degrees, and no land higher, metres: a damaged file must not set the size of the layout's work. */
const MAX_STEP_DEG = 0.1;
const MAX_HEIGHT_M = 9000;

const isPackedGrid = (v: unknown): v is PackedTerrainGrid => {
  if (!isRecord(v)) return false;
  const { cols, rows, runs, heights, dLat, dLng } = v;
  if (![v['spacingM'], v['dLat'], v['dLng']].every((n) => typeof n === 'number' && n > 0 && Number.isFinite(n))) return false;
  if (Number(dLat) > MAX_STEP_DEG || Number(dLng) > MAX_STEP_DEG) return false;
  if (!isInteger(v['lat0Index']) || !isInteger(v['lng0Index']) || !isInteger(cols) || !isInteger(rows)) return false;
  if (cols < 2 || rows < 2 || cols * rows > MAX_POINTS) return false;
  if (!Array.isArray(runs) || !runs.every(isInteger) || runs.length % 3 !== 0 || !Array.isArray(heights) || !heights.every(isInteger)) return false;
  let height = 0;
  for (const step of heights) {
    height += step;
    if (Math.abs(height) * TERRAIN_HEIGHT_STEP_M > MAX_HEIGHT_M) return false;
  }
  let count = 0;
  for (let k = 0; k < runs.length; k += 3) {
    const [row, start, n] = [Number(runs[k]), Number(runs[k + 1]), Number(runs[k + 2])];
    if (row < 0 || row >= rows || start < 0 || n < 1 || start + n > cols) return false;
    count += n;
  }
  return count === heights.length && count > 0;
};

const isPackedCliff = (v: unknown): v is PackedCliff =>
  isRecord(v) && Array.isArray(v['line']) && v['line'].length >= 4 && v['line'].length % 2 === 0 && v['line'].every(Number.isFinite) &&
  (v['heightM'] === undefined || (typeof v['heightM'] === 'number' && v['heightM'] > 0));

const isTerrainGridFile = (raw: unknown): raw is TerrainGridFile =>
  isRecord(raw) &&
  raw['schemaVersion'] === TERRAIN_GRID_SCHEMA_VERSION &&
  typeof raw['courseId'] === 'string' &&
  typeof raw['bakedAt'] === 'string' &&
  typeof raw['sourceSha'] === 'string' &&
  raw['dataset'] === TERRAIN_DATASET &&
  isPackedGrid(raw['far']) &&
  isPackedGrid(raw['near']) &&
  (raw['outer'] === undefined || isPackedGrid(raw['outer'])) &&
  (raw['cliffs'] === undefined || (Array.isArray(raw['cliffs']) && raw['cliffs'].every(isPackedCliff)));

/** The file, checked; null for another course's, another version or anything malformed. */
export const parseTerrainGrid = (raw: unknown, courseId: string): TerrainGridFile | null =>
  isTerrainGridFile(raw) && raw.courseId === courseId ? raw : null;

const unpack = (grid: PackedTerrainGrid, origin: Coordinate): ElevationGrid => {
  const heights = new Float32Array(grid.cols * grid.rows).fill(NaN);
  let step = 0;
  let next = 0;
  for (let k = 0; k < grid.runs.length; k += 3) {
    const from = grid.runs[k]! * grid.cols + grid.runs[k + 1]!;
    for (let i = from; i < from + grid.runs[k + 2]!; i += 1) {
      step += grid.heights[next]!;
      next += 1;
      heights[i] = step * TERRAIN_HEIGHT_STEP_M;
    }
  }
  return { ...latticeSceneXZ(grid, origin), spacingM: grid.spacingM, cols: grid.cols, rows: grid.rows, heights, complete: true };
};

/** Whether the grid knows the ground at every point of the line: a course moved since the bake is not covered. */
const covers = (grid: PackedTerrainGrid, line: readonly Coordinate[]): boolean => {
  const known = new Set<number>();
  for (let k = 0; k < grid.runs.length; k += 3) {
    const from = grid.runs[k]! * grid.cols + grid.runs[k + 1]!;
    for (let i = from; i < from + grid.runs[k + 2]!; i += 1) known.add(i);
  }
  return line.every(({ lat, lng }) => {
    const row = Math.round(lat / grid.dLat) - grid.lat0Index;
    const col = Math.round(lng / grid.dLng) - grid.lng0Index;
    return col >= 0 && col < grid.cols && known.has(row * grid.cols + col);
  });
};

/** The file's grids in the scene of a route whose origin is `origin`; null when the file is of another line. */
export const terrainElevation = (file: TerrainGridFile, origin: Coordinate, line: readonly Coordinate[]): ElevationGrid | null =>
  covers(file.far, line)
    ? { ...unpack(file.far, origin), near: unpack(file.near, origin), ...(file.outer ? { outer: unpack(file.outer, origin) } : {}) }
    : null;

/** The file's cliffs in the same scene, as the land cover has them; null when it has no answer about cliffs. */
export const terrainCliffs = (file: TerrainGridFile, origin: Coordinate): LandCoverFeature[] | null =>
  file.cliffs?.map(({ line, heightM }) => ({
    kind: 'cliff',
    shape: 'line',
    points: Array.from({ length: line.length / 2 }, (_, k): ScenePoint => {
      const m = latLngToMeters(line[k * 2]!, line[k * 2 + 1]!, origin.lat, origin.lng);
      return [m.x, -m.y];
    }),
    ...(heightM === undefined ? {} : { heightM }),
  })) ?? null;
