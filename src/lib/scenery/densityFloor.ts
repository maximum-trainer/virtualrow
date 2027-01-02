/**
 * #725 FR8 — a floor under how bare a stretch of bank can be, by tier.
 *
 * Measured along each bank in 100 m windows: trees (kit and sprite alike)
 * and bank objects (the bank-edge and scatter kit, and the reed and rock
 * sprites). Where a window has fewer than its tier's floor, fill items make
 * up the difference, so real OSM-driven placement is never diluted: the fill
 * count is `max(0, floor − real)`. Fill positions come from a hash of the
 * route id, the side, the window and the item, never `Math.random`, so a
 * route looks the same on every ride.
 *
 * #957 FR4 — every tier plants kit trees as the floor; the billboard fallback
 * on `low` and `basic` is retired (the scene-object rule only draws authored
 * GLBs where the kit covers the object).
 */
import type { PerformanceMode } from './sceneryPlacement';
import type { ShoreBiome } from './biomeMap';
import type { SceneryModelId } from '../scene/sceneryAssets';

export interface DensityFloor {
  /** At least one tree every this many metres of each bank. */
  readonly treeEveryM: number;
  /** At least one bank object every this many metres; null for none. */
  readonly bankEveryM: number | null;
}

export const DENSITY_FLOOR: Readonly<Record<PerformanceMode, DensityFloor>> = {
  ultra: { treeEveryM: 6, bankEveryM: 4 },
  'extra-high': { treeEveryM: 8, bankEveryM: 6 },
  high: { treeEveryM: 12, bankEveryM: 10 },
  medium: { treeEveryM: 20, bankEveryM: 16 },
  low: { treeEveryM: 40, bankEveryM: null },
  basic: { treeEveryM: 40, bankEveryM: null },
};

/** Rounds of fill: each tries the windows still short at fresh hashed spots. */
export const FLOOR_ROUNDS = 8;

/**
 * A window whose fill the keep-clear rules (#723, #760) turn away this often
 * has no bank to plant (another leg's lane, the far shore): the floor does
 * not hold there, and the report names it.
 */
export const FLOOR_BLOCKED_SHARE = 0.5;

/** What a bank has per window once the floor is met, and the windows it could not be. */
export interface FloorSide {
  trees: number[];
  bank: number[];
  blocked: number[];
}

/**
 * Metres from the route's centreline the floor's fill trees keep beyond:
 * the back of the kit-tree band, where a tree seen from the water is past
 * the 90 m its shadow is drawn to, so the fill does not add shadow cost.
 */
export const FILL_TREE_MIN_OFFSET_M = 70;

/**
 * Fill attempts in a row a window may have turned away before the round
 * moves on: past that the window is all but blocked, and the remaining
 * attempts only cost layout time (seconds on a lap of a lake).
 */
export const FLOOR_PROBE_MISSES = 4;

/** Metres of bank the floor is held over. */
export const FLOOR_WINDOW_M = 100;

/** Windows along a bank `lengthM` long. */
export const floorWindows = (lengthM: number): number => Math.max(1, Math.ceil(lengthM / FLOOR_WINDOW_M));

/** The window a progress (0..1) falls in. */
export const windowOf = (progress: number, lengthM: number): number =>
  Math.min(floorWindows(lengthM) - 1, Math.max(0, Math.floor((progress * lengthM) / FLOOR_WINDOW_M)));

/** Items the floor asks of a window: its share of `lengthM` divided by `everyM`, rounded up. */
export const floorTarget = (window: number, lengthM: number, everyM: number): number => {
  const span = Math.min(FLOOR_WINDOW_M, lengthM - window * FLOOR_WINDOW_M);
  return span <= 0 ? 0 : Math.ceil(span / everyM);
};

/** FR8 — how many fill items each window needs: `max(0, floor − real)`. */
export const floorDeficits = (realPerWindow: readonly number[], lengthM: number, everyM: number): number[] =>
  Array.from({ length: floorWindows(lengthM) }, (_, w) => Math.max(0, floorTarget(w, lengthM, everyM) - (realPerWindow[w] ?? 0)));

