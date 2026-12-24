/**
 * Shell route → engine `SceneryRoute` adapter (#570 AC2, extended for #549).
 *
 * The `/row` screen hands the WebGPU engine a route through the `rideCanvas`
 * seam. The engine treats the route as `unknown` and only acts on it when it
 * is a `SceneryRoute` — an object with a `pools` array — reading `curvePoints`
 * (world-space points for the boat/ghost curve) and `totalDistanceMeters` (the
 * real route length it maps row distance onto). A plain `WaterRoute` has
 * neither, so without this adapter the engine falls back to a canned straight
 * line and the boat never follows the selected route.
 *
 * Beyond that minimum, this adapter forwards:
 *   - `isClosedLoop`: so a lap route wraps instead of showing a seam where
 *     the finish meets the start. Detection mirrors
 *     `src/lib/scene/curve.ts`'s `isClosedLoop` (≥4 coords and the
 *     endpoints within 5 m).
 *   - `waterEdgesForProgress`: per-progress shore widths taken from the
 *     route's OSM enrichment via `getWaterEdgesSceneUnitsForProgress`, so
 *     the water strip bends and widens with the measured river rather than
 *     sitting as a symmetric ±20 m ribbon. Falls back to the enrichment's
 *     `waterWidthMeters` or the engine's default half-width when no
 *     enrichment is passed.
 *
 * Framework-free and intentionally not coupled to the engine's own types: the
 * seam passes the route as `unknown`, so the return shape mirrors the engine's
 * `SceneryRoute` structurally without importing from `src/lib/renderer`.
 *
 * `pools` is empty here: this slice wires the route curve the boat runs on, not
 * the scenery instancing (the engine mounts an empty scenery pass for an empty
 * `pools`, which is what it already does on the fallback route).
 */
import { climateOverride, groundDrynessFor, regionalTreeIds, treeClimateFor, type TreeClimate } from '../scenery/treeClimate';
import { regionalReedAt } from '../scenery/regionalReeds';
import { marginVariantId } from '../scenery/marginVariants';
import { isGardenHome, planGardenBoundaries } from '../scenery/gardenBoundaries';
import { treelineVariantAt } from '../scenery/treelinePlan';
import { townscapeVariantId } from '../scenery/townscapeVariants';
import { bankFootingAt } from '../scenery/bankFooting';
import { buildingStyleFor } from '../scenery/regionalBuildings';
import { beyondEveryLegShore, centrelineIndex, clearOfEveryLeg, sampledCentreline } from '../scenery/everyLegClearance';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../scenery/sceneryFootprints';
import type { WaterRoute } from '../types/index';
import { isClosedRoute } from './rideLoop';
import {
  getWaterEdgesSceneUnitsForProgress,
  type RouteEnrichmentData,
  type WaterBodyType,
} from '../adapters/routeEnrichmentService';
import {
  COASTAL_LAND_SIDE,
  COASTAL_SEA_HALF_WIDTH_METERS,
  COASTAL_TAG,
  resolveWaterType,
  waterWidthForType,
} from '../scenery/waterType';
import { DEFAULT_WATER_WIDTH_METERS } from '../scenery/waterHalfWidth';
import { latLngToMeters } from '../utils/geoUtils';
import type { Landscape } from '../adapters/landscapeService';
import { LAND_COVER_MAX_TEXELS, type LandCoverMask } from '../scenery/landCoverMask';
import { TREELINE_BUDGET, coastLandSide, landscapeScenery, type LandCoverSummary } from '../scenery/landscapeScenery';
import {
  RELIEF_BUDGET,
  heightAt,
  landformSurfaceAt,
  nearestAlongCourse,
  planHorizonRelief,
  reliefClearanceMargin,
  type HorizonReliefInput,
  type ReliefPlan,
} from '../scenery/horizonRelief';
import { liftTreesOverLandforms } from '../scenery/groundTrees';
import { WOODLAND_TREE_BUDGET, planWoodlandTrees } from '../scenery/woodlandTreePlan';
import { WOODLAND_BLOCK_BUDGET, WOODLAND_BLOCK_M, WOODLAND_BLOCK_MAX_FALL_M, planWoodlandBlocks } from '../scenery/woodlandBlockPlan';
import { planBuiltForm, skylineModelFor, type BuiltFormPlan } from '../scenery/builtFormPlan';
import { tierCapsFor } from '../renderer/engine/tierCaps';
import type { OsmBuilding } from '../adapters/routeEnrichmentService';
import { SCENE_SCALE } from '../utils/worldScale';
import { routeCurvePoints, ringToSceneXZ } from '../utils/routeWorldCurve';
import { RouteCurve } from '../renderer/math/curve';
import { vec3 } from '../renderer/math/vec3';
import type { PoolInput } from '../renderer/plan/instancePools';
import {
  batchFoliagePools,
  FOLIAGE_SHAPES,
  filterTreesByFurnitureClearance,
  layoutFoliage,
} from '../scenery/foliagePlan';
import { placeFurniture, routeExtras } from '../scenery/courseFurniture';
import { layoutReeds, layoutRocks, ROCK_SPECIES } from '../scenery/reedRockPlan';
import { layoutLandscape, layoutToBuildingSpecs } from '../scenery/landscapeLayout';
import { SCENERY_PROFILES } from '../scene/sceneryConfig';
import { getSegmentSceneryProfile } from '../scene/segmentScenery';
import {
  applyMaxBuildingsPerSegment,
  buildingSpecsToSceneryGlbs,
  longAxisYaw,
  courseDistance,
  rankBuildingsByVisibility,
  REPEAT_NEAR_METRES,
  type BuildingSpec,
} from '../scenery/buildingKit';
import { ROUTE_SEGMENT_LENGTH_METERS } from '../adapters/routeEnrichmentService';
import {
  budgetFor,
  stationSpacingFor,
  ASSET_SCALE,
  computePlacements,
  placeAtProgress,
  distinctProfiles,
  keepsKitTrees,
  RING_RIDGE_ID,
  RING_SKYLINE_ID,
  RING_TOWNSCAPE_ID,
  type PerformanceMode,
  type Placement,
} from '../scenery/sceneryPlacement';
import {
  computeStructurePlacements,
  routeStructures,
} from '../scenery/sceneryStructures';
import {
  resolveSceneryModels,
  type ResolvedScenery,
  type SceneryModelId,
  TREE_SPECIES_MODELS,
} from '../scene/sceneryAssets';
import { resolveRegion } from '../scene/sceneryRegion';
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import { buildTerrainProfile, getTerrainReliefForProgress } from '../adapters/routeEnrichmentService';
import type { ShoreBiome } from '../scenery/biomeMap';
import { shoreBiomeAt } from '../utils/shoreBiomes';
import { towpathAt, type TowpathSample } from '../utils/towpaths';
import type { RowingClub } from '../utils/rowingClubs';
import { seededRandom } from '../scenery/seededRandom';
import { FLOOR_PROBE_MISSES } from '../scenery/densityFloor';
import { planDistantSilhouettes, realReliefMeters } from '../scenery/distantSilhouettes';
import { DENSITY_FLOOR, FILL_TREE_MIN_OFFSET_M, FLOOR_BLOCKED_SHARE, FLOOR_ROUNDS, type FloorSide, fillProgress, shoreFillIds, fillTreeBand, floorDeficits, floorHash, floorWindows, windowOf } from '../scenery/densityFloor';
import type { FoliageTree } from '../scenery/foliagePlan';
import {
  waterDetectionSummaryOf,
  type WaterDetectionSummary,
} from '../renderer/engine/waterDetectionSummary';

/**
 * #755 FR2 — the stand-in the layouts read the water's width from when no
 * map data has arrived: only the type and its width, no segments, so every
 * other layout input behaves exactly as with no enrichment at all.
 */
const OPEN_WATER_TYPES: ReadonlySet<WaterBodyType> = new Set(['lake', 'reservoir', 'open_water']);

const waterOnlyEnrichment = (routeId: string, waterType: WaterBodyType): RouteEnrichmentData => ({
  routeId,
  elevations: [],
  segmentProfiles: [],
  waterBodyType: waterType,
  waterWidthMeters: waterWidthForType(waterType),
  waterColor: '',
  waveIntensity: 0,
  fetchedAt: 0,
  source: 'fallback',
});

export { LOOP_CLOSURE_TOLERANCE_METERS } from './rideLoop';

export interface WaterEdges {
  left: number;
  right: number;
}

/** Chunk size (metres of route) used when batching foliage into per-chunk pools. */
export const FOLIAGE_CHUNK_METRES = 150;

/**
 * #886 FR4 — every kit tree model id across every species the scene can
 * plant. Used by the post-plan `liftTreesOverLandforms` pass so a bank-strip
 * or woodland tree whose (x, z) falls over a kit landform stands on it.
 */
const KIT_TREE_IDS: ReadonlySet<SceneryModelId> = new Set(
  Object.values(TREE_SPECIES_MODELS).flat(),
);

/**
 * A kit instance sized in metres, as the engine takes it: the kit GLBs are in
 * millimetres, and the engine puts an instance's scale straight into its matrix.
 */
export const kitInstanceInModelUnits = (instance: SceneryInstance): SceneryInstance => ({
  ...instance,
  scale: instance.scale * ASSET_SCALE,
  ...(instance.scaleXZ ? { scaleXZ: [instance.scaleXZ[0] * ASSET_SCALE, instance.scaleXZ[1] * ASSET_SCALE] as [number, number] } : {}),
  ...(instance.scaleY !== undefined ? { scaleY: instance.scaleY * ASSET_SCALE } : {}),
});

