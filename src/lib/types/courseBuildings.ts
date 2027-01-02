/**
 * `seen-buildings` — the format of a course's buildings file,
 * `<courseId>.buildings.json`: what the bake writes
 * (`scripts/courseBuildingsPack.ts`) and the app reads
 * (`adapters/courseBuildings.ts`). See docs/landscape-bundles.md.
 */
import type { Coordinate } from './index';

export const COURSE_BUILDINGS_SCHEMA_VERSION = 1;
/** Corners are stored in steps of this, metres. */
export const CORNER_STEP_M = 0.25;
/** Heights in half metres; a guessed one is stored negative. */
export const HEIGHT_STEP_M = 0.5;
export const SHORE_BEARING_STEP_DEG = 5;

export const FACT_KEYS = ['roofShape', 'colour', 'material', 'roofColour', 'roofMaterial', 'roofLevels', 'year', 'heritage', 'use', 'name'] as const;
export type FactKey = (typeof FACT_KEYS)[number];
export type FactValue = string | number | true;

export interface CourseBuildingsHead {
  readonly courseId: string;
  /** The bundle's: the line these were seen from. */
  readonly coordinatesKey: string;
  readonly bakedAt: string;
  readonly sourceSha: string;
  /** Where corner (0, 0) lies. */
  readonly origin: Coordinate;
  /** `seen-stretches` — the course's length, metres, when the buildings carry the stretches they are seen from. */
  readonly courseM?: number | undefined;
}

/**
 * `seen-stretches` — from which stretches of the course each building is
 * seen, as runs of stretches. Optional: a file without it draws every
 * building everywhere.
 */
export interface CourseBuildingStretches {
  /** Metres of course a stretch, from the start: the bake chooses it, the app reads it from here. */
  readonly stretchM: number;
  /** The course's length the bake measured, metres: the boat's progress times it is its course distance. */
  readonly courseM: number;
  /** Runs a building; 0 where the bake said nothing, and it is drawn everywhere. */
  readonly runs: readonly number[];
  /** Each run's first stretch, counted from the end of the building's run before (from 0 for its first). */
  readonly first: readonly number[];
  /** Each run's length, stretches. */
  readonly length: readonly number[];
}

export interface CourseBuildingsFile extends Omit<CourseBuildingsHead, 'courseM'> {
  readonly schemaVersion: 1;
  /** The `building=*` tags met. */
  readonly kinds: readonly string[];
  /** One entry a building in each of these. */
  readonly kind: readonly number[];
  /** Half metres; negative where guessed, 0 where unknown. */
  readonly height: readonly number[];
  /** The largest it is seen, square degrees; 0 where not worked out. */
  readonly seen: readonly number[];
  /** Metres to the rowed water's edge; -1 where it is far. */
  readonly shore: readonly number[];
  /** Its compass bearing, in {@link SHORE_BEARING_STEP_DEG}. */
  readonly shoreBearing: readonly number[];
  readonly corners: readonly number[];
  /** Every corner, east then south of the one before, in {@link CORNER_STEP_M}. */
  readonly xy: readonly number[];
  /** The rarer facts: which buildings have one, and what it is. */
  readonly facts: Readonly<Partial<Record<FactKey, readonly [readonly number[], readonly FactValue[]]>>>;
  /** `seen-stretches` — absent in a file baked before them. */
  readonly stretches?: CourseBuildingStretches;
}
