/**
 * #764 VP-36 FR5 — the inside of a real wood near the course: kit trees at
 * the route profile's density, inside the wood's outline and within 400 m of
 * the course. Beyond that the treeline strips (FR4) and the mask's dark
 * woodland ground carry the wood.
 *
 * Pure. Species follow the wood's `leaf_type` when the map has it, else the
 * route's own tree species (the region default). Nearest trees first, within
 * the tier's budget.
 *
 * #965 — the final per-instance scale is `targetHeightM / modelHeightM` with
 * a seeded jitter inside the narrower of the species' `jitterPct` and the
 * global ±15 % (FR1/FR2/FR3). The jitter (and the per-route density jitter,
 * FR5) is keyed off `routeId` so two routes plant visibly different woods
 * but one route plants the same trees at the same sizes across sessions.
 */
import { regionalTreeIds, type TreeClimate } from './treeClimate';
import type { LandCoverFeature, LeafType, ScenePoint } from '../adapters/landscapeService';
import { seededByRoute, hashRouteId } from './seededRandom';
import { scaleEntryFor, speciesScaleForModel } from './treeSpeciesScale';
import type { PerformanceMode } from './sceneryPlacement';
import { nearestOnCourse } from './treelinePlan';

/** FR5 — kit trees stand inside woods this near the course. */
export const WOODLAND_TREE_REACH_M = 400;
/** No tree nearer the course line than this: the bank and the water are the bank's. */
export const WOODLAND_TREE_CLEAR_M = 40;
/** Metres between trees at profile density 1 (dense forest). */
export const WOODLAND_TREE_SPACING_M = 12;
/** FR8 — kit trees from woods resident per tier. */
export const WOODLAND_TREE_BUDGET: Record<PerformanceMode, number> = {
  basic: 0,
  low: 100,
  medium: 250,
  high: 500,
  'extra-high': 800,
};

/** The kit trees each leaf type stands for. */
export const LEAF_TYPE_MODELS: Record<LeafType, string[]> = {
  broadleaved: ['e04-english-oak', 'e01-london-plane'],
  needleleaved: ['e08-scots-pine', 'e07-eastern-white-pine'],
  mixed: ['e04-english-oak', 'e08-scots-pine', 'e01-london-plane', 'e07-eastern-white-pine'],
};
/** When a wood has no leaf type and the route names no species. */
const DEFAULT_WOOD_MODELS = LEAF_TYPE_MODELS.mixed;

/** #965 FR5 — half-width of the per-route woodland density jitter. */
export const ROUTE_DENSITY_JITTER = 0.25;

export interface WoodlandTree {
  id: string;
  x: number;
  z: number;
  yaw: number;
  scale: number;
  distance: number;
}

const WOODLAND = new Set(['wood', 'forest']);
/**
 * Open grass under scattered trees: a park or cemetery plants this many
 * times the wood's spacing (a ninth of its trees). Only reaches the planner
 * with the `parkland` flag (`landscapeForParkland`).
 */
export const PARKLAND_SPACING_FACTOR = 3;
const PARKLAND = new Set(['park', 'cemetery']);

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

/**
 * #965 FR5 — seeded density multiplier for the whole route, in
 * `[1 - ROUTE_DENSITY_JITTER, 1 + ROUTE_DENSITY_JITTER]`. A function of the
 * routeId alone so a residential stretch stays residential across the route;
 * two routes with the same profile plant visibly different woods.
 */
export const routeDensityScale = (routeId: string | null | undefined): number => {
  const r = hashRouteId(routeId);
  // Stable 0..1 from the hash, then mapped into the jitter band.
  const u = ((r * 2654435761) >>> 0) / 0x100000000;
  return 1 - ROUTE_DENSITY_JITTER + 2 * ROUTE_DENSITY_JITTER * u;
};

export interface WoodlandTreeInput {
  features: readonly LandCoverFeature[];
  course: readonly ScenePoint[];
  /** The route profile's tree density, 0..1 (`SCENERY_PROFILES[profile].trees.density`). */
  density: number;
  /** The route's own kit tree models: the region default. */
  regionTrees: readonly string[];
  max: number;
  /** #965 FR4 — route id for the seeded species jitter and density scale. */
  routeId?: string | null;
  /** `regional-trees` — the course's climate: each wood plants its trees (`treeClimate.ts`). */
  climate?: TreeClimate | undefined;
  /** `woodland-stands` — species in stands, park trees in groups (see {@link STAND_M}). */
  woodlandStands?: boolean | undefined;
}

/**
 * `woodland-stands` — a wood is not one tree of each species in turn: it
 * grows in stands, a beech wood here and birch there. Each patch of this
 * size has a leading species that most of its trees take.
 */
export const STAND_M = 64;
/**
 * The bank's kit trees stand 20-60 m apart in a line along the water, so a
 * stand there is longer: a few hundred metres of one leading species.
 */
export const BANK_STAND_M = 240;
/** The share of a stand's trees that take its leading species. */
export const STAND_LEAD = 0.75;

/**
 * `woodland-stands` — the species a tree at (x, z) takes from `models`: its
 * stand's leading one, or with `u` (a 0..1 of the tree's own) past
 * {@link STAND_LEAD}, the one `other` (another 0..1 of its own) picks.
 */