/** One GLB-asset instance in world space, ready for `sceneryMeshPass.setInstances`. */
export interface SceneryInstance {
  position: [number, number, number];
  rotationY: number;
  /** Uniform scale. Overridden per-axis by `scaleXZ`/`scaleY` when either is set. */
  scale: number;
  /**
   * #890 FR3 — non-uniform XZ scale, applied on top of `rotationY` so the
   * kit's authored footprint stretches to a real building's half-width
   * and half-depth without rotating it twice. Omitted keeps `scale`.
   */
  scaleXZ?: [number, number];
  /**
   * #890 FR3 — vertical scale, applied independently of `scale`/`scaleXZ`.
   * Used to clamp a building's authored height to the size band's range.
   */
  scaleY?: number;
  /**
   * #1184 FR3 — tilt about the model's own X axis after `rotationY`, so a
   * waterline tree whose +Z faces the water leans out over it.
   */
  leanRad?: number;
  /** #1194 FR3 — rgb multiplier and strength from OSM `building:colour` (d-osm kit). */
  osmTint?: [number, number, number, number];
  /** #1194 FR5 — a kit building's facade/roof atlas tiles (`packKitMaterial`). */
  materialCode?: number;
  /** `regional-buildings` — packed [roof, wall] colour multipliers (`regionalBuildings.ts`). */
  regionPaint?: [number, number];
}

/** All GLB instances for one `SceneryModelId`, so the engine knows what to load. */
export interface SceneryGlbGroup {
  id: SceneryModelId;
  instances: SceneryInstance[];
}

/** The engine-facing route shape (structural match for `SceneryRoute`). */
export interface EngineRoute {
  /** Foliage instance pools, one per (species, chunk). */
  pools: PoolInput[];
  /**
   * #890 FR3 — reserved: no longer surfaced. Every building ships through
   * `sceneryGlbs` as a `d-osm-*` kit entry. Kept as `never` so a caller
   * trying to read it fails at type-check rather than silently.
   */
  buildings?: never;
  /** GLB scenery (bank-edge, scatter, buildings, trees, landform, backdrop,
   * course furniture, bridges, landmarks) — one group per model id. */
  sceneryGlbs?: SceneryGlbGroup[];
  /** #764 FR1 — the map's land-cover class mask for the ground; omitted without land-cover data (FR9). */
  landCover?: LandCoverMask;
  /** #764 FR10 — what the land cover put in the scene. */
  landCoverSummary?: LandCoverSummary;
  /** #763 FR9 — what the real terrain put on the horizon. */
  reliefSummary?: ReliefPlan['summary'];
  /**
   * #1181 FR6 — how far the real land around the route rises, metres
   * (`realReliefMeters`), or null without data. The `flat-horizon` flag
   * reads it (`scenery/flatHorizon.ts`).
   */
  horizonReliefM?: number | null;
  /** `regional-hedgerows` — the route's tree climate, for the trees the engine plants itself. */
  treeClimate?: TreeClimate;
  /**
   * #725 VP-07 FR4 — whether the backdrop ring's ridges (`RING_RIDGE_ID`)
   * are invented: true without real terrain, when any `f46` on the route is
   * the ring's and not a hill the elevation data put there.
   */
  ringRidgesInvented?: boolean;
  /** #765 FR10 — what the map's built form put in the scene. */
  builtSummary?: BuiltFormPlan['summary'] & { source: 'network' | 'cache' | 'bundle' | 'unavailable' };
  /** #885 FR6 — the tier budget each real-map layer was planned to. */
  layerBudgets?: {
    treelines: number;
    woodlandTrees: number;
    woodlandBlocks: number;
    reliefPer4Km: number;
    skylines: number;
    landmarks: number;
    buildingsPerKm: number;
    maskBytes: number;
  };
  /** #449 AC9 — the rownative course id the tier-r placement registry is keyed by; absent for other routes. */
  courseId?: string;
  /** The route's first coordinate: the scene origin of `curvePoints`, for venue anchors. */
  courseOrigin?: { lat: number; lng: number };
  /** #886 FR5, FR6 — how the landforms and kit trees sit against the hills; absent without elevation data. */
  groundingSummary?: {
    landforms: number;
    minLandformClearanceM: number | null;
    trees: number;
    treesInsideLandforms: number;
  };
  /** World-space boat/ghost curve; omitted when the route has too few points. */
  curvePoints?: [number, number, number][];
  /** Real route length in metres, matching the shell's finish detection. */
  totalDistanceMeters?: number;
  /** True when the GPS polyline closes back on itself (≥4 coords, ≤5 m apart). */
  isClosedLoop?: boolean;
  /**
   * Per-progress shore widths in scene units. Called at engine attach time
   * (not per frame), so it's safe to keep the closure alive for the life of
   * the row screen. Omitted when the route has no enrichment — the engine
   * then applies its symmetric fallback.
   */
  waterEdgesForProgress?: (progress: number) => WaterEdges;
  /** #755 FR4 — a coastal course: land on this side only, sea on the other. */
  landSide?: 'left' | 'right';
  /** #741 — the route's water detection, published as `__ROWER3D_WATER_DETECTION`. */
  waterDetectionSummary?: WaterDetectionSummary;
  /**
   * #1134 FR3, FR4 — the resolved water type (for the engine's per-type
   * body tint and still-water foam gate). Omitted on routes whose type
   * resolves to `unknown`, so river defaults still stand.
   */
  waterType?: import('../adapters/routeEnrichmentService').WaterBodyType;
  /**
   * Dominant biome profile along the route — the first profile the enrichment
   * mentions, or 'fallback' when there is none. The bank pass uses it to pick
   * the baked density tile for its grass modulation (#496). One profile per
   * route for now; the per-segment pre-#542 approach is a follow-up.
   */
  dominantProfile?: SceneryProfile;
  /** #725 FR5 — each bank's scenery profile along the route, for the bank's ground cover. */
  profileForProgress?: (progress: number, side: 'left' | 'right') => SceneryProfile;
  /**
   * #725 FR8 — trees and bank objects on each bank per 100 m window once the
   * density floor is met (diagnostics: tests and the debug panel read it).
   */
  densityFloor?: { left: FloorSide; right: FloorSide };
  /** #725 FR10 — each bank's shoreline biome along the route, for the water-edge band. */
  shoreForProgress?: (progress: number, side: 'left' | 'right') => ShoreBiome;
  /** #1146 FR7 — the named rowing clubs beside the route (OSM). */
  rowingClubs?: readonly RowingClub[];
  /** #1146 FR3 — the towpath on each bank at a progress (0..1), or null. */
  towpathForProgress?: (progress: number, side: 'left' | 'right') => TowpathSample | null;
  /** #745 FR1 — land relief (scene units) along the route, from the enrichment's elevations. */
  reliefForProgress?: (progress: number) => number;
  /**
   * Lake / open-water polygons projected into scene XZ (#493 Phase 3b). Each
   * polygon's outer ring and any islands are already in metres relative to
   * the route's local origin, so the renderer only has to tessellate +
   * disc-clip. Omitted when the route has no polygon water (a river) or when
   * the polygon-water flag is off.
   */
  lakePolygons?: Array<{ outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] }>;
  /** #753 FR1 — a turn buoy at each stake, in scene XZ against the route's origin. */
  turnBuoys?: Array<{ x: number; z: number }>;
  /**
   * #685 wire-up — OSM bridge crossings along the route, consumed by the
   * synthetic placement generator (#691). Already computed by the
   * enrichment service via `findCrossings`; omitted when the route has
   * no enrichment, or no bridges above the water.
   */
  crossings?: readonly { readonly progress: number; readonly kind: string }[];
}

/** Default OSM building height when the tags carry neither `height` nor levels. */
const DEFAULT_OSM_BUILDING_HEIGHT_M = 6;
/** Minimum footprint area in m² to be worth drawing as a prism. */
const MIN_OSM_BUILDING_FOOTPRINT_M2 = 4;

const osmBuildingToSpec = (
  osm: OsmBuilding,
  origin: { lat: number; lng: number },
): BuildingSpec | null => {
  if (!osm.footprint || osm.footprint.length < 3) return null;
  // Project every vertex to scene XZ first so both the oriented size + yaw
  // and the AABB-based keep-clear maths read from the same list (#890 FR3).
  const points: Array<[number, number]> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of osm.footprint) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const { x, y } = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
    // Scene +Z = south, so project y (north) onto −Z.
    const sceneZ = -y;
    points.push([x, sceneZ]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (sceneZ < minZ) minZ = sceneZ;
    if (sceneZ > maxZ) maxZ = sceneZ;
  }
  if (!Number.isFinite(minX) || points.length < 3) return null;
  const centreX = (minX + maxX) / 2;
  const centreZ = (minZ + maxZ) / 2;
  // Oriented half-size: rotate the polygon by -yaw and read the extent on
  // each axis. For a rectangular footprint this recovers the authored
  // half-width and half-depth rather than the AABB's, so the kit's rectangle
  // is stretched to the real one even on a tilted street grid.
  const yaw = longAxisYaw(points);
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  let halfWidth = 0;
  let halfDepth = 0;
  for (const [x, z] of points) {
    const dx = x - centreX;
    const dz = z - centreZ;
    const u = cos * dx + sin * dz;
    const v = -sin * dx + cos * dz;
    if (Math.abs(u) > halfWidth) halfWidth = Math.abs(u);
    if (Math.abs(v) > halfDepth) halfDepth = Math.abs(v);
  }
  if (halfWidth * halfDepth * 4 < MIN_OSM_BUILDING_FOOTPRINT_M2) return null;
  return {
    x: centreX,
    z: centreZ,
    halfWidth,
    halfDepth,
    yaw,
    height: osm.heightMeters ?? DEFAULT_OSM_BUILDING_HEIGHT_M,
    // #1194 FR3 — a tagged height is drawn true; roof shape, colour and
    // material steer the kit pick and its tint.
    ...(osm.heightMeters !== undefined ? { heightTagged: true } : {}),
    ...(osm.roofShape ? { roofShape: osm.roofShape } : {}),
    ...(osm.colour ? { colour: osm.colour } : {}),
    ...(osm.material ? { material: osm.material } : {}),
    tagKind: osm.kind,
    profile: osm.kind === 'commercial' || osm.kind === 'retail'
      ? 'commercial'
      : osm.kind === 'house' || osm.kind === 'residential' || osm.kind === 'apartments'
        ? 'residential'
        : 'fallback',
  };
};

