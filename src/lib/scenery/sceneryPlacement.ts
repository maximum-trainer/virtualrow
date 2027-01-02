/**
 * Three-free port of `src/lib/scene/sceneryPlacement.ts`.
 *
 * Walks the route curve (or a flat fallback band) and emits a `Placement[]`
 * list of GLB model instances for every scenery category (bank-edge,
 * scatter, trees, buildings, landform, backdrop, surface, inWater,
 * furniture). The engine's `sceneryMesh` pass consumes the output through
 * the mesh registry — each `Placement.id` is a `SceneryModelId` the engine
 * loaded + registered at attach.
 *
 * The schedule, seeds, band offsets, scaling, yaw convention and
 * thinToCeiling behaviour mirror the pre-#542 layout tree-for-tree; a parity
 * Vitest asserts the first ~100 placements agree on id, position and
 * rotation for a fixed route + seed.
 */

import { CLUSTER_SIZE, bankMixState, clusterStep, pickBankBuilding } from './bankBuildingMix';
import type { PerformanceMode } from '../domain/performanceTier';
import { bankReliefRamp } from '../renderer/plan/bankRelief';
import type { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import type { ResolvedScenery, SceneryModelId } from '../scene/sceneryAssets';
import { getSegmentSceneryProfile } from '../scene/segmentScenery';
import { buildTerrainProfile, getTerrainReliefForProgress } from '../scene/terrainProfile';
import { type RouteEnrichmentData } from '../scene/routeEnrichment';
import { type SceneryProfile } from '../types/index';
import { seededRandom } from './seededRandom';
import { BANK_STAND_M, standSpecies } from './woodlandTreePlan';
import { BERM_ID, BERM_TOE_M, BERM_WATER_REACH_M, bermHeightAt, GRASS_MARGIN_ID, marginItems, marginKindFor, planMargin, REED_MARGIN_ID } from './waterlineMargin';
import { placementRecipeFor } from './placementRecipes';
import { townFurnitureItems } from './townFurniture';
import { waterHalfWidthAt } from './waterHalfWidth';
import { keepClearHalfWidth } from './laneClearance';
import {
  BUILT_IN_FOOTPRINT_LOOKUP,
  footprintRadiusFor,
  footprintReachFor,
  type FootprintLookup,
} from './sceneryFootprints';

export const ASSET_SCALE = 0.001;

export type Category = keyof ResolvedScenery;

export const CATEGORY_OFFSET: Record<Category, [number, number]> = {
  surface: [0, 6],
  inWater: [0, 5],
  bankEdge: [6, 11],
  furniture: [8, 15],
  scatter: [15, 35],
  buildings: [45, 95],
  // #725 FR3 — kit trees fill the bank from just behind the scatter out
  // to the sprite limit (`SPRITE_NEAR_LIMIT_METRES`), where cards take over.
  trees: [16, 118],
  landform: [115, 150],
  backdrop: [195, 240],
};

export const LAND_BANDS: readonly Category[] = [
  'bankEdge', 'furniture', 'scatter', 'trees', 'buildings', 'landform', 'backdrop',
];

const MIN_BAND_STEP_METRES = 1;
const SCENERY_WATER_MARGIN_METRES = 2;
/** FR3: every bank footing stands this far clear of the waterline after
 *  accounting for its own footprint radius. */
const BANK_FOOTING_MARGIN_METRES = 1;
/** FR2: surface / in-water items hug the bank at most this far in. */
const WATER_PROP_BANK_INSET_METRES = 4;
/** Minimum clearance between a water prop's near edge and the waterline. */
const WATER_PROP_WATERLINE_MARGIN_METRES = 0.5;

const nearestBankOffset = (halfWidth: number): number => halfWidth + SCENERY_WATER_MARGIN_METRES;
const sideOfOffset = (offset: number): 'left' | 'right' => (offset < 0 ? 'left' : 'right');

export const bandsClearOf = (halfWidth: number): Record<Category, [number, number]> => {
  const bands = { ...CATEGORY_OFFSET };
  let previousInner = Number.NEGATIVE_INFINITY;
  for (const cat of LAND_BANDS) {
    const [oMin, oMax] = CATEGORY_OFFSET[cat];
    const inner = Math.max(oMin, nearestBankOffset(halfWidth), previousInner + MIN_BAND_STEP_METRES);
    bands[cat] = [inner, oMax + (inner - oMin)];
    previousInner = inner;
  }
  return bands;
};

export type Footing = 'bank' | 'water';
const footingOf = (cat: Category): Footing => (cat === 'surface' || cat === 'inWater' ? 'water' : 'bank');

export const CATEGORY_FACE: Record<Category, boolean> = {
  surface: false, inWater: false, bankEdge: true, furniture: true, scatter: false,
  trees: false, landform: true, backdrop: true, buildings: true,
};


export interface Placement {
  id: SceneryModelId;
  position: [number, number, number];
  rotationY: number;
  scale: number;
  progress: number;
  footing: Footing;
  /** The band it was placed in (#725 FR8 counts trees and bank objects by it). */
  category?: Category;
  /**
   * #1184 FR3 — radians the model tips toward the water about its own X
   * axis (its +Z faces the water, from `rotationY`); a leaning bank tree.
   */
  leanRad?: number;
}

export const MAX_INSTANCES_PER_SIDE = 900;
export const MAX_SAMPLE_BANDS = 22;

export const thinToCeiling = (
  placements: Placement[],
  ceiling: number = MAX_INSTANCES_PER_SIDE,
): Placement[] => {
  if (placements.length <= ceiling) return placements;
  const stride = placements.length / ceiling;
  const kept: Placement[] = [];
  for (let i = 0; kept.length < ceiling && Math.floor(i * stride) < placements.length; i += 1) {
    kept.push(placements[Math.floor(i * stride)]!);
  }
  return kept;
};

export const pick = (ids: SceneryModelId[], seed: number): SceneryModelId | null =>
  ids.length === 0 ? null : ids[Math.floor(seededRandom(seed) * ids.length)]!;

/** Mirror of `src/lib/scene/sceneryPlacement.ts`'s `SCENERY_BUDGET`. */
export type { PerformanceMode };
const SCENERY_BUDGET: Record<PerformanceMode, number> = {
  basic: 0.4, low: 0.5, medium: 0.7, high: 0.85, 'extra-high': 1, ultra: 1,
};
export const budgetFor = (mode: PerformanceMode): number => SCENERY_BUDGET[mode] ?? SCENERY_BUDGET.medium;

/**
 * #725 VP-07 FR1 — one placement station every `S` metres of route, by tier.
 * Before this a route had a fixed ~15 stations at medium whatever its
 * length (one every ~450 m on the demo, every 1.3 km on a 20 km course).
 */
export const STATION_SPACING_METRES: Record<PerformanceMode, number> = {
  basic: 60, low: 45, medium: 35, high: 28, 'extra-high': 22, ultra: 18,
};
/** Fewest stations on any route at medium; scaled by spacing on other tiers. */
export const MIN_STATIONS_AT_MEDIUM = 6;
export const stationSpacingFor = (mode: PerformanceMode): number =>
  STATION_SPACING_METRES[mode] ?? STATION_SPACING_METRES.medium;

/**
 * #725 FR1 — the rarer categories come at a distance cadence, so they keep
 * the same density per km on any route length and at any station spacing.
 */
export const CATEGORY_EVERY_METRES = {
  landform: 1200,
} as const;

/**
 * #725 VP-07 FR4 — the far-backdrop ring. A low ridge (or, in a built-up
 * band, a skyline strip in front of it) every few hundred metres along both
 * banks, a few hundred metres out, so the horizon is never bare sky on
 * flat grass. Both models cost a few hundred to two thousand triangles;
 * the 35k-triangle treeline strip stays an occasional backdrop.
 */
export const RING_RIDGE_ID: SceneryModelId = 'f46-hill-ridge-far';
export const RING_SKYLINE_ID: SceneryModelId = 'f47-skyline-strip';
/** `ring-townscape` — the low town (two-storey houses, gable roofs, trees) the ring puts behind a village or suburb. */
export const RING_TOWNSCAPE_ID: SceneryModelId = 'f50-townscape-strip';
export const RING_IDS: ReadonlySet<string> = new Set([RING_RIDGE_ID, RING_SKYLINE_ID, RING_TOWNSCAPE_ID]);
/**
 * The ring's built strip for a shore of `profile`: with `townscape` on,
 * only a city front keeps the high-rise skyline (12-35 m blocks); a
 * residential, village, town or commercial shore gets the low town. The
 * ring draws either only where the course has no real built form, and
 * `commercial` is any industrial yard or lone building the shore samples
 * met first (the boat depot on Brno's Prygl reservoir, course 13).
 */
export const ringSkylineIdFor = (profile: SceneryProfile, townscape: boolean): SceneryModelId =>
  townscape && profile !== 'small-city' ? RING_TOWNSCAPE_ID : RING_SKYLINE_ID;
/** Metres along the bank between ridges (each about 260 m long, so they overlap). */
export const RING_RIDGE_EVERY_METRES = 120;
/** Metres along the bank between skyline strips (each about 94 m long). */
export const RING_SKYLINE_EVERY_METRES = 90;
/** Nearest a ring piece stands to the route centreline, metres, and how deep the ring is. */
export const RING_NEAR_METRES = 300;
export const RING_DEPTH_METRES = 80;
/** A ring piece clears the water by half its depth (ridge 60 m deep, skyline 8 m). */
const RING_BANK_CLEAR_METRES = 30;
/** The second, farther row of ridges: metres out, and metres apart. */
export const RING_FAR_ROW_METRES = 650;
export const RING_FAR_ROW_EVERY_METRES = 300;
/** How far past the start and the finish the ring carries on, metres. */
export const RING_PAST_END_METRES = 1200;

/**
 * #725 FR1 — per-side instance ceiling, scaled with the route's length so
 * a long route is not thinned below the density of a short one. Five
 * placements per station is above what the densest recipe emits (#725 FR2).
 */
export const instanceCeilingFor = (lengthMetres: number, spacingMetres: number): number =>
  Math.max(MAX_INSTANCES_PER_SIDE, Math.ceil((Math.max(0, lengthMetres) / Math.max(1, spacingMetres)) * 5));
/**
 * #623 D2-a (Phase 1) — the kit-tree flora pass is now wired on every
 * tier that draws trees (basic/low included). The old procedural
 * `floraSolidPool` is retired; per-species density on basic/low falls
 * out of `budgetFor` (0.4 / 0.5 of medium) and shadow casting stays
 * gated by `tierCaps.castSceneryShadows` so basic/low kit trees still
 * don't cast.
 */
export const keepsKitTrees = (_mode: PerformanceMode): boolean => true;

export const distinctProfiles = (
  enrichment?: RouteEnrichmentData | null,
): SceneryProfile[] => {
  const set = new Set<SceneryProfile>();
  for (const s of enrichment?.segmentProfiles ?? []) set.add(s.sceneryProfile);
  if (set.size === 0) set.add('fallback');
  return Array.from(set);
};

export interface PlacementInput {
  curve?: RouteCurve | null;
  enrichment?: RouteEnrichmentData | null;
  resolvedByProfile: Map<SceneryProfile, ResolvedScenery>;
  budget: number;
  side: 'left' | 'right';
  /** `bank-grass` — the grass margin along each bare run of the waterline margin. */
  grassMargin?: boolean;
  /** `bank-berm` — a low earth bank along each bare and wooded run of the waterline margin. */
  bankBerm?: boolean;
  /** `town-furniture` — lamps, benches and bins along each town reach. */
  townFurniture?: boolean;
  /** `woodland-stands` — the bank's trees in stands of a species ({@link standSpecies}), not one of each in turn. */
  woodlandStands?: boolean;
  /** `bank-mix` — landmarks spaced apart, no bank building beside its twin (`bankBuildingMix.ts`). */
  bankMix?: boolean;
  /** `bank-clusters` — bank buildings in frontages of three, a third as often (`bankBuildingMix.ts`). */
  bankClusters?: boolean;
  /** `ring-townscape` — the ring's low town behind residential and village shores ({@link ringSkylineIdFor}). */
  townscapeRing?: boolean;
  kitTrees?: boolean;
  /** #723 FR3 — footprint radius lookup from the manifest. When null, a
   *  per-tier fallback keeps the keep-clear maths safe. */
  footprintLookup?: FootprintLookup | null;
  /** #725 FR1 — metres between stations along the curve
   *  ({@link stationSpacingFor}). Defaults to medium's. */
  stationSpacingMetres?: number;
}

/**
 * Compute the |offset| range along a side's perpendicular where a model
 * of radius `radius` (scene m) may be placed without breaking FR1 (the
 * racing-line keep-clear corridor), FR2 (surface/in-water items hug the
 * bank) or FR3 (bank footings sit wholly on land). Returns `null` when
 * the river is too narrow for the category at this progress.
 */
export const placementOffsetRange = (
  cat: Category,
  halfWidth: number,
  radius: number,
  bandOuter: number,
): { inner: number; outer: number } | null => {
  const corridor = keepClearHalfWidth();
  if (cat === 'surface' || cat === 'inWater') {
    // FR2 — place within WATER_PROP_BANK_INSET_METRES of the bank.
    const outerBank = halfWidth - radius - WATER_PROP_WATERLINE_MARGIN_METRES;
    const innerBank = Math.max(
      halfWidth - WATER_PROP_BANK_INSET_METRES - radius,
      corridor + radius + WATER_PROP_WATERLINE_MARGIN_METRES,
    );
    if (innerBank > outerBank) return null;
    return { inner: innerBank, outer: outerBank };
  }
  // Bank footings (bankEdge, furniture, scatter, trees, buildings, landform, backdrop).
  // FR3: nearest edge of the footprint must lie `BANK_FOOTING_MARGIN_METRES`
  // past the waterline. FR1: it must also be clear of the racing corridor
  // — the bank case is always the stricter test on a non-degenerate river.
  const inner = Math.max(
    halfWidth + BANK_FOOTING_MARGIN_METRES + radius,
    corridor + radius,
  );
  const outer = Math.max(inner + MIN_BAND_STEP_METRES, bandOuter);
  return { inner, outer };
};

/** The smallest and largest a bank tree is drawn, against its model. */
export const BANK_TREE_SCALE_MIN = 0.5;
export const BANK_TREE_SCALE_MAX = 1.55;

/**
 * The size of one bank tree from its draw `u` in [0, 1): about a fifth are
 * young trees (0.5 to 0.8 of the model), most are mature (0.8 to 1.25) and
 * the rest are old giants (up to 1.55). One even range, as before, left a
 * bank of trees that all looked the same age.
 */
export const bankTreeScale = (u: number): number => {
  const v = Math.min(0.999999, Math.max(0, u));
  if (v < 0.22) return BANK_TREE_SCALE_MIN + (v / 0.22) * (0.8 - BANK_TREE_SCALE_MIN);
  if (v < 0.85) return 0.8 + ((v - 0.22) / 0.63) * 0.45;
  return 1.25 + ((v - 0.85) / 0.15) * (BANK_TREE_SCALE_MAX - 1.25);
};

/** A spot beside the course a placement is laid out from: its station on the curve and the bank's perpendicular. */
interface BankSpot {
  t: number;
  /** The station's position (scene XZ), slid along the bank for a spread placement. */
  x: number;
  z: number;
  /** The unit left-hand perpendicular (tangent × up). */
  perpX: number;
  perpZ: number;
  /** The bank's relief height at the station. */
  y: number;
  /** The tangent's heading. */
  baseRot: number;
}

/**
 * One kit piece of `cat` on the bank of `sign` (−1 left, +1 right), from the
 * profile's `resolved` models, or null where nothing fits: no model, or a
 * river too narrow for the category's corridor-safe band (FR2).
 */
function placeOnBank(
  input: PlacementInput,
  footprintLookup: FootprintLookup | null,
  cat: Category,
  sign: number,
  spot: BankSpot,
  seed: number,
  resolved: ResolvedScenery,
  bank: BankMix | null = null,
): Placement | null {
  const { t } = spot;
  const id = cat === 'trees' && input.woodlandStands === true
    ? (standSpecies(resolved.trees, spot.x, spot.z, seededRandom(seed + 7), seededRandom(seed), BANK_STAND_M) ?? null)
    : cat === 'buildings' && bank
      ? pickBankBuilding(resolved.buildings, seed, t * bank.routeM, bank.state)
      : pick(resolved[cat] as SceneryModelId[], seed);
  if (!id) return null;
  const halfWidth = waterHalfWidthAt(input.enrichment, t, sideOfOffset(sign));
  const radius = footprintRadiusFor(id, footprintLookup);
  const bandOuter = bandsClearOf(halfWidth)[cat][1];
  const range = placementOffsetRange(cat, halfWidth, radius, bandOuter);
  // FR2: drop the item when the river is too narrow for a corridor-safe
  // bank-side placement. For bank footings this is near-impossible
  // (the band already pushes outward on a narrow river), so it only
  // ever drops a surface/in-water item at a pinch point.
  if (!range) return null;
  const offset = sign * (range.inner + seededRandom(seed + 1) * (range.outer - range.inner));
  const x = spot.x + spot.perpX * offset;
  const z = spot.z + spot.perpZ * offset;
  // #745 FR1: the bank climbs from the waterline to the relief height, so
  // a piece near the water stands lower than one up the bank.
  const y = cat === 'surface' ? 0.15 : spot.y * bankReliefRamp(Math.abs(offset) - halfWidth);
  const faceWater = sign < 0 ? Math.PI / 2 : -Math.PI / 2;
  // A reed-fringe piece lies square and full size wherever it lands, so it
  // lines up with the margin's own fringe (#1184 FR3 laptop review).
  const fringe = id === REED_MARGIN_ID;
  const rotationY = CATEGORY_FACE[cat]
    ? spot.baseRot + faceWater + (fringe ? 0 : (seededRandom(seed + 2) - 0.5) * 0.4)
    : seededRandom(seed + 2) * Math.PI * 2;
  const scale = ASSET_SCALE * (cat === 'trees' ? bankTreeScale(seededRandom(seed + 3)) : fringe ? 1 : 0.8 + seededRandom(seed + 3) * 0.5);
  return { id, position: [x, y, z], rotationY, scale, progress: t, footing: footingOf(cat), category: cat };
}

/** `bank-mix` — the route's running state for its bank buildings, and its length (m). */
interface BankMix {
  readonly state: ReturnType<typeof bankMixState>;
  readonly routeM: number;
}

/**
 * `bank-clusters` — a neighbour each side of bank building `p` along the bank,
 * the same way round and as far from the water: a short frontage, not a lone
 * house.
 */
function clusterNeighbours(
  footprintLookup: FootprintLookup | null,
  p: Placement,
  spot: BankSpot,
  seed: number,
  resolved: ResolvedScenery,
  bank: BankMix | null,
): Placement[] {
  const alongX = spot.perpZ;
  const alongZ = -spot.perpX;
  const radius = footprintRadiusFor(p.id, footprintLookup);
  const out: Placement[] = [];
  for (const side of [-1, 1]) {
    const s2 = seed + (side < 0 ? 11 : 17);
    const id2 = bank ? pickBankBuilding(resolved.buildings, s2, spot.t * bank.routeM, bank.state) : pick(resolved.buildings, s2);
    if (!id2) continue;
    const r2 = footprintRadiusFor(id2, footprintLookup);
    const along = side * clusterStep(radius * (p.scale / ASSET_SCALE), r2 * (p.scale / ASSET_SCALE), seededRandom(s2 + 1));
    out.push({ ...p, id: id2, position: [p.position[0] + alongX * along, p.position[1], p.position[2] + alongZ * along] });
  }
  return out;
}

/**
 * #725 FR2 — how many of a thing each station owes: the profile's recipe
 * sets how much of each category a stretch of bank gets, and a running count
 * per side carries the fraction from one station to the next, so the rate
 * holds at any spacing.
 */
function createDueCounter(density: number, stepMetres: number): {
  due: (sign: number, what: string, per100m: number) => number;
  dueEvery: (sign: number, what: string, everyMetres: number) => number;
} {
  const owed = new Map<string, number>();
  const due = (sign: number, what: string, per100m: number): number => {
    const key = `${sign}${what}`;
    const total = (owed.get(key) ?? 0) + (per100m * density * stepMetres) / 100;
    const n = Math.floor(total);
    owed.set(key, total - n);
    return n;
  };
  const dueEvery = (sign: number, what: string, everyMetres: number): number =>
    Number.isFinite(everyMetres) ? due(sign, what, 100 / everyMetres / density) : 0;
  return { due, dueEvery };
}

/** One far-ring piece (#725 FR4) at `offset` across the bank, facing the water. */
function ringPiece(id: SceneryModelId, seed: number, at: { x: number; y: number; z: number }, sign: number, baseRot: number, t: number): Placement {
  const faceWater = sign < 0 ? Math.PI / 2 : -Math.PI / 2;
  return {
    id,
    position: [at.x, at.y, at.z],
    rotationY: baseRot + faceWater + (seededRandom(seed + 2) - 0.5) * 0.3,
    scale: ASSET_SCALE * (0.9 + seededRandom(seed + 3) * 0.4),
    progress: t,
    footing: 'bank',
  };
}

/**
 * #725 FR4 — the river runs on past the start and the finish, and so does
 * the ring: ridges along the line of each end for a kilometre. Returns the
 * ridges and the seed after them.
 */
function pastEndRidges(
  curve: RouteCurve,
  enrichment: RouteEnrichmentData | null | undefined,
  side: 'left' | 'right',
  startSeed: number,
): { ridges: Placement[]; seed: number } {
  const wantSign = side === 'left' ? -1 : 1;
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const ridges: Placement[] = [];
  let seed = startSeed;
  for (const [t, dir] of [[0, -1], [0.999, 1]] as const) {
    curve.sample(t, sample);
    const tx = sample.tangent[0]!;
    const tz = sample.tangent[2]!;
    const len = Math.hypot(tx, tz) || 1;
    const px = -tz / len;
    const pz = tx / len;
    const baseRot = Math.atan2(tx, tz);
    const halfWidth = waterHalfWidthAt(enrichment, t, side);
    for (let m = RING_RIDGE_EVERY_METRES / 2; m <= RING_PAST_END_METRES; m += RING_RIDGE_EVERY_METRES) {
      seed += 5;
      const offset = wantSign * (Math.max(RING_NEAR_METRES + RING_DEPTH_METRES * 0.5, halfWidth + RING_BANK_CLEAR_METRES) + seededRandom(seed + 1) * RING_DEPTH_METRES);
      const at = { x: sample.position[0]! + (dir * tx * m) / len + px * offset, y: 0, z: sample.position[2]! + (dir * tz * m) / len + pz * offset };
      ridges.push(ringPiece(RING_RIDGE_ID, seed, at, wantSign, baseRot, t));
    }
  }
  return { ridges, seed };
}

/** Without a curve: each category in a few evenly spread bands down a straight 800 m reach. */
function fallbackBandPlacements(input: PlacementInput, footprintLookup: FootprintLookup | null, fallback: ResolvedScenery): Placement[] {
  const out: Placement[] = [];
  const sign = input.side === 'left' ? -1 : 1;
  let seed = input.side === 'left' ? 1000 : 5000;
  const bands: Array<[Category, number]> = [
    ['surface', 4], ['bankEdge', 7], ['furniture', 5],
    ['scatter', 9], ['trees', 7], ['landform', 3], ['backdrop', 2],
  ];
  for (const [cat, baseCount] of bands) {
    const count = Math.max(1, Math.round(baseCount * input.budget));
    const step = 760 / count;
    for (let i = 0; i < count; i++) {
      seed += 5;
      const z = -380 + i * step + (seededRandom(seed) - 0.5) * step * 0.6;
      const spot: BankSpot = { t: (z + 400) / 800, x: 0, z, perpX: 1, perpZ: 0, y: 0, baseRot: 0 };
      const p = placeOnBank(input, footprintLookup, cat, sign, spot, seed, fallback);
      if (p) out.push(p);
    }
  }
  return out;
}

/** The running state of a route's walk down its stations: what it has placed and the seed it has drawn to. */
interface StationWalk {
  readonly input: PlacementInput;
  readonly footprintLookup: FootprintLookup | null;
  readonly fallback: ResolvedScenery | undefined;
  readonly kitTrees: boolean;
  /** The bank asked for (−1 left, +1 right). */
  readonly wantSign: number;
  readonly stepMetres: number;
  readonly landformEvery: number;
  readonly counter: ReturnType<typeof createDueCounter>;
  readonly bank: BankMix | null;
  readonly out: Placement[];
  seed: number;
}

/** A station on the curve: its bank spot and the curve's tangent (x, z) there. */
interface Station {
  readonly spot: BankSpot;
  readonly tx: number;
  readonly tz: number;
}

/** The station at `t` down the curve, on the bank strip's land (`sample` is scratch). */
function stationAt(curve: RouteCurve, terrain: ReturnType<typeof buildTerrainProfile>, t: number, sample: { position: Float32Array; tangent: Float32Array; angle: number }): Station {
  curve.sample(Math.min(0.999, t), sample);
  // Left-hand perpendicular (tangent × up) = (−tz, 0, tx).
  const tx = sample.tangent[0]!;
  const tz = sample.tangent[2]!;
  const perpLen = Math.hypot(-tz, tx) || 1;
  const spot: BankSpot = {
    t,
    x: sample.position[0]!,
    z: sample.position[2]!,
    perpX: -tz / perpLen,
    perpZ: tx / perpLen,
    y: getTerrainReliefForProgress(terrain, t),
    baseRot: Math.atan2(tx, tz),
  };
  return { spot, tx, tz };
}

/** One piece of `cat` on the bank of `sign` at `spot`, with its cluster neighbours; nothing off the asked-for bank. */
function putOnBank(walk: StationWalk, placing: boolean, sign: number, resolved: ResolvedScenery, cat: Category, spot: BankSpot, putSeed: number): void {
  if (!placing || (cat === 'trees' && !walk.kitTrees)) return;
  const { input, footprintLookup, bank, out } = walk;
  const p = placeOnBank(input, footprintLookup, cat, sign, spot, putSeed, resolved, bank);
  if (!p) return;
  out.push(p);
  if (cat === 'buildings' && input.bankClusters === true) out.push(...clusterNeighbours(footprintLookup, p, spot, putSeed, resolved, bank));
}

/** The bank's categories at one station, as many as each is due; several of one spread along the bank rather than stacking on the station's line. */
function placeBankCategories(walk: StationWalk, i: number, { spot, tx, tz }: Station, sign: number, placing: boolean, resolved: ResolvedScenery, recipe: ReturnType<typeof placementRecipeFor>): void {
  const { due, dueEvery } = walk.counter;
  const put = (cat: Category, at: BankSpot, putSeed: number) => putOnBank(walk, placing, sign, resolved, cat, at, putSeed);
  const putN = (cat: Category, n: number) => {
    for (let k = 0; k < n; k++) {
      walk.seed += 5;
      const along = (seededRandom(walk.seed + 4) - 0.5) * walk.stepMetres;
      put(cat, { ...spot, x: spot.x + tx * along, z: spot.z + tz * along }, walk.seed);
    }
  };
  putN('trees', due(sign, 'trees', recipe.treesPer100m));
  putN('scatter', due(sign, 'scatter', recipe.scatterPer100m));
  putN('bankEdge', due(sign, 'bankEdge', recipe.bankEdgePer100m));
  putN('surface', due(sign, 'surface', recipe.surfacePer100m));
  putN('furniture', dueEvery(sign, 'furniture', recipe.furnitureEveryMetres));
  putN('buildings', dueEvery(sign, 'buildings', recipe.buildingsEveryMetres * (walk.input.bankClusters === true ? CLUSTER_SIZE : 1)));
  if (i % walk.landformEvery === 0 && sign < 0) { walk.seed += 5; put('landform', spot, walk.seed); }
}

/** #725 FR4 — the far ring at one station on the asked-for bank: ridges, a second row, and a skyline where the bank is built. */
function placeFarRing(walk: StationWalk, { spot, tx, tz }: Station, sign: number, profile: SceneryProfile, recipe: ReturnType<typeof placementRecipeFor>): void {
  const { dueEvery } = walk.counter;
  const { t } = spot;
  const halfWidth = waterHalfWidthAt(walk.input.enrichment, t, sideOfOffset(sign));
  const ring = (id: SceneryModelId, n: number, near: number) => {
    for (let k = 0; k < n; k++) {
      walk.seed += 5;
      const along = (seededRandom(walk.seed + 4) - 0.5) * walk.stepMetres;
      const offset = sign * (Math.max(near, halfWidth + RING_BANK_CLEAR_METRES) + seededRandom(walk.seed + 1) * RING_DEPTH_METRES);
      const at = { x: spot.x + tx * along + spot.perpX * offset, y: spot.y, z: spot.z + tz * along + spot.perpZ * offset };
      walk.out.push(ringPiece(id, walk.seed, at, sign, spot.baseRot, t));
    }
  };
  ring(RING_RIDGE_ID, dueEvery(sign, 'ring', RING_RIDGE_EVERY_METRES), RING_NEAR_METRES + RING_DEPTH_METRES * 0.5);
  // A second row behind, past a meander belt that thins the first.
  ring(RING_RIDGE_ID, dueEvery(sign, 'ring-far', RING_FAR_ROW_EVERY_METRES), RING_FAR_ROW_METRES);
  if (recipe.buildingsEveryMetres <= 600) ring(ringSkylineIdFor(profile, walk.input.townscapeRing === true), dueEvery(sign, 'ring-skyline', RING_SKYLINE_EVERY_METRES), RING_NEAR_METRES - 40);
}

/**
 * One bank at one station. Only the asked-for bank is placed; the other
 * still draws its seeds and running counts, so either side's layout is the
 * same whichever is asked for.
 */
function placeStationSide(walk: StationWalk, i: number, station: Station, sign: number): void {
  const { input } = walk;
  const profile = getSegmentSceneryProfile(input.enrichment, station.spot.t, sideOfOffset(sign));
  const resolved = input.resolvedByProfile.get(profile) ?? walk.fallback;
  if (!resolved) return;
  const recipe = placementRecipeFor(profile);
  const placing = sign === walk.wantSign;
  placeBankCategories(walk, i, station, sign, placing, resolved, recipe);
  if (placing) placeFarRing(walk, station, sign, profile, recipe);
}

export const computePlacements = (input: PlacementInput): Placement[] => {
  const { curve, enrichment, resolvedByProfile, side, kitTrees = true, footprintLookup = BUILT_IN_FOOTPRINT_LOOKUP } = input;
  const firstResolved = resolvedByProfile.values().next().value as ResolvedScenery | undefined;
  const fallback = resolvedByProfile.get('fallback') ?? firstResolved;
  if (!curve) {
    const stations = fallback ? fallbackBandPlacements(input, footprintLookup, fallback) : [];
    const thinned = swapForLeaningTrees(thinToCeiling(ringClearOfCourse(stations, curve), MAX_INSTANCES_PER_SIDE), [], 0);
    return [...thinned.stations, ...thinned.leaning];
  }

  // #1184 FR5 — the same land the bank strip draws (procedural with no elevations).
  const terrain = buildTerrainProfile(enrichment?.elevations, curve.lengthMeters);
  const spacing = input.stationSpacingMetres ?? STATION_SPACING_METRES.medium;
  const lengthMetres = curve.lengthMeters;
  // #725 FR1 — stations by distance, not by count.
  // A short route still gets a handful of stations, more on denser tiers.
  const minSteps = Math.ceil((MIN_STATIONS_AT_MEDIUM * STATION_SPACING_METRES.medium) / spacing);
  const stepCount = Math.max(minSteps, Math.round(lengthMetres / spacing));
  const stepMetres = lengthMetres / stepCount;
  const walk: StationWalk = {
    input,
    footprintLookup,
    fallback,
    kitTrees,
    wantSign: side === 'left' ? -1 : 1,
    stepMetres,
    landformEvery: Math.max(1, Math.round(CATEGORY_EVERY_METRES.landform / Math.max(1, stepMetres))),
    counter: createDueCounter(STATION_SPACING_METRES.medium / spacing, stepMetres),
    bank: input.bankMix === true ? { state: bankMixState(), routeM: lengthMetres } : null,
    out: [],
    seed: 100,
  };
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  for (let i = 0; i <= stepCount; i++) {
    const station = stationAt(curve, terrain, i / stepCount, sample);
    for (const sign of [-1, 1]) placeStationSide(walk, i, station, sign);
  }
  const out = walk.out;
  out.push(...pastEndRidges(curve, enrichment, side, walk.seed).ridges);
  // #1184 FR3 — the waterline margin, kept out of the ceiling's thinning
  // so the reed fringe stays continuous.
  const margin: Placement[] = [...marginPlacements(input, terrain, fallback)];
  if (input.townFurniture === true) margin.push(...townFurniturePlacements(input, terrain));
  const { stations, leaning } = swapForLeaningTrees(thinToCeiling(ringClearOfCourse(out, curve), instanceCeilingFor(lengthMetres, spacing)), margin, lengthMetres);
  return [...stations, ...margin.filter((p) => !p.leanRad), ...leaning];
};

/** The nearest a ring piece may stand to any part of the course, metres (the skyline row's own offset). */
export const RING_COURSE_CLEAR_METRES = RING_NEAR_METRES - 40;

/**
 * #1323 follow-up — a ring piece is thrown out from the station that placed
 * it, so where the river bends back it can land far nearer another stretch
 * of the course (a 260 m ridge 150 m off the water reads as a pale dome).
 * Drop any ring piece nearer the whole course than
 * {@link RING_COURSE_CLEAR_METRES}.
 */
export const ringClearOfCourse = (
  placements: Placement[],
  curve: Pick<RouteCurve, 'lengthMeters' | 'sample'> | null | undefined,
): Placement[] => {
  if (!curve || !(curve.lengthMeters > 0)) return placements;
  const s = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const course: [number, number][] = [];
  const step = 10;
  for (let m = 0; m <= curve.lengthMeters; m += step) {
    curve.sample(Math.min(0.999, m / curve.lengthMeters), s);
    course.push([s.position[0] ?? 0, s.position[2] ?? 0]);
  }
  const clear2 = RING_COURSE_CLEAR_METRES * RING_COURSE_CLEAR_METRES;
  return placements.filter((p) => {
    if (!RING_IDS.has(p.id)) return true;
    const x = p.position[0];
    const z = p.position[2];
    for (const [cx, cz] of course) {
      const dx = x - cx;
      const dz = z - cz;
      if (dx * dx + dz * dz < clear2) return false;
    }
    return true;
  });
};

/** A leaning waterline tree stands in for a station tree within this many metres along. */
export const LEAN_SWAP_METRES = 40;

/**
 * #1184 FR3 under the maintainer's 12-12 density decision (today's mesh density, no
 * increase): each leaning waterline tree replaces the nearest station tree
 * on its bank within {@link LEAN_SWAP_METRES}, so the bank keeps its tree
 * count. A leaning tree with no station tree near enough is dropped.
 */
const swapForLeaningTrees = (
  kept: readonly Placement[],
  margin: readonly Placement[],
  lengthMetres: number,
): { stations: Placement[]; leaning: Placement[] } => {
  const stations = kept.slice();
  const leaning: Placement[] = [];
  if (!(lengthMetres > 0)) return { stations, leaning };
  const window = LEAN_SWAP_METRES / lengthMetres;
  for (const lean of margin) {
    if (!lean.leanRad) continue;
    let best = -1;
    let bestGap = window;
    for (let i = 0; i < stations.length; i++) {
      const p = stations[i]!;
      if (p.category !== 'trees') continue;
      const gap = Math.abs(p.progress - lean.progress);
      if (gap <= bestGap) {
        best = i;
        bestGap = gap;
      }
    }
    if (best >= 0) {
      stations.splice(best, 1);
      leaning.push(lean);
    }
  }
  return { stations, leaning };
};

/**
 * #1184 FR3 — one bank's waterline margin (`waterlineMargin.ts`) as
 * placements: reed-margin pieces at the bank's inner edge facing the water,
 * and leaning trees whose +Z faces the water and which tip toward it.
 */
const marginPlacements = (
  input: PlacementInput,
  terrain: ReturnType<typeof buildTerrainProfile>,
  fallback: ResolvedScenery | undefined,
): Placement[] => {
  const { curve, enrichment, resolvedByProfile, side, kitTrees = true, footprintLookup = BUILT_IN_FOOTPRINT_LOOKUP } = input;
  if (!curve) return [];
  const lengthMetres = curve.lengthMeters;
  if (!(lengthMetres > 0)) return [];
  const sign = side === 'left' ? -1 : 1;
  const tAt = (along: number): number => Math.min(0.999, Math.max(0, along / lengthMetres));
  const profileAt = (along: number) => getSegmentSceneryProfile(enrichment, tAt(along), side);
  const seed = side === 'left' ? 7100 : 9300;
  const runs = planMargin(lengthMetres, profileAt, seed);
  const treeIdsAt = (along: number): readonly string[] =>
    kitTrees ? ((resolvedByProfile.get(profileAt(along)) ?? fallback)?.trees ?? []) : [];
  const out: Placement[] = [];
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  for (const item of marginItems(runs, treeIdsAt, seed + 11, { grassOnBare: input.grassMargin === true, bermOnBare: input.bankBerm === true })) {
    // A run that strays across into a built reach stops at its wall.
    if (marginKindFor(profileAt(item.alongMetres), 0) === 'wall') continue;
    const t = tAt(item.alongMetres);
    curve.sample(t, sample);
    const tx = sample.tangent[0];
    const tz = sample.tangent[2];
    const tl = Math.hypot(tx!, tz!) || 1;
    const px = -tz! / tl;
    const pz = tx! / tl;
    const halfWidth = waterHalfWidthAt(enrichment, t, side);
    // `bank-grass` — a strip laid along the bank keeps off the water by its
    // depth, not by its length.
    const radius = footprintReachFor(item.id, footprintLookup);
    const range = placementOffsetRange('bankEdge', halfWidth, radius, bandsClearOf(halfWidth).bankEdge[1]);
    if (!range) continue;
    // `bank-berm` — the berm's toe runs just under the water at the
    // waterline, not a footing margin back from it.
    const berm = item.id === BERM_ID;
    const offset = sign * (berm
      ? halfWidth + BERM_WATER_REACH_M - BERM_TOE_M
      : range.inner + item.inset * Math.min(2, range.outer - range.inner));
    const x = sample.position[0]! + px * offset;
    const z = sample.position[2]! + pz * offset;
    // Grass along a bermed run stands on the berm's crest.
    const onBerm = item.id === GRASS_MARGIN_ID && input.bankBerm === true ? bermHeightAt(Math.abs(offset) - halfWidth) : 0;
    const y = getTerrainReliefForProgress(terrain, t) * bankReliefRamp(Math.abs(offset) - halfWidth) + onBerm;
    const tree = item.leanRad > 0;
    // Toward the water from this bank is −sign × perp.
    const towardWater = Math.atan2(-sign * px, -sign * pz);
    // A yaw of towardWater runs a piece's long (model X) axis along the bank,
    // as the station bank-edge pieces do; the old extra quarter turn laid
    // every 8 m fringe piece across the bank, pointing at the water. Fringe
    // pieces lie square at one size so neighbours overlap without a step at
    // each joint (laptop review, 12-12); clumps and trees keep their jitter.
    const fringe = item.id === REED_MARGIN_ID || item.id === GRASS_MARGIN_ID || berm;
    const rotationY = tree
      ? towardWater
      : towardWater + (fringe ? 0 : (seededRandom(item.seed + 2) - 0.5) * 0.3);
    const scale = ASSET_SCALE * (tree ? bankTreeScale(seededRandom(item.seed + 3)) : fringe ? 1 : 0.9 + seededRandom(item.seed + 3) * 0.3);
    // `woodland-stands` — a leaning tree joins the stand its bank is in.
    const id = tree && input.woodlandStands === true
      ? (standSpecies(treeIdsAt(item.alongMetres), sample.position[0]!, sample.position[2]!, seededRandom(item.seed + 7), seededRandom(item.seed), BANK_STAND_M) ?? item.id)
      : item.id;
    out.push({
      id: id as SceneryModelId,
      position: [x, y, z],
      rotationY,
      scale,
      progress: t,
      footing: 'bank',
      // The berm is ground, not a bank object: the density floor does not count it.
      category: tree ? 'trees' : berm ? 'landform' : 'bankEdge',
      ...(tree ? { leanRad: item.leanRad } : {}),
    });
  }
  return out;
};

/**
 * `town-furniture` — one bank's lamps, benches and bins (`townFurniture.ts`)
 * as placements in the furniture band, kept out of the ceiling's thinning
 * like the waterline margin so a promenade's lamps stay evenly spaced.
 */
/** Metres along the course kept clear of town furniture either side of a bridge. */
const TOWN_BRIDGE_CLEAR_M = 20;

const townFurniturePlacements = (
  input: PlacementInput,
  terrain: ReturnType<typeof buildTerrainProfile>,
): Placement[] => {
  const { curve, enrichment, side, footprintLookup = BUILT_IN_FOOTPRINT_LOOKUP } = input;
  if (!curve) return [];
  const lengthMetres = curve.lengthMeters;
  if (!(lengthMetres > 0)) return [];
  const sign = side === 'left' ? -1 : 1;
  const tAt = (along: number): number => Math.min(0.999, Math.max(0, along / lengthMetres));
  const profileAt = (along: number) => getSegmentSceneryProfile(enrichment, tAt(along), side);
  // A bridge's abutments and approach ramps meet the bank here.
  const bridgesAt = (enrichment?.crossings ?? []).map((c) => c.progress * lengthMetres);
  const out: Placement[] = [];
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  for (const item of townFurnitureItems(lengthMetres, profileAt, side === 'left' ? 4100 : 6700)) {
    if (bridgesAt.some((b) => Math.abs(b - item.alongMetres) < TOWN_BRIDGE_CLEAR_M)) continue;
    const t = tAt(item.alongMetres);
    curve.sample(t, sample);
    const tl = Math.hypot(sample.tangent[0]!, sample.tangent[2]!) || 1;
    const px = -sample.tangent[2]! / tl;
    const pz = sample.tangent[0]! / tl;
    const halfWidth = waterHalfWidthAt(enrichment, t, side);
    const radius = footprintReachFor(item.id, footprintLookup);
    const band = bandsClearOf(halfWidth).furniture;
    const range = placementOffsetRange('furniture', halfWidth, radius, band[1]);
    if (!range) continue;
    // Behind the bank-edge band (walls, steps), from the furniture band's own edge.
    const inner = Math.max(range.inner, band[0]);
    const offset = sign * Math.min(range.outer, inner + item.insetMetres);
    const x = sample.position[0]! + px * offset;
    const z = sample.position[2]! + pz * offset;
    const y = getTerrainReliefForProgress(terrain, t) * bankReliefRamp(Math.abs(offset) - halfWidth);
    // Toward the water from this bank is −sign × perp; a yaw of it turns a
    // model's +Z there. The bench's seat is its −Z, so it turns half round.
    const towardWater = Math.atan2(-sign * px, -sign * pz);
    out.push({
      id: item.id,
      position: [x, y, z],
      rotationY: towardWater + (item.facesWater ? Math.PI : 0),
      scale: ASSET_SCALE,
      progress: t,
      footing: 'bank',
      category: 'furniture',
    });
  }
  return out;
};

/**
 * #725 FR8 — one placement of `cat` on `side` at progress `t`, by the same
 * rules a station uses (band, keep-clear corridor, bank relief, facing).
 * `ids` overrides the profile's own list for the category. Null when the
 * profile has nothing for it or the river is too narrow there.
 */
export const placeAtProgress = (args: {
  curve: RouteCurve;
  enrichment?: RouteEnrichmentData | null;
  resolvedByProfile: Map<SceneryProfile, ResolvedScenery>;
  side: 'left' | 'right';
  cat: Category;
  t: number;
  seed: number;
  ids?: readonly SceneryModelId[];
  terrain?: ReturnType<typeof buildTerrainProfile>;
  footprintLookup?: FootprintLookup | null;
  /** Keep at least this far out from the route's centreline (metres), within the band. */
  minOffset?: number;
  /** Keep at most this far out (metres), within the band and never inside `minOffset`. */
  maxOffset?: number;
}): Placement | null => {
  const { curve, enrichment = null, side, cat, t, seed } = args;
  const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  curve.sample(Math.min(0.999, Math.max(0, t)), sample);
  const perpX = -sample.tangent[2]!;
  const perpZ = sample.tangent[0];
  const perpLen = Math.hypot(perpX, perpZ!) || 1;
  const sign = side === 'left' ? -1 : 1;
  const profile = getSegmentSceneryProfile(enrichment, t, side);
  const resolved = args.resolvedByProfile.get(profile) ?? args.resolvedByProfile.get('fallback') ?? args.resolvedByProfile.values().next().value;
  const list = args.ids && args.ids.length > 0 ? args.ids : ((resolved?.[cat] as SceneryModelId[] | undefined) ?? []);
  const id = pick([...list], seed);
  if (!id) return null;
  const halfWidth = waterHalfWidthAt(enrichment, t, side);
  const radius = footprintRadiusFor(id, args.footprintLookup ?? BUILT_IN_FOOTPRINT_LOOKUP);
  const band = placementOffsetRange(cat, halfWidth, radius, bandsClearOf(halfWidth)[cat][1]);
  if (!band) return null;
  const inner = Math.min(band.outer, Math.max(band.inner, args.minOffset ?? 0));
  const range = { inner, outer: Math.max(inner, Math.min(band.outer, args.maxOffset ?? Infinity)) };
  const offset = sign * (range.inner + seededRandom(seed + 1) * (range.outer - range.inner));
  const relief = getTerrainReliefForProgress(args.terrain ?? buildTerrainProfile(enrichment?.elevations, curve.lengthMeters), t);
  const baseRot = Math.atan2(sample.tangent[0]!, sample.tangent[2]!);
  const faceWater = sign < 0 ? Math.PI / 2 : -Math.PI / 2;
  const fringe = id === REED_MARGIN_ID;
  return {
    id,
    position: [
      sample.position[0]! + (perpX / perpLen) * offset,
      relief * bankReliefRamp(Math.abs(offset) - halfWidth),
      sample.position[2]! + (perpZ! / perpLen) * offset,
    ],
    rotationY: CATEGORY_FACE[cat]
      ? baseRot + faceWater + (fringe ? 0 : (seededRandom(seed + 2) - 0.5) * 0.4)
      : seededRandom(seed + 2) * Math.PI * 2,
    scale: ASSET_SCALE * (cat === 'trees' ? bankTreeScale(seededRandom(seed + 3)) : fringe ? 1 : 0.8 + seededRandom(seed + 3) * 0.5),
    progress: t,
    footing: footingOf(cat),
    category: cat,
  };
};