export const standSpecies = <T>(models: readonly T[], x: number, z: number, u: number, other: number, standM = STAND_M): T | undefined => {
  if (models.length === 0) return undefined;
  const lead = models[Math.floor(hash(Math.floor(x / standM), Math.floor(z / standM), 7) * models.length) % models.length];
  return u < STAND_LEAD ? lead : models[Math.floor(other * models.length) % models.length];
};
/**
 * A park's trees stand in groups with lawn between, not on an even grid:
 * each 3 x 3 block of lattice cells draws its trees this far towards a
 * point of its own, leaving glades between the groups.
 */
export const PARK_GROUP_PULL = 0.55;
/** A tree this close to one already planted in its group is left out. */
export const PARK_GROUP_MIN_M = 6;

export const planWoodlandTrees = ({ features, course, density, regionTrees, max, routeId = null, climate, woodlandStands = false }: WoodlandTreeInput): WoodlandTree[] => {
  if (course.length < 2 || max <= 0 || density <= 0) return [];
  // #965 FR5 — a per-route density scale on top of the profile density, so
  // two routes with the same biome plant visibly different stands.
  const effectiveDensity = Math.min(1, density * routeDensityScale(routeId));
  if (effectiveDensity <= 0) return [];
  const spacing = WOODLAND_TREE_SPACING_M / Math.sqrt(effectiveDensity);
  const trees: WoodlandTree[] = [];
  const warned = new Set<string>();
  const reachBox = { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity };
  for (const [x, z] of course) {
    reachBox.minX = Math.min(reachBox.minX, x - WOODLAND_TREE_REACH_M);
    reachBox.maxX = Math.max(reachBox.maxX, x + WOODLAND_TREE_REACH_M);
    reachBox.minZ = Math.min(reachBox.minZ, z - WOODLAND_TREE_REACH_M);
    reachBox.maxZ = Math.max(reachBox.maxZ, z + WOODLAND_TREE_REACH_M);
  }
  for (const wood of features) {
    if (wood.shape !== 'polygon' || !(WOODLAND.has(wood.kind) || PARKLAND.has(wood.kind))) continue;
    const step = PARKLAND.has(wood.kind) ? spacing * PARKLAND_SPACING_FACTOR : spacing;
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
    // #729 FR6 — no point outside the course's box grown by the reach can
    // be within reach: walk only the lattice inside it. The lattice is
    // anchored to world multiples of the step, so the points kept are the
    // same ones; a far wood's ring tests are simply not made.
    minX = Math.max(minX, reachBox.minX);
    maxX = Math.min(maxX, reachBox.maxX);
    minZ = Math.max(minZ, reachBox.minZ);
    maxZ = Math.min(maxZ, reachBox.maxZ);
    if (minX > maxX || minZ > maxZ) continue;
    const generic = wood.leafType ? LEAF_TYPE_MODELS[wood.leafType] : regionTrees.length > 0 ? regionTrees : DEFAULT_WOOD_MODELS;
    const models = climate ? regionalTreeIds(generic, climate) : generic;
    // A jittered lattice anchored to world multiples of the spacing, so the
    // same wood plants the same trees whatever else is on the map.
    const park = PARKLAND.has(wood.kind);
    const grouped: [number, number][] = [];
    for (let j = Math.floor(minZ / step); j * step <= maxZ; j += 1) {
      for (let i = Math.floor(minX / step); i * step <= maxX; i += 1) {
        let x = (i + 0.2 + 0.6 * hash(i, j, 1)) * step;
        let z = (j + 0.2 + 0.6 * hash(i, j, 2)) * step;
        if (woodlandStands && park) {
          const gi = Math.floor(i / 3);
          const gj = Math.floor(j / 3);
          const cx = (gi * 3 + 0.5 + 2 * hash(gi, gj, 8)) * step;
          const cz = (gj * 3 + 0.5 + 2 * hash(gi, gj, 9)) * step;
          x += (cx - x) * PARK_GROUP_PULL;
          z += (cz - z) * PARK_GROUP_PULL;
          if (grouped.some(([px, pz]) => Math.hypot(px - x, pz - z) < PARK_GROUP_MIN_M)) continue;
        }
        if (!insideRing(ring, x, z)) continue;
        const distance = nearestOnCourse(course, x, z).distance;
        if (distance > WOODLAND_TREE_REACH_M || distance < WOODLAND_TREE_CLEAR_M) continue;
        if (woodlandStands && park) grouped.push([x, z]);
        const id = woodlandStands
          ? standSpecies(models, x, z, hash(i, j, 6), hash(i, j, 3))
          : models[Math.floor(hash(i, j, 3) * models.length) % models.length];
        const scaleEntry = scaleEntryFor(id!, warned);
        // Centred jitter in [-1, 1], keyed by (routeId, i, j, speciesId).
        // Salt 5 keeps compatibility with the pre-#965 jitter stream.
        const jitterUnit = seededByRoute(routeId, i, j, 5) * 2 - 1;
        trees.push({
          id: id!,
          x,
          z,
          yaw: hash(i, j, 4) * Math.PI * 2,
          scale: speciesScaleForModel(
            scaleEntry.modelHeightM,
            scaleEntry.targetHeightM,
            scaleEntry.jitterPct,
            jitterUnit,
          ),
          distance,
        });
      }
    }
  }
  if (warned.size > 0 && typeof console !== 'undefined') {
    // FR6 — one warn per unknown id, not per instance.
    for (const id of warned) console.warn(`[woodlandTreePlan] no tree-species scale entry for "${id}"; using default.`);
  }
  trees.sort((a, b) => a.distance - b.distance || a.x - b.x || a.z - b.z);
  return trees.slice(0, max);
};