const detectClosedLoop = (route: WaterRoute): boolean => isClosedRoute(route);

/**
 * Build the engine route from the selected {@link WaterRoute}, or `null` when
 * nothing is selected (the caller then mounts the engine with no route).
 *
 * `totalDistanceMeters` is `distance × 1000` to match `RideSessionStore`'s own
 * finish detection (`route.distance * 1000`), so the engine's progress
 * (`distanceMeters / totalDistanceMeters`) and the finish line agree. It is
 * omitted for a zero-length route so the engine falls back to the curve's own
 * chord length rather than snapping progress to a 1 m course.
 */
/**
 * Default tier used when no caller passes one through. Matches the pre-#542 scene's
 * `resolvePerformanceMode()` fallback for a browser-less or probe-free
 * invocation: real users get `'medium'`, which is what unit tests exercise.
 * The `/row` page always passes a real tier so this only applies to tests
 * and other callers that don't care about scenery density.
 */
/** #753 FR1 — stake-turn gate centres in scene XZ against `origin`. */
export const turnBuoysInScene = (
  stakes: readonly { lat: number; lng: number }[] | undefined,
  origin: { lat: number; lng: number },
): Array<{ x: number; z: number }> =>
  (stakes ?? []).map((c) => {
    const m = latLngToMeters(c.lat, c.lng, origin.lat, origin.lng);
    return { x: m.x * SCENE_SCALE, z: -m.y * SCENE_SCALE };
  });

export const DEFAULT_SCENERY_TIER: PerformanceMode = 'medium';

/**
 * #1404 (RR-07) FR3 — the route's water edges per progress, in metres from
 * the course line, as the engine lays the water out (map data, else the
 * width the water type implies, a coastal tag's open sea), without building
 * the scenery: the race lobby and the row page fit regatta lanes to it.
 */
export const routeWaterEdgesMetres = (
  route: WaterRoute,
  enrichment: RouteEnrichmentData | null | undefined,
): ((progress: number) => WaterEdges) => {
  const resolved = resolveWaterType(route, enrichment);
  const layout = enrichment ?? (resolved.waterType === 'unknown' ? null : waterOnlyEnrichment(route.id, resolved.waterType));
  const fallbackWidthMeters = layout?.waterWidthMeters ?? DEFAULT_WATER_WIDTH_METERS / SCENE_SCALE;
  const seaSide = !enrichment && route.tags?.includes(COASTAL_TAG) ? (COASTAL_LAND_SIDE === 'left' ? 'right' : 'left') : null;
  return (progress) => {
    const e = getWaterEdgesSceneUnitsForProgress(layout?.segmentProfiles, fallbackWidthMeters, progress);
    const left = (seaSide === 'left' ? COASTAL_SEA_HALF_WIDTH_METERS * SCENE_SCALE : e.left) / SCENE_SCALE;
    const right = (seaSide === 'right' ? COASTAL_SEA_HALF_WIDTH_METERS * SCENE_SCALE : e.right) / SCENE_SCALE;
    return { left, right };
  };
};

/** Graphics flags that change the route's layout, not only how it is drawn. */
export interface EngineRouteOptions {
  /** `relief-wooded` — see `HorizonReliefInput.woodedWhereUnmapped`. */
  reliefWooded?: boolean;
  /** `osm-terraces` — a long OSM footprint takes a row of the kit building. */
  osmTerraces?: boolean;
  /**
   * `wood-drawn-ground` — woodland and park trees stand on the ground the
   * scene draws (the kit landform, else the bank's relief at the nearest
   * point of the course), not on the DEM, which nothing draws past the bank.
   */
  woodDrawnGround?: boolean;
  /** `bank-grass` — the grass margin (`f48`) along each bare run of the waterline margin (`scenery/waterlineMargin.ts`). */
  bankGrass?: boolean;
  /** `town-furniture` — lamps, benches and bins along each town reach. */
  townFurniture?: boolean;
  /** `ring-townscape` — the ring's low town behind residential and village shores. */
  townscapeRing?: boolean;
  /** `skyline-heights` — the settlement skylines as the low town where the map's buildings are low. */
  skylineHeights?: boolean;
  /** `landmark-kit` — chimneys and radio masts from their own kit models. */
  landmarkKit?: boolean;
  /** `regional-buildings` — OSM-kit houses in their region's walls and roofs (`scenery/regionalBuildings.ts`). */
  regionalBuildings?: boolean;
  /** `building-variety` — OSM-kit buildings turned end for end and their untagged heights varied. */
  buildingVariety?: boolean;
  /** `terraces-near` — `osm-terraces` repeats a kit block only within `REPEAT_NEAR_METRES` of the course. */
  terracesNear?: boolean;
  /** `regional-roofs` — the commonest OSM-kit homes under their region's roof forms (`scenery/regionalRoofs.ts`). */
  regionalRoofs?: boolean;
  /** `regional-reeds` — the waterline fringe by climate: cane, cattail, papyrus, tussock (`scenery/regionalReeds.ts`). */
  regionalReeds?: boolean;
  /** `garden-boundaries` — a hedge, fence or wall between each riverside home and the water (`scenery/gardenBoundaries.ts`). */
  gardenBoundaries?: boolean;
  /** `bank-footing` — buildings on the drawn bank stand on its relief (`scenery/bankFooting.ts`). */
  bankFooting?: boolean;
  /** `margin-variants` — the grass margin in three lies, not one strip repeated (`scenery/marginVariants.ts`). */
  marginVariants?: boolean;
  /** `woodland-stands` — woods in stands of a species, park trees in groups (`scenery/woodlandTreePlan.ts`). */
  woodlandStands?: boolean;
  /** `treeline-variants` — the treeline strips one of three by position (`scenery/treelinePlan.ts`); needs `treeline-cards`, which serves them. */
  treelineVariants?: boolean;
  /** `townscape-variants` — the low town across the water in three streets (`scenery/townscapeVariants.ts`). */
  townscapeVariants?: boolean;
  /** `shore-fill-edge` — the shore fill scatters no waterline piece up the bank (`scenery/densityFloor.ts`). */
  shoreFillEdge?: boolean;
  /** `shore-treeline` — treelines along a lake course's far shores. */
  shoreTreeline?: boolean;
  /** `regional-trees` — kit trees of the course's climate (`scenery/treeClimate.ts`). */
  regionalTrees?: boolean;
  /** `bank-berm` — a low earth bank along the bare waterline (`scenery/waterlineMargin.ts`). */
  bankBerm?: boolean;
}

/**
 * `layout-steps` — the layout as a generator that yields between its big
 * stages (the bank and its placements; the map's land and hills; the woods;
 * the built form), so a caller can run each in a task of its own
 * (`prepareEngineRouteCached`). At the ride start it was one 130-170 ms task
 * with no stage dominating (webgpu-ride-start-jank, 2026-12-22).
 */
