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
import { fitFootprint, trimOverlaps } from '../scenery/footprintFit';
import { clearTreesFromBuildings } from '../scenery/treesClearBuildings';
import { climateOverride, groundDrynessFor, regionalTreeIds, treeClimateFor, type TreeClimate } from '../scenery/treeClimate';
import { regionalReedAt } from '../scenery/regionalReeds';
import { marginVariantId } from '../scenery/marginVariants';
import { treelineVariantAt } from '../scenery/treelinePlan';
import { townscapeVariantId } from '../scenery/townscapeVariants';
import { bankFootingAt } from '../scenery/bankFooting';
import { routeGroundSteps } from '../scenery/layRouteGround';
import { footingRegionFor } from '../scenery/ground/houseFooting';
import type { GroundProp } from '../scenery/ground/types';
import { keptClear } from '../scenery/routeGround';
import { beyondEveryLegShore, centrelineIndex, clearOfEveryLeg, sampledCentreline } from '../scenery/everyLegClearance';
import { drawnWaterAt, landSpan, type DrawnWaterAt } from '../scenery/spanLanding';
import { BRIDGE_SPANS } from '../scenery/bridgeSpans.generated';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../scenery/sceneryFootprints';
import type { Coordinate, WaterRoute } from '../types/index';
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
import { runSteps, type Steps } from '../utils/steps';
import type { ElevationGrid, Landscape, ScenePoint } from '../adapters/landscapeService';
import { LAND_COVER_MAX_TEXELS } from '../scenery/landCoverMask';
import { TREELINE_BUDGET, coastLandSide, landscapeScenery } from '../scenery/landscapeScenery';
import {
  RELIEF_BUDGET,
  landformSurfaceAt,
  planHorizonRelief,
  reliefClearanceMargin,
  type HorizonReliefInput,
  type ReliefPlan,
} from '../scenery/horizonRelief';
import { courseTerrainSteps } from '../scenery/courseTerrain';
import { apronsLyingLevel } from '../scenery/apronsOnTerrain';
import { FOUNDATION_MODEL, foundationsOn } from '../scenery/foundations';
import { BROKEN_ROCK_MODEL, brokenRockInstances, cliffFaceInstances, cliffLines, offCliffs } from '../scenery/cliffs';
import { cliffScrub } from '../scenery/cliffScrub';
import { offShownHills, poolsOnTerrain, standOnTerrain } from '../scenery/terrainStanding';
import { liftTreesOverLandforms } from '../scenery/groundTrees';
import { plantWoodland } from '../scenery/woodlandPlanting';
import { placeOsmBuildings } from '../scenery/osmBuildingPlacement';
import { isNorthGermanPlain, resolveBuildingRegion } from '../scenery/regionalBuildings';
import { WOODLAND_TREE_BUDGET } from '../scenery/woodlandTreePlan';
import { WOODLAND_BLOCK_BUDGET } from '../scenery/woodlandBlockPlan';
import { footprintToSpec, planBuiltForm, skylineModelFor, type BuiltFormInput, type BuiltFormPlan } from '../scenery/builtFormPlan';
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
import { longAxisYaw, type BuildingSpec } from '../scenery/buildingKit';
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
import { STREET_STYLES, streetRegionFor, type StreetStyle } from '../scenery/streetStyles';
import { TOWN_LAMP_ID } from '../scenery/townFurniture';
import type { SceneryProfile } from '../adapters/routeEnrichmentService';
import { buildTerrainProfile, getTerrainReliefForProgress } from '../adapters/routeEnrichmentService';
import type { ShoreBiome } from '../scenery/biomeMap';
import { shoreBiomeAt } from '../utils/shoreBiomes';
import { towpathAt, type TowpathSample } from '../utils/towpaths';
import { seededRandom } from '../scenery/seededRandom';
import { FLOOR_PROBE_MISSES } from '../scenery/densityFloor';
import { planDistantSilhouettes, realReliefMeters } from '../scenery/distantSilhouettes';
import { DENSITY_FLOOR, FILL_TREE_MIN_OFFSET_M, FLOOR_BLOCKED_SHARE, FLOOR_ROUNDS, type FloorSide, fillProgress, shoreFillIds, fillTreeBand, floorDeficits, floorHash, floorWindows, windowOf } from '../scenery/densityFloor';
import type { FoliageTree } from '../scenery/foliagePlan';
import {
  waterDetectionSummaryOf,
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

import type { EngineRoute, SceneryGlbGroup, SceneryInstance, WaterEdges } from '../scenery/engineRoute';
export type { EngineRoute, SceneryGlbGroup, SceneryInstance, WaterEdges };

/** Default OSM building height when the tags carry neither `height` nor levels. */
const DEFAULT_OSM_BUILDING_HEIGHT_M = 6;
/** Minimum footprint area in m² to be worth drawing as a prism. */
const MIN_OSM_BUILDING_FOOTPRINT_M2 = 4;

/**
 * An OSM outline projected to scene XZ (scene +Z = south, so north is −Z),
 * with its axis-aligned centre; null when fewer than three vertices are
 * finite. Both the oriented size + yaw and the AABB-based keep-clear maths
 * read from this one list (#890 FR3). Pure.
 */
export const projectOsmFootprint = (
  footprint: readonly { lat: number; lng: number }[],
  origin: { lat: number; lng: number },
): { points: Array<[number, number]>; centreX: number; centreZ: number } | null => {
  const points: Array<[number, number]> = [];
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of footprint) {
    if (!Number.isFinite(p.lat) || !Number.isFinite(p.lng)) continue;
    const { x, y } = latLngToMeters(p.lat, p.lng, origin.lat, origin.lng);
    const sceneZ = -y;
    points.push([x, sceneZ]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (sceneZ < minZ) minZ = sceneZ;
    if (sceneZ > maxZ) maxZ = sceneZ;
  }
  if (!Number.isFinite(minX) || points.length < 3) return null;
  return { points, centreX: (minX + maxX) / 2, centreZ: (minZ + maxZ) / 2 };
};

/**
 * Oriented half-size about the AABB centre: rotate the polygon by -yaw
 * (its long axis) and read the extent on each axis. For a rectangular
 * footprint this recovers the authored half-width and half-depth rather
 * than the AABB's, so the kit's rectangle is stretched to the real one even
 * on a tilted street grid. Pure.
 */
export const mirroredFootprintBox = (
  points: readonly (readonly [number, number])[],
  centreX: number,
  centreZ: number,
): { x: number; z: number; yaw: number; halfWidth: number; halfDepth: number } => {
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
  return { x: centreX, z: centreZ, yaw, halfWidth, halfDepth };
};

export const osmBuildingToSpec = (
  osm: OsmBuilding,
  origin: { lat: number; lng: number },
  fit = false,
): BuildingSpec | null => {
  if (!osm.footprint || osm.footprint.length < 3) return null;
  const projected = projectOsmFootprint(osm.footprint, origin);
  if (!projected) return null;
  const { points, centreX, centreZ } = projected;
  // `footprint-fit` — the outline's own box, not one mirrored about the AABB's centre.
  const box = fit ? fitFootprint(points) : mirroredFootprintBox(points, centreX, centreZ);
  const { halfWidth, halfDepth } = box;
  if (halfWidth * halfDepth * 4 < MIN_OSM_BUILDING_FOOTPRINT_M2) return null;
  return {
    x: box.x,
    z: box.z,
    halfWidth,
    halfDepth,
    yaw: box.yaw,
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
  /** `relief-clears-buildings` — see `HorizonReliefInput.buildings`. */
  reliefClearsBuildings?: boolean;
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
  /** `oriel-fronts` — a share of the three-storey blocks with bay windows up the front (`scenery/orielFronts.ts`). */
  orielFronts?: boolean;
  /** `house-crossgables` — some three-storey blocks with a street-facing cross-gable (`scenery/houseCrossgables.ts`). */
  houseCrossgables?: boolean;
  /** `masonry-commercial` — half the commercial blocks in masonry (`scenery/masonryCommercial.ts`). */
  masonryCommercial?: boolean;
  /** `block-setbacks` — a third of the flat large blocks with a set-back top storey (`scenery/blockSetbacks.ts`). */
  blockSetbacks?: boolean;
  /** `block-balconies` — some plain flat large blocks with balcony stacks (`scenery/blockBalconies.ts`). */
  blockBalconies?: boolean;
  /** `block-ribbons` — some plain flat large blocks as ribbon-window slabs (`scenery/blockRibbons.ts`). */
  blockRibbons?: boolean;
  /** `house-balconies` — some plain three-storey blocks with balconies on the front (`scenery/houseBalconies.ts`). */
  houseBalconies?: boolean;
  /** `shop-variants` — the small shop with a cornice front or an awning (`scenery/shopVariants.ts`). */
  shopVariants?: boolean;
  /** `commercial-lofts` — half the glass-band commercial blocks as brick lofts (`scenery/commercialLofts.ts`). */
  commercialLofts?: boolean;
  /** `house-porches` — some small homes with a gabled entrance portico (`scenery/housePorches.ts`). */
  housePorches?: boolean;
  /** `house-shops` — some plain three-storey blocks with a shop on the ground floor (`scenery/houseShops.ts`). */
  houseShops?: boolean;
  /** `house-shutters` — shutters beside some small homes' front windows (`scenery/houseShutters.ts`). */
  houseShutters?: boolean;
  /** `industrial-variants` — sawtooth workshops and brick warehouses (`scenery/industrialVariants.ts`). */
  industrialVariants?: boolean;
  /** `half-timber` — oak-framed upper storeys in central and north-west Europe (`scenery/halfTimber.ts`). */
  halfTimber?: boolean;
  /** `triple-deckers` — stacked front porches in New England (`scenery/tripleDeckers.ts`). */
  tripleDeckers?: boolean;
  /** `corner-turrets` — a corner turret on some pitched seven-storey blocks (`scenery/cornerTurrets.ts`). */
  cornerTurrets?: boolean;
  /** `iron-balconies` — wrought-iron balconies on some pitched seven-storey blocks (`scenery/ironBalconies.ts`). */
  ironBalconies?: boolean;
  /** `balcon-filant` — one balcony across the front of some balconied three-storey blocks (`scenery/balconFilant.ts`). */
  balconFilant?: boolean;
  /** `dormer-balconies` — balconies under the dormers of some three-storey blocks (`scenery/dormerBalconies.ts`). */
  dormerBalconies?: boolean;
  /** `low-bow-fronts` — two bows up the front of some two-storey houses (`scenery/lowBowFronts.ts`). */
  lowBowFronts?: boolean;
  /** `narrow-fronts` — a narrow plot's three-storey block as the narrow town house (`scenery/narrowFronts.ts`). */
  narrowFronts?: boolean;
  /** `large-perimeter` — a large block up to four a side round the edge of a big footprint (`scenery/largePerimeter.ts`). */
  largePerimeter?: boolean;
  /** `small-perimeter` — the smaller repeated buildings up to seven by five round a big footprint's edge. */
  smallPerimeter?: boolean;
  /** `one-storey-shops` — a low small shop as the one-storey shop (`scenery/oneStoreyShops.ts`). */
  oneStoreyShops?: boolean;
  /** `block-facades` — pilasters, loggias or an arcade on some flat large blocks (`scenery/blockFacades.ts`). */
  blockFacades?: boolean;
  /** `house-arcades` — a ground-floor arcade on some three-storey blocks (`scenery/houseArcades.ts`). */
  houseArcades?: boolean;
  /** `low-verandas` — a veranda on some two-storey houses in North America and Australia (`scenery/lowVerandas.ts`). */
  lowVerandas?: boolean;
  /** `masonry-fronts` — piers or an arched frieze on some masonry commercial blocks (`scenery/masonryCommercial.ts`). */
  masonryFronts?: boolean;
  /** `mansard-towers` — a pavilion through the roof on some two-storey mansard houses (`scenery/mansardTowers.ts`). */
  mansardTowers?: boolean;
  /** `loft-fronts` — a water tank or a painted sign on some brick lofts (`scenery/commercialLofts.ts`). */
  loftFronts?: boolean;
  /** `wide-aprons` — town paving 4.5 m beyond the walls (`scenery/townAprons.ts`). */
  wideAprons?: boolean;
  /** `house-turrets` — a corner turret on some gabled and mansard three-storey blocks (`scenery/houseTurrets.ts`). */
  houseTurrets?: boolean;
  /** `stepped-gables` — a stepped gable on some gable-fronted town houses (`scenery/steppedGables.ts`). */
  steppedGables?: boolean;
  /** `terrace-tiling` — a stretched built row stands two or three times (`scenery/terraceTiling.ts`). */
  terraceTiling?: boolean;
  /** `lone-aprons` — a town apron only where another building stands near (`scenery/townAprons.ts`). */
  loneAprons?: boolean;
  /** `apartment-variants` — the apartment slab and walk-up in other fronts and roofs (`scenery/apartmentVariants.ts`). */
  apartmentVariants?: boolean;
  /** `bundle-tag-kinds` — a landscape bundle's buildings keep their OSM tag for the kit pick (`scenery/builtFormPlan.ts`). */
  bundleTagKinds?: boolean;
  /** `tiled-roofs` — each copy of a tiled row wears its own region's roof (`scenery/buildingKit.ts`). */
  tiledRoofs?: boolean;
  /** `row-dormers` — some of the small home's gabled rows set dormers on the front slope (`scenery/rowDormers.ts`). */
  rowDormers?: boolean;
  /** `repeat-far` — repeated kit blocks keep their copies to 500 m from the course (`scenery/buildingKit.ts`). */
  repeatFar?: boolean;
  /** `terrace-turn-fit` — a turned row's copies counted against the model's own proportions (`scenery/osmTerraces.ts`). */
  terraceTurnFit?: boolean;
  /** `mansard-gables` — some mansard blocks carry their street front up into a gable (`scenery/mansardGables.ts`). */
  mansardGables?: boolean;
  /** `perimeter-reach` — the smaller repeated buildings up to ten by eight round a footprint's edge (`scenery/largePerimeter.ts`). */
  perimeterReach?: boolean;
  /** `outbuildings` — a lot too small for a house as a garage or a shed (`scenery/outbuildings.ts`). */
  outbuildings?: boolean;
  /** `industrial-mills` — half the large works as brick mills (`scenery/industrialMills.ts`). */
  industrialMills?: boolean;
  /** `cornice-fronts` — some mansard houses as Italianate cornice fronts (`scenery/corniceFronts.ts`). */
  corniceFronts?: boolean;
  /** `tiling-reach` — a built row tiled up to eight times a side (`scenery/terraceTiling.ts`). */
  tilingReach?: boolean;
  /** `eave-heights` — a pitched home's height below its model's read as its eaves (`scenery/eaveHeights.ts`). */
  eaveHeights?: boolean;
  /** `outbuilding-rows` — a long boathouse, garage or shed as a row of the model (`scenery/outbuildingRows.ts`). */
  outbuildingRows?: boolean;
  /** `narrow-rows` — a row of the three-storey mansard house as narrow row houses (`scenery/narrowRows.ts`). */
  narrowRows?: boolean;
  /** `pastel-fronts` — central Europe's walls in its pastel renders (`scenery/regionalBuildings.ts`). */
  pastelFronts?: boolean;
  /** `north-german-fronts` — white render and red clinker on the north German plain (`scenery/regionalBuildings.ts`). */
  northGermanFronts?: boolean;
  /** `regional-architecture` — buildings read their own regions, not the tree climates (`scenery/regionalBuildings.ts`). */
  regionalArchitecture?: boolean;
  /** `shop-walls` — a small shop wears the region's walls (`scenery/regionalBuildings.ts`). */
  shopWalls?: boolean;
  /** `row-unique` — no copy of a row draws the same variant as the copy before it (`scenery/buildingKit.ts`). */
  rowUnique?: boolean;
  /** `more-dormers` — most of the small home's gabled rows take dormers (`scenery/rowDormers.ts`). */
  moreDormers?: boolean;
  /** `turret-corners` — a corner turret only on a block's corners and a row's ends (`scenery/buildingKit.ts`). */
  turretCorners?: boolean;
  /** `block-risalit` — some pitched seven-storey blocks bring their middle forward under a pediment (`scenery/blockRisalits.ts`). */
  blockRisalit?: boolean;
  /** `fronts-to-water` — a building near the course turns its street front to the water (`scenery/buildingKit.ts`). */
  frontsToWater?: boolean;
  /** `pitched-blocks` — more of central Europe's seven-storey blocks pitched (`scenery/regionalRoofs.ts`). */
  pitchedBlocks?: boolean;
  /** `porch-shutters` — shutters beside the front windows of some small homes with a porch (`scenery/porchShutters.ts`). */
  porchShutters?: boolean;
  /** `shop-fronts` — a twin shopfront or a stepped false front for some small shops (`scenery/shopFronts.ts`). */
  shopFronts?: boolean;
  /** `block-shops` — shops on the ground floor of some flat seven-storey blocks (`scenery/blockShops.ts`). */
  blockShops?: boolean;
  /** `roof-gardens` — planters and a pergola on some set-back blocks' terraces (`scenery/roofGardens.ts`). */
  roofGardens?: boolean;
  /** `rusticated-bases` — a rusticated ground floor on some plain three-storey houses (`scenery/rusticBases.ts`). */
  rusticBases?: boolean;
  /** `fire-escapes` — cast-iron fire escapes on New England's flat blocks (`scenery/fireEscapes.ts`). */
  fireEscapes?: boolean;
  /** `courtyard-galleries` — the pavlač along the back of central Europe's town houses (`scenery/courtyardGalleries.ts`). */
  courtyardGalleries?: boolean;
  /** `block-oriels` — some pitched seven-storey blocks with bay windows up the front (`scenery/blockOriels.ts`). */
  blockOriels?: boolean;
  /** `house-dormers` — some plain hip or gable three-storey houses with dormers (`scenery/houseDormers.ts`). */
  houseDormers?: boolean;
  /** `storey-fit` — a low single home draws the two-storey house (`scenery/storeyFit.ts`). */
  storeyFit?: boolean;
  /** `row-variety` — each copy of a repeated row its own height, colours and variant (`scenery/buildingKit.ts`). */
  rowVariety?: boolean;
  /** `roof-clutter` — plant rooms, stair heads and condensers on flat roofs (`scenery/roofClutter.ts`). */
  roofClutter?: boolean;
  /** `town-aprons` — town buildings on a paved apron (`scenery/townAprons.ts`). */
  townAprons?: boolean;
  /** `footprint-fit` — an OSM outline's box fitted to it, not mirrored about its AABB centre (`scenery/footprintFit.ts`). */
  footprintFit?: boolean;
  /** `trees-clear-buildings` — no kit tree's trunk inside a building (`scenery/treesClearBuildings.ts`). */
  treesClearBuildings?: boolean;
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
  /** `mapped-houses` — with the map's buildings, none of the layout's invented ones. */
  mappedHouses?: boolean;
  /** `bank-mix` — the bank's regional buildings with landmarks spaced apart (`scenery/bankBuildingMix.ts`). */
  bankMix?: boolean;
  /** `bank-clusters` — bank buildings in frontages of three (`scenery/bankBuildingMix.ts`). */
  bankClusters?: boolean;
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
  /** `terrain-heightmap` — the land beyond the banks as the map's elevation has it (`scenery/courseTerrain.ts`). */
  terrainHeightmap?: boolean;
  /** `terrain-cliffs` — the map's cliffs break the terrain (`scenery/cliffs.ts`). */
  terrainCliffs?: boolean;
  /** `terrain-ways` — that land worked level across its ways and round its houses (`scenery/gradedGround.ts`). */
  terrainWays?: boolean;
  /** `bank-berm` — a low earth bank along the bare waterline (`scenery/waterlineMargin.ts`). */
  bankBerm?: boolean;
  /** `house-grounds` — terraces, beds, drives, lanes and car parks round the buildings (`scenery/groundPlan.ts`). */
  houseGrounds?: boolean;
  /** `mapped-ways` — the map's paths, streets and car parks drawn where they run (`scenery/groundPlan.ts`). */
  mappedWays?: boolean;
  /** `field-trails` — trodden trails on natural banks where no path was built (`scenery/groundPlan.ts`). */
  fieldTrails?: boolean;
  /** `way-furniture` — parked cars, benches, bins, lamps, fingerposts, signs and poles along the ways (`scenery/groundPlan.ts`). */
  wayFurniture?: boolean;
  /** `regional-streets` — surfaces, pavements, road lines and ground colours of the region (`scenery/streetStyles.ts`). */
  regionalStreets?: boolean;
  /** `regional-lamps` — the region's lamps along its paths and streets. */
  regionalLamps?: boolean;
  /** `regional-cars` — the cars people park there. */
  regionalCars?: boolean;
  /** `house-footing` — a gravel or paved strip along each home's walls, and varied planting at them (`scenery/ground/houseFooting.ts`). */
  houseFooting?: boolean;
}

/** The route's water as the layout sees it: its type, width, shores and which side is land. */
interface LayoutWater {
  resolvedWater: ReturnType<typeof resolveWaterType>;
  /** The enrichment the layout runs on: the route's own, else one that knows only the water type. */
  layoutEnrichment: RouteEnrichmentData | null;
  /** Open water's half-width, which keeps every leg's bank back; null on a river or canal. */
  openShoreHalfWidth: number | null;
  landSide: 'left' | 'right' | undefined;
  seaSide: 'left' | 'right' | null;
  waterEdgesForProgress: (progress: number) => WaterEdges;
}

function resolveLayoutWater(
  route: WaterRoute,
  enrichment: RouteEnrichmentData | null | undefined,
  landscape: Landscape | null | undefined,
  curvePoints: ReturnType<typeof routeCurvePoints>,
): LayoutWater {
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
  return { resolvedWater, layoutEnrichment, openShoreHalfWidth, landSide, seaSide, waterEdgesForProgress };
}

/** #1181 FR6 — how far the real land rises, for the far row's mountains. */
function horizonReliefMeters(
  enrichment: RouteEnrichmentData | null | undefined,
  elevationGrid: ElevationGrid | null,
): number | null {
  return realReliefMeters({
    gridHeights: elevationGrid?.heights ?? null,
    routeElevations:
      enrichment && enrichment.elevationSource !== 'unavailable' && enrichment.source !== 'fallback'
        ? enrichment.elevations
        : enrichment?.source === 'fallback' && enrichment.elevationSource === 'network'
          ? enrichment.elevations
          : null,
  });
}

/**
 * Every bridge with land at both ends (`scenery/spanLanding.ts`): a span
 * whose deck end stands in the water drawn for any leg is fitted again to
 * the land along its axis, or left out when no model can reach it.
 */
function landedSpans(structures: readonly Placement[], curve: RouteCurve, wet: DrawnWaterAt): Placement[] {
  const at = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  return structures.flatMap((p) => {
    if (p.footing !== 'water' || !(p.id in BRIDGE_SPANS)) return [p];
    curve.sample(p.progress, at);
    const landed = landSpan({
      span: { id: p.id, position: p.position, rotationY: p.rotationY, scale: p.scale / ASSET_SCALE },
      centre: [at.position[0]!, at.position[2]!],
      tangent: [at.tangent[0]!, at.tangent[2]!],
      wet,
    });
    if (!landed) return [];
    return [{
      ...p,
      id: landed.id as SceneryModelId,
      position: [landed.position[0], landed.position[1], landed.position[2]],
      rotationY: landed.rotationY,
      scale: landed.scale * ASSET_SCALE,
    }];
  });
}

/** Which bank a point beside the curve stands on, by the side of the course line it falls. */
function bankSideOf(curve: RouteCurve, progress: number, x: number, z: number, clampTo: number): 'left' | 'right' {
  const at = curve.sample(Math.max(0, Math.min(clampTo, progress)), { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 });
  // perp = tangent × up = (−tz, 0, tx); negative is the left bank.
  const s = (x - at.position[0]!) * -at.tangent[2]! + (z - at.position[2]!) * at.tangent[0]!;
  return s < 0 ? 'left' : 'right';
}

/**
 * #1182 FR5 — the bank furniture's footprints, which trees and ground cover
 * keep ≥ 1 m clear of. `placeFurniture` runs with the same route id,
 * waterline widths and curve the engine will use, so the set matches what the
 * scene ends up drawing. Lane buoys and spans are left out: both belong on
 * the water, not on the bank where trees stand.
 */
function bankFurnitureFootprints(
  curve: RouteCurve,
  route: WaterRoute,
  routeMeters: number,
  waterEdgesForProgress: (progress: number) => WaterEdges,
): Array<{ x: number; z: number; radius: number }> {
  return placeFurniture({
    curve,
    routeMeters,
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
}

/** The kit models each of the route's biome profiles draws, its trees regional when a climate is given. */
function resolveProfileModels(
  profiles: readonly SceneryProfile[],
  waterType: WaterBodyType,
  region: ReturnType<typeof resolveRegion>,
  climate: TreeClimate | undefined,
): Map<SceneryProfile, ResolvedScenery> {
  const resolvedByProfile = new Map<SceneryProfile, ResolvedScenery>();
  for (const profile of profiles) {
    const treeSpecies = SCENERY_PROFILES[profile]?.trees.species ?? [];
    const resolved = resolveSceneryModels(profile, waterType, treeSpecies, region);
    resolvedByProfile.set(profile, climate ? { ...resolved, trees: regionalTreeIds(resolved.trees, climate) } : resolved);
  }
  return resolvedByProfile;
}

/**
 * #725 FR8 — the sprite trees and the reed and rock sprites on one bank,
 * counted per 100 m window toward its density floor.
 */
function spriteCountsOn(
  groundProps: readonly FoliageTree[],
  curve: RouteCurve,
  side: 'left' | 'right',
  floorLength: number,
): { trees: number[]; bankObjects: number[] } {
  const trees: number[] = [];
  const bankObjects: number[] = [];
  for (const t of groundProps) {
    if (bankSideOf(curve, t.progress, t.position[0], t.position[2], 0.999) !== side) continue;
    const w = windowOf(t.progress, floorLength);
    if (t.species < FOLIAGE_SHAPES.length) trees[w] = (trees[w] ?? 0) + 1;
    else bankObjects[w] = (bankObjects[w] ?? 0) + 1;
  }
  return { trees, bankObjects };
}

/**
 * The maintainer, 11-24: real world data wherever the map has it. With real
 * terrain the #725 ring's invented ridges and the profile's landforms give
 * way to the #763 hills; with real built form the ring's invented skylines
 * give way to the #765 skylines.
 */
function inventedPlacementIds(
  realTerrain: boolean,
  realBuilt: boolean,
  resolvedByProfile: ReadonlyMap<SceneryProfile, ResolvedScenery>,
): Set<string> {
  const invented = new Set<string>();
  if (realTerrain) {
    invented.add(RING_RIDGE_ID);
    for (const resolved of resolvedByProfile.values()) for (const id of resolved.landform) invented.add(id);
  }
  if (realBuilt) {
    invented.add(RING_SKYLINE_ID);
    invented.add(RING_TOWNSCAPE_ID);
  }
  return invented;
}

/**
 * The model a bank or structure placement draws, after the variant flags:
 * `margin-variants` (the grass margin in one of its three lies),
 * `regional-reeds` (the reed fringe from its climate's mix) and
 * `townscape-variants` (the low town in one of three streets), and
 * `regional-lamps` (the region's own lamp).
 */
function variantModelId(
  p: Pick<Placement, 'id' | 'position'>,
  options: EngineRouteOptions,
  routeClimate: TreeClimate,
  streets: StreetStyle,
): SceneryModelId {
  const varied = options.marginVariants === true ? marginVariantId(p.id, p.position[0], p.position[2]) : p.id;
  const reeds = options.regionalReeds === true ? regionalReedAt(varied, routeClimate, p.position[0], p.position[2]) : varied;
  const town = options.townscapeVariants === true ? townscapeVariantId(reeds, p.position[0], p.position[2]) : reeds;
  return options.regionalLamps === true && town === TOWN_LAMP_ID ? streets.pathLamp : town;
}

type LakePolygon = { outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] };

/**
 * #493 Phase 3b — the enrichment's lake polygons in scene XZ against the
 * route's local origin (its first coordinate), the frame the water strip
 * uses. The engine disc-clips + tessellates per-attach; simplification
 * already ran in enrichment via `lakePolygonsForTier`.
 */
function lakePolygonsInScene(enrichment: RouteEnrichmentData | null | undefined, origin: Coordinate | null | undefined): LakePolygon[] {
  if (!enrichment?.lakes?.polygons || !origin) return [];
  return enrichment.lakes.polygons
    .map((lake) => ({
      outer: ringToSceneXZ(lake.outer, origin),
      holes: (lake.inner ?? []).map((hole) => ringToSceneXZ(hole, origin)).filter((h) => h.length >= 3),
    }))
    .filter((p) => p.outer.length >= 3);
}

/** The course's length along its control points, in scene XZ. */
function courseLengthMetres(curvePoints: ReturnType<typeof routeCurvePoints>): number {
  let length = 0;
  for (let k = 1; k < curvePoints.length; k += 1) {
    length += Math.hypot(curvePoints[k]![0] - curvePoints[k - 1]![0], curvePoints[k]![2] - curvePoints[k - 1]![2]);
  }
  return length;
}

/** #886 FR5, FR6 — how the kit trees sit on the planned landforms, for a browser spec to check. */
function groundingSummaryOf(
  sceneryGlbs: readonly SceneryGlbGroup[],
  relief: Pick<ReliefPlan, 'placements'>,
  reliefClearance: Pick<HorizonReliefInput, 'course' | 'landSide' | 'halfWidthAt'>,
): NonNullable<EngineRoute['groundingSummary']> {
  const trees = sceneryGlbs.filter((g) => KIT_TREE_IDS.has(g.id)).flatMap((g) => g.instances);
  const margins = relief.placements.map((p) => reliefClearanceMargin(p, reliefClearance));
  return {
    landforms: relief.placements.length,
    minLandformClearanceM: margins.length > 0 ? Math.round(Math.min(...margins) * 10) / 10 : null,
    trees: trees.length,
    treesInsideLandforms: trees.filter(
      (t) => t.position[1] < landformSurfaceAt(relief.placements, t.position[0], t.position[2]) - 0.2,
    ).length,
  };
}

/** What the density floor fills a bank from (#725 FR8). */
interface FloorFill {
  routeId: string;
  curve: RouteCurve;
  enrichment: RouteEnrichmentData | null;
  /** The arguments every fill placement shares. */
  placing: Pick<Parameters<typeof placeAtProgress>[0], 'curve' | 'enrichment' | 'resolvedByProfile' | 'terrain'>;
  floor: (typeof DENSITY_FLOOR)[PerformanceMode];
  floorLength: number;
  groundProps: readonly FoliageTree[];
  /** Each bank's own placements, whose survivors count toward its floor. */
  sidePlacements: Record<'left' | 'right', readonly Placement[]>;
  /** The bank drawn so far; the fill appends to it. */
  bank: Placement[];
  /** Models the route already draws: the floor fetches nothing new (#870 FR5). */
  drawnIds: ReadonlySet<string>;
  /** `shore-fill-edge` — a scattered item takes no waterline piece. */
  shoreFillEdge: boolean;
  /** The keep-clear rules every placement passes: no other leg's lane, not past the shore, on the land side. */
  keep: (p: Placement) => boolean;
}

/**
 * #725 FR8 — hold one bank to the tier's density floor. What a 100 m window
 * already has (kit trees and bank objects that survived the keep-clear
 * filters, and the sprite trees, reeds and rocks) counts; fill makes up the
 * rest, from a hash of the route, side, window and item, through the same
 * filters, appended to `fill.bank`. A few rounds give a pinch point (another
 * leg, a building) a second place to try. Returns the bank's per-window
 * counts and the windows the keep-clear rules blocked.
 */
function fillDensityFloorSide(fill: FloorFill, side: 'left' | 'right'): FloorSide {
  const counts = spriteCountsOn(fill.groundProps, fill.curve, side, fill.floorLength);
  const trees = Array.from({ length: floorWindows(fill.floorLength) }, (_, w) => counts.trees[w] ?? 0);
  const bankObjects = Array.from({ length: floorWindows(fill.floorLength) }, (_, w) => counts.bankObjects[w] ?? 0);
  const ownSide = new Set<Placement>(fill.sidePlacements[side]);

  for (const p of fill.bank) {
    if (!ownSide.has(p)) continue;
    const w = windowOf(p.progress, fill.floorLength);
    if (p.category === 'trees') trees[w]! += 1;
    else if (p.category === 'bankEdge' || p.category === 'scatter') bankObjects[w]! += 1;
  }
  const shoreStrip = fill.enrichment?.shoreBiomes;
  const shoreAt = shoreStrip && shoreStrip.left.length > 0
    ? (t: number) => shoreBiomeAt(shoreStrip, side, t * shoreStrip.left.length * shoreStrip.stepMeters)
    : null;
  // Fill a keep-clear rule turned away, per window: where nearly every
  // spot is another leg's lane or past the shore, the window is blocked.
  const tried: number[] = [];
  const refused: number[] = [];
  const attempt = (w: number, p: Placement | null): boolean => {
    tried[w] = (tried[w] ?? 0) + 1;
    if (p && fill.keep(p)) return true;
    refused[w] = (refused[w] ?? 0) + 1;
    return false;
  };
  for (let round = 0; round < FLOOR_ROUNDS; round += 1) {
    const treeNeed = floorDeficits(trees, fill.floorLength, fill.floor.treeEveryM);
    const bankNeed = fill.floor.bankEveryM === null ? [] : floorDeficits(bankObjects, fill.floorLength, fill.floor.bankEveryM);
    if (treeNeed.every((n) => n === 0) && bankNeed.every((n) => n === 0)) break;
    // A window the rules have turned away from in earlier rounds is not
    // tried again: on a lap of a lake that is most of a bank, and
    // retrying it cost several seconds of layout.
    const givenUp = (w: number) => round >= 1 && (tried[w] ?? 0) > 0 && (refused[w] ?? 0) / tried[w]! >= FLOOR_BLOCKED_SHARE;
    treeNeed.forEach((need, w) => {
      if (givenUp(w)) return;
      let misses = 0;
      for (let k = 0; k < need && misses < FLOOR_PROBE_MISSES; k += 1) {
        const t = fillProgress(fill.routeId, side, `tree${round}`, w, k, fill.floorLength);
        const seed = Math.floor(floorHash(`${fill.routeId}|${side}|tree-seed${round}|${w}|${k}`) * 1e6);
        // Most fill trees stand in the back of the tree band, past where
        // kit trees cast shadows from the water (90 m, #727); some
        // stretches bring theirs forward as a grove, so the fill is not
        // one row at one distance.
        const fillTree = (band: { minOffset: number; maxOffset?: number }) =>
          placeAtProgress({ ...fill.placing, side, cat: 'trees', t, seed, ...band });
        const band = fillTreeBand(fill.routeId, side, t * fill.floorLength);
        let p = fillTree(band);
        // A grove the keep-clear rules turn away (a narrow shore, another
        // leg's lane) falls back to the back of the band, as before.
        if (band.maxOffset !== undefined && !(p && fill.keep(p))) p = fillTree({ minOffset: FILL_TREE_MIN_OFFSET_M });
        if (!attempt(w, p) || !p) {
          misses += 1;
          continue;
        }
        misses = 0;
        // #957 FR4 — every tier plants kit trees as the floor; the
        // basic/low sprite-card fallback is retired.
        fill.bank.push(p);
        trees[w]! += 1;
      }
    });
    bankNeed.forEach((need, w) => {
      if (givenUp(w)) return;
      let misses = 0;
      for (let k = 0; k < need && misses < FLOOR_PROBE_MISSES; k += 1) {
        const t = fillProgress(fill.routeId, side, `bank${round}`, w, k, fill.floorLength);
        const seed = Math.floor(floorHash(`${fill.routeId}|${side}|bank-seed${round}|${w}|${k}`) * 1e6);
        const cat = seededRandom(seed + 7) < 0.5 ? 'bankEdge' as const : 'scatter' as const;
        // The shoreline's own objects where it is known (#725 FR10).
        const shore = shoreAt?.(t) ?? 'grass';
        // Only models the route already draws, so the floor fetches nothing new (#870 FR5).
        // `shore-fill-edge` — a scattered item takes no waterline piece.
        const ids = shoreFillIds(shore, cat, fill.shoreFillEdge).filter((id) => fill.drawnIds.has(id));
        const p = placeAtProgress({ ...fill.placing, side, cat, t, seed, ...(ids.length > 0 ? { ids } : {}) });
        if (!attempt(w, p) || !p) {
          misses += 1;
          continue;
        }
        misses = 0;
        fill.bank.push(p);
        bankObjects[w]! += 1;
      }
    });
  }
  const blocked = tried.map((n, w) => (n > 0 && (refused[w] ?? 0) / n >= FLOOR_BLOCKED_SHARE ? w : -1)).filter((w) => w >= 0);
  return { trees, bank: bankObjects, blocked };
}

/** What the layout along the course knows before it starts (`engineRouteSteps`). */
interface CurveLayoutInput {
  route: WaterRoute;
  curvePoints: ReturnType<typeof routeCurvePoints>;
  isClosedLoop: boolean;
  tier: PerformanceMode;
  options: EngineRouteOptions;
  water: LayoutWater;
  totalDistanceMeters: number | undefined;
  climate: TreeClimate | undefined;
  routeClimate: TreeClimate;
  streets: StreetStyle;
  realTerrain: boolean;
  realBuilt: boolean;
  reliefMeters: number | null;
}

/** The bank, its foliage and the procedural buildings, laid out along the course's curve. */
interface CurveLayout {
  pools: PoolInput[];
  buildings: BuildingSpec[];
  /** Where the enrichment's own OSM buildings start in `buildings`; #765's built form, when the landscape has it, stands in for them. */
  enrichmentBuildingsFrom: number;
  sceneryGlbs: SceneryGlbGroup[];
  floorReport: { left: FloorSide; right: FloorSide };
  /** #1184 FR5 — the scene curve's length, so the bank strip and the placements read the same procedural relief. */
  sceneCurveMetres: number;
}

/**
 * Populate the foliage pools and facade buildings from the same
 * deterministic layouts the pre-#542 scene uses. Three-free:
 * `src/lib/scenery/*` samples the curve through `RouteCurve` and shares
 * `getSegmentSceneryProfile` and `SCENERY_PROFILES` with the pre-#542 side.
 */
/**
 * The route's OSM buildings as specs (#549 slice 4): each footprint a box
 * anchored at the first route coordinate, so lat/lng → scene metres uses
 * one origin. `footprint-fit` fits each box to its outline and trims them so
 * no building stands inside its neighbour. Pure.
 */
export const osmBuildingSpecs = (
  osmBuildings: readonly OsmBuilding[] | undefined,
  origin: { lat: number; lng: number } | undefined,
  fit: boolean,
): BuildingSpec[] => {
  if (!origin || !osmBuildings?.length) return [];
  const specs: BuildingSpec[] = [];
  for (const osm of osmBuildings) {
    const spec = osmBuildingToSpec(osm, origin, fit);
    if (spec) specs.push(spec);
  }
  return fit ? trimOverlaps(specs) : specs;
};

function layoutAlongCurve(input: CurveLayoutInput): CurveLayout {
  const { route, curvePoints, isClosedLoop, tier, options, totalDistanceMeters, climate, routeClimate, streets, realTerrain, realBuilt, reliefMeters } = input;
  const { resolvedWater, layoutEnrichment, openShoreHalfWidth, landSide, seaSide, waterEdgesForProgress } = input.water;
  const curve = new RouteCurve(
    curvePoints.map(([x, y, z]) => vec3(x, y, z)),
    isClosedLoop,
  );
  const sceneCurveMetres = curve.lengthMeters;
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
  const onLandSide = (progress: number, x: number, z: number): boolean =>
    !seaSide || bankSideOf(curve, progress, x, z, 1) === landSide;
  const onShore = <T,>(items: readonly T[], at: (item: T) => readonly [number, number], radius?: (item: T) => number): T[] =>
    openShoreHalfWidth === null ? [...items] : beyondEveryLegShore(items, everyLeg, openShoreHalfWidth, at, radius);
  let groundProps = onShore(
    [...trees, ...reeds, ...rocks].filter((t) => onLandSide(t.progress, t.position[0], t.position[2])),
    (t) => [t.position[0], t.position[2]],
  );
  // #1182 FR5 — trees and ground cover keep ≥ 1 m clear of every bank furniture footprint.
  if (totalDistanceMeters && totalDistanceMeters > 0) {
    groundProps = filterTreesByFurnitureClearance(
      groundProps,
      bankFurnitureFootprints(curve, route, totalDistanceMeters, waterEdgesForProgress),
    );
  }
  const speciesCount = Math.max(FOLIAGE_SHAPES.length, ROCK_SPECIES + 1);
  const routeLength = (totalDistanceMeters ?? curve.approximateLength(32)) || 1;
  // Batched once the #725 FR8 floor has added any billboard trees (below).
  const spriteProps: FoliageTree[] = [...groundProps];

  const laidOut = layoutLandscape({ curve, enrichment: layoutEnrichment });
  const landscape = seaSide
    ? { leftElements: seaSide === 'left' ? [] : laidOut.leftElements, rightElements: seaSide === 'right' ? [] : laidOut.rightElements }
    : laidOut;
  const laidBuildings = onShore(layoutToBuildingSpecs(landscape, SCENERY_PROFILES), (b) => [b.x, b.z], (b) => Math.hypot(b.halfWidth, b.halfDepth));
  // Real OSM buildings on top of the procedural facades (#549 slice 4).
  const enrichmentBuildingsFrom = laidBuildings.length;
  const buildings = [...laidBuildings, ...osmBuildingSpecs(layoutEnrichment?.buildings, route.coordinates?.[0], options.footprintFit === true)];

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
  const resolvedByProfile = resolveProfileModels(profiles, resolvedWater.waterType, region, climate);
  const kitTrees = keepsKitTrees(mode);
  const floorLength = curve.lengthMeters;
  const bankPlacements = (side: 'left' | 'right'): Placement[] =>
    seaSide === side
      ? []
      : computePlacements({
          curve,
          enrichment: layoutEnrichment,
          resolvedByProfile,
          budget,
          side,
          kitTrees,
          stationSpacingMetres: stationSpacingFor(mode),
          grassMargin: options.bankGrass === true,
          bankBerm: options.bankBerm === true,
          townFurniture: options.townFurniture === true,
          townscapeRing: options.townscapeRing === true,
          woodlandStands: options.woodlandStands === true,
          bankMix: options.bankMix === true,
          bankClusters: options.bankClusters === true,
        });
  const left = bankPlacements('left');
  const right = bankPlacements('right');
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
  const structures: Placement[] = landedSpans(
    computeStructurePlacements(curve, sidedRequests, terrain, layoutEnrichment).filter(
      (p) => p.footing === 'water' || onLandSide(p.progress, p.position[0], p.position[2]),
    ),
    curve,
    drawnWaterAt(sampledCentreline(curve), waterEdgesForProgress),
  );
  const grouped = new Map<SceneryModelId, SceneryInstance[]>();
  // #760 — a bank placement on one leg must not stand in another leg's lane.
  const invented = inventedPlacementIds(realTerrain, realBuilt, resolvedByProfile);
  const bank = onShore(
    [...clearOfEveryLeg(left, everyLeg), ...clearOfEveryLeg(right, everyLeg)].filter((p) => !invented.has(p.id)),
    (p) => [p.position[0], p.position[2]],
    (p) => footprintRadiusFor(p.id, BUILT_IN_FOOTPRINT_LOOKUP),
  );
  // #725 FR8 — hold each bank to the tier's density floor (`fillDensityFloorSide`).
  const floorFill: FloorFill = {
    routeId: route.id,
    curve,
    enrichment: layoutEnrichment,
    placing: { curve, enrichment: layoutEnrichment, resolvedByProfile, terrain },
    floor: DENSITY_FLOOR[mode],
    floorLength,
    groundProps,
    sidePlacements: { left, right },
    bank,
    drawnIds: new Set<string>([...bank, ...structures].map((p) => p.id)),
    shoreFillEdge: options.shoreFillEdge === true,
    keep: (p) =>
      clearOfEveryLeg([p], everyLeg).length === 1
      && onShore([p], (q) => [q.position[0], q.position[2]], (q) => footprintRadiusFor(q.id, BUILT_IN_FOOTPRINT_LOOKUP)).length === 1
      && onLandSide(p.progress, p.position[0], p.position[2]),
  };
  const floorReport: { left: FloorSide; right: FloorSide } = { left: { trees: [], bank: [], blocked: [] }, right: { trees: [], bank: [], blocked: [] } };
  for (const side of ['left', 'right'] as const) {
    if (seaSide === side) continue;
    floorReport[side] = fillDensityFloorSide(floorFill, side);
  }
  const pools = batchFoliagePools(spriteProps, speciesCount, routeLength, FOLIAGE_CHUNK_METRES);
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
    const id = variantModelId(p, options, routeClimate, streets);
    const list = grouped.get(id) ?? [];
    list.push({
      position: p.position,
      rotationY: p.rotationY,
      scale: p.scale,
      ...(p.leanRad ? { leanRad: p.leanRad } : {}),
    });
    grouped.set(id, list);
  }
  const sceneryGlbs: SceneryGlbGroup[] = [...grouped.entries()].map(([id, instances]) => ({ id, instances }));
  return { pools, buildings, enrichmentBuildingsFrom, sceneryGlbs, floorReport, sceneCurveMetres };
}

/** Adds instances to the kit group for `id`, opening the group if the route has none yet. */
function addKitInstances(groups: SceneryGlbGroup[], id: string, instances: readonly SceneryInstance[]): void {
  const existing = groups.find((g) => g.id === id);
  if (existing) existing.instances.push(...instances);
  else groups.push({ id: id as SceneryModelId, instances: [...instances] });
}

/** #885 FR6 — the layer budgets the plan used, so a browser spec holds each layer to the number rather than a copy of it. */
function layerBudgetsFor(tier: PerformanceMode, caps: ReturnType<typeof tierCapsFor>): NonNullable<EngineRoute['layerBudgets']> {
  return {
    treelines: TREELINE_BUDGET[tier],
    woodlandTrees: WOODLAND_TREE_BUDGET[tier],
    woodlandBlocks: WOODLAND_BLOCK_BUDGET[tier],
    reliefPer4Km: RELIEF_BUDGET[tier],
    skylines: caps.maxSkylineInstances,
    landmarks: caps.maxLandmarks,
    buildingsPerKm: caps.maxBuildingsPerKm,
    maskBytes: LAND_COVER_MAX_TEXELS * LAND_COVER_MAX_TEXELS,
  };
}

/** A rownative course's id and origin, for the tier-r registry (#449 AC9); nothing for any other route. */
function rownativeCourseOf(route: WaterRoute): Pick<EngineRoute, 'courseId' | 'courseOrigin'> {
  if (route.source !== 'rownative' || !route.externalId) return {};
  const first = route.coordinates?.[0];
  return { courseId: route.externalId, ...(first ? { courseOrigin: { lat: first.lat, lng: first.lng } } : {}) };
}

/** The per-progress readings the bank pass asks of the route: biome profile, shore, clubs, towpath and relief. */
function bankSamplers(
  layoutEnrichment: RouteEnrichmentData | null,
  reliefForProgress: ((progress: number) => number) | undefined,
): Pick<EngineRoute, 'profileForProgress' | 'shoreForProgress' | 'rowingClubs' | 'towpathForProgress' | 'reliefForProgress'> {
  const shore = layoutEnrichment?.shoreBiomes;
  const towpaths = layoutEnrichment?.towpaths;
  return {
    profileForProgress: (progress: number, side: 'left' | 'right'): SceneryProfile =>
      getSegmentSceneryProfile(layoutEnrichment, progress, side),
    // #725 FR10 — the measured shoreline biomes, over the strip's own length.
    ...(shore && shore.left.length > 0
      ? {
          shoreForProgress: (progress: number, side: 'left' | 'right'): ShoreBiome =>
            shoreBiomeAt(shore, side, Math.max(0, Math.min(1, progress)) * shore.left.length * shore.stepMeters),
        }
      : {}),
    ...(layoutEnrichment?.rowingClubs?.length ? { rowingClubs: layoutEnrichment.rowingClubs } : {}),
    // #1146 FR3 — the towpath on each bank, over the strip's own length.
    ...(towpaths && towpaths.left.length > 0
      ? {
          towpathForProgress: (progress: number, side: 'left' | 'right'): TowpathSample | null =>
            towpathAt(towpaths, side, Math.max(0, Math.min(0.9999, progress)) * towpaths.left.length * towpaths.stepMeters),
        }
      : {}),
    ...(reliefForProgress ? { reliefForProgress } : {}),
  };
}

/** #764 — the map's treelines as kit strips by model; `treeline-variants` picks one of three by where each stands. */
function treelineStrips(
  fromLandscape: NonNullable<ReturnType<typeof landscapeScenery>>,
  variants: boolean,
): Map<string, SceneryInstance[]> {
  const byId = new Map<string, SceneryInstance[]>();
  for (const t of fromLandscape.treelines) {
    const id = variants ? treelineVariantAt(t.x, t.z) : fromLandscape.treelineModelId;
    byId.set(id, [...(byId.get(id) ?? []), { position: [t.x, 0, t.z], rotationY: t.yaw, scale: ASSET_SCALE }]);
  }
  return byId;
}

/**
 * `relief-clears-buildings` — what is built near the course: the layout's
 * buildings so far and the bundle's footprints, which the near band draws. Pure.
 */
export const reliefBuildingPoints = (buildings: readonly BuildingSpec[], landscape: Landscape | null | undefined): ScenePoint[] => {
  const points: ScenePoint[] = buildings.map((b): ScenePoint => [b.x, b.z]);
  for (const fp of landscape?.built.source !== 'unavailable' ? (landscape?.built.data?.footprints ?? []) : []) {
    const made = footprintToSpec(fp);
    if (made) points.push([made.spec.x, made.spec.z]);
  }
  return points;
};

/**
 * A laid ground prop as a kit instance in metres: on the bank's footing plus
 * its lift, at its size under its stretch, and standing on its house's
 * terrace where it has one. Pure.
 */
export const groundPropInstance = (prop: GroundProp, footing: (x: number, z: number) => number): SceneryInstance => ({
  position: [prop.x, footing(prop.x, prop.z) + (prop.lift ?? 0), prop.z],
  rotationY: prop.yaw,
  scale: prop.size ?? 1,
  ...(prop.stretch ? { scaleXZ: [prop.stretch[0] * (prop.size ?? 1), prop.stretch[1] * (prop.size ?? 1)] } : {}),
  ...(prop.house ? { standsOn: { x: prop.house[0], z: prop.house[1], radius: prop.house[2], overM: prop.lift ?? 0 } } : {}),
});

/**
 * #765 — the map's buildings by distance band, town skylines and landmarks;
 * null without built-form data (FR9).
 */
const planRouteBuiltForm = (
  landscape: Landscape | null | undefined,
  at: Required<Pick<BuiltFormInput, 'course' | 'mask' | 'water' | 'grid' | 'relief'>> & { caps: ReturnType<typeof tierCapsFor>; options: EngineRouteOptions },
): BuiltFormPlan | null =>
  landscape?.built.source !== 'unavailable' && landscape?.built.data
    ? planBuiltForm({
        built: landscape.built.data,
        course: at.course,
        landCover: landscape.landCover.source !== 'unavailable' ? landscape.landCover.data : null,
        mask: at.mask,
        water: at.water,
        grid: at.grid,
        relief: at.relief,
        maxSkylines: at.caps.maxSkylineInstances,
        maxLandmarks: at.caps.maxLandmarks,
        landmarkKit: at.options.landmarkKit === true,
        footprintFit: at.options.footprintFit === true,
        tagKinds: at.options.bundleTagKinds === true,
      })
    : null;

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
): Steps<EngineRoute | null> {
  if (!route) return null;

  const curvePoints = routeCurvePoints(route.coordinates ?? []);
  // `regional-trees` — the climate whose trees the kit plants; none without the flag.
  // The lab's GFX_CLIMATE overrides the map (a test seam, `climateOverride`).
  const routeClimate = climateOverride() ?? treeClimateFor(route.coordinates ?? null);
  const climate = options.regionalTrees === true ? routeClimate : undefined;
  const groundDryness = groundDrynessFor(routeClimate);
  const sceneryRegion = resolveRegion(route.coordinates ?? null);
  const streetRegion = streetRegionFor(routeClimate, sceneryRegion);
  const streets = STREET_STYLES[streetRegion];
  const totalDistanceMeters = route.distance > 0 ? route.distance * 1000 : undefined;
  const isClosedLoop = detectClosedLoop(route);

  const water = resolveLayoutWater(route, enrichment, landscape, curvePoints);
  const { resolvedWater, layoutEnrichment, landSide, waterEdgesForProgress } = water;

  // Real terrain and built form stand in for the invented ones (`inventedPlacementIds`).
  const elevationGrid = (options.terrainHeightmap === true ? landscape?.terrain : undefined) ??
    (landscape && landscape.elevation.source !== 'unavailable' ? landscape.elevation.data : null);
  const realTerrain = !!elevationGrid;
  const realBuilt = landscape?.built.source !== 'unavailable' && !!landscape?.built.data;
  const reliefMeters = horizonReliefMeters(enrichment, elevationGrid);
  const alongCurve =
    curvePoints.length >= 2
      ? layoutAlongCurve({ route, curvePoints, isClosedLoop, tier, options, water, totalDistanceMeters, climate, routeClimate, streets, realTerrain, realBuilt, reliefMeters })
      : null;
  const pools: PoolInput[] = alongCurve?.pools ?? [];
  let buildings: BuildingSpec[] = alongCurve?.buildings ?? [];
  const enrichmentBuildingsFrom = alongCurve?.enrichmentBuildingsFrom ?? 0;
  let sceneryGlbsResult: SceneryGlbGroup[] = alongCurve?.sceneryGlbs ?? [];
  const floorReport = alongCurve?.floorReport ?? { left: { trees: [], bank: [], blocked: [] }, right: { trees: [], bank: [], blocked: [] } };
  const sceneCurveMetres = alongCurve?.sceneCurveMetres;

  // Pick the dominant biome profile the bank pass's grass-density chunk
  // (#496) will key its density tile off. A route may cover several profiles;
  // one tile per route is good enough for the current single-mesh bank, and
  // matches the single `fallback` the pass used before this change.
  yield;
  const routeProfiles = distinctProfiles(enrichment ?? null);
  const dominantProfile: SceneryProfile = routeProfiles[0] ?? 'fallback';

  const originCoord = route.coordinates && route.coordinates.length > 0 ? route.coordinates[0] : null;
  const lakePolygons = lakePolygonsInScene(enrichment, originCoord);
  const lakeOutlines = lakePolygons.map((lake) => lake.outer.map(({ x, z }) => [x, z] as [number, number]));
  const courseXZ = curvePoints.map(([x, , z]) => [x, z] as [number, number]);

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
    lakeOutlines,
    options.shoreTreeline === true,
  );
  if (fromLandscape) {
    for (const [id, strips] of treelineStrips(fromLandscape, options.treelineVariants === true)) addKitInstances(sceneryGlbsResult, id, strips);
  }
  // #763 — hills on the horizon where the real terrain has them (none without
  // elevation data, FR8).
  const courseLengthM = courseLengthMetres(curvePoints);
  // #886 FR1, FR2 — hills only on a one-sided course's land, and back from
  // the water by its own half-width on that bank.
  const waterHalfWidthAt = (along: number, side: 'left' | 'right'): number =>
    waterEdgesForProgress(courseLengthM > 0 ? Math.min(1, along / courseLengthM) : 0)[side] / SCENE_SCALE;
  const reliefClearance: Pick<HorizonReliefInput, 'course' | 'landSide' | 'halfWidthAt'> = {
    course: courseXZ,
    ...(landSide ? { landSide } : {}),
    halfWidthAt: waterHalfWidthAt,
  };
  yield;
  const reliefForProgress = routeTerrain.relief.length > 0
    ? (progress: number): number => getTerrainReliefForProgress(routeTerrain, progress)
    : undefined;
  const land = options.terrainHeightmap === true && curvePoints.length >= 2
    ? yield* courseTerrainSteps({
        grid: elevationGrid,
        curve: new RouteCurve(curvePoints.map(([x, y, z]) => vec3(x, y, z)), isClosedLoop),
        edgesForProgress: waterEdgesForProgress,
        reliefForProgress,
        landSide,
        lakes: lakePolygons,
        mask: fromLandscape?.landCover,
        latitude: originCoord?.lat,
        elevations: layoutEnrichment?.elevations,
        cliffs: options.terrainCliffs === true ? cliffLines(landscape?.cliffs ?? landscape?.landCover.data) : undefined,
        tier,
      })
    : null;
  // With the land itself drawn, no kit hill stands in for it.
  const relief =
    !land && elevationGrid
      ? planHorizonRelief({
          grid: elevationGrid,
          tier,
          landCover: fromLandscape?.landCover ?? null,
          water: lakeOutlines,
          ...reliefClearance,
          woodedWhereUnmapped: options.reliefWooded === true,
          ...(options.reliefClearsBuildings === true ? { buildings: reliefBuildingPoints(buildings, landscape) } : {}),
        })
      : null;
  // The real-map plans (treelines, woods, landforms, skylines, landmarks,
  // kit buildings) size their instances in metres against a model in metres.
  // The kit GLBs are in millimetres and the engine multiplies an instance's
  // scale straight into its matrix, so each of them is handed over times
  // `ASSET_SCALE`, as the bank-strip placements already are. Without it a
  // woodland oak stands 18 km tall and the camera is inside its trunk.
  const addKit = (id: string, instance: SceneryInstance) => addKitInstances(sceneryGlbsResult, id, [instance]);
  for (const p of relief?.placements ?? []) addKit(p.id, { position: [p.x, 0, p.z], rotationY: p.yaw, scale: p.scale * ASSET_SCALE });
  // #764 FR5 — kit trees inside the real woods near the course, at the
  // route profile's density, in the wood's leaf type or the route's species.
  yield;
  let woodlandTrees = 0;
  let woodlandBlocks = 0;
  if (fromLandscape && landscape?.landCover.data) {
    const profileTrees = SCENERY_PROFILES[dominantProfile]?.trees;
    const planted = plantWoodland({
      features: landscape.landCover.data,
      course: courseXZ,
      density: profileTrees?.density ?? 0,
      regionTrees: (profileTrees?.species ?? []).flatMap((sp) => TREE_SPECIES_MODELS[sp] ?? []),
      tier,
      routeId: route.id,
      climate,
      woodlandStands: options.woodlandStands === true,
      grid: elevationGrid,
      reliefPlacements: relief?.placements ?? [],
      // wood-drawn-ground — the bank's relief, the ground the scene draws where no landform stands.
      groundHeightAt: land?.groundHeightAt,
      drawnTerrain: options.woodDrawnGround === true ? buildTerrainProfile(layoutEnrichment?.elevations, sceneCurveMetres) : null,
    });
    for (const p of planted.placements) addKit(p.id, { position: [p.x, p.y, p.z], rotationY: p.yaw, scale: p.scale * ASSET_SCALE });
    woodlandTrees = planted.trees;
    woodlandBlocks = planted.blocks;
  }
  // #765 — the map's buildings by distance band, town skylines and landmarks
  // (none of it without built-form data, FR9).
  yield;
  const caps = tierCapsFor(tier);
  const built = curvePoints.length >= 2
    ? planRouteBuiltForm(landscape, { course: courseXZ, mask: fromLandscape?.landCover ?? null, water: lakeOutlines, grid: elevationGrid, relief: relief?.placements ?? [], caps, options })
    : null;
  if (built) {
    // `mapped-houses` — the layout's invented facades stand in for a map without
    // buildings; beside the real ones they put a house at the water's edge.
    buildings = [...(options.mappedHouses === true ? [] : buildings.slice(0, enrichmentBuildingsFrom)), ...built.buildings];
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
  let drawnBuildings: readonly BuildingSpec[] = [];
  if (caps.drawBuildings && buildings.length > 0) {
    const course = curvePoints.length >= 2
      ? courseXZ
      : null;
    const placed = placeOsmBuildings({
      buildings,
      course,
      caps,
      climate: routeClimate,
      northGermanPlain: isNorthGermanPlain(route.coordinates ?? null),
      buildingRegion: resolveBuildingRegion(route.coordinates ?? null, routeClimate),
      options,
      footing: course
        ? bankFootingAt({ course, lengthM: courseLengthM, halfWidthAt: waterHalfWidthAt, reliefAt: (p) => getTerrainReliefForProgress(routeTerrain, p) })
        : null,
      halfWidthAt: waterHalfWidthAt,
    });
    drawnBuildings = placed.kept;
    for (const group of placed.groups) addKitInstances(sceneryGlbsResult, group.id, group.instances.map(kitInstanceInModelUnits));
    for (const b of placed.gardens) {
      addKit(b.id, kitInstanceInModelUnits({ position: [b.x, b.y, b.z], rotationY: b.yaw, scale: 1, scaleXZ: [b.scaleX, 1] }));
    }
    // `trees-clear-buildings` — no tree growing through a roof.
    if (options.treesClearBuildings === true) sceneryGlbsResult = clearTreesFromBuildings(sceneryGlbsResult, buildings).groups;
  }
  // #886 FR4 — any kit tree placed (bank-strip or woodland) that falls over
  // the dome of a planned kit landform stands on it, so bank-edge trees
  // under a hill don't poke through its mesh. Woodland trees already pick
  // this up at their own step above; this covers the procedural bank-strip
  // path through `computePlacements`.
  if (relief?.placements.length) {
    sceneryGlbsResult = liftTreesOverLandforms(sceneryGlbsResult, relief.placements, KIT_TREE_IDS);
  }
  // `house-grounds`, `mapped-ways`, `field-trails` — what is laid and worn on the ground.
  yield;
  const reachOf = (id: string, i: SceneryInstance): number => ((BUILT_IN_FOOTPRINT_LOOKUP(id)?.radius ?? 1) * Math.max(...(i.scaleXZ ?? [i.scale]))) / ASSET_SCALE;
  const ground = yield* routeGroundSteps({
    options,
    course: courseXZ,
    lengthM: courseLengthM,
    halfWidthAt: waterHalfWidthAt,
    landSide,
    buildings: drawnBuildings,
    ways: layoutEnrichment?.groundWays ?? [],
    waterfronts: layoutEnrichment?.waterfronts,
    streets,
    footingRegion: footingRegionFor(streetRegion, sceneryRegion),
    crossingsM: (crossings ?? []).map((c) => c.progress * courseLengthM),
    groups: sceneryGlbsResult,
    assetScale: ASSET_SCALE,
    land: land ? { terrain: land, level: options.terrainWays === true ? tier : undefined, reachOf } : null,
  });
  const terrain = ground?.terrain ?? land;
  if (ground) {
    sceneryGlbsResult = ground.groups;
    const footing = bankFootingAt({ course: courseXZ, lengthM: courseLengthM, halfWidthAt: waterHalfWidthAt, reliefAt: (p) => getTerrainReliefForProgress(routeTerrain, p) });
    for (const { id, prop } of ground.props) addKit(id, kitInstanceInModelUnits(groundPropInstance(prop, footing)));
  }
  // Last, so roads' furniture, terraces and roofs come onto the land with the rest.
  if (terrain) {
    yield;
    const kept = keptClear(ground?.patches ?? []);
    sceneryGlbsResult = apronsLyingLevel(offCliffs(standOnTerrain(offShownHills(sceneryGlbsResult, terrain), terrain, ASSET_SCALE), terrain.cliffs, reachOf), terrain, ASSET_SCALE);
    yield;
    for (const f of foundationsOn(sceneryGlbsResult, terrain, ASSET_SCALE)) addKit(FOUNDATION_MODEL, kitInstanceInModelUnits(f));
    yield;
    const built = sceneryGlbsResult.flatMap(({ id, instances }) => (/^[ds]/.test(id) ? instances.map((i) => ({ at: i.position, reach: reachOf(id, i) })) : []));
    for (const { model, ...bush } of cliffScrub(terrain.cliffs, terrain.groundHeightAt, (x, z, radius) =>
      terrain.shoreAt(x, z).shoreM > radius + 2 && !kept(x, z, radius) && !built.some(({ at, reach }) => Math.hypot(at[0] - x, at[2] - z) < reach + radius))) addKit(model, kitInstanceInModelUnits(bush));
    yield;
    for (const { model, ...face } of cliffFaceInstances(terrain.cliffs)) addKit(model, kitInstanceInModelUnits(face));
    for (const rock of brokenRockInstances(terrain.cliffs, terrain.groundHeightAt)) addKit(BROKEN_ROCK_MODEL, kitInstanceInModelUnits(rock));
  }
  // #886 FR5, FR6 — what a browser spec checks the scene against.
  const groundingSummary = relief ? groundingSummaryOf(sceneryGlbsResult, relief, reliefClearance) : null;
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
    layerBudgets: layerBudgetsFor(tier, caps),
    ...rownativeCourseOf(route),
    ...(groundingSummary ? { groundingSummary } : {}),
    ...(built && landscape ? { builtSummary: { ...built.summary, source: landscape.built.source } } : {}),
    pools: terrain ? poolsOnTerrain(pools, terrain) : pools,
    ...(terrain ? { terrain } : {}),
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
    ...bankSamplers(layoutEnrichment, reliefForProgress),
    ...(ground && ground.patches.length > 0
      ? { groundPatches: ground.patches, ...(options.regionalStreets === true ? { streetStyle: streets } : {}) }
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
  return runSteps(engineRouteSteps(route, enrichment, tier, landscape, options));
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
interface EngineRouteKey {
  routeId: string;
  distance: number;
  coordinates: WaterRoute['coordinates'];
  enrichment: RouteEnrichmentData | null;
  tier: PerformanceMode;
  landscape: Landscape | null;
  /** The options that are on, sorted: every option is a switch, off when absent. */
  optionsOn: string;
  options: EngineRouteOptions;
}
interface EngineRouteCacheEntry extends EngineRouteKey {
  result: EngineRoute | null;
}
const engineRouteCache: EngineRouteCacheEntry[] = [];

/** The options that are on, as a stable signature: `{ b: true, a: true, c: false }` is `a,b`. */
export const engineRouteOptionsOn = (options: EngineRouteOptions): string =>
  Object.entries(options)
    .filter(([, on]) => on === true)
    .map(([name]) => name)
    .sort()
    .join(',');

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
  optionsOn: engineRouteOptionsOn(options),
  options: { ...options },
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
      e.optionsOn === key.optionsOn,
  );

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
  const result = toEngineRoute(route, key.enrichment, tier, key.landscape, key.options);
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
  const steps = engineRouteSteps(route, key.enrichment, tier, key.landscape, key.options);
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
