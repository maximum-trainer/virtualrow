/**
 * `terrain-heightmap` — the land round a course, and the one height every
 * tree, building and prop on it stands at.
 */
import type { ElevationGrid } from '../adapters/landscapeService';
import type { PerformanceMode } from '../domain/performanceTier';
import type { FineCells } from '../renderer/plan/fineCells';
import { buildTerrainMesh, type TerrainMesh } from '../renderer/plan/terrainMesh';
import { BANK_STRIP_METRES } from './bankFooting';
import { cutSteps } from './cliffCut';
import { FINE_NEAR_M } from './fineSteps';
import { fitFaces, type CliffFace } from './cliffs';
import { gradeSteps, type GradedGround, type LevelGround } from './gradedGround';
import { finish, terrainFieldSteps, type TerrainField, type TerrainFieldInput } from './terrainField';
import { bankSurfaceY, type CourseShore, type ShorePoint } from './terrainShore';

/** The bank strip's last column of ground, over which it passes to the mesh's height, metres. */
export const BANK_JOIN_METRES = 10;

export interface Terrain {
  readonly mesh: TerrainMesh;
  /** The drawn ground's height at (x, z): the bank strip near the water, the mesh beyond. */
  readonly groundHeightAt: (x: number, z: number) => number;
  /** The mesh's height where it is drawn, for the bank strip's outer edge to meet. */
  readonly meshHeightAt: (x: number, z: number) => number | null;
  /** `terrain-cliffs` — the rock faces that stand in its breaks. */
  readonly cliffs: readonly CliffFace[];
  /** The course beside (x, z). */
  readonly shoreAt: (x: number, z: number) => ShorePoint;
  /** `terrain-ways` — whether (x, z) lies in a house's level yard. */
  readonly onYard?: GradedGround['onYard'];
  /** What the mesh was built from. */
  readonly field: TerrainField;
  /** Its cliffs' walls, drawn finer. */
  readonly cut: FineCells | null;
}

export interface TerrainInput extends Omit<TerrainFieldInput, 'grid'> {
  readonly grid: ElevationGrid | null | undefined;
  readonly shore: CourseShore;
}

/**
 * The terrain round a course; null with no elevation data, or only part of
 * it: a hill with a hole in it is worse than the plain the scene had.
 */
export function* terrainSteps({ grid, ...input }: TerrainInput): Generator<void, Terrain | null, void> {
  if (!grid?.complete) return null;
  const field = yield* terrainFieldSteps({ grid, ...input });
  if (!field) return null;
  yield;
  const cut = yield* cutSteps(field, input.tier);
  yield;
  return terrainOf(input.tier, field, input.shore, cut, null);
}

/** `terrain-ways` — the same land, worked level across its ways and round its houses. */
export function* gradedTerrainSteps(terrain: Terrain, ground: LevelGround, tier: PerformanceMode): Generator<void, Terrain, void> {
  const graded = yield* gradeSteps(terrain.field, ground, tier, terrain.cut);
  if (!graded) return terrain;
  yield;
  return terrainOf(tier, terrain.field, { at: terrain.shoreAt }, terrain.cut, graded, terrain.cliffs) ?? terrain;
}

const terrainOf = (tier: PerformanceMode, field: TerrainField, shore: Pick<CourseShore, 'at'>, cut: FineCells | null, graded: GradedGround | null, cliffs?: readonly CliffFace[]): Terrain | null => {
  const fine = graded?.fine ?? cut;
  const mesh = buildTerrainMesh(field, fine && { ...fine, far: (cell) => field.clearM[cell]! > FINE_NEAR_M[tier] });
  if (mesh.indices.length === 0) return null;
  return {
    mesh,
    field,
    cut,
    ...(graded ? { onYard: graded.onYard } : {}),
    // No way is worked near the rock, so it stands as it stood.
    cliffs: cliffs ?? fitFaces(field.cliffs, (x, z) => mesh.heightAt(x, z) ?? -Infinity),
    meshHeightAt: mesh.heightAt,
    shoreAt: shore.at,
    groundHeightAt: (x, z) => {
      const beside = shore.at(x, z);
      const { shoreM } = beside;
      const bank = bankSurfaceY(beside);
      const out = Math.max(0, Math.min(1, (shoreM - BANK_STRIP_METRES + BANK_JOIN_METRES) / BANK_JOIN_METRES));
      const land = mesh.heightAt(x, z) ?? bank;
      // Under the strip the mesh lies hidden, but for a steep shore.
      return out >= 1 ? land : Math.max(land, bank + (land - bank) * out);
    },
  };
};

export const planTerrain = (input: TerrainInput): Terrain | null => finish(terrainSteps(input));