export function* engineRouteSteps(
  route: WaterRoute | null | undefined,
  enrichment?: RouteEnrichmentData | null,
  tier: PerformanceMode = DEFAULT_SCENERY_TIER,
  landscape?: Landscape | null,
  options: EngineRouteOptions = {},
): Generator<void, EngineRoute | null, void> {
  if (!route) return null;

  const curvePoints = routeCurvePoints(route.coordinates ?? []);
  // `regional-trees` — the climate whose trees the kit plants; none without the flag.
  // The lab's GFX_CLIMATE overrides the map (a test seam, `climateOverride`).
  const routeClimate = climateOverride() ?? treeClimateFor(route.coordinates ?? null);
  const climate = options.regionalTrees === true ? routeClimate : undefined;
  const groundDryness = groundDrynessFor(routeClimate);
  const totalDistanceMeters = route.distance > 0 ? route.distance * 1000 : undefined;
  const isClosedLoop = detectClosedLoop(route);

  // #755 FR1/FR2 — the water type comes from the enrichment when it knows,
  // else the route's tag, else its name, with no network. A route without
  // map data is laid out against the width its type implies.
  const resolvedWater = resolveWaterType(route, enrichment);
  const layoutEnrichment: RouteEnrichmentData | null =
    enrichment ??
    (resolvedWater.waterType === 'unknown' ? null : waterOnlyEnrichment(route.id, resolvedWater.waterType));
  // FR3 — open water: the shore of every leg, not only the one a placement
  // was laid out from, keeps the bank back. #1002: fires for any lake /
  // reservoir / open-water course, whether or not the route arrived with
  // real enrichment. On an imported rownative lake lap OSM only knows the
  // channel's width along each perpendicular, which on a stake race or a
  // lap is narrower than the water between the two legs — so the other
  // leg's water polygon (if any) can't be relied on to drop scenery landed
  // on a facing bank into the return leg's lane. The route's measured /
  // tagged water width stands in for the open-water half-width.
  const openShoreHalfWidth = OPEN_WATER_TYPES.has(resolvedWater.waterType)
    ? (layoutEnrichment?.waterWidthMeters ?? waterWidthForType(resolvedWater.waterType)) / 2
    : null;

  // The water-edges fn is built even without enrichment so the engine can
  // use a width that reflects a `waterWidthMeters` carried on a fallback
  // enrichment (what the pre-#542 scene does via defaultWaterWidthMeters).
  const fallbackWidthMeters =
    layoutEnrichment?.waterWidthMeters ?? DEFAULT_WATER_WIDTH_METERS / SCENE_SCALE;
  // FR4 — a coastal course with no map data: land on one side, the sea out
  // to the horizon on the other. #764 FR6 — where the map has the coastline,
  // it says which side, and that wins over the tag.
  const landSide: 'left' | 'right' | undefined =
    coastLandSide(landscape, curvePoints) ??
    (!enrichment && route.tags?.includes(COASTAL_TAG) ? COASTAL_LAND_SIDE : undefined);
  const seaSide = landSide === 'left' ? 'right' : landSide === 'right' ? 'left' : null;
  const waterEdgesForProgress = (progress: number): WaterEdges => {
    const edges = getWaterEdgesSceneUnitsForProgress(
      layoutEnrichment?.segmentProfiles,
      fallbackWidthMeters,
      progress,
    );
    return seaSide ? { ...edges, [seaSide]: COASTAL_SEA_HALF_WIDTH_METERS * SCENE_SCALE } : edges;
  };

  // Populate the foliage pools and facade buildings from the same
  // deterministic layouts the pre-#542 scene uses. Three-free:
  // `src/lib/scenery/*` samples the curve through `RouteCurve` and shares
  // `getSegmentSceneryProfile` and `SCENERY_PROFILES` with the pre-#542 side.
  const pools: PoolInput[] = [];
  let buildings: BuildingSpec[] = [];
  // Where the enrichment's own OSM buildings start in `buildings`; #765's
  // built form, when the landscape has it, stands in for them.
  let enrichmentBuildingsFrom = 0;
  let sceneryGlbsResult: SceneryGlbGroup[] = [];
  const floorReport: { left: FloorSide; right: FloorSide } = { left: { trees: [], bank: [], blocked: [] }, right: { trees: [], bank: [], blocked: [] } };
  // Dan, 11-24: real world data wherever the map has it. With real terrain the
  // #725 ring's invented ridges and the profile's landforms give way to the
  // #763 hills; with real built form the ring's invented skylines give way to
  // the #765 skylines.
  const realTerrain = landscape?.elevation.source !== 'unavailable' && !!landscape?.elevation.data;
  const realBuilt = landscape?.built.source !== 'unavailable' && !!landscape?.built.data;
  // #1181 FR6 — how far the real land rises, for the far row's mountains.
  const reliefMeters = realReliefMeters({
    gridHeights: realTerrain ? landscape?.elevation.data?.heights ?? null : null,
    routeElevations:
      enrichment && enrichment.elevationSource !== 'unavailable' && enrichment.source !== 'fallback'
        ? enrichment.elevations
        : enrichment?.source === 'fallback' && enrichment.elevationSource === 'network'
          ? enrichment.elevations
          : null,
  });
  // #1184 FR5 — the scene curve's length, so the bank strip and the
  // placements read the same procedural relief.
  let sceneCurveMetres: number | undefined;
  if (curvePoints.length >= 2) {
    const curve = new RouteCurve(
      curvePoints.map(([x, y, z]) => vec3(x, y, z)),
      isClosedLoop,
    );
    sceneCurveMetres = curve.lengthMeters;
    const trees = layoutFoliage({
      curve,
      enrichment: layoutEnrichment,
      speciesTypes: FOLIAGE_SHAPES,
    });
    // #591-fu: reeds + rocks go through the same pool-batching path as the
    // tree layouts (same `FoliageTree` shape, species indices 3/4). The
    // solid-flora stage switches geometry on `speciesIndex` and the sprite
    // pass collapses the billboard to zero for 3/4, so no new pool kind is
    // needed.
    const reeds = layoutReeds({ curve, enrichment: layoutEnrichment });
    const rocks = layoutRocks({ curve, enrichment: layoutEnrichment });
    // #725 — the centreline as drawn (the spline), sampled every ~5 m. The
    // control points cut inside the spline at a stake turn, and with
    // stations every few tens of metres a landform lands in that gap.
    const everyLeg = centrelineIndex(sampledCentreline(curve));
    // FR4 — on a coastal course nothing stands on the sea side.
    const sideSample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    const onLandSide = (progress: number, x: number, z: number): boolean => {
      if (!seaSide) return true;
      curve.sample(Math.max(0, Math.min(1, progress)), sideSample);
      // perp = tangent × up = (−tz, 0, tx); negative is the left bank.
      const s = (x - sideSample.position[0]!) * -sideSample.tangent[2]! + (z - sideSample.position[2]!) * sideSample.tangent[0]!;
      return (s < 0 ? 'left' : 'right') === landSide;
    };
    const onShore = <T,>(items: readonly T[], at: (item: T) => readonly [number, number], radius?: (item: T) => number): T[] =>
      openShoreHalfWidth === null ? [...items] : beyondEveryLegShore(items, everyLeg, openShoreHalfWidth, at, radius);
    let groundProps = onShore(
      [...trees, ...reeds, ...rocks].filter((t) => onLandSide(t.progress, t.position[0], t.position[2])),
      (t) => [t.position[0], t.position[2]],
    );
    // #1182 FR5 — trees and ground cover keep ≥ 1 m clear of every
    // bank furniture footprint. `placeFurniture` runs here with the
    // same route id, waterline widths and curve the engine will use,
    // so the dropped set matches what the scene ends up drawing. Lane
    // buoys and spans are excluded: both belong on the water, not on
    // the bank where trees stand.
    if (totalDistanceMeters && totalDistanceMeters > 0) {
      const furnitureForClearance = placeFurniture({
        curve,
        routeMeters: totalDistanceMeters,
        shoreHalfWidth: (p, side) => {
          const edges = waterEdgesForProgress(p);
          return side === 'left' ? edges.left : edges.right;
        },
        routeId: route.id,
        extras: routeExtras(route.id),
      })
        .filter((f) => f.kind === 'furniture')
        .map((f) => ({
          x: f.position[0],
          z: f.position[2],
          radius: footprintRadiusFor(f.id, BUILT_IN_FOOTPRINT_LOOKUP),
        }));
      groundProps = filterTreesByFurnitureClearance(groundProps, furnitureForClearance);
    }
    const speciesCount = Math.max(FOLIAGE_SHAPES.length, ROCK_SPECIES + 1);
    const routeLength = (totalDistanceMeters ?? curve.approximateLength(32)) || 1;
    // Batched once the #725 FR8 floor has added any billboard trees (below).
    const spriteProps: FoliageTree[] = [...groundProps];

    const laidOut = layoutLandscape({ curve, enrichment: layoutEnrichment });
    const landscape = seaSide
      ? { leftElements: seaSide === 'left' ? [] : laidOut.leftElements, rightElements: seaSide === 'right' ? [] : laidOut.rightElements }
      : laidOut;
    buildings = onShore(layoutToBuildingSpecs(landscape, SCENERY_PROFILES), (b) => [b.x, b.z], (b) => Math.hypot(b.halfWidth, b.halfDepth));
    // Real OSM buildings on top of the procedural facades (#549 slice 4).
    // Convert each footprint to an axis-aligned prism anchored at the
    // first route coordinate so lat/lng → scene metres uses one origin.
    const origin = route.coordinates?.[0];
    enrichmentBuildingsFrom = buildings.length;
    if (origin && layoutEnrichment?.buildings?.length) {
      for (const osm of layoutEnrichment.buildings) {
        const spec = osmBuildingToSpec(osm, origin);
        if (spec) buildings.push(spec);
      }
    }

    // GLB scenery (bank-edge, scatter, buildings, trees, landform, backdrop,
    // bridges, landmarks, finish-area furniture). The `/row` adapter is where
    // the layout runs so the engine stays about rendering; this is pure maths
    // on the curve + enrichment, matching the pre-#542 scene's pipeline.
    // Prior to #591-fu the mode was hard-wired to 'medium', which suppressed
    // GLB kit trees entirely (`keepsKitTrees` is true only on high/extra-high)
    // and pinned the per-step placement loop at a 0.7 budget. The pre-#542 scene resolved
    // the real device tier via `resolvePerformanceMode()` and hands it to the
    // scene, so a given rig gets the matching density on both engines. The
    // `/row` page now plumbs that same tier here; `DEFAULT_SCENERY_TIER` keeps
    // tests and other no-arg callers deterministic at `'medium'`.
    const mode: PerformanceMode = tier;
    const budget = budgetFor(mode);
    const profiles: SceneryProfile[] = distinctProfiles(layoutEnrichment);
    const region = resolveRegion(route.coordinates ?? null);
    const resolvedByProfile = new Map<SceneryProfile, ResolvedScenery>();
    for (const profile of profiles) {
      const waterType = resolvedWater.waterType;
      const treeSpecies = SCENERY_PROFILES[profile]?.trees.species ?? [];
      const resolved = resolveSceneryModels(profile, waterType, treeSpecies, region);
      resolvedByProfile.set(profile, climate ? { ...resolved, trees: regionalTreeIds(resolved.trees, climate) } : resolved);
    }
    const kitTrees = keepsKitTrees(mode);
    // #725 FR8 — the sprite trees and the reed and rock sprites on each bank
    // count toward its density floor; whatever the floor still owes on a
    // billboard tier comes back as sprite trees to plant.
    const floorLength = curve.lengthMeters;
    const spriteCounts = (side: 'left' | 'right') => {
      const trees: number[] = [];
      const bankObjects: number[] = [];
      for (const t of groundProps) {
        curve.sample(Math.max(0, Math.min(0.999, t.progress)), sideSample);
        const s = (t.position[0] - sideSample.position[0]!) * -sideSample.tangent[2]! + (t.position[2] - sideSample.position[2]!) * sideSample.tangent[0]!;
        if ((s < 0 ? 'left' : 'right') !== side) continue;
        const w = windowOf(t.progress, floorLength);
        if (t.species < FOLIAGE_SHAPES.length) trees[w] = (trees[w] ?? 0) + 1;
        else bankObjects[w] = (bankObjects[w] ?? 0) + 1;
      }
      return { trees, bankObjects };
    };
    const shoreStrip = layoutEnrichment?.shoreBiomes;
    const left = seaSide === 'left' ? [] : computePlacements({ curve, enrichment: layoutEnrichment, resolvedByProfile, budget, side: 'left', kitTrees, stationSpacingMetres: stationSpacingFor(mode), grassMargin: options.bankGrass === true, bankBerm: options.bankBerm === true, townFurniture: options.townFurniture === true, townscapeRing: options.townscapeRing === true, woodlandStands: options.woodlandStands === true });
    const right = seaSide === 'right' ? [] : computePlacements({ curve, enrichment: layoutEnrichment, resolvedByProfile, budget, side: 'right', kitTrees, stationSpacingMetres: stationSpacingFor(mode), grassMargin: options.bankGrass === true, bankBerm: options.bankBerm === true, townFurniture: options.townFurniture === true, townscapeRing: options.townscapeRing === true, woodlandStands: options.woodlandStands === true });
    const requests = routeStructures({
      side: 'left',
      hasCurve: true,
      coordinates: route.coordinates ?? null,
      crossings: layoutEnrichment?.crossings ?? null,
      routeMeters: totalDistanceMeters,
    });
    const terrain = buildTerrainProfile(layoutEnrichment?.elevations, sceneCurveMetres);
    // On a coastal course a bank structure on the sea side has no bank to stand on.
    // A boathouse or finish tower moves to the land; buoys and bridges stay put.
    const sidedRequests = landSide
      ? requests.map((r) => (r.kind === 'furniture' || r.kind === 'landmark' ? { ...r, side: landSide } : r))
      : requests;
    const structures: Placement[] = computeStructurePlacements(curve, sidedRequests, terrain, layoutEnrichment).filter(
      (p) => p.footing === 'water' || onLandSide(p.progress, p.position[0], p.position[2]),
    );
    const grouped = new Map<SceneryModelId, SceneryInstance[]>();
    // #760 — a bank placement on one leg must not stand in another leg's lane.
    const invented = new Set<string>();
    if (realTerrain) {
      invented.add(RING_RIDGE_ID);
      for (const resolved of resolvedByProfile.values()) for (const id of resolved.landform) invented.add(id);
    }
    if (realBuilt) {
      invented.add(RING_SKYLINE_ID);
      invented.add(RING_TOWNSCAPE_ID);
    }
    const bank = onShore(
      [...clearOfEveryLeg(left, everyLeg), ...clearOfEveryLeg(right, everyLeg)].filter((p) => !invented.has(p.id)),
      (p) => [p.position[0], p.position[2]],
      (p) => footprintRadiusFor(p.id, BUILT_IN_FOOTPRINT_LOOKUP),
    );
    // #725 FR8 — hold each bank to the tier's density floor. What a 100 m
    // window already has (kit trees and bank objects that survived the
    // keep-clear filters, and the sprite trees, reeds and rocks) counts;
    // fill makes up the rest, from a hash of the route, side, window and
    // item, through the same filters. A few rounds give a pinch point
    // (another leg, a building) a second place to try.
    const floor = DENSITY_FLOOR[mode];
    const drawnIds = new Set<string>([...bank, ...structures].map((p) => p.id));
    const counted = new Set<Placement>(bank);
    for (const side of ['left', 'right'] as const) {
      if (seaSide === side) continue;
      const counts = spriteCounts(side);
      const trees = Array.from({ length: floorWindows(floorLength) }, (_, w) => counts.trees[w] ?? 0);
      const bankObjects = Array.from({ length: floorWindows(floorLength) }, (_, w) => counts.bankObjects[w] ?? 0);
      const ownSide = new Set<Placement>(side === 'left' ? left : right);

      for (const p of bank) {
        if (!ownSide.has(p)) continue;
        const w = windowOf(p.progress, floorLength);
        if (p.category === 'trees') trees[w]! += 1;
        else if (p.category === 'bankEdge' || p.category === 'scatter') bankObjects[w]! += 1;
      }
      const shoreAt = shoreStrip && shoreStrip.left.length > 0
        ? (t: number) => shoreBiomeAt(shoreStrip, side, t * shoreStrip.left.length * shoreStrip.stepMeters)
        : null;
      const keep = (p: Placement): boolean =>
        clearOfEveryLeg([p], everyLeg).length === 1
        && onShore([p], (q) => [q.position[0], q.position[2]], (q) => footprintRadiusFor(q.id, BUILT_IN_FOOTPRINT_LOOKUP)).length === 1
        && onLandSide(p.progress, p.position[0], p.position[2]);
      // Fill a keep-clear rule turned away, per window: where nearly every
      // spot is another leg's lane or past the shore, the window is blocked.
      const tried: number[] = [];
      const refused: number[] = [];
      const attempt = (w: number, p: Placement | null): boolean => {
        tried[w] = (tried[w] ?? 0) + 1;
        if (p && keep(p)) return true;
        refused[w] = (refused[w] ?? 0) + 1;
        return false;
      };
      for (let round = 0; round < FLOOR_ROUNDS; round += 1) {
        const treeNeed = floorDeficits(trees, floorLength, floor.treeEveryM);
        const bankNeed = floor.bankEveryM === null ? [] : floorDeficits(bankObjects, floorLength, floor.bankEveryM);
        if (treeNeed.every((n) => n === 0) && bankNeed.every((n) => n === 0)) break;
        // A window the rules have turned away from in earlier rounds is not
        // tried again: on a lap of a lake that is most of a bank, and
        // retrying it cost several seconds of layout.
        const givenUp = (w: number) => round >= 1 && (tried[w] ?? 0) > 0 && (refused[w] ?? 0) / tried[w]! >= FLOOR_BLOCKED_SHARE;
        treeNeed.forEach((need, w) => {
          if (givenUp(w)) return;
          let misses = 0;
          for (let k = 0; k < need && misses < FLOOR_PROBE_MISSES; k += 1) {
            const t = fillProgress(route.id, side, `tree${round}`, w, k, floorLength);
            const seed = Math.floor(floorHash(`${route.id}|${side}|tree-seed${round}|${w}|${k}`) * 1e6);
            // Most fill trees stand in the back of the tree band, past where
            // kit trees cast shadows from the water (90 m, #727); some
            // stretches bring theirs forward as a grove, so the fill is not
            // one row at one distance.
            const fillTree = (band: { minOffset: number; maxOffset?: number }) =>
              placeAtProgress({ curve, enrichment: layoutEnrichment, resolvedByProfile, side, cat: 'trees', t, seed, terrain, ...band });
            const band = fillTreeBand(route.id, side, t * floorLength);
            let p = fillTree(band);
            // A grove the keep-clear rules turn away (a narrow shore, another
            // leg's lane) falls back to the back of the band, as before.
            if (band.maxOffset !== undefined && !(p && keep(p))) p = fillTree({ minOffset: FILL_TREE_MIN_OFFSET_M });
            if (!attempt(w, p) || !p) {
              misses += 1;
              continue;
            }
            misses = 0;
            // #957 FR4 — every tier plants kit trees as the floor; the
            // basic/low sprite-card fallback is retired.
            bank.push(p);
            counted.add(p);
            trees[w]! += 1;
          }
        });
        bankNeed.forEach((need, w) => {
          if (givenUp(w)) return;
          let misses = 0;
          for (let k = 0; k < need && misses < FLOOR_PROBE_MISSES; k += 1) {
            const t = fillProgress(route.id, side, `bank${round}`, w, k, floorLength);
            const seed = Math.floor(floorHash(`${route.id}|${side}|bank-seed${round}|${w}|${k}`) * 1e6);
            const cat = seededRandom(seed + 7) < 0.5 ? 'bankEdge' as const : 'scatter' as const;
            // The shoreline's own objects where it is known (#725 FR10).
            const shore = shoreAt?.(t) ?? 'grass';
            // Only models the route already draws, so the floor fetches nothing new (#870 FR5).
            // `shore-fill-edge` — a scattered item takes no waterline piece.
            const ids = shoreFillIds(shore, cat, options.shoreFillEdge === true).filter((id) => drawnIds.has(id));
            const p = placeAtProgress({ curve, enrichment: layoutEnrichment, resolvedByProfile, side, cat, t, seed, terrain, ...(ids.length > 0 ? { ids } : {}) });
            if (!attempt(w, p) || !p) {
              misses += 1;
              continue;
            }
            misses = 0;
            bank.push(p);
            bankObjects[w]! += 1;
          }
        });
      }
      const blocked = tried.map((n, w) => (n > 0 && (refused[w] ?? 0) / n >= FLOOR_BLOCKED_SHARE ? w : -1)).filter((w) => w >= 0);
      floorReport[side] = { trees, bank: bankObjects, blocked };
    }
    pools.push(...batchFoliagePools(spriteProps, speciesCount, routeLength, FOLIAGE_CHUNK_METRES));
    // #725 FR9 — the distant silhouettes, 2 and 4 km out, on medium and up.
    // #957 FR3 — the silhouettes run on every route, whether or not the real
    // terrain gives it its own hills; the `#763` horizon-relief landforms
    // stand in front of them and merging is on identity of position, not
    // either source's origin. Kept off every leg's water like the bank (a
    // lap of a lake bends back).
    const silhouettes = onShore(planDistantSilhouettes({
      routeId: route.id,
      curve,
      mode,
      dominantProfile: profiles[0] ?? 'fallback',
      landSide: landSide ?? null,
      assetScale: ASSET_SCALE,
      reliefMeters,
    }), (p) => [p.position[0], p.position[2]]);
    for (const p of silhouettes) {
      const list = grouped.get(p.id as SceneryModelId) ?? [];
      list.push({ position: p.position, rotationY: p.rotationY, scale: p.scale });
      grouped.set(p.id as SceneryModelId, list);
    }
    for (const p of [...bank, ...structures]) {
      // `margin-variants` — the grass margin's piece in one of its three lies;
      // `regional-reeds` — the reed fringe's piece, one of its climate's mix.
      const varied = options.marginVariants === true ? marginVariantId(p.id, p.position[0], p.position[2]) : p.id;
      const reeds = options.regionalReeds === true ? regionalReedAt(varied, routeClimate, p.position[0], p.position[2]) : varied;
      // `townscape-variants` — the low town's piece, one of three streets.
      const id = options.townscapeVariants === true ? townscapeVariantId(reeds, p.position[0], p.position[2]) : reeds;
      const list = grouped.get(id) ?? [];
      list.push({
        position: p.position,
        rotationY: p.rotationY,
        scale: p.scale,
        ...(p.leanRad ? { leanRad: p.leanRad } : {}),
      });
      grouped.set(id, list);
    }
    sceneryGlbsResult = [...grouped.entries()].map(([id, instances]) => ({ id, instances }));
  }

  // Pick the dominant biome profile the bank pass's grass-density chunk
  // (#496) will key its density tile off. A route may cover several profiles;
  // one tile per route is good enough for the current single-mesh bank, and
  // matches the single `fallback` the pass used before this change.
  yield;
  const routeProfiles = distinctProfiles(enrichment ?? null);
  const dominantProfile: SceneryProfile = routeProfiles[0] ?? 'fallback';

  // #493 Phase 3b — project the enrichment's lake polygons into scene XZ
  // against the route's local origin (its first coordinate), same frame
  // the water strip uses. The engine disc-clips + tessellates per-attach;
  // simplification already ran in enrichment via `lakePolygonsForTier`.
  let lakePolygons: Array<{ outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] }> = [];
  const originCoord = route.coordinates && route.coordinates.length > 0 ? route.coordinates[0] : null;
  if (enrichment?.lakes?.polygons && originCoord) {
    lakePolygons = enrichment.lakes.polygons
      .map((lake) => ({
        outer: ringToSceneXZ(lake.outer, originCoord),
        holes: (lake.inner ?? []).map((hole) => ringToSceneXZ(hole, originCoord)).filter((h) => h.length >= 3),
      }))
      .filter((p) => p.outer.length >= 3);
  }

  const crossings = enrichment?.crossings;
  // #753 FR1 — stake turns, projected like the lakes (same origin, same scale).
  const turnBuoys = originCoord ? turnBuoysInScene(route.stakeTurns, originCoord) : [];
  // #745 FR1 — the land rises and falls with the route's elevations.
  const routeTerrain = buildTerrainProfile(layoutEnrichment?.elevations, sceneCurveMetres);
  // #764 — the map's land cover: the ground's class mask, and treelines on
  // the real woods beside the course (lakes count as water in the mask).
  const fromLandscape = landscapeScenery(
    landscape,
    curvePoints,
    tier,
    lakePolygons.map((lake) => lake.outer.map(({ x, z }) => [x, z] as [number, number])),
    options.shoreTreeline === true,
  );
  if (fromLandscape && fromLandscape.treelines.length > 0) {
    // `treeline-variants` — each strip one of the card strip's three, by where it stands.
    const byId = new Map<string, SceneryInstance[]>();
    for (const t of fromLandscape.treelines) {
      const id = options.treelineVariants === true ? treelineVariantAt(t.x, t.z) : fromLandscape.treelineModelId;
      byId.set(id, [...(byId.get(id) ?? []), { position: [t.x, 0, t.z], rotationY: t.yaw, scale: ASSET_SCALE }]);
    }
    for (const [id, strips] of byId) {
      const existing = sceneryGlbsResult.find((g) => g.id === id);
      if (existing) existing.instances = [...existing.instances, ...strips];
      else sceneryGlbsResult = [...sceneryGlbsResult, { id, instances: strips }];
    }
  }
  // #763 — hills on the horizon where the real terrain has them (none without
  // elevation data, FR8).
  let courseLengthM = 0;
  for (let k = 1; k < curvePoints.length; k += 1) {
    courseLengthM += Math.hypot(curvePoints[k]![0] - curvePoints[k - 1]![0], curvePoints[k]![2] - curvePoints[k - 1]![2]);
  }
  // #886 FR1, FR2 — hills only on a one-sided course's land, and back from
  // the water by its own half-width on that bank.
  const waterHalfWidthAt = (along: number, side: 'left' | 'right'): number =>
    waterEdgesForProgress(courseLengthM > 0 ? Math.min(1, along / courseLengthM) : 0)[side] / SCENE_SCALE;
  const reliefClearance: Pick<HorizonReliefInput, 'course' | 'landSide' | 'halfWidthAt'> = {
    course: curvePoints.map(([x, , z]) => [x, z] as [number, number]),
    ...(landSide ? { landSide } : {}),
    halfWidthAt: waterHalfWidthAt,
  };
  const relief =
    landscape?.elevation.source !== 'unavailable' && landscape?.elevation.data
      ? planHorizonRelief({
          grid: landscape.elevation.data,
          tier,
          landCover: fromLandscape?.landCover ?? null,
          water: lakePolygons.map((lake) => lake.outer.map(({ x, z }) => [x, z] as [number, number])),
          ...reliefClearance,
          woodedWhereUnmapped: options.reliefWooded === true,
        })
      : null;
  // The real-map plans (treelines, woods, landforms, skylines, landmarks,
  // kit buildings) size their instances in metres against a model in metres.
  // The kit GLBs are in millimetres and the engine multiplies an instance's
  // scale straight into its matrix, so each of them is handed over times
  // `ASSET_SCALE`, as the bank-strip placements already are. Without it a
  // woodland oak stands 18 km tall and the camera is inside its trunk.
  const addKit = (id: string, instance: SceneryInstance) => {
    const existing = sceneryGlbsResult.find((g) => g.id === id);
    if (existing) existing.instances = [...existing.instances, instance];
    else sceneryGlbsResult = [...sceneryGlbsResult, { id: id as SceneryModelId, instances: [instance] }];
  };
  for (const p of relief?.placements ?? []) addKit(p.id, { position: [p.x, 0, p.z], rotationY: p.yaw, scale: p.scale * ASSET_SCALE });
  // #764 FR5 — kit trees inside the real woods near the course, at the
  // route profile's density, in the wood's leaf type or the route's species.
  yield;
  let woodlandTrees = 0;
  let woodlandBlocks = 0;
  if (fromLandscape && landscape?.landCover.data) {
    const profileTrees = SCENERY_PROFILES[dominantProfile]?.trees;
    const woodTrees = planWoodlandTrees({
      features: landscape.landCover.data,
      course: curvePoints.map(([x, , z]) => [x, z] as [number, number]),
      density: profileTrees?.density ?? 0,
      regionTrees: (profileTrees?.species ?? []).flatMap((sp) => TREE_SPECIES_MODELS[sp] ?? []),
      max: WOODLAND_TREE_BUDGET[tier],
      // #965 FR4/FR5 — one route plants the same stand every session;
      // two routes plant visibly different ones (seeded jitter + density).
      routeId: route.id,
      climate,
      woodlandStands: options.woodlandStands === true,
    });
    // #886 FR3 — stand each tree on the real ground: the DEM sample at (x, z),
    // raised to any kit landform the plan put over that spot so a tree on a
    // hill stands on it rather than inside it. `heightAt` returns NaN off the
    // grid, falling back to the landform surface (0 where none stands).
    const grid = landscape?.elevation.source !== 'unavailable' ? landscape?.elevation.data ?? null : null;
    const reliefPlacements = relief?.placements ?? [];
    // wood-drawn-ground — the bank's relief at the nearest point of the
    // course, the ground the scene draws where no landform stands.
    const woodCourse = curvePoints.map(([x, , z]) => [x, z] as [number, number]);
    let woodCourseM = 0;
    for (let i = 1; i < woodCourse.length; i += 1) woodCourseM += Math.hypot(woodCourse[i]![0] - woodCourse[i - 1]![0], woodCourse[i]![1] - woodCourse[i - 1]![1]);
    const woodTerrain = options.woodDrawnGround === true ? buildTerrainProfile(layoutEnrichment?.elevations, sceneCurveMetres) : null;
    const drawnBankAt = (x: number, z: number): number =>
      woodTerrain && woodTerrain.relief.length > 0 && woodCourseM > 0
        ? Math.max(0, getTerrainReliefForProgress(woodTerrain, nearestAlongCourse(woodCourse, x, z).along / woodCourseM))
        : 0;
    const groundUnder = (x: number, z: number): number => {
      const dem = grid ? heightAt(grid, x, z) : NaN;
      const landform = landformSurfaceAt(reliefPlacements, x, z);
      if (options.woodDrawnGround === true) return Math.max(drawnBankAt(x, z), landform);
      return Math.max(Number.isFinite(dem) ? Math.max(0, dem) : 0, landform);
    };
    for (const t of woodTrees) {
      const y = groundUnder(t.x, t.z);
      addKit(t.id, { position: [t.x, y, t.z], rotationY: t.yaw, scale: t.scale * ASSET_SCALE });
    }
    woodlandTrees = woodTrees.length;
    // The body of each wood, out to the haze: whole blocks of trees that
    // draw as single trees near the boat and as one canopy at range. A
    // block stands on the lowest ground under it, so no trunk hangs in air.
    const woodBlocks = planWoodlandBlocks({
      features: landscape.landCover.data,
      course: curvePoints.map(([x, , z]) => [x, z] as [number, number]),
      regionTrees: (profileTrees?.species ?? []).flatMap((sp) => TREE_SPECIES_MODELS[sp] ?? []),
      max: profileTrees && profileTrees.density > 0 ? WOODLAND_BLOCK_BUDGET[tier] : 0,
      trees: woodTrees,
    });
    const reachM = WOODLAND_BLOCK_M / 2;
    const groundAt = groundUnder;
    let stood = 0;
    for (const b of woodBlocks) {
      const ground = [
        groundAt(b.x, b.z),
        groundAt(b.x - reachM, b.z - reachM),
        groundAt(b.x + reachM, b.z - reachM),
        groundAt(b.x + reachM, b.z + reachM),
        groundAt(b.x - reachM, b.z + reachM),
      ];
      const y = Math.min(...ground);
      // One rigid model cannot follow a slope: past this fall across it,
      // its trees would be buried on one side, so the slope keeps its treeline.
      if (Math.max(...ground) - y > WOODLAND_BLOCK_MAX_FALL_M) continue;
      addKit(b.id, { position: [b.x, y, b.z], rotationY: b.yaw, scale: b.scale * ASSET_SCALE });
      stood += 1;
    }
    woodlandBlocks = stood;
  }
  // #765 — the map's buildings by distance band, town skylines and landmarks
  // (none of it without built-form data, FR9).
  yield;
  const caps = tierCapsFor(tier);
  const built =
    landscape?.built.source !== 'unavailable' && landscape?.built.data && curvePoints.length >= 2
      ? planBuiltForm({
          built: landscape.built.data,
          course: curvePoints.map(([x, , z]) => [x, z] as [number, number]),
          landCover: landscape.landCover.source !== 'unavailable' ? landscape.landCover.data : null,
          mask: fromLandscape?.landCover ?? null,
          water: lakePolygons.map((lake) => lake.outer.map(({ x, z }) => [x, z] as [number, number])),
          grid: landscape.elevation.source !== 'unavailable' ? landscape.elevation.data : null,
          relief: relief?.placements ?? [],
          maxSkylines: caps.maxSkylineInstances,
          maxLandmarks: caps.maxLandmarks,
          landmarkKit: options.landmarkKit === true,
        })
      : null;
  if (built) {
    buildings = [...buildings.slice(0, enrichmentBuildingsFrom), ...built.buildings];
    const skylineId = skylineModelFor(landscape?.built.data ?? null, options.skylineHeights === true);
    for (const s of built.skylines) addKit(options.townscapeVariants === true ? townscapeVariantId(skylineId, s.x, s.z) : skylineId, { position: [s.x, s.y, s.z], rotationY: s.yaw, scale: s.scale * ASSET_SCALE });
    for (const l of built.landmarks) addKit(l.id, { position: [l.x, l.y, l.z], rotationY: 0, scale: l.scale * ASSET_SCALE });
  }
  // #890 FR3 — the engine draws every building from the generic OSM-building
  // kit (`tier-d-osm/*.glb`) through `sceneryMeshPass`, not from a GPU prism.
  // The tier gate (`drawBuildings`), segment cap and visibility rank still
  // decide what makes it on-screen; they run here (rather than in rideScene)
  // so the engine route just carries the resolved `sceneryGlbs` entries and
  // the streaming / cull / 800 m window / #908 fetch-limit path applies to
  // them exactly as it does for every other kit model.
  if (caps.drawBuildings && buildings.length > 0) {
    const course = curvePoints.length >= 2
      ? curvePoints.map(([x, , z]) => [x, z] as [number, number])
      : null;
    const kept = course
      ? rankBuildingsByVisibility(buildings, course, caps.maxBuildingsPerKm)
      : applyMaxBuildingsPerSegment(buildings, caps.maxBuildingsPerSegment, ROUTE_SEGMENT_LENGTH_METERS);
    const kitGroups = buildingSpecsToSceneryGlbs(kept, BUILT_IN_FOOTPRINT_LOOKUP, {
      terraces: options.osmTerraces === true,
      style: options.regionalBuildings === true ? buildingStyleFor(routeClimate) : null,
      variety: options.buildingVariety === true,
      ...(options.terracesNear === true && course ? { repeatNear: ((d) => (x: number, z: number) => d(x, z) <= REPEAT_NEAR_METRES)(courseDistance(course)) } : {}),
      roofs: options.regionalRoofs === true ? routeClimate : null,
      roofForms: caps.maxRoofForms,
    });
    // `bank-footing` — a building on the drawn bank stands on it, not 0 m under its rise.
    const footing = course
      ? bankFootingAt({ course, lengthM: courseLengthM, halfWidthAt: waterHalfWidthAt, reliefAt: (p) => getTerrainReliefForProgress(routeTerrain, p) })
      : null;
    for (const group of kitGroups) {
      const reach = footprintRadiusFor(group.id, BUILT_IN_FOOTPRINT_LOOKUP);
      const instances = group.instances
        .map((i) =>
          options.bankFooting === true && footing
            ? { ...i, position: [i.position[0], footing(i.position[0], i.position[2], reach * Math.max(...(i.scaleXZ ?? [1, 1]))), i.position[2]] as [number, number, number] }
            : i,
        )
        .map(kitInstanceInModelUnits);
      const existing = sceneryGlbsResult.find((g) => g.id === group.id);
      if (existing) existing.instances.push(...instances);
      else sceneryGlbsResult.push({ ...group, instances });
    }
    if (options.gardenBoundaries === true && course) {
      const homes = kitGroups
        .filter((g) => isGardenHome(g.id))
        .flatMap((g) => {
          const radius = footprintRadiusFor(g.id, BUILT_IN_FOOTPRINT_LOOKUP);
          return g.instances.map((i) => ({ x: i.position[0], z: i.position[2], reach: radius * Math.max(...(i.scaleXZ ?? [1, 1])) }));
        });
      // On the drawn bank (`bankFootingAt`), as the bank props stand.
      for (const b of planGardenBoundaries({ homes, course, halfWidthAt: waterHalfWidthAt, climate: routeClimate })) {
        const y = footing ? footing(b.x, b.z) : 0;
        addKit(b.id, kitInstanceInModelUnits({ position: [b.x, y, b.z], rotationY: b.yaw, scale: 1, scaleXZ: [b.scaleX, 1] }));
      }
    }
  }
  // #886 FR4 — any kit tree placed (bank-strip or woodland) that falls over
  // the dome of a planned kit landform stands on it, so bank-edge trees
  // under a hill don't poke through its mesh. Woodland trees already pick
  // this up at their own step above; this covers the procedural bank-strip
  // path through `computePlacements`.
  if (relief?.placements.length) {
    sceneryGlbsResult = liftTreesOverLandforms(sceneryGlbsResult, relief.placements, KIT_TREE_IDS);
  }
  // #886 FR5, FR6 — what a browser spec checks the scene against.
  const groundingSummary = relief
    ? (() => {
        const trees = sceneryGlbsResult.filter((g) => KIT_TREE_IDS.has(g.id)).flatMap((g) => g.instances);
        const margins = relief.placements.map((p) => reliefClearanceMargin(p, reliefClearance));
        return {
          landforms: relief.placements.length,
          minLandformClearanceM: margins.length > 0 ? Math.round(Math.min(...margins) * 10) / 10 : null,
          trees: trees.length,
          treesInsideLandforms: trees.filter(
            (t) => t.position[1] < landformSurfaceAt(relief.placements, t.position[0], t.position[2]) - 0.2,
          ).length,
        };
      })()
    : null;
  return {
    ...(fromLandscape
      ? { landCover: fromLandscape.landCover, landCoverSummary: { ...fromLandscape.summary, woodlandTrees, woodlandBlocks } }
      : {}),
    ...(relief ? { reliefSummary: relief.summary } : {}),
    // `ground-climate` — the bank dries by it when the flag is on.
    ...(groundDryness > 0 ? { groundDryness } : {}),
    treeClimate: routeClimate,
    horizonReliefM: reliefMeters,
    ringRidgesInvented: !realTerrain,
    // #885 FR6 — the budgets above, so a browser spec holds each layer to
    // the number the plan used rather than a copy of it.
    layerBudgets: {
      treelines: TREELINE_BUDGET[tier],
      woodlandTrees: WOODLAND_TREE_BUDGET[tier],
      woodlandBlocks: WOODLAND_BLOCK_BUDGET[tier],
      reliefPer4Km: RELIEF_BUDGET[tier],
      skylines: caps.maxSkylineInstances,
      landmarks: caps.maxLandmarks,
      buildingsPerKm: caps.maxBuildingsPerKm,
      maskBytes: LAND_COVER_MAX_TEXELS * LAND_COVER_MAX_TEXELS,
    },
    ...(route.source === 'rownative' && route.externalId ? { courseId: route.externalId } : {}),
    ...(route.source === 'rownative' && route.externalId && route.coordinates?.[0]
      ? { courseOrigin: { lat: route.coordinates[0].lat, lng: route.coordinates[0].lng } }
      : {}),
    ...(groundingSummary ? { groundingSummary } : {}),
    ...(built && landscape ? { builtSummary: { ...built.summary, source: landscape.built.source } } : {}),
    pools,
    // #890 FR3 — `buildings` is no longer surfaced on the engine route;
    // every building ships through `sceneryGlbs` as a `d-osm-*` kit entry.
    ...(sceneryGlbsResult.length > 0 ? { sceneryGlbs: sceneryGlbsResult } : {}),
    ...(floorReport.left.trees.length + floorReport.right.trees.length > 0 ? { densityFloor: floorReport } : {}),
    ...(curvePoints.length >= 2 ? { curvePoints } : {}),
    ...(totalDistanceMeters !== undefined ? { totalDistanceMeters } : {}),
    ...(isClosedLoop ? { isClosedLoop } : {}),
    ...(lakePolygons.length > 0 ? { lakePolygons } : {}),
    ...(turnBuoys.length > 0 ? { turnBuoys } : {}),
    ...(crossings && crossings.length > 0 ? { crossings } : {}),
    // #741 — what the engine publishes as __ROWER3D_WATER_DETECTION.
    // #755 FR6 — with the water type and where it came from.
    waterDetectionSummary: { ...waterDetectionSummaryOf(enrichment), ...resolvedWater },
    // #1134 FR3, FR4 — the engine's per-type body tint (canal vs lake vs
    // open water) and still-water foam gate read this. Omitted when the
    // route carries no resolved type, so river defaults stand.
    ...(resolvedWater.waterType !== 'unknown' ? { waterType: resolvedWater.waterType } : {}),
    waterEdgesForProgress,
    ...(landSide ? { landSide } : {}),
    dominantProfile,
    profileForProgress: (progress: number, side: 'left' | 'right'): SceneryProfile =>
      getSegmentSceneryProfile(layoutEnrichment, progress, side),
    // #725 FR10 — the measured shoreline biomes, over the strip's own length.
    ...(layoutEnrichment?.shoreBiomes && layoutEnrichment.shoreBiomes.left.length > 0
      ? {
          shoreForProgress: ((strip) => (progress: number, side: 'left' | 'right'): ShoreBiome =>
            shoreBiomeAt(strip, side, Math.max(0, Math.min(1, progress)) * strip.left.length * strip.stepMeters))(
            layoutEnrichment.shoreBiomes,
          ),
        }
      : {}),
    ...(layoutEnrichment?.rowingClubs?.length ? { rowingClubs: layoutEnrichment.rowingClubs } : {}),
    // #1146 FR3 — the towpath on each bank, over the strip's own length.
    ...(layoutEnrichment?.towpaths && layoutEnrichment.towpaths.left.length > 0
      ? {
          towpathForProgress: ((strip) => (progress: number, side: 'left' | 'right'): TowpathSample | null =>
            towpathAt(strip, side, Math.max(0, Math.min(0.9999, progress)) * strip.left.length * strip.stepMeters))(
            layoutEnrichment.towpaths,
          ),
        }
      : {}),
    ...(routeTerrain.relief.length > 0
      ? { reliefForProgress: (progress: number): number => getTerrainReliefForProgress(routeTerrain, progress) }
      : {}),
  };
}