/** A stable 0..1 from a string (FNV-1a, then an avalanche). */
export const floorHash = (key: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i += 1) {
    h ^= key.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d) >>> 0;
  h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
};

/** Metres of bank that share one answer on whether the fill comes forward. */
export const FILL_GROVE_CELL_M = 60;
/** Share of a bank where the fill trees come forward as a grove. */
export const FILL_GROVE_SHARE = 0.45;

/**
 * Where across the tree band the fill trees of one stretch of bank stand.
 *
 * Kept wholly in the back of the band, the fill reads from the water as one
 * row of trees at one distance. So some stretches bring theirs forward as a
 * grove, a clump some 38 m deep whose middle is anywhere from near the bank
 * to the front of the back belt, and the stretches between stay back. The
 * answer comes from a hash of the route, the side and the stretch, so a bank
 * looks the same on every ride.
 */
export const fillTreeBand = (routeId: string, side: string, alongM: number): { minOffset: number; maxOffset?: number } => {
  const cell = Math.floor(Math.max(0, alongM) / FILL_GROVE_CELL_M);
  if (floorHash(`${routeId}|${side}|grove|${cell}`) >= FILL_GROVE_SHARE) return { minOffset: FILL_TREE_MIN_OFFSET_M };
  const centre = 24 + floorHash(`${routeId}|${side}|grove-centre|${cell}`) * 50;
  return { minOffset: Math.max(0, centre - 16), maxOffset: centre + 22 };
};

/** Progress (0..1) of fill item `k` in window `w`: spread through the window by the hash. */
export const fillProgress = (routeId: string, side: string, kind: string, w: number, k: number, lengthM: number): number => {
  const span = Math.min(FLOOR_WINDOW_M, lengthM - w * FLOOR_WINDOW_M);
  return Math.min(0.999, (w * FLOOR_WINDOW_M + floorHash(`${routeId}|${side}|${kind}|${w}|${k}`) * span) / Math.max(1, lengthM));
};

/**
 * The bank objects that read as each shoreline (#725 FR10): reeds on a reed
 * shore, boulders on rock, shelves and driftwood on sand, shingle on gravel,
 * tufts and wild flowers on grass.
 */
export const SHORE_FILL_IDS: Readonly<Record<ShoreBiome, readonly SceneryModelId[]>> = {
  grass: ['f18-grass-tuft-clump', 'f19-flower-meadow-patch', 'f26-fern-clump'] as SceneryModelId[],
  reed: ['f20-reed-stand', 'f03-bank-reed-margin'] as SceneryModelId[],
  rock: ['f21-boulder-cluster', 'f07-bank-boulder-shore'] as SceneryModelId[],
  sand: ['f06-bank-sand-shelf', 'f23-driftwood-log'] as SceneryModelId[],
  mud: ['f23-driftwood-log', 'f24-deadfall-branch-pile'] as SceneryModelId[],
  gravel: ['f02-bank-shingle-shelf', 'f21-boulder-cluster'] as SceneryModelId[],
};

/**
 * `shore-fill-edge` — shore objects that belong on the waterline only: a
 * shelf or a reed margin scattered up the bank lies as a flat slab on the
 * grass, metres from the water.
 */
export const WATERLINE_ONLY_IDS: ReadonlySet<string> = new Set([
  'f02-bank-shingle-shelf',
  'f06-bank-sand-shelf',
  'f07-bank-boulder-shore',
  'f03-bank-reed-margin',
]);

/**
 * The shore fill's models for a placement category. With `edgeOnly`
 * (`shore-fill-edge`), a `scatter` item takes only the shore's objects that
 * stand anywhere on a bank; the bank edge keeps them all.
 */
export const shoreFillIds = (shore: ShoreBiome, cat: 'bankEdge' | 'scatter', edgeOnly: boolean): readonly SceneryModelId[] => {
  const all = SHORE_FILL_IDS[shore];
  if (!edgeOnly || cat === 'bankEdge') return all;
  const loose = all.filter((id) => !WATERLINE_ONLY_IDS.has(id));
  return loose.length > 0 ? loose : all;
};
