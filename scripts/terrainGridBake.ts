// `terrain-heightmap` — bake a course's terrain file (`src/lib/adapters/terrainGrid.ts`).

import type { Coordinate } from '../src/lib/types/index';
import type { OverpassElement } from '../src/lib/adapters/routeEnrichmentService';
import { corridorPolyline } from '../src/lib/adapters/routeEnrichmentService';
import { LANDSCAPE_REACH_M, distanceToCourse, latticeAt, routeFrame, type ElevationLattice } from '../src/lib/adapters/landscapeArea';
import { cliffHeightOf, smoothWaterLevels, waterSamplesFor, WATER_FLAT_M } from '../src/lib/adapters/landscapeService';
import {
  HIGH_RELIEF_M, OUTER_REACH_M, TERRAIN_DATASET, TERRAIN_GRID_BUDGET_GZ_BYTES, TERRAIN_HEIGHT_STEP_M, TERRAIN_GRID_SCHEMA_VERSION, packTerrainGrid, type PackedCliff, type PackedTerrainGrid, type TerrainGridFile,
} from '../src/lib/adapters/terrainGrid';
import { latLngToMeters } from '../src/lib/utils/geoUtils';
import type { HeightSampler } from './glo30';
import { gzBytes, serializeBundleFile } from './landscapeBundlePack';

export const NEAR_SPACING_M = 30;
export const FAR_SPACING_M = 90;
/** How far out the 30 m grid reaches: the first that fits the budget. */
export const NEAR_REACHES_M = [800, 600, 400, 250] as const;
/** A course too long for its far grid at 90 m takes a coarser one. */
const FAR_SPACINGS_M = [FAR_SPACING_M, 127, 180] as const;
/** The grid out to 5 km, on courses with high relief. */
export const OUTER_SPACING_M = 250;

/**
 * The dataset is a surface model: houses and lone trees stand on it as humps
 * one or two cells wide. The lowest of each point's neighbourhood, then the
 * highest of those, takes them off and leaves wider hills as they are.
 */
export const withoutHumps = (heights: ArrayLike<number>, cols: number, rows: number): Float32Array => {
  const pass = (from: ArrayLike<number>, pick: (a: number, b: number) => number): Float32Array =>
    Float32Array.from({ length: cols * rows }, (_, i) => {
      if (!Number.isFinite(from[i]!)) return NaN;
      const c = i % cols;
      const r = Math.floor(i / cols);
      let best = from[i]!;
      for (let j = Math.max(0, r - 1); j <= Math.min(rows - 1, r + 1); j += 1) {
        for (let k = Math.max(0, c - 1); k <= Math.min(cols - 1, c + 1); k += 1) {
          const v = from[j * cols + k]!;
          if (Number.isFinite(v)) best = pick(best, v);
        }
      }
      return best;
    });
  return pass(pass(heights, Math.min), Math.max);
};

/** The middle one of nine heights round a point of a coarse lattice: a tower there does not make a hill. */
const middleOf = async (sample: HeightSampler, lat: number, lng: number, lattice: ElevationLattice): Promise<number> => {
  const around: number[] = [];
  for (const j of [-1, 0, 1]) for (const i of [-1, 0, 1]) around.push(await sample(lat + (j * lattice.dLat) / 3, lng + (i * lattice.dLng) / 3));
  return around.sort((a, b) => a - b)[4]!;
};

/** Overpass: the cliffs within the landscape's reach. */
export const buildCliffQuery = (coordinates: Coordinate[]): string =>
  `[out:json][timeout:180];way["natural"="cliff"](around:${LANDSCAPE_REACH_M},${corridorPolyline(coordinates)});out geom qt;`;

/** Its answer as the file keeps it, to about a metre. */
export const packCliffs = (elements: readonly OverpassElement[]): PackedCliff[] =>
  elements.flatMap(({ tags, geometry = [] }) => {
    if (tags?.['natural'] !== 'cliff' || geometry.length < 2) return [];
    const heightM = cliffHeightOf(tags);
    return [{ line: geometry.flatMap((p) => [Number(p.lat.toFixed(5)), Number(p.lon.toFixed(5))]), ...(heightM === undefined ? {} : { heightM }) }];
  });