/** The layout, all at once: `engineRouteSteps` run to the end. */
export const toEngineRoute = (
  route: WaterRoute | null | undefined,
  enrichment?: RouteEnrichmentData | null,
  tier: PerformanceMode = DEFAULT_SCENERY_TIER,
  landscape?: Landscape | null,
  options: EngineRouteOptions = {},
): EngineRoute | null => {
  const steps = engineRouteSteps(route, enrichment, tier, landscape, options);
  let next = steps.next();
  while (next.done !== true) next = steps.next();
  return next.value;
};

/**
 * #729 FR3 — `toEngineRoute`, cached per (route, enrichment, tier).
 *
 * Laying a course out (foliage, reeds, rocks, landscape, kit placement) is
 * pure but not free, and the row page re-derives it whenever the selected
 * route object is replaced, even with the same course in it. A route is the
 * same when its id, length and coordinate list are; an enrichment is the
 * same object (the enrichment cache hands out one per route and version).
 * The last few layouts are kept, so switching tier and back is free too.
 */
const ENGINE_ROUTE_CACHE_SIZE = 4;
interface EngineRouteCacheEntry {
  routeId: string;
  distance: number;
  coordinates: WaterRoute['coordinates'];
  enrichment: RouteEnrichmentData | null;
  tier: PerformanceMode;
  landscape: Landscape | null;
  reliefWooded: boolean;
  osmTerraces: boolean;
  woodDrawnGround: boolean;
  bankGrass: boolean;
  shoreTreeline: boolean;
  regionalTrees: boolean;
  bankBerm: boolean;
  townFurniture: boolean;
  townscapeRing: boolean;
  skylineHeights: boolean;
  landmarkKit: boolean;
  regionalBuildings: boolean;
  buildingVariety: boolean;
  terracesNear: boolean;
  regionalRoofs: boolean;
  regionalReeds: boolean;
  gardenBoundaries: boolean;
  bankFooting: boolean;
  marginVariants: boolean;
  woodlandStands: boolean;
  treelineVariants: boolean;
  townscapeVariants: boolean;
  shoreFillEdge: boolean;
  result: EngineRoute | null;
}
const engineRouteCache: EngineRouteCacheEntry[] = [];

