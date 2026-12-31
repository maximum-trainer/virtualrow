/** What the ground's planner takes and gives (`../groundPlan.ts`). Scene metres (x, z). */
import type { ScenePoint } from '../../adapters/landscapeService';
import type { GroundWay } from '../../utils/groundWays';
import type { WaterfrontKind, WaterfrontLand } from '../../utils/waterfronts';
import type { Box, GroundPatch } from '../groundPatches';
import type { LevelGround } from '../gradedGround';
import type { StreetStyle } from '../streetStyles';

/** What a building is used for, as far as its ground cares. */
export type HouseUse = 'home' | 'block' | 'works' | 'other';

export interface GroundHouse extends Box {
  readonly use: HouseUse;
}

/** Something standing on the plan: a model, where, and which way it faces. */
export interface GroundProp {
  readonly what: 'car' | 'bench' | 'lamp' | 'bin' | 'fingerpost' | 'sign-limit' | 'sign-parking' | 'pole' | 'terrace' | 'parasol' | 'shrubs';
  readonly x: number;
  readonly z: number;
  /** About +Y; the model's +X maps to (cos yaw, 0, -sin yaw). */
  readonly yaw: number;
  /** A lamp beside a street, not along a path. */
  readonly street?: true;
  /** 0..1, to pick a variant or a colour. */
  readonly pick: number;
  /** Stretch along the model's own X and Z; 1 when omitted. */
  readonly stretch?: readonly [number, number];
  /** Metres it stands over the ground; 0 when omitted. */
  readonly lift?: number;
  /** The house whose raised terrace it is or stands on, level with its floor: x, z and reach, metres. */
  readonly house?: readonly [number, number, number];
}

export interface GroundPlan {
  readonly patches: readonly GroundPatch[];
  readonly props: readonly GroundProp[];
  /** `terrain-ways` — what the ground is worked level for. */
  readonly level: LevelGround;
  /** Those of the patches laid round a house because it is there, with the house; the map has none of them. */
  readonly yards: ReadonlyMap<GroundPatch, Box>;
}

export type Side = 'left' | 'right';

export type GroundHeight = (x: number, z: number) => number;

export interface GroundPlanInput {
  readonly course: readonly ScenePoint[];
  readonly lengthM: number;
  /** The water's half-width at `along` metres on `side`. */
  readonly halfWidthAt: (along: number, side: Side) => number;
  /** The one bank with land on it, on a coastal course. */
  readonly landSide?: Side | undefined;
  readonly houses: readonly GroundHouse[];
  readonly ways: readonly GroundWay[];
  /** Where bridges cross, metres along: their ramps carry the road over the bank. */
  readonly crossings?: readonly number[] | undefined;
  readonly bankAt: (along: number, side: Side) => { readonly kind: WaterfrontKind; readonly land: WaterfrontLand };
  /** `regional-streets` — what the region lays and paints; every way its kind's own look without it. */
  readonly streets?: StreetStyle | undefined;
  /** `terrain-heightmap` — the drawn ground's height; flat without. What the map does not have is laid only where people would build it. */
  readonly groundAt?: GroundHeight | undefined;
  /** `terrain-ways` — whether the ground at (x, z) will be worked level: there a terrace fits a steeper hill. */
  readonly levelledAt?: ((x: number, z: number) => boolean) | undefined;
  readonly options: { readonly grounds: boolean; readonly ways: boolean; readonly trails: boolean; readonly furniture?: boolean };
}

/** 0..1 for a place and one of {@link ROLL}'s questions, the same every time. */
export type Roll = (x: number, z: number, salt: number) => number;
