/**
 * The body of a real wood: whole blocks of trees, one kit model each, laid on
 * a lattice inside the wood's outline from the bank out to where the ground
 * dissolves into the sky.
 *
 * A block (`e30`, `e31`, built by `scripts/build_scenery.py`) is sixteen
 * trees on a 48 m square. Near the boat it draws as those sixteen trees;
 * past the LOD1 distance it draws as its authored far form, one crown a tree
 * over a dark understorey. So a wood reads as a mass of canopy at range and
 * breaks into single trees as the boat comes up to it, and the individual
 * kit trees of `planWoodlandTrees` stand along its near edge.
 *
 * Pure. The lattice is anchored to world multiples of the block size, so a
 * wood plants the same blocks whatever else is on the map.
 */
import type { LandCoverFeature, ScenePoint } from '../adapters/landscapeService';
import type { PerformanceMode } from './sceneryPlacement';
import { nearestOnCourse } from './treelinePlan';
import { EVERGREEN_KIT_IDS } from './vegetationPalette';

/** A block's side, metres (`WOOD_BLOCK` in `build_scenery.py`). */
export const WOODLAND_BLOCK_M = 48;
/** No block centre nearer the course than this: a block's half-diagonal clear of the bank trees' 40 m. */
export const WOODLAND_BLOCK_CLEAR_M = 74;
/** Blocks stand out to here, where the ground haze has all but taken the land (1700 m). */
export const WOODLAND_BLOCK_REACH_M = 1600;
/** A cell with this many individual kit trees in it is already a wood. */
export const WOODLAND_BLOCK_TREES_FULL = 3;
/** A block stands only where the ground falls no more than this across it, metres. */
export const WOODLAND_BLOCK_MAX_FALL_M = 6;
/** Blocks resident per tier. */
export const WOODLAND_BLOCK_BUDGET: Record<PerformanceMode, number> = {
  basic: 0,
  low: 40,
  medium: 100,
  high: 200,
  'extra-high': 320,
};

export const WOODLAND_BLOCK_MODELS = {
  broadleaved: 'e30-woodland-block-broadleaved',
  needleleaved: 'e31-woodland-block-coniferous',
} as const;
export const WOODLAND_BLOCK_IDS: ReadonlySet<string> = new Set(Object.values(WOODLAND_BLOCK_MODELS));

export interface WoodlandBlock {
  id: string;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  distance: number;
}

export interface WoodlandBlockInput {
  features: readonly LandCoverFeature[];
  course: readonly ScenePoint[];
  /** The route's own kit tree models: which block a wood with no leaf type takes. */
  regionTrees: readonly string[];
  max: number;
  /** The individual kit trees already planned; a cell they fill gets no block. */
  trees?: readonly { x: number; z: number }[];
}

const WOODLAND = new Set(['wood', 'forest']);

const insideRing = (ring: readonly ScenePoint[], x: number, z: number): boolean => {
  let inside = false;
  for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
    const [xa, za] = ring[a]!;
    const [xb, zb] = ring[b]!;
    if (za > z !== zb > z && x < xa + ((z - za) * (xb - xa)) / (zb - za)) inside = !inside;
  }
  return inside;
};

/** A repeatable 0..1 from two integers. */
const hash = (i: number, j: number, salt: number): number => {
  const s = Math.sin(i * 127.1 + j * 311.7 + salt * 74.7) * 43758.5453;
  return s - Math.floor(s);
};

const cellKey = (i: number, j: number): string => `${i}:${j}`;

export const planWoodlandBlocks = ({ features, course, regionTrees, max, trees = [] }: WoodlandBlockInput): WoodlandBlock[] => {
  if (course.length < 2 || max <= 0) return [];
  const step = WOODLAND_BLOCK_M;
  const filled = new Map<string, number>();
  for (const t of trees) {
    const key = cellKey(Math.floor(t.x / step), Math.floor(t.z / step));
    filled.set(key, (filled.get(key) ?? 0) + 1);
  }
  const evergreen = regionTrees.filter((id) => EVERGREEN_KIT_IDS.includes(id)).length;
  const regionBlock = regionTrees.length > 0 && evergreen * 2 > regionTrees.length ? WOODLAND_BLOCK_MODELS.needleleaved : WOODLAND_BLOCK_MODELS.broadleaved;
  const courseLine = [...course];
  const taken = new Set<string>();
  const blocks: WoodlandBlock[] = [];
  // Half of the block must be in the wood: its centre and the corners of its inner half.
  const inner = step / 4;
  for (const wood of features) {
    if (wood.shape !== 'polygon' || !WOODLAND.has(wood.kind)) continue;
    const ring = wood.points;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const [x, z] of ring) {
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    for (let j = Math.floor(minZ / step); j * step <= maxZ; j += 1) {
      for (let i = Math.floor(minX / step); i * step <= maxX; i += 1) {
        const key = cellKey(i, j);
        if (taken.has(key) || (filled.get(key) ?? 0) >= WOODLAND_BLOCK_TREES_FULL) continue;
        const x = (i + 0.5) * step;
        const z = (j + 0.5) * step;
        if (
          !insideRing(ring, x, z) ||
          !insideRing(ring, x - inner, z - inner) ||
          !insideRing(ring, x + inner, z - inner) ||
          !insideRing(ring, x + inner, z + inner) ||
          !insideRing(ring, x - inner, z + inner)
        ) {
          continue;
        }
        const distance = nearestOnCourse(courseLine, x, z).distance;
        if (distance > WOODLAND_BLOCK_REACH_M || distance < WOODLAND_BLOCK_CLEAR_M) continue;
        taken.add(key);
        const id =
          wood.leafType === 'broadleaved'
            ? WOODLAND_BLOCK_MODELS.broadleaved
            : wood.leafType === 'needleleaved'
              ? WOODLAND_BLOCK_MODELS.needleleaved
              : wood.leafType === 'mixed'
                ? hash(i, j, 3) < 0.5
                  ? WOODLAND_BLOCK_MODELS.broadleaved
                  : WOODLAND_BLOCK_MODELS.needleleaved
                : regionBlock;
        blocks.push({
          id,
          x,
          z,
          // Quarter turns keep the square blocks edge to edge.
          yaw: (Math.floor(hash(i, j, 4) * 4) % 4) * (Math.PI / 2),
          scale: 0.92 + 0.16 * hash(i, j, 5),
          distance,
        });
      }
    }
  }
  blocks.sort((a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z);
  return blocks.slice(0, max);
};