interface EngineRouteKey {
  routeId: string;
  distance: number;
  coordinates: WaterRoute['coordinates'];
  enrichment: RouteEnrichmentData | null;
  tier: PerformanceMode;
  landscape: Landscape | null;
  reliefWooded: boolean;
  osmTerraces: boolean;
  woodDrawnGround: boolean;
  bankGrass: boolean;
  shoreTreeline: boolean;
  regionalTrees: boolean;
  bankBerm: boolean;
  townFurniture: boolean;
  townscapeRing: boolean;
  skylineHeights: boolean;
  landmarkKit: boolean;
  regionalBuildings: boolean;
  buildingVariety: boolean;
  terracesNear: boolean;
  regionalRoofs: boolean;
  regionalReeds: boolean;
  gardenBoundaries: boolean;
  bankFooting: boolean;
  marginVariants: boolean;
  woodlandStands: boolean;
  treelineVariants: boolean;
  townscapeVariants: boolean;
  shoreFillEdge: boolean;
}

const engineRouteKey = (
  route: WaterRoute,
  enrichment: RouteEnrichmentData | null | undefined,
  tier: PerformanceMode,
  landscape: Landscape | null | undefined,
  options: EngineRouteOptions,
): EngineRouteKey => ({
  routeId: route.id,
  distance: route.distance,
  coordinates: route.coordinates,
  enrichment: enrichment ?? null,
  tier,
  landscape: landscape ?? null,
  reliefWooded: options.reliefWooded === true,
  osmTerraces: options.osmTerraces === true,
  woodDrawnGround: options.woodDrawnGround === true,
  bankGrass: options.bankGrass === true,
  shoreTreeline: options.shoreTreeline === true,
  regionalTrees: options.regionalTrees === true,
  bankBerm: options.bankBerm === true,
  townFurniture: options.townFurniture === true,
  townscapeRing: options.townscapeRing === true,
  skylineHeights: options.skylineHeights === true,
  landmarkKit: options.landmarkKit === true,
  regionalBuildings: options.regionalBuildings === true,
  buildingVariety: options.buildingVariety === true,
  terracesNear: options.terracesNear === true,
  regionalRoofs: options.regionalRoofs === true,
  regionalReeds: options.regionalReeds === true,
  gardenBoundaries: options.gardenBoundaries === true,
  bankFooting: options.bankFooting === true,
  marginVariants: options.marginVariants === true,
  woodlandStands: options.woodlandStands === true,
  treelineVariants: options.treelineVariants === true,
  townscapeVariants: options.townscapeVariants === true,
  shoreFillEdge: options.shoreFillEdge === true,
});

