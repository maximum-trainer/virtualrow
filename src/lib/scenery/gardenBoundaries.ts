/**
 * `garden-boundaries` (docs/graphics-roadmap.md) — what stands between a
 * riverside home and the water.
 *
 * The map's homes stood on open grass that ran straight down to the bank.
 * A real riverside garden ends at a boundary on the water side, and the kind
 * says where you are: a clipped hedge in England, a white picket fence in
 * New England, a rendered wall round the Mediterranean, a timber paling
 * fence in Australia. Each home near the water gets one, a few metres in
 * front of its wall, along the bank, in its region's mix (`boundaryFor`).
 *
 * Pure: homes and the course in scene metres (x, z), the water's half-width
 * from `halfWidthAt`. A boundary never stands within `GARDEN_BANK_M` of the
 * water's edge, and none stands over another (neighbouring homes share one).
 */

import type { ScenePoint } from '../types/landscape';
import { nearestAlongCourse } from './horizonRelief';
import { nearestOnCourse } from './treelinePlan';
import type { TreeClimate } from './treeClimate';
import type { BuildingRegion } from './regionalBuildings';

/** The kit's garden boundaries, one 6 m tile each (scripts/scenery_kit/tier_f.py). */
export const GARDEN_BOUNDARY_IDS = ['f51-garden-hedge', 'f52-garden-picket', 'f53-garden-wall', 'f54-garden-paling'] as const;
export type GardenBoundaryId = (typeof GARDEN_BOUNDARY_IDS)[number];

/** A tile's length, metres. */
export const GARDEN_TILE_M = 6;
/** The garden between the home's wall and its boundary, metres. */
export const GARDEN_DEPTH_M = 4;
/** A boundary stands at least this far from the water's edge, metres: the bank. */
export const GARDEN_BANK_M = 4;
/** A home whose wall stands further than this from the water has no garden on it, metres. */
export const GARDEN_RIVERSIDE_M = 70;

/** A mix of boundaries, by weight. */
export type GardenWeights = Readonly<Partial<Record<GardenBoundaryId, number>>>;

/** Each region's mix of boundaries, by weight. */
export const GARDEN_BOUNDARY_WEIGHTS: Record<TreeClimate, GardenWeights> = {
  oceanic: { 'f51-garden-hedge': 6, 'f53-garden-wall': 2, 'f54-garden-paling': 1 },
  continental: { 'f51-garden-hedge': 4, 'f54-garden-paling': 3, 'f53-garden-wall': 2 },
  boreal: { 'f54-garden-paling': 4, 'f51-garden-hedge': 2, 'f52-garden-picket': 1 },
  mediterranean: { 'f53-garden-wall': 6, 'f51-garden-hedge': 2 },
  'na-east': { 'f52-garden-picket': 5, 'f51-garden-hedge': 3, 'f53-garden-wall': 1 },
  'na-south': { 'f52-garden-picket': 4, 'f51-garden-hedge': 3, 'f54-garden-paling': 2 },
  'na-west': { 'f54-garden-paling': 4, 'f52-garden-picket': 2, 'f51-garden-hedge': 2 },
  'na-pacific': { 'f54-garden-paling': 4, 'f51-garden-hedge': 3, 'f52-garden-picket': 1 },
  tropical: { 'f51-garden-hedge': 5, 'f53-garden-wall': 3 },
  australia: { 'f54-garden-paling': 6, 'f51-garden-hedge': 2, 'f53-garden-wall': 1 },
  'east-asia': { 'f53-garden-wall': 4, 'f51-garden-hedge': 4 },
  'southern-africa': { 'f53-garden-wall': 5, 'f51-garden-hedge': 2, 'f54-garden-paling': 1 },
  arid: { 'f53-garden-wall': 7, 'f54-garden-paling': 1 },
  'south-america': { 'f53-garden-wall': 5, 'f51-garden-hedge': 3 },
  other: { 'f51-garden-hedge': 3, 'f53-garden-wall': 2, 'f54-garden-paling': 2 },
};

/**
 * `regional-architecture` — New England's riverside gardens end at a hedge
 * more often than at the white picket (the picket is the village green's and
 * the suburb's front), and New Zealand's at a hedge or a paling fence as
 * often, a picket on the old villas.
 */
const REGIONAL_NA_EAST: GardenWeights = { 'f51-garden-hedge': 4, 'f54-garden-paling': 2, 'f52-garden-picket': 2, 'f53-garden-wall': 1 };
const REGIONAL_NEW_ZEALAND: GardenWeights = { 'f51-garden-hedge': 3, 'f54-garden-paling': 3, 'f52-garden-picket': 2 };

/** `regional-architecture` — the boundary mix of a region: New England's and New Zealand's own, else its climate's. */
export const regionalGardenWeights = (region: BuildingRegion): GardenWeights =>
  region.subArea === 'new-zealand' ? REGIONAL_NEW_ZEALAND : region.climate === 'na-east' ? REGIONAL_NA_EAST : GARDEN_BOUNDARY_WEIGHTS[region.climate];

