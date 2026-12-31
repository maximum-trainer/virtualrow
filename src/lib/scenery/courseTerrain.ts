/**
 * `terrain-heightmap` — the terrain of a laid-out course: the same curve,
 * shores and basins the engine draws its water and bank strips from.
 */
import type { ElevationGrid } from '../adapters/landscapeService';
import { OUTER_REACH_M } from '../adapters/terrainGrid';
import type { PerformanceMode } from '../domain/performanceTier';
import type { RouteCurve } from '../renderer/math/curve';
import { treelineM } from '../renderer/plan/highland';
import { basinsForCurve } from '../renderer/plan/basinFootprint';
import { bridgeParallelLegs, islandLand } from '../renderer/plan/parallelLegs';
import type { WaterEdges } from '../renderer/plan/waterStrip';
import type { CliffLine } from './cliffs';
import { LandCoverClass, type LandCoverMask } from './landCoverMask';
import { terrainSteps, type Terrain } from './terrain';
import { finish, type TerrainLake } from './terrainField';
import { courseShore, type FrontLiftAt } from './terrainShore';

export interface CourseTerrainInput {
  readonly grid: ElevationGrid | null | undefined;
  readonly curve: RouteCurve;
  readonly edgesForProgress: (progress: number) => WaterEdges;
  readonly reliefForProgress?: ((progress: number) => number) | undefined;
  readonly landSide?: 'left' | 'right' | undefined;
  /** `waterfront` — metres a built edge lifts the bank, `shoreM` in from the water. */
  readonly frontLiftAt?: FrontLiftAt | undefined;
  readonly lakes: ReadonlyArray<{ outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] }>;
  readonly mask?: LandCoverMask | null | undefined;
  /** `terrain-cliffs` — the map's cliffs. */
  readonly cliffs?: readonly CliffLine[] | undefined;
  /** The course's latitude and its heights over the sea, for the treeline. */
  readonly latitude?: number | undefined;
  readonly elevations?: readonly number[] | undefined;
  readonly tier: PerformanceMode;
}

const seaOf = (mask: LandCoverMask | null | undefined): ((x: number, z: number) => boolean) | undefined =>
  mask?.classesPresent.includes(LandCoverClass.sea)
    ? (x, z) => {
        const i = Math.floor((x - mask.originX) / mask.texelM);
        const j = Math.floor((z - mask.originZ) / mask.texelM);
        return i >= 0 && j >= 0 && i < mask.width && j < mask.height && ((mask.data[j * mask.width + i] ?? 0) & 15) === LandCoverClass.sea;
      }
    : undefined;

const median = (values: readonly number[] = []): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;

/** The grids as the field reads them: the one that reaches furthest, with the finer ones inside it. */
const outermost = ({ outer, ...grid }: ElevationGrid): ElevationGrid => (outer ? { ...outer, near: grid } : grid);

export function* courseTerrainSteps(input: CourseTerrainInput): Generator<void, Terrain | null, void> {
  if (!input.grid?.complete || input.curve.length < 2) return null;
  const edgesForProgress = bridgeParallelLegs(input.curve, input.edgesForProgress, { isLand: islandLand([...input.lakes]) }).edgesForProgress;
  yield;
  const lakes: readonly TerrainLake[] = input.lakes;
  return yield* terrainSteps({
    grid: outermost(input.grid),
    ...(input.grid.outer ? { reachM: OUTER_REACH_M } : {}),
    shore: courseShore({
      curve: input.curve,
      edgesForProgress,
      reliefForProgress: input.reliefForProgress,
      landSide: input.landSide,
      frontLiftAt: input.frontLiftAt,
      basins: basinsForCurve(input.curve, { edgesForProgress }),
    }),
    lakes,
    sea: seaOf(input.mask),
    cliffs: input.cliffs,
    ...(input.latitude === undefined ? {} : { treelineY: treelineM(input.latitude) - median(input.elevations) }),
    tier: input.tier,
  });
}

export const planCourseTerrain = (input: CourseTerrainInput): Terrain | null => finish(courseTerrainSteps(input));