const cachedEngineRoute = (key: EngineRouteKey): EngineRouteCacheEntry | undefined =>
  engineRouteCache.find(
    (e) =>
      e.routeId === key.routeId &&
      e.distance === key.distance &&
      e.coordinates === key.coordinates &&
      e.enrichment === key.enrichment &&
      e.tier === key.tier &&
      e.landscape === key.landscape &&
      e.reliefWooded === key.reliefWooded &&
      e.osmTerraces === key.osmTerraces &&
      e.woodDrawnGround === key.woodDrawnGround &&
      e.bankGrass === key.bankGrass &&
      e.shoreTreeline === key.shoreTreeline &&
      e.regionalTrees === key.regionalTrees &&
      e.bankBerm === key.bankBerm &&
      e.townFurniture === key.townFurniture &&
      e.townscapeRing === key.townscapeRing &&
      e.skylineHeights === key.skylineHeights &&
      e.landmarkKit === key.landmarkKit &&
      e.regionalBuildings === key.regionalBuildings &&
      e.buildingVariety === key.buildingVariety &&
      e.terracesNear === key.terracesNear &&
      e.regionalRoofs === key.regionalRoofs &&
      e.regionalReeds === key.regionalReeds &&
      e.gardenBoundaries === key.gardenBoundaries &&
      e.bankFooting === key.bankFooting &&
      e.marginVariants === key.marginVariants &&
      e.woodlandStands === key.woodlandStands &&
      e.treelineVariants === key.treelineVariants &&
      e.townscapeVariants === key.townscapeVariants &&
      e.shoreFillEdge === key.shoreFillEdge,
  );