/** The highest point of a packed grid, metres over the water. */
const highestOf = (grid: PackedTerrainGrid): number => {
  let step = 0;
  let high = 0;
  for (const d of grid.heights) {
    step += d;
    high = Math.max(high, step);
  }
  return high * TERRAIN_HEIGHT_STEP_M;
};

export const bakeTerrainGrid = async (
  courseId: string,
  coordinates: Coordinate[],
  sample: HeightSampler,
  options: { sourceSha: string; cliffs?: readonly PackedCliff[] | undefined; bakedAt?: string; budget?: number },
): Promise<TerrainGridFile> => {
  const frame = routeFrame(coordinates);
  if (!frame) throw new Error(`course ${courseId}: no line`);
  const waterPoints = waterSamplesFor(frame);
  const levels = new Float32Array(waterPoints.length);
  for (const [i, p] of waterPoints.entries()) levels[i] = await sample(p.lat, p.lng);
  const smooth = smoothWaterLevels(levels);
  const water = waterPoints.map((p, i) => ({ ...latLngToMeters(p.lat, p.lng, frame.origin.lat, frame.origin.lng), level: smooth[i] ?? 0 }));

  const gridFor = async (lattice: ElevationLattice) => {
    const absolute = new Float32Array(lattice.cols * lattice.rows).fill(NaN);
    for (let i = 0; i < absolute.length; i += 1) {
      if (!lattice.inside[i]) continue;
      const lat = (lattice.lat0Index + Math.floor(i / lattice.cols)) * lattice.dLat;
      const lng = (lattice.lng0Index + (i % lattice.cols)) * lattice.dLng;
      absolute[i] = lattice.spacingM <= NEAR_SPACING_M ? await sample(lat, lng) : await middleOf(sample, lat, lng, lattice);
    }
    const ground = lattice.spacingM <= NEAR_SPACING_M ? withoutHumps(absolute, lattice.cols, lattice.rows) : absolute;
    const heights = ground.map((h, i) => {
      if (!Number.isFinite(h)) return NaN;
      const lat = (lattice.lat0Index + Math.floor(i / lattice.cols)) * lattice.dLat;
      const lng = (lattice.lng0Index + (i % lattice.cols)) * lattice.dLng;
      const m = latLngToMeters(lat, lng, frame.origin.lat, frame.origin.lng);
      if (distanceToCourse(frame, m.x, m.y) <= WATER_FLAT_M) return 0;
      let level = 0;
      let best = Infinity;
      for (const w of water) {
        const d = (w.x - m.x) ** 2 + (w.y - m.y) ** 2;
        if (d < best) {
          best = d;
          level = w.level;
        }
      }
      return h - level;
    });
    return packTerrainGrid(lattice, heights);
  };

  const budget = options.budget ?? TERRAIN_GRID_BUDGET_GZ_BYTES;
  let outer: PackedTerrainGrid | undefined;
  for (const farSpacing of FAR_SPACINGS_M) {
    const far = await gridFor(latticeAt(frame, farSpacing));
    if (!outer && highestOf(far) >= HIGH_RELIEF_M) outer = await gridFor(latticeAt(frame, OUTER_SPACING_M, OUTER_REACH_M));
    for (const reach of NEAR_REACHES_M) {
      const near = await gridFor(latticeAt(frame, NEAR_SPACING_M, reach));
      const file: TerrainGridFile = {
        schemaVersion: TERRAIN_GRID_SCHEMA_VERSION, courseId, sourceSha: options.sourceSha, bakedAt: options.bakedAt ?? new Date().toISOString(), dataset: TERRAIN_DATASET, far, near,
        ...(outer ? { outer } : {}),
        ...(options.cliffs ? { cliffs: options.cliffs } : {}),
      };
      if (gzBytes(serializeBundleFile(file)) <= budget) return file;
    }
  }
  throw new Error(`course ${courseId}: terrain does not fit ${budget} bytes`);
};