/** The boundary `climate`'s mix (or `mix`) gives the home with this `key` (any integer). */
export const boundaryFor = (climate: TreeClimate, key: number, mix: GardenWeights = GARDEN_BOUNDARY_WEIGHTS[climate]): GardenBoundaryId => {
  const weights = GARDEN_BOUNDARY_IDS.map((id) => mix[id] ?? 0);
  const total = weights.reduce((a, b) => a + b, 0);
  let h = (Math.trunc(key) ^ 0x2c1b3c6d) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x45d9f3b) >>> 0;
  let pick = ((h ^ (h >>> 16)) >>> 0) % total;
  for (let i = 0; i < weights.length; i += 1) {
    if (pick < weights[i]!) return GARDEN_BOUNDARY_IDS[i]!;
    pick -= weights[i]!;
  }
  return GARDEN_BOUNDARY_IDS[0];
};

/** The single small homes, in any roof form (`regional-roofs`, the flat homes too), porched or not; not rows (`-x4`), blocks or sheds. */
export const isGardenHome = (id: string): boolean => /^d-osm-(house|residential)-small(-(hip|low|steep|gambrel|veranda|flat))?(-porch|-shutters)?$/.test(id);

export interface GardenHome {
  x: number;
  z: number;
  /** Metres from its centre to its furthest wall. */
  reach: number;
}

export interface GardenBoundary {
  id: GardenBoundaryId;
  x: number;
  z: number;
  /** About +Y; the tile's local +X, its length, maps to (cos yaw, 0, -sin yaw). */
  yaw: number;
  /** Stretch of the tile along its length. */
  scaleX: number;
}

export interface GardenPlanInput {
  homes: readonly GardenHome[];
  course: readonly ScenePoint[];
  /** The water's half-width at `along` metres on `side`, metres. */
  halfWidthAt: (along: number, side: 'left' | 'right') => number;
  climate: TreeClimate;
  /** `house-grounds` — the boundary turns the corners and runs back beside the house, in half tiles. */
  enclose?: boolean | undefined;
  /** `regional-architecture` — the region's mix (`regionalGardenWeights`) over the climate's. */
  weights?: GardenWeights | undefined;
}

export const planGardenBoundaries = ({ homes, course, halfWidthAt, climate, enclose, weights }: GardenPlanInput): GardenBoundary[] => {
  if (course.length < 2) return [];
  const out: GardenBoundary[] = [];
  const centres: Array<{ x: number; z: number; half: number }> = [];
  for (const home of homes) {
    const near = nearestOnCourse(course, home.x, home.z);
    if (!(near.distance > 0)) continue;
    const { along, side } = nearestAlongCourse(course, home.x, home.z);
    const edge = halfWidthAt(along, side);
    const fenceFromCourse = near.distance - home.reach - GARDEN_DEPTH_M;
    if (fenceFromCourse < edge + GARDEN_BANK_M) continue;
    if (near.distance - home.reach - edge > GARDEN_RIVERSIDE_M) continue;
    // Towards the water, and along the bank.
    const ux = (near.point[0] - home.x) / near.distance;
    const uz = (near.point[1] - home.z) / near.distance;
    const cx = home.x + ux * (home.reach + GARDEN_DEPTH_M);
    const cz = home.z + uz * (home.reach + GARDEN_DEPTH_M);
    const length = Math.min(4 * GARDEN_TILE_M, Math.max(GARDEN_TILE_M, 2 * home.reach + 2));
    if (centres.some((c) => Math.hypot(c.x - cx, c.z - cz) < (c.half + length / 2) * 0.8)) continue;
    centres.push({ x: cx, z: cz, half: length / 2 });
    const tiles = Math.max(1, Math.round(length / GARDEN_TILE_M));
    const scaleX = length / (tiles * GARDEN_TILE_M);
    // Local +X along the bank: the tangent (-uz, ux), as (cos yaw, -sin yaw).
    const tx = -uz;
    const tz = ux;
    const yaw = Math.atan2(-tz, tx);
    const id = boundaryFor(climate, Math.round(home.x * 10) * 73856093 + Math.round(home.z * 10) * 19349663, weights);
    if (enclose === true) {
      const tile = GARDEN_TILE_M / 2;
      const across = Math.max(2, Math.round(length / tile));
      const s = length / (across * GARDEN_TILE_M);
      // A gate's width is left open where the garden path meets it.
      const gate = across > 3 ? Math.floor(across / 2) : -1;
      for (let k = 0; k < across; k += 1) {
        const a = (k + 0.5 - across / 2) * GARDEN_TILE_M * s;
        if (k !== gate) out.push({ id, x: cx + tx * a, z: cz + tz * a, yaw, scaleX: s });
      }
      const deep = Math.max(2, Math.round((GARDEN_DEPTH_M + home.reach * 1.6) / tile));
      for (const end of [-1, 1]) {
        for (let k = 0; k < deep; k += 1) {
          const back = (k + 0.5) * tile;
          out.push({ id, x: cx + tx * end * (length / 2) - ux * back, z: cz + tz * end * (length / 2) - uz * back, yaw: yaw + Math.PI / 2, scaleX: 0.5 });
        }
      }
      continue;
    }
    for (let k = 0; k < tiles; k += 1) {
      const a = (k - (tiles - 1) / 2) * GARDEN_TILE_M * scaleX;
      out.push({ id, x: cx + tx * a, z: cz + tz * a, yaw, scaleX });
    }
  }
  return out;
};