const keyOptions = (key: EngineRouteKey): EngineRouteOptions => ({
  reliefWooded: key.reliefWooded,
  osmTerraces: key.osmTerraces,
  woodDrawnGround: key.woodDrawnGround,
  bankGrass: key.bankGrass,
  shoreTreeline: key.shoreTreeline,
  regionalTrees: key.regionalTrees,
  bankBerm: key.bankBerm,
  townFurniture: key.townFurniture,
  townscapeRing: key.townscapeRing,
  skylineHeights: key.skylineHeights,
  landmarkKit: key.landmarkKit,
  regionalBuildings: key.regionalBuildings,
  buildingVariety: key.buildingVariety,
  terracesNear: key.terracesNear,
  regionalRoofs: key.regionalRoofs,
  regionalReeds: key.regionalReeds,
  gardenBoundaries: key.gardenBoundaries,
  bankFooting: key.bankFooting,
  marginVariants: key.marginVariants,
  woodlandStands: key.woodlandStands,
  treelineVariants: key.treelineVariants,
  townscapeVariants: key.townscapeVariants,
  shoreFillEdge: key.shoreFillEdge,
});

const cacheEngineRoute = (key: EngineRouteKey, result: EngineRoute | null): void => {
  engineRouteCache.unshift({ ...key, result });
  engineRouteCache.length = Math.min(engineRouteCache.length, ENGINE_ROUTE_CACHE_SIZE);
};

export const toEngineRouteCached = (
  route: WaterRoute | null | undefined,
  enrichment?: RouteEnrichmentData | null,
  tier: PerformanceMode = DEFAULT_SCENERY_TIER,
  landscape?: Landscape | null,
  options: EngineRouteOptions = {},
): EngineRoute | null => {
  if (!route) return null;
  const key = engineRouteKey(route, enrichment, tier, landscape, options);
  const hit = cachedEngineRoute(key);
  if (hit) return hit.result;
  const result = toEngineRoute(route, key.enrichment, tier, key.landscape, keyOptions(key));
  cacheEngineRoute(key, result);
  return result;
};

/**
 * `layout-steps` — lay the course out into the cache `toEngineRouteCached`
 * reads, one stage per task: `schedule` runs a step later (in a task of its
 * own) and returns a cancel; `done` runs once the layout is cached, at once
 * when it already was. Returns a cancel; a cancelled layout caches nothing.
 */
export const prepareEngineRouteCached = (
  route: WaterRoute | null | undefined,
  enrichment: RouteEnrichmentData | null | undefined,
  tier: PerformanceMode,
  landscape: Landscape | null | undefined,
  options: EngineRouteOptions,
  schedule: (step: () => void) => () => void,
  done: () => void,
): (() => void) => {
  if (!route) {
    done();
    return () => undefined;
  }
  const key = engineRouteKey(route, enrichment, tier, landscape, options);
  if (cachedEngineRoute(key)) {
    done();
    return () => undefined;
  }
  const steps = engineRouteSteps(route, key.enrichment, tier, key.landscape, keyOptions(key));
  let cancel = (): void => undefined;
  const step = (): void => {
    const next = steps.next();
    if (next.done === true) {
      if (!cachedEngineRoute(key)) cacheEngineRoute(key, next.value);
      done();
    } else {
      cancel = schedule(step);
    }
  };
  cancel = schedule(step);
  return () => cancel();
};
