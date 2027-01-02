/**
 * #764 FR5 — the kit trees and tree blocks inside the real woods near the
 * course, each stood on the ground under it. Moved out of the course layout
 * (`src/lib/ui/sceneryRoute.ts`) as one stage with its own inputs.
 */

import type { ElevationGrid, LandCoverFeature, ScenePoint } from '../types/landscape';
import { getTerrainReliefForProgress, type TerrainProfile } from '../scene/terrainProfile';
import type { PerformanceMode } from '../scene/constants';
import { landformSurfaceAt, nearestAlongCourse, type ReliefPlacement } from './horizonRelief';
import { heightAt } from '../utils/elevationGrid';
import type { TreeClimate } from './treeClimate';
import { WOODLAND_BLOCK_BUDGET, WOODLAND_BLOCK_M, WOODLAND_BLOCK_MAX_FALL_M, planWoodlandBlocks } from './woodlandBlockPlan';
import { WOODLAND_TREE_BUDGET, planWoodlandTrees } from './woodlandTreePlan';

export interface WoodlandPlantingInput {
  readonly features: readonly LandCoverFeature[];
  readonly course: readonly ScenePoint[];
  /** The route profile's tree density, 0..1. */
  readonly density: number;
  /** The kit tree models of the profile's species. */
  readonly regionTrees: readonly string[];
  readonly tier: PerformanceMode;
  readonly routeId: string;
  readonly climate: TreeClimate | undefined;
  readonly woodlandStands: boolean;
  /** The real terrain, null where the map has none. */
  readonly grid: ElevationGrid | null;
  /** The kit landforms planned over the land. */
  readonly reliefPlacements: readonly ReliefPlacement[];
  /** `wood-drawn-ground`: the bank relief the scene draws; null without the flag. */
  readonly drawnTerrain: TerrainProfile | null;
  /** `terrain-heightmap`: the drawn ground, the only one that counts where there is terrain. */
  readonly groundHeightAt?: ((x: number, z: number) => number) | undefined;
}

/** A kit model placed in scene metres. */
export interface WoodlandKitPlacement {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw: number;
  readonly scale: number;
}

export interface WoodlandPlanting {
  readonly placements: readonly WoodlandKitPlacement[];
  readonly trees: number;
  readonly blocks: number;
}

const courseLength = (course: readonly ScenePoint[]): number => {
  let metres = 0;
  for (let i = 1; i < course.length; i += 1) {
    const [x0, z0] = course[i - 1]!;
    const [x1, z1] = course[i]!;
    metres += Math.hypot(x1 - x0, z1 - z0);
  }
  return metres;
};

/**
 * The ground a tree stands on: the DEM sample (or, with `wood-drawn-ground`,
 * the bank relief at the nearest point of the course), raised to any kit
 * landform over that spot so a tree on a hill stands on it, not inside it.
 */
const groundUnderFor = (input: WoodlandPlantingInput): ((x: number, z: number) => number) => {
  const { grid, reliefPlacements, drawnTerrain, course } = input;
  const lengthM = courseLength(course);
  const drawnBankAt = (x: number, z: number): number =>
    drawnTerrain && drawnTerrain.relief.length > 0 && lengthM > 0
      ? Math.max(0, getTerrainReliefForProgress(drawnTerrain, nearestAlongCourse(course, x, z).along / lengthM))
      : 0;
  return (x, z) => {
    const landform = landformSurfaceAt(reliefPlacements, x, z);
    if (drawnTerrain) return Math.max(drawnBankAt(x, z), landform);
    const dem = grid ? heightAt(grid, x, z) : NaN;
    return Math.max(Number.isFinite(dem) ? Math.max(0, dem) : 0, landform);
  };
};

export const plantWoodland = (input: WoodlandPlantingInput): WoodlandPlanting => {
  const woodTrees = planWoodlandTrees({
    features: input.features,
    course: input.course,
    density: input.density,
    regionTrees: input.regionTrees,
    max: WOODLAND_TREE_BUDGET[input.tier],
    // #965 FR4/FR5 — one route plants the same stand every session;
    // two routes plant visibly different ones (seeded jitter + density).
    routeId: input.routeId,
    climate: input.climate,
    woodlandStands: input.woodlandStands,
  });
  const groundUnder = input.groundHeightAt ?? groundUnderFor(input);
  const placements: WoodlandKitPlacement[] = woodTrees.map((t) => ({
    id: t.id,
    x: t.x,
    y: groundUnder(t.x, t.z),
    z: t.z,
    yaw: t.yaw,
    scale: t.scale,
  }));
  // The body of each wood, out to the haze: whole blocks of trees that draw
  // as single trees near the boat and as one canopy at range. A block stands
  // on the lowest ground under it, so no trunk hangs in air.
  const woodBlocks = planWoodlandBlocks({
    features: input.features,
    course: input.course,
    regionTrees: input.regionTrees,
    max: input.density > 0 ? WOODLAND_BLOCK_BUDGET[input.tier] : 0,
    trees: woodTrees,
  });
  const reachM = WOODLAND_BLOCK_M / 2;
  let blocks = 0;
  for (const b of woodBlocks) {
    const ground = [
      groundUnder(b.x, b.z),
      groundUnder(b.x - reachM, b.z - reachM),
      groundUnder(b.x + reachM, b.z - reachM),
      groundUnder(b.x + reachM, b.z + reachM),
      groundUnder(b.x - reachM, b.z + reachM),
    ];
    const y = Math.min(...ground);
    // One rigid model cannot follow a slope: past this fall across it, its
    // trees would be buried on one side, so the slope keeps its treeline.
    if (Math.max(...ground) - y > WOODLAND_BLOCK_MAX_FALL_M) continue;
    placements.push({ id: b.id, x: b.x, y, z: b.z, yaw: b.yaw, scale: b.scale });
    blocks += 1;
  }
  return { placements, trees: woodTrees.length, blocks };
};
