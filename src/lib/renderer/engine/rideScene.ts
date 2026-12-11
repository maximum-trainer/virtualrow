/**
 * Per-device scene state for the WebGPU engine. Extracted from `attach.ts`
 * so #584 FR1's device-lost reattach loop can rebuild it on a fresh device
 * without rewriting `attach`'s orchestration.
 *
 * The split: `attach` owns the canvas, telemetry, outer render loop, and
 * device session lifecycle; `createRideScene` owns everything that lives
 * on a given `GPUDevice` — textures, buffers, pipelines, pools, passes,
 * the frame graph, and the per-frame encoder. On a loss, `attach` disposes
 * the current scene and calls `createRideScene` again with the new device
 * (D1-a of #584).
 *
 * The return value is intentionally small — a `frameOnce` the outer loop
 * calls, a `dispose` that releases every GPU resource the scene owns, and
 * a few shim refs the test harness reads.
 */

/// <reference types="@webgpu/types" />

import { WAKE_TRAIL_SPACING_M, createWakeTrail, pushWakeSample, resetWakeTrail } from '../plan/waterEffects';
import { skyModelStateFor } from '../plan/skyModel';
import { atmosphereLighting, skyModelExposure } from '../plan/atmosphere';
import { sceneryFolderFor } from './sceneryFolder';
import type { SceneryLook } from '../../scenery/glbDecodeWorker';
import { frozenClock, frozenProgress, frozenStrokeCycle, frozenVelocity, readSceneFreeze } from './sceneFreeze';
import { CAMERA_FAR_M, CAMERA_NEAR_M } from './cameraRange';
import { pickRemoteRowersSource } from './pickRemoteRowersSource';
import {
  mat4,
  mat4Identity,
  mat4LookAt,
  mat4Multiply,
  mat4FromRotationY,
  type Mat4,
} from '../math/mat4';
import { vec3 } from '../math/vec3';
import { bendSignFromTangents, cameraTarget, createCameraRig, createRigTarget, hiddenInCockpit, portraitFov, stepCameraRig } from './camera';
import { sceneryVisibleFromPose, type StartPose } from './startVisibility';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../../scenery/sceneryFootprints';
import {
  NO_INSETS,
  clearRect,
  effectiveFovY,
  projectedBounds,
  projectionWithInsets,
  type ViewportInsets,
} from '../math/projectionWithInsets';
import { createBankPass } from '../passes/bank';
import { createBoatPass } from '../passes/boat';
import type { RemoteRower } from '../../adapters/presenceService';
import { REMOTE_FLEET_CAPACITY, planRemoteBoatFleet, strokePhaseAt } from '../plan/remoteBoatFleet';
import {
  makeRemoteFleetBones,
  makeRemoteFleetPlacements,
  writeRemoteFleet,
} from './remoteFleetWriter';
// #890 FR3 — buildings pass retired: the kit-mesh pass draws every building.
import { CONDITIONS_HOUR, windowGlowForHour } from '../../scenery/buildingSurface';
import { loadKitAlbedo } from './kitTextureLoader';
import { SILHOUETTE_STRENGTH, silhouetteBaseId, silhouetteRowOf } from '../../scenery/distantSilhouettes';
import { buildingIdFor, osmBuildingTintFor } from '../../scenery/buildingPalette';
import { START_FETCH_CONCURRENCY, mapWithLimit } from './mapWithLimit';
import { seasonIndex, type Season } from '../../scenery/vegetationPalette';
import {
  DEFAULT_WATER_STATE,
  isWaterState,
  waterStateParams,
  type WaterState,
} from '../../domain/waterState';
import type { ShoreBiome } from '../../scenery/biomeMap';
import { createCloudsPass } from '../passes/clouds';
import { boatTintFromAthlete } from './boatPaint';
import { createRainOverlayPass } from '../passes/rainOverlay';
import { createWakeParticlesPass } from '../passes/wakeParticles';
import { WAKE_MAX_INTERPOLATION_METRES, createWakeState, updateWake } from './wakeParticles';
import { createOarSplashPass } from '../passes/oarSplashParticles';
import { createOarSplashState, updateOarDrips, updateOarSplash } from './oarSplashParticles';
import { createPuddleDecalsPass } from '../passes/puddleDecals';
import { createPuddleDecalState, updatePuddleDecals } from './puddleDecals';
import { WATER_FX_FLOATS, createWaterFxBuffer, createWaterPass, finishLineFor, packWaterFx, type WaterPass, type WaterTypeFx } from '../passes/water';
import { waterTypeLook } from '../plan/waterTypeTint';
import { createWaterSsrCapturePass } from '../passes/waterSsrCapture';
import { SKY_UNIFORM_FLOATS, createSkyPass, createSkyUniformBuffer, packSkyUniform } from '../passes/sky';
import { createWaterPolygonPass } from '../passes/waterPolygon';
import { simplifyPolygons } from '../plan/polygonSimplify';
import { bridgeParallelLegs, islandLand } from '../plan/parallelLegs';
import { buildRiverGuides } from '../plan/waterDebugLines';
import { createWaterDebugPass } from '../passes/waterDebug';
import { isPolygonWaterEnabled } from './polygonWater';
import {
  clearPolygonWaterTelemetry,
  publishPolygonWaterTelemetry,
  summarisePolygonWater,
} from './polygonWaterTelemetry';
import {
  isWaterDebugEnabled,
  publishWaterDetectionSummary,
  EMPTY_WATER_DETECTION_SUMMARY,
  type WaterDetectionSummary,
} from './waterDetectionSummary';
import { createSceneryMeshPass } from '../passes/sceneryMesh';
import { revealAlpha, computeRevealVisibility } from '../passes/sceneryReveal';
import { sceneryCastsShadowFor, sceneryDrawDistanceFor, sceneryShadowDistanceFor } from '../plan/sceneryDrawDistance';
import {
  placeFurniture,
  routeExtras,
  type Furniture,
  type FurniturePlacement,
  type SceneryModelId,
} from '../../scenery/courseFurniture';
import {
  composePlacementsForRoute,
  fetchRoutePlacementsRegistry,
} from '../../scenery/placementsForRoute';
import { synthesisePlacementsForRoute } from '../../scenery/syntheticPlacements';
import type { BridgeKind } from '../../utils/bridgeCrossings';
import type { RoutePlacementsRegistry } from '../../scenery/routePlacements';
import { createInstancePool, type InstancePool, type PoolInput } from '../plan/instancePools';
// #890 FR3 — the buildings pool/pass has been retired; the kit-mesh pass
// draws every building. The segment cap and visibility rank run in
// `sceneryRoute.ts` and the resolved kit entries arrive on the engine
// route's `sceneryGlbs`.
import {
  BOAT_BONE_COUNT,
  BOAT_BONE_ARMS,
  BOAT_BONE_HEAD,
  BOAT_BONE_HULL,
  BOAT_BONE_TORSO,
} from '../plan/boatMesh';
import { loadBoatMesh } from '../plan/boatMeshLoader';
import { crewStrokePose, oarSweep } from '../plan/crewStroke';
import {
  DriveFractionAccumulator,
  DriveFractionSmoother,
  driveFractionFromRate,
  driveFractionFromTimings,
  warpPhase,
} from '../plan/driveFraction';
import { bladeHeightAngleRad, featherAngleRad } from '../plan/oarBlade';
import { isFleetTintable, scullBoatTrs, scullPrimitiveTransform } from '../plan/scullInstances';
import { fleetKitFor, fleetStrokeOffsetFor } from '../plan/fleetKit';
import {
  classifyPaintSlot,
  paintFor,
  DEFAULT_CREW_PALETTE,
  crewPaletteFromPresence,
  flatPrimitiveColors,
  tintPrimitiveColors,
  isCrewNodeVisible,
  type CrewPalette,
  type PaintSlot,
} from '../plan/crewPalette';
import { dominantGrassProfile } from '../plan/grassDensityPlan';
import { publishBoatSource, publishFallback } from './health';
import {
  cascadeDue,
  computeCascades,
  createComputedCascades,
  createStaticCascadeCache,
  refitStaticCascadeCache,
  staticCacheHolds,
} from './cascadedShadows';
import {
  createPlacement,
  placeBoat,
  placeGhost,
  strokeAmplitude,
  type BoatMotion,
} from './characterPlacement';
import { routeCurvatureAt } from './boatRoll';
import {
  boatBalanceRollRadians,
  boatPitchRadians,
  boatTrimRadians,
  boatYawRadians,
  surgePositionOffset,
} from '../plan/boatMotion';
import { createStrokeClock, resetStrokeClock, stepStrokeClock } from './strokeClock';
import { createDistanceSmoother } from './distanceSmoother';
import { SIM_DT_CLAMP_MS, createFramePacing, recordFrameDt, summariseFramePacing } from './framePacing';
import type { RideFrame } from './rideFrame';
import { RouteCurve } from '../math/curve';
import {
  GHOST_LANE_OFFSET_M,
  gapMeters,
  ghostStroke,
  isGhostFinished,
  type GhostSource,
} from '../../../components/rower3d/ghost';
import { GHOST_SCULL_STYLE, ghostLabel, ghostMarker, type GhostLabel, type GhostMarker } from '../plan/ghostStyle';
import { ghostLabelColorForSlot, ghostStyleForSlot } from '../plan/ghostStylePerSlot';
import { ghostLaneLayout, type GhostLaneLayout } from '../plan/ghostLanes';
import {
  CAMERA_NEAR_CONE_HALF_ANGLE_RAD,
  CAMERA_NEAR_CONE_METERS,
  CAMERA_NEAR_FADE_ALPHA,
} from '../plan/cameraNearFade';
import type { SceneryInstance } from '../passes/sceneryMesh';
import {
  advanceFleetInPlace,
  createFleet,
  mutableFleet,
  type MutableFleetState,
  fleetFadeFor,
  fleetHullTintFor,
  fleetMemberOnCourse,
  fleetPaletteIndexForColor,
  fleetWaterHalfWidth,
} from './fleet';
import { DEFAULT_WATER_HALF_WIDTH_M, buildWaterStrip } from '../plan/waterStrip';
import { GLB_WATER_MARGIN_METRES, lakeWater, poolsOffWater, routeWaterFootprint, surfaceAt, withBasins, withLakes } from '../plan/waterFootprint';
import { basinBuoyPosition, basinTurnFor, basinsForCurve } from '../plan/basinFootprint';
import { FLEET_INSTANCE_CAPACITY } from '../passes/boat';
import { assetUrl } from '../../utils/assetUrl';
import { loadSceneryManifest } from '../../utils/sceneryManifest';
import { createSceneryPass } from './sceneryPass';
import { recordClearance } from './clearance';
import { createPixelProbe } from './pixelProbe';
import { assembleRenderStats, emptyPanelStats, writePanelStats } from './frameRenderStats';
import { clearRenderStats, recordRenderStats } from '../renderStats';
import { noteRowGovernorStep, noteRowTierDropDue, readRowGeneration, recordRowFrame, setRowRenderScale } from '../rowPerformance';
import { createDisplayInterval, createGpuGovernor, type GovernorAction, type ProbeResult } from '../plan/gpuGovernor';
import { mergeNodeGeometry } from '../plan/scullNodeMerge';
import { bladeUvs, carbonUvs, screenUvs } from '../plan/scullSurfaceUvs';
import {
  createStrokeMonitor,
  MONITOR_HEIGHT,
  MONITOR_WIDTH,
  rasterStrokeMonitor,
  STROKE_MONITOR_NODE,
  strokeMonitorReadout,
} from '../plan/strokeMonitor';

/** #737 FR3 — passes whose draws `renderStats.groups` already counts one by one. */
const GROUPED_PASSES = new Set(['scenery', 'sceneryMesh', 'buildings']);
import {
  createGlbDecoderPool,
  type GlbDecoderPool,
  type GlbDecoderPoolOptions,
} from '../../scenery/glbDecoderPool';
import GlbDecodeWorker from '../../scenery/glbDecodeWorker?worker';

/**
 * Build the default scenery decoder options: a Worker factory in the browser,
 * none in SSR / jsdom tests (the pool falls back to the inline decoder).
 */
const defaultSceneryDecoderOptions = (): GlbDecoderPoolOptions => {
  if (typeof Worker === 'undefined') return {};
  return {
    workerFactory: () => new GlbDecodeWorker({ name: 'scenery-decode' }),
  };
};
import {
  createRegistrationQueue,
  FIRST_FRAME_LOOKAHEAD_METERS,
  planSceneryStream,
  sceneryModelsToLoad,
  sceneryModelsToUnload,
  SCENERY_REGISTER_BUDGET_MS,
  streamLookaheadMeters,
  streamNeedsRecheck,
  type SceneryStreamEntry,
  type StreamLook,
  type CurveDistanceSample,
} from './sceneryStreamPlan';
import { INSTANCE_CELL_METRES } from '../plan/instanceCells';
import { FOLIAGE_SHAPES, FOLIAGE_VARIANT_COUNT } from '../../scenery/foliageTexture';
import { createFoliageAtlasPainter } from '../../scenery/foliageAtlasPaint';
import FoliageAtlasWorker from '../../scenery/foliageAtlasWorker?worker';
import { uploadFoliageAtlas } from './foliageAtlasUpload';
import { mergeSceneryInstances } from '../../scenery/mergeSceneryInstances';
import { spanCeilingAt, type SpanCeilingSource } from '../../scenery/bridgeSpan';
import { BRIDGE_SPANS } from '../../scenery/bridgeSpans.generated';
import { emptySceneryClearance, measureSceneryClearance } from './sceneryClearance';
import { backingSizeFor, backingSizeForObserved, observeCanvasSize, withDprCap, type ObservedCanvasSize } from './surface';
import { loadFloraAtlas } from './textureLoader';
import { lateMipPipelineCompiles, mipLevelCountFor, textureBytes, warmMipPipelines } from './textures';
import { createFrameGraph, type FrameGraph, type FrameUniforms, type Pass } from './frameGraph';
import { createGpuFrameTimer } from './gpuFrameTimer';
import { createShadowAtlas } from './shadowAtlas';
import { shadowConfigFor } from './shadowConfig';
import { shaderGrassStrengthFor } from './shaderGrass';
import type { PerformanceMode } from '../../scenery/sceneryPlacement';
import type { SceneryProfile } from '../../adapters/routeEnrichmentService';
import { createShadowStage, type ShadowTelemetry } from './shadowStage';
import { createMsaaResolvePass, postFxaaFor, sceneSampleCountFor, setSceneSampleCount } from './msaa';
import { measureAttachAsync } from './attachMeasure';
import { chromaticAberrationEnabled, hasLowerTier, resolvedTier, tierCapsFor } from './tierCaps';
import { speciesDrawnOf } from './foliageSummary';
import { publishSpeedMps, type Rower3DBuildings, type Rower3DScenery, type Rower3DSceneryReveal, type TelemetryHandles } from './telemetry';
import type { LandCoverMask } from '../../scenery/landCoverMask';
import { createPostFx, type PostFxCaps } from './postFx';
import {
  conditionsToFrameLighting,
  withRealSun,
  isLightingConditions,
  type FrameLighting,
  type LightingConditions,
} from '../plan/conditionsLighting';
import {
  createFrameUniformBuffer,
  createShadowUniformBuffer,
  createSproutUniformBuffer,
  fogDistanceScaleFor,
  FRAME_UNIFORMS_FLOATS,
  packFrameUniforms,
  createLightingUniformBuffer,
  packFrameLighting,
  packShadowUniforms,
  packSproutUniforms,
  sproutWindowFor,
  type ShadowUniformsCpu,
} from './uniforms';
import { DEBUG_TOOLS, testSeamsEnabled } from '../../deployEnv';


/**
 * A scenery route shape the engine understands: the UI-side `route` is
 * `unknown` at the seam (per the agreement with the UI thread). When a route
 * is a `SceneryRoute`, the engine builds pools from `pools`; anything else
 * mounts an empty scenery pass.
 */
export interface SceneryRoute {
  pools: PoolInput[];
  /** #764 FR1 — the map's land-cover class mask; the ground samples it. Absent → biome bands only (FR9). */
  landCover?: LandCoverMask;
  /** #764 FR10 — what the land cover put in the scene, for `__ROWER3D_SCENERY.landCover`. */
  landCoverSummary?: Rower3DScenery['landCover'];
  /** #763 FR9 — what the terrain put on the horizon, for `__ROWER3D_SCENERY.relief`. */
  reliefSummary?: Rower3DScenery['relief'];
  /** #765 FR10 — what the map's built form put in the scene, for `__ROWER3D_BUILDINGS`. */
  builtSummary?: Pick<Rower3DBuildings, 'near' | 'mid' | 'skylineInstances' | 'landmarks' | 'source'>;
  /** #885 FR6 — the tier budget each real-map layer was planned to, for `__ROWER3D_SCENERY.layerBudgets`. */
  layerBudgets?: Rower3DScenery['layerBudgets'];
  /** #449 AC9 — the rownative course id the tier-r placement registry is keyed by. */
  courseId?: string;
  /** The route's first coordinate, the origin of `curvePoints`; venue anchors resolve against it. */
  courseOrigin?: { lat: number; lng: number };
  /** #886 FR5, FR6 — how the landforms and kit trees sit against the hills, for `__ROWER3D_SCENERY.grounding`. */
  groundingSummary?: Rower3DScenery['grounding'];
  /**
   * #890 FR3 — reserved: buildings no longer flow through a dedicated pool.
   * Every building ships as a `d-osm-*` kit entry in `sceneryGlbs`; the
   * legacy field here is kept as `never` so a caller setting it fails at
   * type-check rather than silently.
   */
  buildings?: never;
  /**
   * #1134 FR3, FR4 — the kind of water the course runs on, if known. Drives
   * the per-type body tint and the still-water flag that suppresses the
   * shore foam (lake / reservoir / open water). `undefined` draws today's
   * river defaults.
   */
  waterType?: import('../../adapters/routeEnrichmentService').WaterBodyType;
  /**
   * Points of the route curve in world space (#570 D6). Absent on the
   * smoke pages — the engine falls back to a short straight-line curve so
   * the boat still has a route to run on.
   */
  curvePoints?: readonly [number, number, number][];
  /** Metres represented by the full curve (defaults to the chord length). */
  totalDistanceMeters?: number;
  /**
   * Loop routes wrap at the ends rather than mirroring virtual endpoints;
   * omitted or false means an open route. Mirrors `createRouteCurve`'s
   * closed-loop detection in the React scene (`src/components/rower3d/curve.ts`).
   */
  isClosedLoop?: boolean;
  /**
   * GLB scenery (bank-edge, scatter, buildings, trees, landform, backdrop,
   * course furniture, bridges, landmarks) — one group per model id, with
   * per-instance world-space transforms. The adapter computes the layout;
   * attach loads each referenced GLB and feeds instances into the registry.
   */
  sceneryGlbs?: Array<{
    id: string;
    instances: Array<{
      position: [number, number, number];
      rotationY: number;
      scale: number;
      /** #890 FR3 — optional non-uniform XZ scale (overrides `scale` on X/Z). */
      scaleXZ?: [number, number];
      /** #890 FR3 — optional vertical scale (overrides `scale` on Y). */
      scaleY?: number;
    }>;
  }>;
  /**
   * Lake/open-water polygons in scene XZ (#493 Phase 3b). Omitted on
   * river routes and on routes where the polygon-water flag is off.
   * Each polygon's outer ring and islands are already projected via
   * `ringToSceneXZ` against the route's local origin; the engine
   * tessellates and disc-clips at attach time.
   */
  lakePolygons?: Array<{ outer: { x: number; z: number }[]; holes: { x: number; z: number }[][] }>;
  /**
   * #753 FR1 — one turn buoy (`a02-buoy-turn-cylinder`) at each stake the
   * course turns about, in scene XZ, at water level.
   */
  turnBuoys?: Array<{ x: number; z: number }>;
  /**
   * #685 wire-up — OSM bridge crossings along the route (progress + kind).
   * Already computed by the enrichment service; the synthetic placement
   * generator (#691) turns each into a tier-c bridge at the river centre.
   */
  crossings?: readonly { readonly progress: number; readonly kind: string }[];
  /**
   * On-land route samples in scene XZ (#493 Phase 3d / FR22). Drawn by
   * the diagnostics overlay as plus-sign markers when the water-debug
   * flag is on. Omitted when the route is fully on water or when the
   * flag is off.
   */
  onLandSamples?: Array<{ x: number; z: number }>;
  /** Detection summary for the debug HUD (#493 Phase 3d / AC23). */
  waterDetectionSummary?: WaterDetectionSummary;
  /**
   * Per-progress shore widths (scene units) so the water strip bends with
   * the OSM-measured river. Called once per vertex column at build time, not
   * per frame. Omitted → symmetric `WATER_CHANNEL_HALF_WIDTH`.
   */
  waterEdgesForProgress?: (progress: number) => { left: number; right: number };
  /** #755 FR4 — a coastal course: land on this side only, sea on the other. */
  landSide?: 'left' | 'right';
  /**
   * Dominant biome profile along the route — the bank pass's grass-density
   * tile (#496 Phase 2) is baked from this. One profile per route for now;
   * per-segment banks are a follow-up.
   */
  dominantProfile?: string;
  /**
   * #725 FR5 — each bank's scenery profile along the route (0..1). The bank
   * pass shades its ground cover from it. Omitted → the fallback look.
   */
  profileForProgress?: (progress: number, side: 'left' | 'right') => SceneryProfile;
  /** #725 FR10 — each bank's shoreline biome along the route; grass when omitted. */
  shoreForProgress?: (progress: number, side: 'left' | 'right') => ShoreBiome;
  /**
   * #745 FR1 — the route's land relief (scene units above the flat bank) at a
   * progress, from its elevation profile. Omitted → flat.
   */
  reliefForProgress?: (progress: number) => number;
}

export const isSceneryRoute = (route: unknown): route is SceneryRoute =>
  !!route && typeof route === 'object' && Array.isArray((route as SceneryRoute).pools);

/** #753 FR1 — the route's stake turns in scene XZ; none on a smoke route. */
export const turnBuoysOf = (route: unknown): ReadonlyArray<{ x: number; z: number }> =>
  isSceneryRoute(route) ? route.turnBuoys ?? [] : [];

export interface RideSceneOpts {
  tier?: string;
  /**
   * #591-fu P2c: a separate "view distance" tier that caps LOD / fog /
   * sprout window / scenery stream look-ahead independently of the main
   * quality tier. Omitted falls back to `tier` so a single-tier caller
   * keeps the pre-split behaviour.
   */
  distanceTier?: string;
  route?: unknown;
  /** #690 — engine route id. See RideAttachOpts.routeId for the story. */
  routeId?: string;
  getFrame?: () => RideFrame;
  crew?: 'male' | 'female';
  /** #571 — stable athlete identifier. When supplied, drives the shell
   *  paint tint via `boatPaint.boatTintFromAthlete`. Omitted / empty =
   *  the pre-#571 off-white default. */
  athleteId?: string;
  /**
   * #578 FR2 / FR5 — initial per-athlete clothing/hair/hat palette.
   * Omitted = `DEFAULT_CREW_PALETTE` (the baked look). Updates mid-ride
   * come through `RideSceneHandle.setAppearance`.
   */
  appearance?: CrewPalette;
  /**
   * #730 VP-12 — the rower's resolved conditions (Dawn / Midday / Golden
   * hour / Overcast / Dusk). Omitted or unknown = the engine default, which
   * is today's Midday frame. Live changes come through `setConditions`.
   */
  conditions?: LightingConditions;
  /** #893 FR3 — towards the real sun for this row; omitted = each preset's own sun. */
  sun?: readonly [number, number, number];
  /**
   * #847 FR4, D4-a — the season the trees are drawn in; summer (today's
   * look) when omitted. A route's own `scenery.season` wins, and in tests
   * `window.__ROWER3D_SEASON`.
   */
  season?: Season | string;
  /**
   * #1146 FR1/FR5 — the water state (flat / light chop / headwind chop):
   * the breeze in crowns, reeds and flags, wave slope, chop and spray.
   * Omitted or unknown = Flat (today's water with a light breeze). Live
   * changes come through `setWaterState`. Cosmetic: it never moves the boat.
   */
  waterState?: WaterState | string;
  /**
   * #748 FR3 / NFR2 — turn-around rows. When on, continued rowing past the
   * finish arcs the player boat through a basin and back down the route in
   * reverse (see `placeBoat`'s `reversible` option). Default off so the
   * existing one-way flow is unchanged until the shell opts in.
   */
  reversible?: boolean;
  /**
   * #733 VP-15 — CSS px the HUD covers along each canvas edge. The camera
   * frames the boat in the clear part. Omitted = none (today's framing).
   * Live changes come through `setViewportInsets`.
   */
  viewportInsets?: ViewportInsets;
  /**
   * #728 VP-10 FR2 — where to draw the race ghost's marker, called when it
   * moves (to the whole CSS px) and with null when it should hide: the
   * ghost is within 30 m, off screen, or gone.
   */
  onGhostMarker?: (marker: GhostMarker | null) => void;
  /**
   * #1191 FR6 — per-slot ghost labels (pace or "Best 14 Nov"), each in
   * its slot hue, called with the current list every frame a label
   * changes. Pass an empty array when none should show. Optional for
   * pre-#1191 hosts (the engine then skips the projection work).
   */
  onGhostLabels?: (labels: readonly GhostLabel[]) => void;
  /**
   * #726 VP-08 FR1 — called once per load phase as it settles, so the
   * host's loading bar shows real progress. `frame` comes last: the first
   * frame is drawn only after the scenery near the start is in.
   */
  onLoadPhase?: (phase: EngineLoadPhase, status: 'done' | 'failed' | 'streaming') => void;
  /** #1221 — a counted load phase's progress (`scenery-near`: start models in, of how many). */
  onLoadCount?: (phase: EngineLoadPhase, done: number, total: number) => void;
  /**
   * #1187 FR6 — called once, when the governor's warm-up probe window has
   * closed: this tier's GPU p95 at full scale (null without timestamps) and
   * the budget it is held to. The ride page builds candidate tiers behind
   * the loading screen and keeps the highest that fits.
   */
  onWarmupCost?: (cost: ProbeResult) => void;
  /**
   * #438 FR4 — getter called once per frame for the current roster of
   * live remote rowers. Omitted, the engine never writes a remote-fleet
   * slot and `boatPass.remoteFleetVisibleCount` stays at 0. The shell
   * wires this to `WsPresenceService.remoteRowers$(session).getSnapshot`
   * behind the `__VR_PRESENCE__` flag; absent in dev/tests.
   */
  remoteRowersSource?: () => readonly RemoteRower[];
  /**
   * #1083 Phase 4 — called once per rendered frame with the local rower's
   * telemetry: distance, speed, stroke rate and stroke phase. The shell's
   * presence publisher consumes this; omitted means the engine publishes
   * nothing. Feature-flagged off in dev/tests.
   */
  publishLocalPresence?: (update: {
    distanceM: number;
    speedMps: number;
    strokeRate?: number;
    strokePhase?: number;
    driveRatio?: number;
  }) => void;
  /**
   * #623 Phase 1 — the attach test harness (`attach({testMode: true})`)
   * sets this so the SSR/test boat fallback keeps working: a mocked
   * canvas cannot fetch `shell.bin`, so without this flag the user-
   * facing path (D4-a) would throw `renderer-unavailable` and every
   * test would need to stub the fetch. Default false; production
   * attach never sets it.
   */
  testMode?: boolean;
  /**
   * Override the Worker-backed scenery decoder (`glbDecoderPool`). Omitted,
   * the scene builds a pool that off-loads fetch + GLB decode + primitive
   * merge from the main thread, falling back to an inline decoder in SSR
   * and jsdom tests. Tests and benchmarks can inject a stub to decode
   * synchronously on the current thread.
   */
  glbDecoderPool?: GlbDecoderPoolOptions;
}

/**
 * #1187 FR5 — a render-scale change lands over this long, in a few smaller
 * steps, so the picture softens rather than pops.
 */
const RENDER_SCALE_RAMP_MS = 300;
const RENDER_SCALE_RAMP_STEPS = 3;

/** #1187 FR5 — the test seam that stands in for the GPU timer (`__ROWER3D_FORCE_GPU_MS`). */
const readForcedGpuMs = (): number | null => {
  const g = globalThis as unknown as { window?: Record<string, unknown> };
  const w = g.window;
  if (!w || !testSeamsEnabled(w)) return null;
  const v = w['__ROWER3D_FORCE_GPU_MS'];
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null;
};

/** #1187 FR1 — frames in the panel's GPU-time window, and how often it is re-sorted. */
const GPU_WINDOW_FRAMES = 120;
const GPU_SUMMARY_EVERY_FRAMES = 15;

export interface RideSceneHandle {
  readonly device: GPUDevice;
  /** Draw one frame. The outer rAF loop (or the test harness) calls this. */
  frameOnce(): void;
  /**
   * Update the per-athlete rower palette and re-tint the scull primitives
   * on the next frame (#578 FR5). No reattach; no extra draw calls — the
   * seam is a `queue.writeBuffer` per recoloured primitive. A primitive
   * whose GLB node name does not match a slot (hull, oar) is left alone.
   */
  setAppearance(palette: CrewPalette): void;
  /**
   * #730 VP-12 — relight the running scene for new conditions. Writes the
   * lighting uniforms, the sun direction (which the shadow cascades follow)
   * and the fog; the next frame shows it. No device or scene rebuild. An
   * unknown value is ignored.
   */
  setConditions(conditions: unknown): void;
  /** #1146 FR1/FR5 — switch the water state; an unknown value is ignored. */
  setWaterState(state: unknown): void;
  /** #733 VP-15 — the HUD's covered area changed; reframe on the next frame. */
  setViewportInsets(insets: unknown): void;
  /**
   * #737 VP-19 FR6 — the page is visible again after being hidden. The next
   * frame restarts the simulation clocks (stroke, wake, fleet, distance
   * smoothing) from where the row is now instead of fast-forwarding them
   * over the hidden time.
   */
  resume(): void;
  /**
   * Release every GPU resource this scene owns, including the device
   * session that owns the `GPUDevice`. Safe to call more than once.
   */
  dispose(): void;
}

/**
 * #733 VP-15 — points on the player boat, in scull space (bow +Z, metres):
 * bow and stern, both blade tips at the catch and the finish, and the
 * rower's head. `__ROWER3D_BOAT.screenBounds` is the box around them.
 */
const BOAT_FOOTPRINT: readonly (readonly [number, number, number])[] = [
  [0, 0, 4.1],
  [0, 0, -4.1],
  [2.9, 0, 1.4],
  [-2.9, 0, 1.4],
  [2.9, 0, -1.4],
  [-2.9, 0, -1.4],
  [0, 1.15, 0],
];

/**
 * #1187 — the display's frame interval, kept across scenes: the tier probe
 * rebuilds the scene at each candidate tier, and each judges its warm-up
 * against the display the scenes before it measured.
 */
const pageDisplayInterval = createDisplayInterval();

const sanitiseInsets = (v: unknown): ViewportInsets => {
  if (!v || typeof v !== 'object') return NO_INSETS;
  const o = v as Record<string, unknown>;
  const n = (k: string): number => {
    const x = o[k];
    return typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : 0;
  };
  return { top: n('top'), right: n('right'), bottom: n('bottom'), left: n('left') };
};

/** Internal clock used by the test harness. */
const now = (): number =>
  typeof performance !== 'undefined' ? performance.now() : Date.now();

/**
 * Build the per-device scene on `device` and configure `canvas` to render
 * it. The scene writes its frame stats into `telemetry` as it draws; the
 * outer `attach` reads those from `__ROWER3D_*` globals the same handles
 * were published under.
 *
 * `canvas` is reused across device swaps (D1-a of #584); the engine
 * reconfigures its `GPUCanvasContext` for the new device each time.
 */
/** #726 FR1 — what the engine waits on before the ride is drawn. */
export type EngineLoadPhase = 'scene' | 'boat' | 'crew' | 'atlas' | 'scenery-near' | 'frame';

/**
 * #726 FR1 — how long the start waits for the scenery near it. A model that
 * is still loading after this streams in later with the FR3 fade, so a slow
 * network costs a fade, not a stuck loading bar.
 */
/**
 * #736 — set a fleet instance's tint in its own tuple. Fleet instances only
 * ever hold tuples made here, so the one they have is safe to rewrite.
 */
const writeTint = (
  current: readonly [number, number, number, number] | undefined,
  r: number,
  g: number,
  b: number,
): [number, number, number, number] => {
  const t = (current ?? [0, 0, 0, 1]) as [number, number, number, number];
  t[0] = r;
  t[1] = g;
  t[2] = b;
  t[3] = 1;
  return t;
};

const emptyRideFrame = (): RideFrame => ({
  paceSPer500: 0,
  distanceMeters: 0,
  cadence: 0,
  isPlaying: false,
  holdBoat: false,
  finished: false,
  intensityFactor: 0,
  elapsedSeconds: 0,
  ghost: null,
});

/** #736 — copy every RideFrame field into `dst`, so a scratch frame can stand in for a spread. */
const copyRideFrame = (dst: RideFrame, src: RideFrame): RideFrame => {
  dst.paceSPer500 = src.paceSPer500;
  dst.distanceMeters = src.distanceMeters;
  dst.cadence = src.cadence;
  dst.isPlaying = src.isPlaying;
  dst.holdBoat = src.holdBoat;
  dst.finished = src.finished;
  dst.intensityFactor = src.intensityFactor;
  dst.elapsedSeconds = src.elapsedSeconds;
  dst.ghost = src.ghost;
  dst.view = src.view;
  dst.loop = src.loop;
  return dst;
};

export const START_SCENERY_TIMEOUT_MS = 20_000;

export const createRideScene = async (
  canvas: HTMLCanvasElement,
  device: GPUDevice,
  telemetry: TelemetryHandles,
  opts: RideSceneOpts,
  session: { dispose(): void },
): Promise<RideSceneHandle | null> => {
  const context = canvas.getContext('webgpu') as GPUCanvasContext | null;
  if (!context) {
    telemetry.contextState.kind = 'unavailable';
    telemetry.contextState.reason = 'webgpu-unsupported';
    telemetry.contextState.backend = 'none';
    session.dispose();
    return null;
  }

  const outputFormat: GPUTextureFormat =
    (navigator as unknown as { gpu?: GPU }).gpu?.getPreferredCanvasFormat?.() ?? 'bgra8unorm';
  // #807 — in test mode the presented frame can be copied out, so specs read
  // pixels from the GPU rather than through a 2-D canvas copy.
  context.configure({
    device,
    format: outputFormat,
    alphaMode: 'opaque',
    ...(opts.testMode ? { usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC } : {}),
  });
  const pixelProbe = opts.testMode ? createPixelProbe(device) : null;
  // #573 P8 — the lit passes render into an HDR offscreen target; PostFxPass
  // composites to the real swap-chain. The `format` prop every lit pass takes
  // is this HDR format; `outputFormat` is only used by the composite + DOF
  // target configs inside PostFxPass.
  const format: GPUTextureFormat = 'rgba16float';

  // #731 VP-13 — `width`/`height` are the canvas's CSS size (camera framing,
  // HUD insets, screen-space telemetry); `pixelWidth`/`pixelHeight` are its
  // backing store, CSS size x the tier-capped device pixel ratio, which the
  // render targets and the frame graph use.
  // FR8 — `__VIRTUALROW_DPR_CAP` replaces the tier's ratio cap, for tests.
  const surfaceCaps = withDprCap(
    tierCapsFor(opts.tier),
    (globalThis as { __VIRTUALROW_DPR_CAP?: unknown }).__VIRTUALROW_DPR_CAP,
  );
  let observedSize: ObservedCanvasSize | null = null;
  const stopObserving = observeCanvasSize(canvas, (size) => {
    observedSize = size;
  });
  const devicePixelRatioNow = (): number => {
    const r = (globalThis as { devicePixelRatio?: number }).devicePixelRatio;
    return typeof r === 'number' && Number.isFinite(r) && r > 0 ? r : 1;
  };
  let width = Math.max(1, Math.floor(canvas.clientWidth || canvas.width || 320));
  let height = Math.max(1, Math.floor(canvas.clientHeight || canvas.height || 240));
  const initialBacking = backingSizeFor(width, height, devicePixelRatioNow(), surfaceCaps);
  let pixelWidth = initialBacking.width;
  let pixelHeight = initialBacking.height;
  canvas.width = pixelWidth;
  canvas.height = pixelHeight;

  // Scene HDR colour target (#573 FR1 / D1-a).
  let sceneTexture = device.createTexture({
    label: 'scene-hdr',
    size: { width: pixelWidth, height: pixelHeight },
    format,
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });

  // Depth is `depth32float` from P8 so SSAO + DOF can sample it (#573 FR9).
  let depthTexture = device.createTexture({
    label: 'depth',
    size: { width: pixelWidth, height: pixelHeight },
    format: 'depth32float',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
  });

  // #731 FR3 — 4x MSAA at medium and up: the scene passes draw into these
  // 4-sample targets, and `msaaResolvePass` resolves them into the
  // single-sample HDR and depth textures above before post-FX. Every scene
  // pipeline reads the count through `sceneMultisample(device)`, so it is
  // recorded before any pass is built.
  const sceneSampleCount = sceneSampleCountFor(surfaceCaps.antialias);
  setSceneSampleCount(device, sceneSampleCount);
  const createMsaaTargets = (w: number, h: number) =>
    sceneSampleCount > 1
      ? {
          colour: device.createTexture({
            label: 'scene-hdr-msaa',
            size: { width: w, height: h },
            format,
            sampleCount: sceneSampleCount,
            // #894 FR4 — the water's reflection capture reads it at extra-high.
            usage: GPUTextureUsage.RENDER_ATTACHMENT | (surfaceCaps.drawWaterSsr ? GPUTextureUsage.TEXTURE_BINDING : 0),
          }),
          depth: device.createTexture({
            label: 'depth-msaa',
            size: { width: w, height: h },
            format: 'depth32float',
            sampleCount: sceneSampleCount,
            usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
          }),
        }
      : null;
  let msaaTargets = createMsaaTargets(pixelWidth, pixelHeight);

  const frameUniforms = createFrameUniformBuffer(device);
  const lightingUniforms = createLightingUniformBuffer(device);
  // #893 — the sky model for the current sun (medium and up).
  const skyUniforms = createSkyUniformBuffer(device);
  const skyScratch = new Float32Array(SKY_UNIFORM_FLOATS);
  // #894 — the water's wake trail and the tier's water effects, each frame.
  const waterFxUniforms = createWaterFxBuffer(device);
  const waterFxScratch = new Float32Array(WATER_FX_FLOATS);
  // #1134 FR3, FR4 — the per-type look (body tint + still-water flag) is
  // constant for the life of the scene; resolved from the route's water
  // type (`SceneryRoute.waterType`), with today's river defaults when the
  // route carries none.
  const waterTypeFx: WaterTypeFx = ((): WaterTypeFx => {
    const type = isSceneryRoute(opts.route) ? opts.route.waterType : undefined;
    if (!type) return { tint: [1, 1, 1], still: 0 };
    const look = waterTypeLook(type);
    return { tint: look.tint, still: look.still };
  })();
  const waterWakeTrail = createWakeTrail();
  let waterWakeLastX = Number.NaN;
  let waterWakeLastZ = Number.NaN;
  const uniformScratch = new Float32Array(FRAME_UNIFORMS_FLOATS);

  // #559 P4: shadow atlas + per-tier cascade config. Default tier is medium
  // (3 cascades @ 1024). `setTier` is a later-phase ask (#559 FR8); for P2
  // we size on attach from opts.tier.
  const shadowCfg = shadowConfigFor(opts.tier);
  const atlas = createShadowAtlas(device, shadowCfg.atlasSize, shadowCfg.cascades);
  telemetry.shadows.atlasSize = atlas.tileSize;
  telemetry.shadows.cascades = atlas.cascades;
  telemetry.shadows.atlasBytes = atlas.bytes;

  const shadowUniformsBuf = createShadowUniformBuffer(device);
  const shadowScratch = new Float32Array(80);
  /** #727 FR2 — which cascades hold a tile drawn by this scene. */
  const cascadeDrawn = [false, false, false, false];
  // #1187 FR3 — each cascade's static-cache footprint.
  const staticCaches = [createStaticCascadeCache(), createStaticCascadeCache(), createStaticCascadeCache(), createStaticCascadeCache()];
  // #1187 FR5 — the GPU-time governor: render scale first, then a far
  // cascade where shedding it pays, then a tier on the next row. Per scene,
  // so a device-lost rebuild starts it fresh.
  // #1187 FR6 — its first timed frames, drawn behind the loading screen, are
  // the warm-up probe of this tier's real cost.
  const governor = createGpuGovernor({
    nowMs: now(),
    canShedCascades: atlas.cascades > 1,
    probe: true,
    // Basic is the floor: no tier below it to ask the next row for.
    canDropTier: hasLowerTier(opts.tier),
    display: pageDisplayInterval,
    // #1149 FR5 / D1149-a — a sustained CPU breach of this tier's budget
    // asks for the same tier step.
    tier: resolvedTier(opts.tier),
  });
  let governorRow = readRowGeneration();
  let warmupCostSent = false;
  // The scale drawn now, ramping toward the governor's over RENDER_SCALE_RAMP_MS.
  let drawnScale = governor.renderScale;
  let rampFrom = drawnScale;
  let rampStartMs = 0;
  setRowRenderScale(drawnScale);
  const shadowCpu: ShadowUniformsCpu = {
    cascadeViewProj: [mat4(), mat4(), mat4(), mat4()],
    cascadeSplits: new Float32Array(4),
    cascadeRadius: new Float32Array(4),
    cascadeBlendStartRatio: 0.1,
    cascadeCount: atlas.cascades,
    tileSize: atlas.tileSize,
    atlasWidth: atlas.width,
  };
  const shadowCmpSampler = device.createSampler({
    label: 'shadow-cmp',
    compare: 'less-equal',
    magFilter: 'linear',
    minFilter: 'linear',
  });

  // Sprout fade uniform (#562 FR6 / D6-b). The window metres are per-tier
  // and read from the DISTANCE tier when the caller split the two axes
  // (#591-fu P2c); falls back to the main tier otherwise.
  const sproutUniforms = createSproutUniformBuffer(device);
  const sproutScratch = new Float32Array(4);
  const sprout = sproutWindowFor(opts.distanceTier ?? opts.tier);
  packSproutUniforms(sprout.near, sprout.far, sproutScratch);
  device.queue.writeBuffer(sproutUniforms, 0, sproutScratch as BufferSource);

  // Build the water/bank curve + edges fn FIRST so every geometry pass
  // that follows the river (water strip, bank strips lit + depth, boat
  // placement, course furniture, camera) can share one spline.
  const fallbackCurveSource: Array<[number, number, number]> = [[0, 0, 0], [0, 0, -200]];
  const waterCurveSource = isSceneryRoute(opts.route) && opts.route.curvePoints && opts.route.curvePoints.length >= 2
    ? opts.route.curvePoints
    : fallbackCurveSource;
  const waterCurve = new RouteCurve(
    waterCurveSource.map(([x, y, z]) => vec3(x, y, z)),
    isSceneryRoute(opts.route) ? !!opts.route.isClosedLoop : false,
  );
  const waterEdgesForProgress = isSceneryRoute(opts.route) ? opts.route.waterEdgesForProgress : undefined;
  const routeLandSide = isSceneryRoute(opts.route) ? opts.route.landSide : undefined;
  // #745 FR1 — the route's land relief; the bank strips climb to it.
  const routeRelief = isSceneryRoute(opts.route) ? opts.route.reliefForProgress : undefined;
  // #742 VP-22 FR2 — the water and bank strips close the gap between legs
  // that run beside each other. Fleet lanes and course furniture keep the
  // measured shores (`waterEdgesForProgress`).
  const parallelLegs = bridgeParallelLegs(waterCurve, waterEdgesForProgress, {
    isLand: islandLand(isSceneryRoute(opts.route) ? opts.route.lakePolygons : undefined),
  });
  const stripEdgesForProgress = parallelLegs.edgesForProgress;
  const tierCaps = tierCapsFor(opts.tier);
  const polygonLakesRaw =
    isSceneryRoute(opts.route) && opts.route.lakePolygons ? opts.route.lakePolygons : [];
  // #493 Phase 5 / FR9 / AC7 — decimate each outer ring to the tier's
  // vertex budget before the pass tessellates. Deterministic + area-
  // preserving (polygonSimplify.ts); a ring already under the cap is
  // returned by reference, so a small lake pays nothing.
  const polygonLakes = simplifyPolygons(polygonLakesRaw, tierCaps.polygonWaterMaxVertices);
  const useLakePolygonWater = isPolygonWaterEnabled() && polygonLakes.length > 0;
  // #742 FR3 — the whole route's water: scenery and bank furniture
  // standing on any part of it are taken out.
  // A smoke page with no route lays its scenery out around the fallback
  // ribbon: nothing is taken out there.
  const hasRouteCurve = waterCurveSource !== fallbackCurveSource;
  const routeWater = routeWaterFootprint(buildWaterStrip(waterCurve, { edgesForProgress: stripEdgesForProgress }));
  // #748 FR2 — the two turning-basin discs are water too: scenery and bank
  // triangles over them give way to the water pass that draws the discs
  // (#929). On the fallback smoke-page curve we still add them so smoke
  // scenes show a consistent basin footprint.
  // #1183 FR1 / D6 — each basin's diameter is the river's own width at its
  // end of the course, read from the same edges as the strips.
  const basinFootprints = basinsForCurve(
    waterCurve,
    stripEdgesForProgress ? { edgesForProgress: stripEdgesForProgress } : {},
  );
  const basinList = basinFootprints ? [basinFootprints.start, basinFootprints.finish] : [];
  const basinOutlines = basinList.map((b) => ({ centerX: b.center[0], centerZ: b.center[2], radius: b.radius }));
  // #1183 FR6 — the scull's turn, sized to fit the smaller basin.
  const basinTurn = basinTurnFor(basinFootprints);
  // The turning buoy sits at the centre of the scull's loop, out from the
  // terminus (`basinBuoyPosition`), not under the boat's start pose.
  const basinBuoyPlacements = basinList
    .filter((b) => b.radius > 0)
    .map((b) => basinBuoyPosition(b, basinTurn.offset));
  const routeWaterWithBasins = withBasins(routeWater, basinOutlines);
  const rejectOnWater = hasRouteCurve ? routeWaterWithBasins : { contains: () => false };
  // #742 FR5 — where the lake polygons are drawn, the banks laid along the
  // racing line give way to them: the lake's own shore is the bank.
  const bankFootprint = useLakePolygonWater ? withLakes(routeWaterWithBasins, polygonLakes) : routeWaterWithBasins;
  const drawnLakeWater = useLakePolygonWater ? lakeWater(polygonLakes) : undefined;
  const surfaceLakes = lakeWater(isSceneryRoute(opts.route) ? opts.route.lakePolygons ?? [] : []);
  let rejectedOnWater = 0;

  // D7-a of #555: wire the scenery pass unconditionally.
  const offWater = poolsOffWater(isSceneryRoute(opts.route) ? opts.route.pools : [], rejectOnWater);
  rejectedOnWater += offWater.rejected;
  const sceneryPoolInputs: PoolInput[] = offWater.pools;
  // Scenery pool telemetry starts fresh on each scene build so a reattach
  // doesn't double-count pools from the dead device.
  telemetry.scenery.pools = [];
  telemetry.scenery.registered = 0;
  telemetry.scenery.failed = 0;
  telemetry.scenery.failedIds = [];
  telemetry.scenery.frame = 0;
  telemetry.scenery.reveals = [];
  telemetry.scenery.visibleReveals = 0;
  telemetry.scenery.nearStartIds = [];
  telemetry.scenery.registeredAtFirstFrame = null;
  telemetry.scenery.composed = [];
  telemetry.scenery.landCover = isSceneryRoute(opts.route) ? (opts.route.landCoverSummary ?? null) : null;
  telemetry.scenery.relief = isSceneryRoute(opts.route) ? (opts.route.reliefSummary ?? null) : null;
  telemetry.scenery.layerBudgets = isSceneryRoute(opts.route) ? (opts.route.layerBudgets ?? null) : null;
  telemetry.scenery.grounding = isSceneryRoute(opts.route) ? (opts.route.groundingSummary ?? null) : null;
  const scenePools: InstancePool[] = sceneryPoolInputs.map((input) => createInstancePool(device, input));

  // #566 P6 — buildings pool. Per D5-b we skip the pool entirely when the
  // route carries no `buildings`, which is what happens for a fallback
  // enrichment. Tier gates then decide whether to build the pass + cast
  // #890 FR3 — buildings arrive on the route's `sceneryGlbs` as resolved
  // `d-osm-*` kit entries; the tier gate / segment cap / visibility rank
  // already ran in `sceneryRoute.ts`. The telemetry below counts the kit
  // instances that stand in for the old pool so `__RENDER_STATS.buildings`
  // keeps its shape; the GPU prism pool and its casting shadow pool are gone.
  const buildingsKitInstanceCount = isSceneryRoute(opts.route)
    ? (opts.route.sceneryGlbs ?? [])
        .filter((g) => g.id.startsWith('d-osm-'))
        .reduce((n, g) => n + g.instances.length, 0)
    : 0;
  telemetry.buildings.routes = buildingsKitInstanceCount > 0 ? 1 : 0;
  telemetry.buildings.pool = buildingsKitInstanceCount;
  telemetry.buildings.footprintM2 = 0;
  telemetry.buildings.resident = buildingsKitInstanceCount > 0;
  telemetry.buildings.cast = buildingsKitInstanceCount > 0 && tierCaps.castBuildingShadows;
  // #765 FR10 — what the map's built form put in the scene.
  const builtSummary = isSceneryRoute(opts.route) ? opts.route.builtSummary : undefined;
  telemetry.buildings.near = builtSummary?.near ?? 0;
  telemetry.buildings.mid = builtSummary?.mid ?? 0;
  telemetry.buildings.skylineInstances = builtSummary?.skylineInstances ?? 0;
  telemetry.buildings.landmarks = builtSummary?.landmarks ?? 0;
  telemetry.buildings.source = builtSummary?.source ?? 'unavailable';
  // Per-species leaf atlas (#549 slice 3). #917 FR1 lays each species
  // out as one 512×512 RGBA layer that holds the four variants as a
  // 2×2 grid of 256×256 tiles — the shader picks a layer from the
  // species and a quadrant from the per-instance seed so two
  // neighbouring broadleaves read as "the same species, different
  // tree". One species per layer shrinks the array from 18 layers at
  // 256² to 8 layers at 512² for the same per-silhouette budget.
  const foliageAtlasSize = 512;
  // FOLIAGE_VARIANT_COUNT is encoded in the 2×2 tile grid inside each
  // layer; see `src/lib/scenery/foliageAtlasPaint.ts`.
  void FOLIAGE_VARIANT_COUNT;
  const foliageAtlasLayers = FOLIAGE_SHAPES.length;
  // #719 VP-01 FR3 — full mip chain so the sprite sampler's linear
  // mipmapFilter doesn't fall back to the top level at distance and
  // alias against the painted leaf-texture grain.
  const foliageAtlasMips = mipLevelCountFor(foliageAtlasSize, foliageAtlasSize);
  const foliageAtlasTex = device.createTexture({
    label: 'foliage-atlas',
    size: { width: foliageAtlasSize, height: foliageAtlasSize, depthOrArrayLayers: foliageAtlasLayers },
    format: 'rgba8unorm-srgb',
    mipLevelCount: foliageAtlasMips,
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
  });
  // #729 FR2 — painted in a worker (inline under SSR / jsdom) while the
  // boat and the crew load, then uploaded in one write per mip level.
  // Awaited before the passes are built, below. Timed as `vr:attach:atlas`.
  const foliagePainter = createFoliageAtlasPainter(
    typeof Worker === 'undefined' ? {} : { workerFactory: () => new FoliageAtlasWorker({ name: 'foliage-atlas' }) },
  );
  // A queue without writeTexture (the attach-test mock) gets no upload, so
  // there is nothing to paint either.
  const foliageAtlasReady =
    typeof device.queue.writeTexture === 'function'
      ? measureAttachAsync('atlas', async () => {
          const atlas = await foliagePainter.paint(foliageAtlasSize);
          uploadFoliageAtlas(device.queue, foliageAtlasTex, atlas);
        }).finally(() => foliagePainter.dispose())
      : Promise.resolve();
  const foliageAtlasView = foliageAtlasTex.createView({ dimension: '2d-array' });
  const foliageSampler = device.createSampler({
    label: 'foliage',
    magFilter: 'linear',
    minFilter: 'linear',
    mipmapFilter: 'linear',
    addressModeU: 'clamp-to-edge',
    addressModeV: 'clamp-to-edge',
  });

  // #623 Phase 1 — the solid-flora stage (procedural low-poly tree pool)
  // is retired. Near-camera trees now draw from the tier-E GLB kit via
  // `sceneryMeshPass`, enabled on every tier that renders trees (basic
  // and low included). `sproutUniforms` still drives the sprite fade in
  // the scenery sprite pass; no replacement for the solid near-pool
  // fade-out is wired — distance culling removes the GLBs beyond
  // `sceneryMeshPass`'s view distance.
  for (const pool of scenePools) {
    telemetry.scenery.pools.push({
      kind: pool.kind,
      speciesIndex: pool.speciesIndex,
      chunkIndex: pool.chunkIndex,
      instanceCount: pool.instanceCount,
      drawn: -1,
    });
  }

  // #570 P7 D1-b + #623 Phase 1 D4-a — prefer the baked `shell.bin`
  // buffer from `scripts/build-boat-mesh.mjs`. The procedural generator
  // in `boatMesh.ts` is retained ONLY for SSR + unit tests; a
  // user-facing load failure publishes `renderer-unavailable` and
  // throws instead of silently drawing the procedural hull. Telemetry
  // carries which path won on `__ROWER3D_BOAT.meshSource` and the
  // webgpu-health global reports `boatSource` for the DebugPanel.
  const boatMeshHandle = await loadBoatMesh({
    url: assetUrl('/assets/boat/shell.bin'),
    allowProceduralFallback: opts.testMode === true,
  });
  if (!boatMeshHandle.mesh) {
    telemetry.boat.meshSource = 'failed';
    publishBoatSource('failed');
    publishFallback('renderer-unavailable');
    throw new Error(
      'boat mesh load failed (shell.bin unreachable or malformed); surfacing renderer-unavailable',
    );
  }
  const boatMesh = boatMeshHandle.mesh;
  telemetry.boat.meshSource = boatMeshHandle.source;
  publishBoatSource(boatMeshHandle.source === 'baked' ? 'baked' : 'failed');
  opts.onLoadPhase?.('boat', 'done');
  const charactersMesh = tierCaps.castCharacterShadows ? boatMesh : null;

  // Scenery-mesh pass. Loads the course-furniture GLBs and keeps a registry
  // keyed by `SceneryModelId`; `placeFurniture` (called below once the route
  // curve is known) feeds the per-instance mat4 buffers each attach. The
  // same pass also hosts the per-frame boat GLB — scull.glb has 19 primitives
  // with distinct materials (hull vs rower vs oars), each registered as its
  // own mesh id so the per-primitive base colours survive.
  // #803 — every pass builds its pipelines with create*PipelineAsync so
  // Chrome compiles them off the GPU process's main thread, in parallel,
  // and the ride only reports ready once they are all compiled. The
  // passes are therefore created together and awaited as one batch.
  await foliageAtlasReady;
  // #847 FR4 — the season: a test override, the route's own, the caller's, else summer.
  const seasonOverride = (globalThis as unknown as { window?: { __ROWER3D_SEASON?: Season } }).window?.__ROWER3D_SEASON;
  const routeSeason = (opts.route as { scenery?: { season?: Season } } | undefined)?.scenery?.season;
  const season = seasonIndex(seasonOverride ?? routeSeason ?? opts.season);
  const [sceneryPass, boatPass, sceneryMeshPass] = await measureAttachAsync('pipelines', () => Promise.all([
    createSceneryPass({
      device,
      format,
      frameUniforms,
      sproutUniforms,
      lightingUniforms,
      pools: scenePools,
      telemetry: telemetry.scenery,
      foliageAtlasView,
      foliageSampler,
      season,
    }),
    createBoatPass({ device, format, frameUniforms, lightingUniforms, mesh: boatMesh }),
    // #734 FR4 — kit scenery and the scull receive shadows wherever the
    // kit casts them (medium and up); basic/low draw as before.
    createSceneryMeshPass({ device, format, frameUniforms, lightingUniforms, receiveShadows: tierCaps.castSceneryShadows, season }),
    // #1222 (#1189 FR5) — the mip-generation pipelines every streamed kit
    // texture uses, compiled off the GPU process's main thread now rather
    // than synchronously at the first upload mid-row.
    warmMipPipelines(device),
  ]));
  const BOAT_SCULL_PREFIX = 'boat-scull';
  /**
   * #728 FR1 / #713 D1a — instances of each scull primitive: the player,
   * the ghost, then up to one per fleet member.
   */
  /**
   * #970 — slot 0 (`ghostPlacement`) + up to this many extras, one per
   * committed slot beyond 0. Scratch kept across frames so the draw loop
   * allocates nothing. Production tier caps (`extraGhostCount`) draw at most
   * 2 extras; the ceiling here is 4 so #986's `__TEST_GHOST_CAP` can push to
   * N = 5 total (slot 0 + 4 extras) in e2e, and mirrors the
   * `extraGhostMeters` scratch in `telemetry.ts`.
   */
  const MAX_EXTRA_GHOSTS = 4;
  const SCULL_INSTANCES =
    2 + MAX_EXTRA_GHOSTS + (tierCaps.fleetCount > 0 ? FLEET_INSTANCE_CAPACITY : 0);
  /** #713 D2a — the other crew's scull, drawn only for fleet members. */
  const BOAT_SCULL_ALT_PREFIX = 'boat-scull-alt';
  const boatScullMeshIds: string[] = [];
  // #1142 FR5 — the stroke coach's live screen: one small texture the
  // player's monitor samples, rewritten when the readout changes.
  const strokeMonitorMeshIds: string[] = [];
  const strokeMonitor = createStrokeMonitor();
  const strokeMonitorTexture: GPUTexture | null = (() => {
    try {
      return device.createTexture({
        label: 'stroke-monitor',
        size: { width: MONITOR_WIDTH, height: MONITOR_HEIGHT },
        format: 'rgba8unorm',
        usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
      });
    } catch {
      return null;
    }
  })();
  const writeStrokeMonitor = (pixels: Uint8Array): void => {
    if (!strokeMonitorTexture) return;
    device.queue.writeTexture?.(
      { texture: strokeMonitorTexture },
      pixels as BufferSource,
      { bytesPerRow: MONITOR_WIDTH * 4 },
      { width: MONITOR_WIDTH, height: MONITOR_HEIGHT },
    );
  };
  writeStrokeMonitor(rasterStrokeMonitor(strokeMonitorReadout(Number.NaN, Number.NaN)));
  interface BoatScullPrimitive {
    id: string;
    nodeWorld: Mat4;
    group?: string;
    pivotWorld?: Mat4;
    /**
     * The appearance slot this primitive paints into (#578 FR2),
     * resolved from `prim.groupName` via `classifyCrewSlot`. `undefined`
     * for primitives outside the picker (hull, oar) — those keep their
     * authored colours regardless of palette.
     */
    slot?: PaintSlot;
    /** GLB node name; decides hairstyle / hat sibling visibility (#672). */
    nodeName?: string;
    /**
     * #1142 — `blade` wears each instance's club paint (FR3); `monitor` is
     * the stroke coach, drawn on the player's boat only (FR5).
     */
    surface?: 'blade' | 'monitor';
    /** #1142 FR3 — the player's instance of a blade, carrying its paint. */
    playerPainted: { model: Mat4; paint: readonly [number, number, number, number] | undefined };
    /**
     * Snapshot of the authored per-vertex RGBA (or a flat buffer when
     * the GLB only shipped a scalar `baseColor`), kept so the alpha
     * channel survives a re-tint and so a reset-to-default is one
     * writeBuffer away.
     */
    authoredColors?: Float32Array;
    /** #736 FR4 — drawn for the player's palette; recomputed when it changes. */
    visible: boolean;
    /** #736 — this frame's instances, and the records they are built from, kept across frames. */
    instances: SceneryInstance[];
    player: Mat4;
    ghost: ScullInstance;
    /** #970 — scratch scull instances for slot 1..N (up to `MAX_EXTRA_GHOSTS`). */
    extraGhosts: ScullInstance[];
    fleet: ScullInstance[];
    /** #1083 — a scull instance per remote-fleet slot, allocated lazily. */
    remoteFleet: ScullInstance[];
  }
  /** #736 — a styled scull instance rewritten in place each frame. */
  interface ScullInstance {
    model: Mat4;
    tint: [number, number, number, number] | readonly [number, number, number, number] | undefined;
    alpha: number;
    rim: number;
    flat: number;
    haze: number;
    /** #1142 FR3 — a blade's club paint; undefined keeps the vertex colour. */
    paint: readonly [number, number, number, number] | undefined;
  }
  const scullInstance = (): ScullInstance => ({
    model: mat4(),
    tint: undefined,
    alpha: 1,
    rim: 0,
    flat: 0,
    haze: 1,
    paint: undefined,
  });
  const boatScullPrimitives: BoatScullPrimitive[] = [];
  const boatScullAltPrimitives: BoatScullPrimitive[] = [];
  let currentAppearance: CrewPalette = opts.appearance ?? DEFAULT_CREW_PALETTE;
  const COURSE_FURNITURE_MODELS: SceneryModelId[] = [
    'a01-buoy-lane-sphere',
    // #753 FR1 — turn buoys at the stakes of an out-and-back course.
    'a02-buoy-turn-cylinder',
    'a06-finish-tower',
    'a07-distance-marker-post',
    // #685 slice 1 — start / finish line flagpoles. The GLB already ships
    // in `public/assets/scenery/tier-a/a12-regatta-flagpole.glb`; one
    // registration here lets `placeFurniture` emit instances that the
    // sceneryMeshPass picks up through the same path as the buoys.
    'a12-regatta-flagpole',
    // #1183 FR4 — a stakeboat each side of the start; the finish gantry's
    // legs and its tiled red/white beam.
    'a05-stakeboat-platform',
    'a13-finish-gantry-leg',
    'a14-finish-gantry-beam',
    // #690 — hand-authored per-route additions (Charles etc.).
    'a03-pontoon-floating-dock',
    'a09-gazebo-hexagonal',
    'b01-boathouse-new-england',
    'b03-clubhouse-modern',
    'c01-bridge-arch-masonry',
    // #685 wire-up — every tier-c bridge model the synthetic generator
    // may emit for an OSM crossing. Routes with no crossings produce
    // zero instances; a route with a `rail` crossing emits an instance
    // of c04, and so on. Registering all of them up front lets the
    // streaming controller load them lazily as they come into range.
    'c02-bridge-road-concrete',
    'c03-bridge-truss-steel',
    'c04-bridge-rail-girder',
    'c05-bridge-bascule',
    'c06-bridge-foot-suspension',
    'c07-bridge-dutch-lift',
    'c08-bridge-cantilever',
  ];
  const sceneryGlbList = isSceneryRoute(opts.route) ? opts.route.sceneryGlbs ?? [] : [];
  const COURSE_FURNITURE_MAX_INSTANCES = 1024;
  // The fetch + GLB decode + primitive merge all run off-thread in a Worker
  // pool so the main thread only pays for the final GPU buffer upload. On a
  // tier-E tree the decode step was taking long enough to drop a frame each
  // time new chunks streamed in; moving it to a worker removes that hitch.
  // In SSR and jsdom tests the pool falls back to an inline decode, so the
  // renderer behaves exactly as before where `Worker` is not available.
  const decoderPool: GlbDecoderPool = createGlbDecoderPool(
    opts.glbDecoderPool ?? defaultSceneryDecoderOptions(),
  );

  /**
   * Load one crew's scull GLB and register each primitive as a mesh id
   * under `prefix`. `paint` applies the player's palette to the crew
   * slots; the fleet's other-crew scull keeps its authored colours.
   */
  const loadScull = async (
    crewName: 'male' | 'female',
    prefix: string,
    out: BoatScullPrimitive[],
    paint: boolean,
  ): Promise<void> => {
  try {
    const crewGlb = crewName === 'female' ? 'scull-female.glb' : 'scull-male.glb';
    // #729 FR4 — fetched and decoded in the decoder pool's worker, like the
    // scenery kit, so the main thread only registers the buffers.
    {
      const model = await decoderPool.decodeModel(assetUrl(`/assets/boat/${crewGlb}`), {
        preserveNodeTransforms: true,
      });
      // #1187 — one mesh per articulated node, not one per GLB primitive.
      // glTF splits the scull into a primitive per material (251 of them),
      // and each was its own draw in the lit pass, in every shadow cascade,
      // and again for the ghost and the fleet: ~670 lit draws and ~460 shadow
      // draws a cascade at medium. A node's primitives share its transform,
      // its picker slot and its visibility, and the colour is per vertex
      // anyway, so they merge into one mesh with nothing lost (56 nodes).
      const byNode = new Map<string, number[]>();
      for (let i = 0; i < model.primitives.length; i += 1) {
        const prim = model.primitives[i];
        const key = `${prim.nodeName ?? ''}|${prim.groupName ?? ''}`;
        const list = byNode.get(key);
        if (list) list.push(i);
        else byNode.set(key, [i]);
      }
      // #736 — every node of this scull shares one instance buffer, so
      // a frame uploads the whole boat (player, ghost, fleet) in one write.
      sceneryMeshPass.reserveInstanceGroup(prefix, byNode.size, SCULL_INSTANCES);
      let nodeIndex = 0;
      for (const members of byNode.values()) {
        const parts = members.map((m) => model.primitives[m]).filter((p) => p !== undefined);
        const prim = parts[0];
        if (!prim) continue;
        const i = nodeIndex;
        nodeIndex += 1;
        const id = `${prefix}:${i}`;
        // Each node is one picker slot (or none). Prefer the leaf node name
        // (e.g. `Torso_Spine_part`) and fall back to the articulated group
        // (`LeftOar`) when the loader only kept the latter.
        const slotKey = prim.nodeName ?? prim.groupName;
        const slot = slotKey ? classifyPaintSlot(slotKey) : undefined;
        const merged = mergeNodeGeometry(parts);
        // #1142 — blade, loom and stroke-coach coordinates for the shader.
        const pivotPoint: [number, number, number] | undefined = prim.pivotWorldMatrix
          ? [prim.pivotWorldMatrix[12] ?? 0, prim.pivotWorldMatrix[13] ?? 0, prim.pivotWorldMatrix[14] ?? 0]
          : undefined;
        const surface: BoatScullPrimitive['surface'] =
          slot === 'oarBlade' ? 'blade' : slotKey === STROKE_MONITOR_NODE ? 'monitor' : undefined;
        const nodeMatrix = prim.nodeWorldMatrix;
        const surfaceUvs = !nodeMatrix
          ? undefined
          : surface === 'blade' && pivotPoint
            ? bladeUvs(merged.positions, nodeMatrix, pivotPoint)
            : slot === 'oarShaft' && pivotPoint
              ? carbonUvs(merged.positions, nodeMatrix, pivotPoint)
              : surface === 'monitor'
                ? screenUvs(merged.positions, merged.normals, nodeMatrix)
                : undefined;
        // GLB primitives today ship one scalar baseColor per primitive; the
        // engine fans each out over its own vertices in one per-vertex buffer
        // so a palette change can rewrite the same bytes. Cached so a reset
        // to default is one writeBuffer with no second GLB fetch.
        const authoredColors = merged.colors;
        // Apply the initial appearance up-front so attach(..., { appearance })
        // skips a first-frame flash of the baked colour.
        const initialColors = slot && paint
          ? tintPrimitiveColors(authoredColors, slot, currentAppearance)
          : authoredColors;
        sceneryMeshPass.register({
          id,
          positions: merged.positions,
          normals: merged.normals,
          indices: merged.indices,
          baseColor: prim.baseColor,
          colors: initialColors,
          // #728 FR1 / #713: the player, the race ghost, the fleet.
          maxInstances: SCULL_INSTANCES,
          instanceGroup: { name: prefix, index: i },
          // #1187 FR3 — moves every frame: shadowed outside the static cache.
          dynamic: true,
          ...(surfaceUvs ? { uvs: surfaceUvs } : {}),
        });
        if (paint) boatScullMeshIds.push(id);
        // #1142 FR5 — the stroke coach's live screen.
        if (surface === 'monitor' && paint) {
          strokeMonitorMeshIds.push(id);
          if (strokeMonitorTexture) sceneryMeshPass.setAlbedo(id, strokeMonitorTexture);
        }
        const nodeWorld = mat4();
        if (prim.nodeWorldMatrix) {
          for (let k = 0; k < 16; k += 1) nodeWorld[k] = prim.nodeWorldMatrix[k];
        } else {
          mat4Identity(nodeWorld);
        }
        let pivotWorld: Mat4 | undefined;
        if (prim.pivotWorldMatrix) {
          pivotWorld = mat4();
          for (let k = 0; k < 16; k += 1) pivotWorld[k] = prim.pivotWorldMatrix[k];
        }
        out.push({
          id,
          nodeWorld,
          group: prim.groupName,
          pivotWorld,
          slot,
          nodeName: slotKey,
          ...(surface ? { surface } : {}),
          playerPainted: { model: mat4(), paint: undefined },
          authoredColors,
          visible: isCrewNodeVisible(slotKey, currentAppearance),
          instances: [],
          player: mat4(),
          ghost: scullInstance(),
          extraGhosts: Array.from({ length: MAX_EXTRA_GHOSTS }, () => scullInstance()),
          fleet: [],
          remoteFleet: [],
        });
      }
    }
  } catch { /* scull GLB load failed — the old baked boat remains as fallback */ }
  };
  const playerCrew: 'male' | 'female' = opts.crew === 'female' ? 'female' : 'male';
  await measureAttachAsync('crew', () => loadScull(playerCrew, BOAT_SCULL_PREFIX, boatScullPrimitives, true));
  // #713 D2a — the fleet rows both crews; the player's is already loaded.
  if (tierCaps.fleetCount > 0 && boatScullPrimitives.length > 0) {
    await loadScull(playerCrew === 'male' ? 'female' : 'male', BOAT_SCULL_ALT_PREFIX, boatScullAltPrimitives, false);
  }
  opts.onLoadPhase?.('crew', boatScullPrimitives.length > 0 ? 'done' : 'failed');

  // Scenery GLBs load lazily as the route progresses (see sceneryStreamPlan):
  // this fetches + registers one model on demand, returning whether it
  // registered. The streaming controller built after placement drives it from
  // the boat's distance, so distant scenery isn't fetched until the boat nears
  // it — no up-front burst that blocks the first frame or trips a host 503.
  //
  // #688 — the sceneryMeshPass's shadow-depth loop iterates every
  // registered mesh with instances; small props (buoys, flagpoles,
  // distance markers, bank railings) drop tiny, invisible-at-tier shadows
  // whose depth raster outweighs the visual benefit. Flag them here so
  // the pass skips them in `forEachActiveShadowCaster` while still
  // drawing them in the lit colour pass.
  const SHADOW_NEUTRAL_MODEL_IDS = new Set<string>([
    'a01-buoy-lane-sphere',
    'a02-buoy-turn-cylinder',
    'a07-distance-marker-post',
    'a11-bank-railing',
    'a12-regatta-flagpole',
  ]);
  type DecodedScenery = Awaited<ReturnType<typeof decoderPool.decode>>;
  /**
   * Fetch and decode one scenery GLB off-thread. Registration (the GPU
   * buffers) happens later, one model per frame (#726 FR5).
   */
  const loadSceneryModel = async (id: string): Promise<DecodedScenery & { lod1?: DecodedScenery; lod0_hq?: DecodedScenery }> => {
    // #725 FR9 — a distant silhouette (`…@far`, `…@mid`) is its kit model's GLB.
    const base = silhouetteBaseId(id);
    const url = assetUrl(`/assets/scenery/${sceneryFolderFor(base)}/${base}.glb`);
    const folder = sceneryFolderFor(base);
    const look: SceneryLook = folder === 'tier-e' ? 'vegetation' : folder === 'tier-f' ? 'tier-f' : 'none';
    // Decode + merge off-thread. Tier-E vegetation is lifted inside the
    // worker via `VEGETATION_ALBEDO_GAIN` (#847), tier-F distant landscape
    // via `TIER_F_ROCK_GAIN` and the shared `crownColour` on its leaf
    // vertices (#1132), so the main thread never touches the raw colour
    // buffer; the other tiers pass through unchanged.
    // #727 FR4 — and its LOD1 after, when the manifest lists one. An
    // LOD1 that fails to load only costs the distant cells their saving.
    // #908 — LOD1 is fetched AFTER LOD0, not alongside: each model took
    // two of the start loader's in-flight slots, pushing a short row past
    // the #287 host cap of ~20 to 503s and failed ids.
    const manifest = await loadSceneryManifest();
    const entry = manifest?.models[base];
    const hasLod = !!entry?.lod1;
    // #973 FR4 — HQ is loaded only on tiers whose cap enables it
    // (`drawSceneryHq`, high / extra-high), only for models the manifest
    // lists one for. Fetched sequentially AFTER LOD0 and LOD1 so the
    // first-frame path (`#908`) is unchanged.
    const hasHq = !!entry?.lod0_hq && tierCaps.drawSceneryHq;
    const decoded = await decoderPool.decode(id, url, look);
    const lod1 = hasLod
      ? await decoderPool
          .decode(`${id}.lod1`, assetUrl(`/assets/scenery/${folder}/${base}.lod1.glb`), look)
          .catch(() => undefined)
      : undefined;
    const lod0_hq = hasHq
      ? await decoderPool
          .decode(
            `${id}.lod0_hq`,
            assetUrl(`/assets/scenery/${folder}/${base}.lod0_hq.glb`),
            look,
          )
          .catch(() => undefined)
      : undefined;
    const out: DecodedScenery & { lod1?: DecodedScenery; lod0_hq?: DecodedScenery } = { ...decoded };
    if (lod1) out.lod1 = lod1;
    if (lod0_hq) out.lod0_hq = lod0_hq;
    return out;
  };
  /** #846 FR5 — kit albedo textures loaded for the models that name one; destroyed with the scene. */
  const kitTextures: GPUTexture[] = [];
  let kitTexturesReleased = false;
  const registerSceneryModel = (id: string, decoded: DecodedScenery & { lod1?: DecodedScenery; lod0_hq?: DecodedScenery }, revealAt?: number): void => {
    // #846 FR5 — a model whose material points at a texture draws with it
    // once it has loaded; until then (and if it never does) its flat colour.
    if (decoded.albedo) {
      const glbUrl = assetUrl(`/assets/scenery/${sceneryFolderFor(silhouetteBaseId(id))}/${silhouetteBaseId(id)}.glb`);
      void loadKitAlbedo(device, glbUrl, decoded.albedo).then((texture) => {
        if (!texture) return;
        if (kitTexturesReleased) {
          texture.destroy();
          return;
        }
        kitTextures.push(texture);
        sceneryMeshPass.setAlbedo(id, texture);
      });
    }
    sceneryMeshPass.register({
      id,
      positions: decoded.positions,
      normals: decoded.normals,
      indices: decoded.indices,
      colors: decoded.colors,
      // #846 FR5 / #847 FR3 — UVs for a textured model, leaf codes for a tree.
      ...(decoded.albedo || sceneryFolderFor(id) === 'tier-e' ? { uvs: decoded.uvs } : {}),
      ...(decoded.albedo ? { textured: true } : {}),
      baseColor: decoded.baseColor,
      maxInstances: COURSE_FURNITURE_MAX_INSTANCES,
      castsShadow: !SHADOW_NEUTRAL_MODEL_IDS.has(id) && sceneryCastsShadowFor(id),
      // #727 FR1/FR2 — drawn only where in view, and per shadow cascade.
      cullCellMetres: INSTANCE_CELL_METRES,
      // #725 FR7 — small detail and kit trees only near the camera.
      drawDistanceMetres: sceneryDrawDistanceFor(id),
      shadowDistanceMetres: sceneryShadowDistanceFor(id),
      ...(revealAt !== undefined ? { revealAt } : {}),
      // #727 FR4 — drawn for the cells beyond 120 m.
      ...(decoded.lod1
        ? {
            lod1: {
              positions: decoded.lod1.positions,
              normals: decoded.lod1.normals,
              indices: decoded.lod1.indices,
              colors: decoded.lod1.colors,
              ...(sceneryFolderFor(id) === 'tier-e' ? { uvs: decoded.lod1.uvs } : {}),
            },
          }
        : {}),
      // #973 FR5 — drawn for the cells inside 40 m on high / extra-high.
      ...(decoded.lod0_hq
        ? {
            hqCastsShadow: tierCaps.shadowSceneryHq,
            lod0_hq: {
              positions: decoded.lod0_hq.positions,
              normals: decoded.lod0_hq.normals,
              indices: decoded.lod0_hq.indices,
              colors: decoded.lod0_hq.colors,
              ...(sceneryFolderFor(id) === 'tier-e' ? { uvs: decoded.lod0_hq.uvs } : {}),
            },
          }
        : {}),
    });
  };


  const shadowTelemetry: ShadowTelemetry = telemetry.shadows as ShadowTelemetry;
  const shadowStagePending = createShadowStage({
    device,
    atlas,
    scenePools,
    // #1187 FR3 — static casters drawn once per cascade and reused.
    staticCache: true,
    // #890 FR3 — buildings pool retired; their shadow caster is the
    // kit-mesh pass, handled by the sceneryMeshPass depth path below.
    charactersMesh,
    boatPass,
    telemetry: shadowTelemetry,
    bankCurve: waterCurve,
    bankEdgesForProgress: stripEdgesForProgress,
    bankFootprint,
    bankLandSide: routeLandSide,
    bankReliefForProgress: routeRelief,
    // #591-fu P1c: tier-gated flora + GLB-scenery shadow casters. Each
    // input stays null below medium so the depth stage adds nothing on
    // basic/low; at medium+ the stage picks up every solid-flora pool
    // and every registered GLB mesh (populated asynchronously as scenery
    // GLBs load) and renders their depth into the cascade atlas.
    // #623 Phase 1 — the procedural solid-flora pool is retired, so
    // the kit-tree GLB path (gated by `castSceneryShadows`) is the only
    // scenery depth caster.
    sceneryMeshPass: tierCaps.castSceneryShadows ? sceneryMeshPass : null,
    // #577 D10a scaled — fleet shadow casts land on medium / high /
    // extra-high. On basic the fleet is already absent (fleetCount=0);
    // on low it renders but the depth path stays off.
    castFleetShadows: tierCaps.castFleetShadows,
  });

  const shadowResources = {
    uniforms: shadowUniformsBuf,
    atlasView: atlas.view,
    cmpSampler: shadowCmpSampler,
  };
  sceneryMeshPass.setShadow(shadowResources);
  // Biome-density grass modulation (#496 Phase 2). Default to the route's
  // dominant profile when the adapter supplied one; strength scales with
  // the actual device tier, respecting the `__VIRTUALROW_SHADER_GRASS`
  // kill switch the React scene also honours — see `shaderGrass.ts`.
  // #496 FR3 / AC5: biome mapping lives in `plan/grassDensityPlan.ts`.
  // The adapter passes a `dominantProfile` picked by the same mapping, so
  // the renderer defers to it; the plan module is the source of truth,
  // and when the adapter omits it we fall through to the plan's default.
  const explicitProfile = isSceneryRoute(opts.route)
    ? (opts.route.dominantProfile as SceneryProfile | undefined)
    : undefined;
  const bankGrassProfile: SceneryProfile = explicitProfile ?? dominantGrassProfile(null);
  const bankGrassStrength = shaderGrassStrengthFor((opts.tier ?? 'medium') as PerformanceMode);
  const bankPassPending = createBankPass({
    device,
    format,
    frameUniforms,
    lightingUniforms,
    shadow: shadowResources,
    curve: waterCurve,
    edgesForProgress: stripEdgesForProgress,
    footprint: bankFootprint,
    grass: { profile: bankGrassProfile, strength: bankGrassStrength },
    season,
    landSide: routeLandSide,
    reliefForProgress: routeRelief,
    // #764 FR1/FR2 — the ground takes the map's land cover where it is known.
    ...(isSceneryRoute(opts.route) && opts.route.landCover ? { landCover: opts.route.landCover } : {}),
    // #745 FR2 — a shore round each drawn lake, open where the ribbon runs out.
    ...(useLakePolygonWater
      ? {
        lakes: polygonLakes,
        lakeShoreOnWater: (x: number, z: number) => routeWater.contains(x, z) || (drawnLakeWater?.(x, z) ?? false),
      }
      : {}),
    ...(isSceneryRoute(opts.route) && opts.route.profileForProgress
      ? { profileForProgress: opts.route.profileForProgress }
      : {}),
    ...(isSceneryRoute(opts.route) && opts.route.shoreForProgress
      ? { shoreForProgress: opts.route.shoreForProgress }
      : {}),
  });
  // #493 Phase 3b — if the enrichment carried lake polygons AND the kill
  // switch isn't disabled, draw polygon water in place of the strip. The
  // strip stays wired so a route whose enrichment lacks polygons (rivers,
  // offline fallbacks) renders exactly as before.
  const polygonWaterPassPending = useLakePolygonWater
    ? createWaterPolygonPass({
        device,
        format,
        frameUniforms,
        lightingUniforms,
        shadow: shadowResources,
        polygons: polygonLakes,
      })
    : Promise.resolve(null);
  // #493 AC6 follow-up — publish the polygon-water render telemetry so a
  // Playwright smoke can tell the polygon path from the ribbon fallback
  // without reaching into the engine. `fallback` is true when the kill
  // switch disabled polygon water OR there were no polygons to draw AT
  // ALL — in both cases the ribbon pass is wired below.
  publishPolygonWaterTelemetry(
    summarisePolygonWater(polygonLakes, tierCaps.polygonWaterMaxVertices, !useLakePolygonWater),
  );
  // #493 Phase 3d — debug overlay of the detected shoreline / islands /
  // on-land samples, toggled from `DebugPanel.svelte` via the global
  // `__VIRTUALROW_WATER_DEBUG` flag. The pass is only built when the
  // flag is on AND there is something to draw.
  const onLandSamples = isSceneryRoute(opts.route) && opts.route.onLandSamples
    ? opts.route.onLandSamples
    : [];
  // #745 FR3 — the river guides (centreline, water edges) join the
  // overlay on any route with a curve.
  const waterDebugPassPending = isWaterDebugEnabled() && (polygonLakes.length > 0 || onLandSamples.length > 0 || hasRouteCurve)
    ? createWaterDebugPass({
        device,
        format,
        frameUniforms,
        input: {
          shorelines: polygonLakes.map((p) => p.outer),
          islands: polygonLakes.flatMap((p) => p.holes),
          onLandSamples,
          ...(hasRouteCurve
            ? { riverGuides: buildRiverGuides(waterCurve, { edgesForProgress: stripEdgesForProgress }) }
            : {}),
        },
      })
    : Promise.resolve(null);
  // Publish the summary so the DebugPanel can render it (AC23). We use
  // the enrichment-fed summary when the adapter provided one; otherwise
  // publish zeros so the overlay still has a shape to read.
  publishWaterDetectionSummary(
    isSceneryRoute(opts.route) && opts.route.waterDetectionSummary
      ? opts.route.waterDetectionSummary
      : EMPTY_WATER_DETECTION_SUMMARY,
  );
  // Polygon tessellation can be empty (all rings clipped away or
  // malformed); fall back to the strip rather than drop water entirely.
  const waterPassPending = polygonWaterPassPending.then(
    (polygonWater) =>
      polygonWater ??
      createWaterPass({
        device,
        format,
        frameUniforms,
        lightingUniforms,
        fxUniforms: waterFxUniforms,
        shadow: shadowResources,
        curve: waterCurve,
        edgesForProgress: stripEdgesForProgress,
      }),
  );
  // #890 FR3 — the buildings pass has been retired; its draw is now one
  // of the kit-mesh instanced draws in `sceneryMeshPass`.
  const cloudsPassPending = tierCaps.drawClouds
    ? createCloudsPass({ device, format, frameUniforms, lightingUniforms })
    : Promise.resolve(null);
  // #574 rain overlay: on only when the tier allows it AND the dev has
  // flipped `window.__VIRTUALROW_RAIN=true` (so a mobile ride isn't
  // soaked by default). Follow-up: wire to real weather data.
  const rainEnabled =
    tierCaps.drawRainOverlay &&
    !!(globalThis as unknown as { window?: { __VIRTUALROW_RAIN?: boolean } }).window
      ?.__VIRTUALROW_RAIN;
  const rainPassPending = rainEnabled
    ? createRainOverlayPass({ device, format, frameUniforms })
    : Promise.resolve(null);
  // #571 — hull wake foam. Shared state lives here; the ride loop below
  // calls `updateWake` each frame, and the pass uploads the pool to its
  // storage buffer before drawing.
  const wakeState = createWakeState();
  const wakePassPending = tierCaps.drawWakeParticles
    ? createWakeParticlesPass({ device, format, frameUniforms, wakeState })
    : Promise.resolve(null);
  // #571 oar-blade splash: shared CPU state + a billboard pass. The
  // update loop below detects the catch (phase 0) and finish (phase 0.5)
  // crossings and bursts particles at both blade tips.
  const oarSplashState = createOarSplashState();
  const oarSplashPassPending = tierCaps.drawOarSplash
    ? createOarSplashPass({ device, format, frameUniforms, state: oarSplashState })
    : Promise.resolve(null);
  // #1164 — puddle ring decals at each extraction, shared by every boat.
  // Gated by the same tier cap as the short-lived oar-splash pass.
  const puddleState = createPuddleDecalState();
  const puddlePassPending = tierCaps.drawOarSplash
    ? createPuddleDecalsPass({ device, format, frameUniforms, state: puddleState })
    : Promise.resolve(null);

  const postCaps: PostFxCaps = {
    bloom: tierCaps.drawBloom,
    tone: true,
    vignette: tierCaps.drawVignette,
    lut: tierCaps.drawLut,
    ssao: tierCaps.drawSsao,
    dof:
      tierCaps.drawDof &&
      !!(globalThis as unknown as { window?: { __VIRTUALROW_POSTFX_DOF?: boolean } }).window
        ?.__VIRTUALROW_POSTFX_DOF,
    autoExposure: tierCaps.drawAutoExposure,
    chromaticAberration: chromaticAberrationEnabled(tierCaps),
    // #731 FR3 / FR6 — FXAA on basic and low; MSAA on medium and high;
    // both on extra-high.
    fxaa: postFxaaFor(tierCaps.antialias),
  };
  const [
    shadowStage,
    skyPass,
    bankPass,
    waterDebugPass,
    waterPass,
    cloudsPass,
    rainPass,
    wakePass,
    oarSplashPass,
    puddlePass,
    postFx,
  ] = await measureAttachAsync('pipelines', () => Promise.all([
    shadowStagePending,
    createSkyPass({ device, format, frameUniforms, lightingUniforms, skyUniforms }),
    bankPassPending,
    waterDebugPassPending,
    waterPassPending,
    cloudsPassPending,
    rainPassPending,
    wakePassPending,
    oarSplashPassPending,
    puddlePassPending,
    createPostFx({ device, sceneFormat: format, outputFormat, caps: postCaps }),
  ]));
  const msaaResolvePass = msaaTargets ? await createMsaaResolvePass(device) : null;
  msaaResolvePass?.setTargets({
    sceneView: sceneTexture.createView(),
    msaaDepthTexture: msaaTargets!.depth,
    depthView: depthTexture.createView(),
  });
  postFx.setInputs({
    sceneView: sceneTexture.createView(),
    sceneTexture,
    depthView: depthTexture.createView(),
    width: pixelWidth,
    height: pixelHeight,
  });
  telemetry.surface.cssWidth = width;
  telemetry.surface.cssHeight = height;
  telemetry.surface.devicePixelRatio = devicePixelRatioNow();
  telemetry.surface.scale = initialBacking.scale;
  telemetry.surface.width = pixelWidth;
  telemetry.surface.height = pixelHeight;
  telemetry.surface.antialias = surfaceCaps.antialias;

  // #894 FR4 — at extra-high the river water reflects what is drawn before
  // it (bank, buildings, sprite flora): a capture of the frame so far runs
  // just ahead of it. Lake polygons keep the sky reflection.
  const reflectingWater = 'setReflectionInputs' in waterPass ? (waterPass as WaterPass) : null;
  const ssrTargets = (w: number, h: number) => ({
    colour: msaaTargets?.colour ?? sceneTexture,
    depth: msaaTargets?.depth ?? depthTexture,
    width: w,
    height: h,
  });
  const waterSsrCapture =
    tierCaps.drawWaterSsr && reflectingWater
      ? await createWaterSsrCapturePass(device, format, !!msaaTargets, ssrTargets(pixelWidth, pixelHeight), (c, d) =>
          reflectingWater.setReflectionInputs(c, d),
        )
      : null;

  const passes: Pass[] = [
    shadowStage,
    skyPass,
    ...(cloudsPass ? [cloudsPass] : []),
    bankPass,
    sceneryPass,
    ...(waterSsrCapture ? [waterSsrCapture] : []),
    waterPass,
    ...(waterDebugPass ? [waterDebugPass] : []),
    boatPass,
    sceneryMeshPass,
    ...(rainPass ? [rainPass] : []),
    ...(wakePass ? [wakePass] : []),
    ...(oarSplashPass ? [oarSplashPass] : []),
    ...(puddlePass ? [puddlePass] : []),
    ...(msaaResolvePass ? [msaaResolvePass] : []),
    postFx.pass,
  ];
  // #584 AC3: GPU frame-time timer. null on adapters without `timestamp-query`
  // (CI's SwiftShader among them), where gpuMs stays 0 and the frame is
  // unchanged.
  const gpuTimer = createGpuFrameTimer(device);
  const graph: FrameGraph = createFrameGraph(passes, gpuTimer);

  const frame: FrameUniforms = {
    view: mat4Identity(mat4()),
    proj: mat4(),
    viewProj: mat4(),
    camPos: vec3(0, 2.6, 7),
    sunDir: vec3(0.3, 0.8, 0.5),
    fog: new Float32Array([0.001, 0.0005, 0, 0]),
    time: 0,
    // #567 "Animated cloud flow": prevailing wind in UV / second. Slightly
    // livelier than the pre-#567 hard-coded (0.012, 0.004) so the sky reads
    // as a moving overcast rather than a static backdrop. Direction has a
    // small bias so the two components aren't equal — looks like real wind
    // rather than a diagonal sweep.
    wind: new Float32Array([0.018, 0.006]),
  };
  // #596 follow-up: the view-distance axis also shapes the fog curtain, so a
  // wider distance tier reveals the longer sprout window instead of ending in
  // fog, and a narrower one pulls the curtain in. Scales both density terms by
  // one factor; medium/undefined leaves the baseline untouched.
  const fogScale = fogDistanceScaleFor(opts.distanceTier ?? opts.tier);
  const baseFogNear = frame.fog[0];
  const baseFogFar = frame.fog[1];
  frame.fog[0] = baseFogNear * fogScale;
  frame.fog[1] = baseFogFar * fogScale;

  // #730 VP-12 — the rower's conditions. One function writes everything a
  // condition touches, at attach and on every live switch: the sun (which
  // the shadow cascades read from `frame.sunDir` each frame, FR3), the fog
  // density, the lighting block the sky / clouds / water / bank read, the
  // post-fx exposure, and the `__ROWER3D_CONDITIONS` telemetry (FR5).
  const lightingScratch = new Float32Array(32);
  const applyLighting = (chosen: FrameLighting): void => {
    // #893 FR3 — the preset under the real sun, when the shell knows it.
    const preset = opts.sun ? withRealSun(chosen, opts.sun) : chosen;
    // #893 — at medium and up the sky colours come from the Hosek-Wilkie
    // model for the preset's sun, and the fog scatters by wavelength.
    const l = tierCaps.drawSkyModel ? atmosphereLighting(preset) : preset;
    if (tierCaps.drawSkyModel) {
      const { scale, clearSky } = skyModelExposure(preset);
      const elevation = Math.asin(Math.max(-1, Math.min(1, l.sunDir[1] / (Math.hypot(l.sunDir[0], l.sunDir[1], l.sunDir[2]) || 1))));
      packSkyUniform(skyScratch, skyModelStateFor(elevation), scale, clearSky);
    } else {
      packSkyUniform(skyScratch, null, 0, 0);
    }
    device.queue.writeBuffer(skyUniforms, 0, skyScratch as BufferSource);
    frame.fog[3] = tierCaps.drawSkyModel ? 1 : 0;
    frame.sunDir[0] = l.sunDir[0];
    frame.sunDir[1] = l.sunDir[1];
    frame.sunDir[2] = l.sunDir[2];
    frame.fog[0] = baseFogNear * fogScale * l.fogDensityScale;
    frame.fog[1] = baseFogFar * fogScale * l.fogDensityScale;
    packFrameLighting(l, lightingScratch);
    device.queue.writeBuffer(lightingUniforms, 0, lightingScratch as BufferSource);
    postFx.setExposureBias(l.exposureBias);
    // #846 FR9 — windows light up toward evening. Routed through the kit
    // mesh pass (#890 FR3) so the dusk glow applies to d-osm-* instances
    // whose vertices carry the kit's sentinel glass colour.
    sceneryMeshPass.setWindowGlow(windowGlowForHour(l.name === 'default' ? CONDITIONS_HOUR.midday : CONDITIONS_HOUR[l.name]));
    const t = telemetry.conditions;
    t.name = l.name;
    t.sunElevationDeg = l.sunElevationDeg;
    t.sunAzimuthDeg = l.sunAzimuthDeg;
    t.sunDir = [...l.sunDir];
    t.sunDisc = l.sunDisc;
    t.cloudCover = l.cloudCover;
    t.shadowStrength = l.shadowStrength;
    t.exposureBias = l.exposureBias;
    t.fogDensityScale = l.fogDensityScale;
    t.skyZenith = [...l.skyZenith];
    t.skyHorizon = [...l.skyHorizonCool];
  };
  applyLighting(conditionsToFrameLighting(opts.conditions));

  // #1146 FR1/FR5 — the water state: wind in the scenery, wave slope and
  // chop on the water, spray off the blades. One function writes all of it,
  // at attach and on `setWaterState`.
  const applyWaterState = (state: WaterState): void => {
    const p = waterStateParams(state);
    frame.windStrength = p.windStrength;
    frame.waveScale = p.waveSlopeScale;
    frame.chopScale = p.chopScale;
    sceneryMeshPass.setWindStrength(p.windStrength);
    oarSplashState.sprayScale = p.sprayScale;
    const t = telemetry.waterState;
    t.name = state;
    t.windStrength = p.windStrength;
    t.waveScale = p.waveSlopeScale;
    t.chopScale = p.chopScale;
    t.sprayScale = p.sprayScale;
  };
  applyWaterState(isWaterState(opts.waterState) ? opts.waterState : DEFAULT_WATER_STATE);

  const routeCurve = waterCurve;
  const curveLength = routeCurve.approximateLength(32);
  const totalDistanceMeters =
    isSceneryRoute(opts.route) && typeof opts.route.totalDistanceMeters === 'number'
      ? Math.max(1, opts.route.totalDistanceMeters)
      : Math.max(1, curveLength);
  telemetry.route.hasCurve = true;
  telemetry.route.totalDistance = totalDistanceMeters;
  telemetry.route.curveLength = curveLength;
  telemetry.route.selfParallel = parallelLegs.selfParallel;

  // #685 wire-up — compose per-route extras from the three sources
  // (`composePlacementsForRoute`): tier-r llm-cad (fetched from the
  // served registry, empty today until #449 populates it), hand-
  // authored `ROUTE_EXTRAS` (via `routeExtras`), synthetic bridges
  // from the route's OSM crossings. The winning source feeds
  // `placeFurniture` as its `extras` list; the function stays purely
  // generic otherwise. The fetch resolves to an empty registry on a
  // 404 / parse failure / network error so the engine still boots.
  const placementsRegistry: RoutePlacementsRegistry = await fetchRoutePlacementsRegistry(
    assetUrl('').replace(/\/$/, ''),
  );
  const routeCrossings = isSceneryRoute(opts.route) && opts.route.crossings
    ? (opts.route.crossings as readonly { progress: number; kind: BridgeKind }[])
    : [];
  const syntheticExtras = synthesisePlacementsForRoute({
    routeId: opts.routeId,
    crossings: routeCrossings,
  });
  const handAuthoredExtras = routeExtras(opts.routeId);
  const composed = composePlacementsForRoute({
    routeId: opts.routeId,
    courseId: isSceneryRoute(opts.route) ? opts.route.courseId : undefined,
    routeMeters: totalDistanceMeters,
    tierR: placementsRegistry,
    routeGeometry: isSceneryRoute(opts.route) && opts.route.courseOrigin && opts.route.curvePoints
      ? { origin: opts.route.courseOrigin, curvePoints: opts.route.curvePoints }
      : null,
    handAuthored: handAuthoredExtras,
    synthetic: syntheticExtras,
  });
  // Normalise composed items back into the `Furniture` shape
  // `placeFurniture` accepts. Hand-authored items already carry a
  // `kind`; the tier-r / synthetic paths map the centreline flag onto
  // the `'span'` kind and anything else onto `'furniture'`.
  const composedFurniture: Furniture[] = composed.map((p) => {
    // Resolve back to the hand-authored kind if the source was hand-
    // authored (so bridges stay `'span'` on the Charles author plot).
    const handMatch = handAuthoredExtras.find(
      (h) => h.id === p.modelId && Math.abs(h.progress - p.progress) < 1e-6,
    );
    const kind = handMatch?.kind ?? (p.bankSide === 'centre' ? 'span' : 'furniture');
    const side: 'left' | 'right' = p.bankSide === 'right' ? 'right' : 'left';
    // #909 — carry the tier-r registry's `lateralOffsetMeters`,
    // `orientationDegrees` (→ `rotationY`) and `scale` through to
    // `placeFurniture`. Spans ignore the three (a bridge is still fitted
    // to the river by `placeSpan`); bank items honour them.
    return {
      id: p.modelId as SceneryModelId,
      progress: p.progress,
      side,
      kind,
      ...(kind !== 'span' && typeof p.lateralOffsetMeters === 'number'
        ? { lateralOffsetMeters: p.lateralOffsetMeters }
        : {}),
      ...(kind !== 'span' && typeof p.rotationY === 'number'
        ? { rotationY: p.rotationY }
        : {}),
      ...(kind !== 'span' && p.scale !== 1 ? { scale: p.scale } : {}),
    };
  });

  // #1183 FR4 — the finish line the water paints its red/white band before.
  const finishLineFx = finishLineFor(routeCurve);
  const furniture: FurniturePlacement[] = placeFurniture({
    curve: routeCurve,
    routeMeters: totalDistanceMeters,
    shoreHalfWidth: (progress, side) => {
      if (!waterEdgesForProgress) return 10;
      const edges = waterEdgesForProgress(progress);
      return side === 'left' ? edges.left : edges.right;
    },
    routeId: opts.routeId,
    extras: composedFurniture,
  });
  const byModel = new Map<SceneryModelId, Mat4[]>();
  for (const model of COURSE_FURNITURE_MODELS) byModel.set(model, []);
  // #1183 D3 — the start, finish and distance buoys' colours, by instance.
  const furnitureTints = new Map<Mat4, readonly [number, number, number]>();
  const ASSET_SCALE = 0.001;
  for (const place of furniture) {
    // #742 FR3 — bank furniture on another leg's water is not placed.
    // Spans and buoys belong on the water.
    if (place.kind === 'furniture' && rejectOnWater.contains(place.position[0], place.position[2])) {
      rejectedOnWater += 1;
      continue;
    }
    const trs = mat4();
    const rot = mat4();
    const t = mat4();
    mat4FromRotationY(rot, place.rotationY);
    // #724 — spans carry the scale that fits them to the river.
    const k = ASSET_SCALE * (place.scale ?? 1);
    // #1183 — a gantry beam tile also stretches along its own X axis.
    const kx = k * (place.scaleX ?? 1);
    rot[0] *= kx; rot[1] *= kx; rot[2] *= kx;
    rot[4] *= k; rot[5] *= k; rot[6] *= k;
    rot[8] *= k; rot[9] *= k; rot[10] *= k;
    mat4Identity(t);
    t[12] = place.position[0];
    t[13] = place.position[1];
    t[14] = place.position[2];
    mat4Multiply(trs, t, rot);
    // #449 AC9 — a generated tier-r model is not in the course-furniture
    // list; it gets its own entry rather than being dropped.
    let placed = byModel.get(place.id);
    if (!placed) {
      placed = [];
      byModel.set(place.id, placed);
    }
    placed.push(trs);
    if (place.tint) furnitureTints.set(trs, place.tint);
  }
  // #909 AC2 / #449 AC9 — publish the composed placements with their
  // resolved world positions, so a spec can check a tier-r model's
  // placed distance along the course matches the registry's authored
  // `distanceAlongRouteMeters`. Match by (modelId, progress): the
  // furniture list keeps the extras in order, modulo spans that could
  // not fit, so an epsilon match is robust and side-insensitive.
  telemetry.scenery.composed = composed
    .map((p) => {
      const match = furniture.find(
        (f) => f.id === (p.modelId as SceneryModelId) && Math.abs(f.progress - p.progress) < 1e-6,
      );
      if (!match) return null;
      return {
        modelId: p.modelId,
        source: p.source,
        side: p.bankSide,
        kind: match.kind,
        progress: p.progress,
        x: match.position[0],
        z: match.position[2],
        distanceAlongRouteMeters:
          typeof p.distanceAlongRouteMeters === 'number'
            ? p.distanceAlongRouteMeters
            : null,
        lateralOffsetMeters:
          typeof p.lateralOffsetMeters === 'number' ? p.lateralOffsetMeters : null,
        placement: match.placement,
        distanceToWaterlineMeters: match.distanceToWaterlineMeters,
      };
    })
    .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
  // #753 FR1 — a turn buoy at each stake, at water level, the same scale as
  // the lane buoys. It sits off the racing line: the line is an arc round it.
  for (const stake of turnBuoysOf(opts.route)) {
    const trs = mat4();
    mat4Identity(trs);
    trs[0] = ASSET_SCALE; trs[5] = ASSET_SCALE; trs[10] = ASSET_SCALE;
    trs[12] = stake.x;
    trs[14] = stake.z;
    byModel.get('a02-buoy-turn-cylinder')?.push(trs);
  }
  // #1033 — one turning buoy in each half-disc; the scull loops round it
  // (`basinTurn.ts`). Reuses the a02 turn-buoy kit model.
  for (const buoy of basinBuoyPlacements) {
    const trs = mat4();
    mat4Identity(trs);
    trs[0] = ASSET_SCALE; trs[5] = ASSET_SCALE; trs[10] = ASSET_SCALE;
    trs[12] = buoy[0];
    trs[14] = buoy[2];
    byModel.get('a02-buoy-turn-cylinder')?.push(trs);
  }
  // Combine course-furniture + GLB-scenery instance transforms into one map,
  // keyed by model id. #723 FR5: when a model id appears in BOTH the
  // course-furniture output (byModel) and the route's generated groups
  // (sceneryGlbList), their instances are CONCATENATED rather than
  // overwritten — before, `.set` here silently wiped the finish tower,
  // boathouse and distance posts whenever a route group for the same id
  // came in through `composePlacementsForRoute`.
  const courseFurnitureInstanceMats = new Map<string, Mat4[]>(byModel);
  const routeGlbInstanceMats = new Map<string, Mat4[]>();
  for (const group of sceneryGlbList) {
    const mats: Mat4[] = [];
    // #742 FR3 — bridges and buoys belong on the water; any other model
    // well inside some part of the route's water is not placed.
    const onWaterByDesign = group.id in BRIDGE_SPANS || group.id.includes('buoy');
    for (const inst of group.instances) {
      if (!onWaterByDesign && rejectOnWater.contains(inst.position[0], inst.position[2], GLB_WATER_MARGIN_METRES)) {
        rejectedOnWater += 1;
        continue;
      }
      const trs = mat4();
      const rot = mat4();
      const t = mat4();
      mat4FromRotationY(rot, inst.rotationY);
      // #890 FR3 — a kit building scales its XZ to the real footprint
      // (`scaleXZ`) and its height within the band's authored range
      // (`scaleY`), both applied on top of the rotation so a tilted
      // footprint stretches along its own axes. When either is absent the
      // uniform `scale` wins, matching every other scenery group.
      const sx = inst.scaleXZ ? inst.scaleXZ[0] : inst.scale;
      const sy = inst.scaleY ?? inst.scale;
      const sz = inst.scaleXZ ? inst.scaleXZ[1] : inst.scale;
      rot[0] *= sx; rot[1] *= sx; rot[2] *= sx;
      rot[4] *= sy; rot[5] *= sy; rot[6] *= sy;
      rot[8] *= sz; rot[9] *= sz; rot[10] *= sz;
      mat4Identity(t);
      t[12] = inst.position[0];
      t[13] = inst.position[1];
      t[14] = inst.position[2];
      mat4Multiply(trs, t, rot);
      mats.push(trs);
    }
    routeGlbInstanceMats.set(group.id, mats);
  }
  // #724 VP-06 FR4 — every bridge span in the scene, so the camera can
  // stay under its deck: the hand-authored/composed spans with their fitted
  // headroom, and the route's own bridge GLBs (OSM crossings, landmarks),
  // whose headroom is read from the opening over the camera.
  const bridgeSpans: SpanCeilingSource[] = [
    ...furniture
      .filter((place) => place.kind === 'span')
      .map((place) => ({
        id: place.id,
        position: place.position,
        rotationY: place.rotationY,
        scale: place.scale ?? 1,
        ceiling: place.ceiling,
      })),
    ...sceneryGlbList
      .filter((group) => group.id in BRIDGE_SPANS)
      .flatMap((group) => group.instances.map((inst) => ({
        id: group.id,
        position: inst.position,
        rotationY: inst.rotationY,
        scale: inst.scale / ASSET_SCALE,
      }))),
  ];
  telemetry.route.rejectedOnWater = rejectedOnWater;
  telemetry.route.spans = bridgeSpans.map((span) => ({
    id: span.id,
    x: span.position[0],
    z: span.position[2],
    rotationY: span.rotationY,
    scale: span.scale,
    ceiling: span.ceiling ?? null,
  }));
  const ceilingAt = (x: number, z: number): number => spanCeilingAt(bridgeSpans, x, z);
  /**
   * #725 FR9 — a distant silhouette is drawn in the sky's colour, darker by
   * its row's strength, instead of hazed away (`haze` < 0 in the mesh pass).
   */
  const sceneryInstancesFor = (id: string): SceneryInstance[] => {
    const mats = sceneryInstanceMats.get(id) ?? [];
    if (furnitureTints.size > 0 && mats.some((m) => furnitureTints.has(m))) {
      return mats.map((model) => {
        const tint = furnitureTints.get(model);
        return tint ? { model, tint: [tint[0], tint[1], tint[2], 1] as const } : model;
      });
    }
    const row = silhouetteRowOf(id);
    if (row) return mats.map((model) => ({ model, haze: -SILHOUETTE_STRENGTH[row] }));
    // #942 — d-osm kit buildings carry a per-instance multiplicative tint so
    // neighbouring instances of one kit entry don't all share a GLB's
    // authored colour. Keyed off the instance's footprint centre so the
    // same building wears the same colour on every ride (NFR3-stable).
    // Negative `tint.a` is the shader's signal (sceneryMesh.wgsl).
    if (id.startsWith('d-osm-')) {
      return mats.map((model) => {
        const tint = osmBuildingTintFor(buildingIdFor({ x: model[12], z: model[14] }));
        return {
          model,
          tint: [tint.rgb[0], tint.rgb[1], tint.rgb[2], -tint.strength] as const,
        };
      });
    }
    return mats;
  };
  const sceneryInstanceMats = mergeSceneryInstances([
    courseFurnitureInstanceMats,
    routeGlbInstanceMats,
  ]);

  // Progressive loading plan: sample the route for along-route distances, work
  // out where each model first appears, and load models as the boat comes
  // within the look-ahead window (driven from the frame loop below).
  const SCENERY_STREAM_SAMPLES = 128;
  const SCENERY_MAX_PER_TICK = 3;
  const streamSamples: CurveDistanceSample[] = [];
  for (let i = 0; i <= SCENERY_STREAM_SAMPLES; i += 1) {
    const p = i / SCENERY_STREAM_SAMPLES;
    const cp = routeCurve.sample(p);
    streamSamples.push({
      position: [cp.position[0], cp.position[1], cp.position[2]],
      distanceMeters: p * totalDistanceMeters,
    });
  }
  const sceneryPlan = planSceneryStream(
    [...sceneryInstanceMats].map(([id, mats]) => ({
      id,
      instancePositions: mats.map((m) => [m[12], m[13], m[14]] as [number, number, number]),
    })),
    streamSamples,
  );
  const sceneryLoaded = new Set<string>();
  // #1189 FR6 — reveal visibility reads each model's instanceXZ at register.
  // Populated from the plan so the registration path is O(1) per model.
  const entryById = new Map<string, SceneryStreamEntry>();
  for (const entry of sceneryPlan) entryById.set(entry.id, entry);
  // #761 — scenery clearance from the centreline, re-measured whenever a
  // model is registered (instances are static once drawn). Test mode only.
  const sceneryClearance = emptySceneryClearance();
  let sceneryClearanceMeasuredAt = -1;
  const sceneryFailed = (id: string): boolean => telemetry.scenery.failedIds.includes(id);
  const sceneryLoading = new Set<string>();
  const sceneryRegistrations = createRegistrationQueue<{ id: string; decoded: DecodedScenery }>();
  // #726 FR2 — the window follows the boat's speed (the previous frame's).
  let streamSpeedMps = 0;
  // #736 FR2 — the planner asks both sets directly, no merged copy a frame.
  const sceneryKnown = { has: (id: string) => sceneryLoaded.has(id) || sceneryLoading.has(id) };
  let lastStream: StreamLook | null = null;
  const streamScenery = (boatDistanceMeters: number, loop: boolean): void => {
    const lookahead = streamLookaheadMeters(streamSpeedMps);
    // #736 FR2 — nothing in flight and the boat barely moved: same answer.
    if (!streamNeedsRecheck(lastStream, boatDistanceMeters, lookahead, loop, sceneryLoading.size > 0)) return;
    if (lastStream) {
      lastStream.meters = boatDistanceMeters;
      lastStream.horizon = boatDistanceMeters + lookahead;
      lastStream.loop = loop;
    } else {
      lastStream = { meters: boatDistanceMeters, horizon: boatDistanceMeters + lookahead, loop };
    }
    const pending = sceneryModelsToLoad(
      sceneryPlan,
      sceneryKnown,
      boatDistanceMeters,
      lookahead,
      SCENERY_MAX_PER_TICK,
      // #647 FR6 — looping walks the stream plan torus-style so the first
      // tiles of the route are already loaded when the boat crosses the seam.
      loop ? { loopRouteMeters: totalDistanceMeters } : undefined,
    );
    // #727 FR3 — free the models the boat has left behind. A looping row
    // comes back to them, so it keeps everything.
    if (!loop) {
      const gone = sceneryModelsToUnload(
        sceneryPlan,
        sceneryLoaded,
        boatDistanceMeters,
        lookahead,
        boatPlacement.world[0],
        boatPlacement.world[2],
      );
      for (const id of gone) {
        if (sceneryFailed(id) || !sceneryMeshPass.unregister(id)) continue;
        sceneryLoaded.delete(id);
        telemetry.scenery.unloaded += 1;
      }
      if (gone.length > 0) telemetry.scenery.registered = sceneryLoaded.size - telemetry.scenery.failed;
    }
    for (const id of pending) {
      sceneryLoading.add(id);
      void loadSceneryModel(id)
        .then((decoded) => {
          sceneryRegistrations.push({ id, decoded });
        })
        .catch(() => {
          // #726 FR6 — a fetch or decode failure leaves the model out and is
          // reported, rather than swallowed.
          sceneryLoading.delete(id);
          sceneryLoaded.add(id);
          if (!telemetry.scenery.failedIds.includes(id)) telemetry.scenery.failedIds.push(id);
          telemetry.scenery.failed = telemetry.scenery.failedIds.length;
        });
    }
  };
  /**
   * #1189 FR6 — a model's reveal visibility at register time, from the
   * previous frame's camera (the current frame's is set later). The
   * nearest instance to the eye drives it; the camera forward comes from
   * `(lookAt - eye)` on the XZ plane. Null before the camera has run.
   */
  const revealVisibilityFor = (entry: SceneryStreamEntry | undefined) => {
    if (!entry?.instanceXZ || !cameraRig.initialised) return null;
    const eye = cameraRig.applied.position;
    const look = cameraRig.applied.lookAt;
    const fx = look[0] - eye[0];
    const fz = look[2] - eye[2];
    if (fx === 0 && fz === 0) return null;
    const fovY = (cameraRig.applied.fov * Math.PI) / 180;
    // Horizontal half-FOV from the vertical FOV and the viewport aspect.
    const aspect = height > 0 && width > 0 ? width / height : 1;
    const halfFovX = Math.atan(Math.tan(fovY / 2) * Math.max(1, aspect));
    return computeRevealVisibility({
      eyeX: eye[0],
      eyeZ: eye[2],
      forwardX: fx,
      forwardZ: fz,
      halfFovRadians: halfFovX,
      fogDensity: frame.fog[1],
      fogExempt: !!silhouetteRowOf(entry.id),
      instanceXZ: entry.instanceXZ,
      drawDistance: sceneryDrawDistanceFor(entry.id),
    });
  };
  /**
   * #1189 FR4 — register as many decoded models this frame as fit the GPU
   * buffer-creation budget, instead of exactly one. 2 ms keeps the stream
   * catching up on a backlog (the first second recorded 25 models at HEAD,
   * then one per frame for 11 frames) without eating the tier frame budget.
   */
  const registerNextScenery = (): void => {
    sceneryRegistrations.drainBudget(({ id, decoded }) => {
      // #726 FR3 — fade it in from this frame rather than pop it in.
      registerSceneryModel(id, decoded, frame.time);
      const vis = revealVisibilityFor(entryById.get(id));
      const reveal = {
        id,
        registeredAtFrame: telemetry.scenery.frame,
        registeredAt: frame.time,
        revealAlpha: 0,
      } as Rower3DSceneryReveal;
      if (vis) {
        reveal.distanceMeters = vis.distanceMeters;
        reveal.inFrustum = vis.inFrustum;
        reveal.fogTransmittance = vis.fogTransmittance;
        reveal.visibleAtReveal = vis.visibleAtReveal;
        if (vis.visibleAtReveal) telemetry.scenery.visibleReveals += 1;
      }
      telemetry.scenery.reveals.push(reveal);
      sceneryMeshPass.setInstances(id, sceneryInstancesFor(id));
      sceneryLoading.delete(id);
      sceneryLoaded.add(id);
      telemetry.scenery.registered = sceneryLoaded.size - telemetry.scenery.failed;
    }, SCENERY_REGISTER_BUDGET_MS);
    // #1222 — a texture format nobody warmed compiles at upload; count it.
    telemetry.scenery.lateShaderCompiles = lateMipPipelineCompiles(device);
  };

  // #735 VP-17 — the camera follows the rig target through damping and a
  // filtered, rate-limited FOV; see `stepCameraRig`.
  const cameraRig = createCameraRig();
  let lastCameraTime = -1;
  let cameraBendSign = 0;
  const bendAhead = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  const reducedMotionQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const boatPlacement = createPlacement();
  const profileForProgressAtBoat = isSceneryRoute(opts.route) ? opts.route.profileForProgress : undefined;
  const ghostPlacement = createPlacement();
  const extraGhostPlacements = Array.from({ length: MAX_EXTRA_GHOSTS }, () => createPlacement());
  const extraGhostTrsScratch = Array.from({ length: MAX_EXTRA_GHOSTS }, () => mat4());
  const boatBones = [mat4(), mat4(), mat4(), mat4()];
  const ghostBones = [mat4(), mat4(), mat4(), mat4()];
  for (let i = 0; i < BOAT_BONE_COUNT; i++) {
    mat4Identity(boatBones[i]);
    mat4Identity(ghostBones[i]);
  }
  // #577 slice 2 — placeholder-fleet state + per-member reusable
  // placement + identity bones. Fleet members draw through the same
  // `boatPass` as the player and race ghost; the state module owns
  // their deterministic positions and respawn-into-window behaviour.
  // The actual state object is built in the frame loop once
  // `totalDistanceMeters` is known.
  const fleetState: { current: MutableFleetState | null } = { current: null };
  const fleetPlacements = Array.from({ length: FLEET_INSTANCE_CAPACITY }, () => createPlacement());
  const fleetBones = Array.from({ length: BOAT_BONE_COUNT }, () => mat4());
  for (let i = 0; i < BOAT_BONE_COUNT; i += 1) mat4Identity(fleetBones[i]);
  // #438 FR4 — remote-fleet state. Separate from the placeholder fleet
  // so the pack of synthetic boats keeps rendering when nobody else is
  // on the route. Never written when `remoteRowersSource` is omitted.
  const remoteFleetPlacements = makeRemoteFleetPlacements();
  const remoteFleetBones = makeRemoteFleetBones();
  for (const bone of remoteFleetBones) mat4Identity(bone);
  // Full PlacementState scratch to run the real `placeBoat` through; the
  // RemoteFleetPlacement slot carries only the fields the writer and the
  // `boatPass.remoteFleet[i].write` call read (modelMatrix, distanceMeters),
  // and `placeBoat` writes world/progress/heading/direction too.
  const remoteFleetPlaceScratch = createPlacement();
  const remoteFleetSyntheticFrame = emptyRideFrame();
  remoteFleetSyntheticFrame.isPlaying = true;
  let lastFleetTime = -1;
  // #728 FR3: the lanes are fitted to the river once per scene.
  const fleetWater = fleetWaterHalfWidth(waterEdgesForProgress, DEFAULT_WATER_HALF_WIDTH_M);
  // #728 FR4: a per-slot tint so the fade can scale the palette's alpha.
  const fleetTints = Array.from({ length: FLEET_INSTANCE_CAPACITY }, () => new Float32Array(4));
  // #571 shell paint: when the shell plumbs an athlete id through,
  // the hull tint comes from `boatPaint.boatTintFromAthlete`. Falls
  // back to today's off-white when the id is empty / undefined.
  const BOAT_TINT = boatTintFromAthlete(opts.athleteId);
  const GHOST_TINT = new Float32Array([0.35, 0.85, 1.0, 0.5]);
  // #728 FR1 — per-primitive instance matrices, kept across frames.
  const scullGhostTrs = mat4();
  const fleetScullTrs = Array.from({ length: FLEET_INSTANCE_CAPACITY }, () => mat4());
  /**
   * #713 D3a / D5a — a fleet member's style per primitive. The hull takes
   * the member's palette colour, sun-shaded; each crew slot (top, shorts,
   * shoes, hair, hat) takes the member's own kit colour, so a member never
   * wears the player's picks, whichever crew's scull it rows.
   */
  const fleetPrimitiveTint = (
    prim: BoatScullPrimitive,
    hull: Float32Array,
    kit: CrewPalette,
    current: ScullInstance['tint'],
  ): ScullInstance['tint'] => {
    if (isFleetTintable(prim.nodeName ?? prim.group)) return writeTint(current, hull[0], hull[1], hull[2]);
    if (prim.slot) {
      // A boat slot the kit leaves out keeps the scull's authored colour,
      // not the player's pick that the shared vertex colours carry (#650).
      const c = paintFor(kit, prim.slot) ?? prim.authoredColors;
      if (c) return writeTint(current, c[0], c[1], c[2]);
    }
    return undefined;
  };
  /**
   * #713 D5a — each member's kit, rebuilt only when the fleet or the
   * player's top changes (the member's top steps past the player's).
   */
  const fleetKits: CrewPalette[] = [];
  let fleetKitsFor: { members: readonly unknown[]; top: CrewPalette['top'] } | null = null;
  // #577 D9a — placeholder fleet uses a desaturated solid hull tint so
  // they read as a pack of other boats rather than semi-transparent
  // race ghosts. Slight variation per member via a seed-driven hue
  // lands with D6b in a follow-up.
  // #577 D6b — the per-member hull tint comes from `fleetHullTintFor`
  // (keyed off the member's seed). Nothing shared at render time, so
  // this variable is retired; left as a note of the old flat pack look.

  const start = now();
  let disposed = false;
  let viewportInsets: ViewportInsets = sanitiseInsets(opts.viewportInsets);

  // #731 FR2 — read once a frame: the ResizeObserver's last report where
  // there is one, the element's client size otherwise. Targets are rebuilt
  // only when the backing size changes, so at most once a frame.
  let lastCssW = 0;
  let lastCssH = 0;
  const resize = (): void => {
    const dpr = devicePixelRatioNow();
    const cssW = Math.max(1, Math.floor(observedSize?.cssWidth || canvas.clientWidth || width));
    const cssH = Math.max(1, Math.floor(observedSize?.cssHeight || canvas.clientHeight || height));
    const backing = observedSize
      ? backingSizeForObserved({ ...observedSize, cssWidth: cssW, cssHeight: cssH }, dpr, surfaceCaps)
      : backingSizeFor(cssW, cssH, dpr, surfaceCaps);
    width = cssW;
    height = cssH;
    telemetry.surface.cssWidth = cssW;
    telemetry.surface.cssHeight = cssH;
    telemetry.surface.devicePixelRatio = dpr;
    telemetry.surface.scale = backing.scale;
    // #1187 FR5 — the governor's render scale; the canvas CSS box is unchanged,
    // so the browser stretches the smaller backing store over it.
    const w = Math.max(1, Math.round(backing.width * drawnScale));
    const h = Math.max(1, Math.round(backing.height * drawnScale));
    if (cssW !== lastCssW || cssH !== lastCssH) {
      // A fullscreen toggle or a window resize: re-read the frame cost.
      if (lastCssW !== 0) governor.reset(now());
      lastCssW = cssW;
      lastCssH = cssH;
    }
    if (w === pixelWidth && h === pixelHeight) return;
    pixelWidth = w;
    pixelHeight = h;
    telemetry.surface.width = w;
    telemetry.surface.height = h;
    canvas.width = w;
    canvas.height = h;
    depthTexture.destroy();
    depthTexture = device.createTexture({
      label: 'depth',
      size: { width: w, height: h },
      format: 'depth32float',
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    sceneTexture.destroy();
    sceneTexture = device.createTexture({
      label: 'scene-hdr',
      size: { width: w, height: h },
      format,
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING,
    });
    postFx.setInputs({
      sceneView: sceneTexture.createView(),
      sceneTexture,
      depthView: depthTexture.createView(),
      width: w,
      height: h,
    });
    if (msaaTargets) {
      msaaTargets.colour.destroy();
      msaaTargets.depth.destroy();
      msaaTargets = createMsaaTargets(w, h);
      msaaResolvePass?.setTargets({
        sceneView: sceneTexture.createView(),
        msaaDepthTexture: msaaTargets!.depth,
        depthView: depthTexture.createView(),
      });
    }
    waterSsrCapture?.setTargets(ssrTargets(w, h));
  };

  let lastDistanceMeters = 0;
  let lastSpeedTime = -1;
  // Smooths the boat's distance between the ~2 Hz PM5 samples that drive it so
  // the hull glides instead of holding then jumping at each sample boundary
  // (see distanceSmoother.ts). The ghost is already continuous via
  // `ghostDistanceAt(elapsedSeconds)`; this gives the player boat the same.
  // (#620 replaced the earlier inline smoothedDistance/lastDistSample easing.)
  const distanceSmoother = createDistanceSmoother();
  let lastWakeTime = 0; // #571 — seconds since start, matches `frame.time` units
  // #748 FR6 — terminus crossings since attach. The boat starts forward
  // (direction = 1); a flip to -1 is a finish-terminus crossing, a flip back
  // to +1 is a start-terminus crossing (a second route completion).
  let lastBoatDirection: 1 | -1 = 1;
  let routeCompletions = 0;
  let lastOarSplashTime = 0; // #571 — seconds since start, for the oar-splash sim
  // #720 VP-02 — one phase integrator per attach; a cadence wobble only
  // changes the rate, never jumps the pose.
  const strokeClock = createStrokeClock();
  let lastStrokeTime = -1;
  let strokeWasPlaying = false;
  // #1128 — PM5-measured drive/recovery ratio (3-stroke rolling mean,
  // then 1 s lag). Falls back to a rate curve when the frame carries no
  // stroke-data timings. The ghost and fleet always use the rate curve
  // (FR6).
  const driveFractionAcc = new DriveFractionAccumulator();
  const driveFractionSmoother = new DriveFractionSmoother();
  let lastDriveTimingsKey = '';
  // #728 FR1 — the ghost rows on its own clock, at its own cadence.
  const ghostStrokeClock = createStrokeClock();
  // #1191 FR2 — each extra slot gets its own stroke clock, so a 1:45 ghost
  // and a 2:20 ghost catch and finish on their own beats instead of
  // sharing slot 0's phase.
  const extraGhostStrokeClocks = Array.from({ length: MAX_EXTRA_GHOSTS }, () => createStrokeClock());
  const extraGhostStateScratch = Array.from({ length: MAX_EXTRA_GHOSTS }, () => ({
    phase: 0,
    rowing: false,
    finished: false,
    markerOnly: false,
  }));
  let ghostMarkerKey = '';
  // #1191 FR7 — ghost lanes fitted to the river (`fleetWater`, once per
  // scene), cached by slot count so a frame allocates nothing.
  const ghostLaneCache = new Map<number, GhostLaneLayout>();
  const ghostLanesFor = (slots: number): GhostLaneLayout => {
    let layout = ghostLaneCache.get(slots);
    if (!layout) {
      layout = ghostLaneLayout(slots, fleetWater, { reversible: !!opts.reversible });
      ghostLaneCache.set(slots, layout);
    }
    return layout;
  };
  // #1191 FR6 — last-emitted ghost labels, for host diff-suppression.
  let ghostLabelsKey = '';
  const ghostLabelsScratch: GhostLabel[] = [];
  // #728 FR2 spec seam (test mode): draw the frame without the ghost, so a
  // spec can diff the two and read the ghost's silhouette against the very
  // water behind it.
  let ghostHidden = false;
  // …and draw the ghost flat magenta, so a spec can tell its own pixels
  // from its reflection and shadow on the water, which a with/without
  // diff also catches.
  let ghostMask = false;
  const GHOST_MASK_STYLE = { tint: [1, 0, 1, 1] as const, alpha: 1, rim: 0, flat: 1, haze: 0 };
  // #734 AC2 — the same flat magenta on the player's scull, so a spec can
  // read the hull's own pixels (in shadow under a bridge, and in the sun).
  let playerMask = false;
  // …and hold the ride still (the same time and ride frame each draw), so
  // those three frames sample the same pixels of a boat that has not moved.
  let holdFrame = false;
  let heldFrame: { time: number; ride: RideFrame | null; smoothed?: RideFrame | null } | null = null;
  const rowedFrameScratch = emptyRideFrame();
  /** #736 — the frame a fleet member is placed from, rewritten per member. */
  const fleetFrameScratch = emptyRideFrame();
  /** #736 — scull poses handed to `scullPrimitiveTransform`, rewritten per boat. */
  const restPose = crewStrokePose(opts.crew === 'female' ? 'female' : 'male', 0);
  const scullPoseScratch = {
    player: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 },
    ghost: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 },
    // Slots 1..N get their own scratch: sharing slot 0's made every
    // primitive after the hull draw slot 0's crew and oars at the last
    // extra's pose, so the green ghost rowed as a bare hull.
    extraGhost: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 },
    fleet: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 },
    // #1083 — the remote slot's pose, rewritten per slot per frame.
    remoteFleet: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 },
  };
  // #1083 — world + heading captured for each remote slot by the writer's
  // placer callback, so the scull-primitive loop can place the rower
  // without running placeBoat a second time.
  const remoteFleetWorlds: Float32Array[] = Array.from(
    { length: REMOTE_FLEET_CAPACITY },
    () => new Float32Array(3),
  );
  const remoteFleetHeadings = new Float32Array(REMOTE_FLEET_CAPACITY);
  const remoteFleetScullTrs: Mat4[] = Array.from({ length: REMOTE_FLEET_CAPACITY }, () => mat4());
  // #1083 — scratch hull-tint buffer the primitive-tint lookup reads from.
  const remoteFleetTintScratch = new Float32Array(3);
  /** #736 — per-frame matrices and vectors, reused rather than allocated each frame. */
  const frameScratch = {
    boatTrs: mat4(),
    camBoat: vec3(),
    camTangent: vec3(),
    camSample: { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 },
    up: vec3(0, 1, 0),
    camForward: vec3(),
    lightDirection: vec3(),
    cascades: createComputedCascades(),
  };
  const seekFrameScratch = emptyRideFrame();
  // #745 FR5 — `__ROWER3D_FREEZE = { time, progress }`, set before load, pins
  // the clock, the boat and the stroke so a visual baseline can be taken at
  // any point on a route. Read once at attach.
  const freeze = readSceneFreeze(globalThis as { __ROWER3D_FREEZE?: unknown });
  const freezeFrameScratch = emptyRideFrame();
  // #724 — test mode: pin the boat at a distance along the route (null rows).
  let seekMeters: number | null = null;
  // #737 VP-19 FR1/FR3 — the real interval between drawn frames, and the
  // pacing window over it. FR6: `resume()` after a hidden tab sets
  // `resumePending`, so the next frame restarts the simulation clocks
  // instead of fast-forwarding them over the time the page was hidden.
  let lastDrawMs = -1;
  let resumePending = false;
  const pacing = createFramePacing();
  // #1187 FR1 — the panel's GPU time: a median over the last ~2 s of frames,
  // re-summarised every few frames rather than sorted each one.
  const gpuWindow = createFramePacing(GPU_WINDOW_FRAMES);
  const gpuSummary = summariseFramePacing(gpuWindow);
  const panelStats = emptyPanelStats();

  const drawFrame = (): void => {
    if (disposed) return;
    const drawStartMs = now();
    const realDtMs = lastDrawMs < 0 ? 0 : drawStartMs - lastDrawMs;
    lastDrawMs = drawStartMs;
    const resuming = resumePending;
    resumePending = false;
    if (resuming) {
      lastSpeedTime = -1;
      lastStrokeTime = -1;
      lastFleetTime = -1;
    }
    // #584 FR3 — cpuMs is the CPU-side encode time. Measured end-to-end so
    // the frame-graph internal work (pass encodes + submit) plus the engine's
    // uniform packs are inside the window. Follow-up: when `timestamp-query`
    // is live, publish gpuMs from the resolved query buffer; today the device
    // asks for the feature (device.ts) but no pass writes a timestamp yet.
    const cpuStart = now();
    if (drawnScale !== governor.renderScale) {
      const target = governor.renderScale;
      if (rampStartMs === 0) {
        rampStartMs = cpuStart;
        rampFrom = drawnScale;
      }
      const t = Math.min(1, (cpuStart - rampStartMs) / RENDER_SCALE_RAMP_MS);
      // Whole steps of the ramp, so the targets are rebuilt a few times, not every frame.
      const k = Math.ceil(t * RENDER_SCALE_RAMP_STEPS) / RENDER_SCALE_RAMP_STEPS;
      drawnScale = k >= 1 ? target : rampFrom + (target - rampFrom) * k;
      if (k >= 1) rampStartMs = 0;
      telemetry.surface.renderScale = drawnScale;
    }
    resize();
    if (holdFrame && heldFrame) {
      frame.time = heldFrame.time;
    } else {
      frame.time = frozenClock(freeze, (now() - start) / 1000);
    }
    const rideFrame: RideFrame | null =
      holdFrame && heldFrame ? heldFrame.ride : opts.getFrame ? opts.getFrame() : null;
    if (resuming) {
      lastWakeTime = frame.time;
      lastOarSplashTime = frame.time;
      if (rideFrame) distanceSmoother.reset(rideFrame.distanceMeters ?? 0, now());
    }
    if (holdFrame && !heldFrame) heldFrame = { time: frame.time, ride: rideFrame };
    if (!holdFrame) heldFrame = null;
    // #1142 FR5 — the stroke coach follows the live split and rate.
    if (strokeMonitorMeshIds.length > 0) {
      const pixels = strokeMonitor.update(
        frame.time,
        rideFrame?.paceSPer500 ?? Number.NaN,
        rideFrame?.cadence ?? Number.NaN,
      );
      if (pixels) writeStrokeMonitor(pixels);
      const shown = strokeMonitor.shown;
      if (shown) {
        telemetry.crew.monitorSplit = shown.split;
        telemetry.crew.monitorRate = shown.rate;
      }
    }

    // #736 — both derived frames are written into scratch, not spread anew.
    let rowedFrame: RideFrame | null = null;
    if (heldFrame?.smoothed !== undefined) {
      rowedFrame = heldFrame.smoothed;
    } else if (rideFrame) {
      rowedFrame = copyRideFrame(rowedFrameScratch, rideFrame);
      rowedFrame.distanceMeters = distanceSmoother.update(
        rideFrame.distanceMeters,
        rideFrame.isPlaying && !rideFrame.holdBoat && !rideFrame.finished,
        now(),
      );
    }
    // #724 — a spec can pin the boat to a distance to traverse a bridge.
    let smoothedFrame: RideFrame | null = rowedFrame;
    if (seekMeters !== null && rowedFrame) {
      smoothedFrame = copyRideFrame(seekFrameScratch, rowedFrame);
      smoothedFrame.distanceMeters = seekMeters;
      smoothedFrame.holdBoat = false;
      smoothedFrame.finished = false;
    }
    // #745 FR5 — a frozen scene puts the boat at the frozen progress, stopped.
    if (freeze) {
      smoothedFrame = smoothedFrame ? copyRideFrame(freezeFrameScratch, smoothedFrame) : freezeFrameScratch;
      smoothedFrame.distanceMeters = frozenProgress(freeze, 0) * totalDistanceMeters;
      smoothedFrame.holdBoat = false;
      smoothedFrame.finished = false;
    }
    // A held frame keeps its own copy: the scratch is rewritten next frame.
    if (heldFrame && heldFrame.smoothed === undefined) {
      heldFrame.smoothed = smoothedFrame && copyRideFrame(emptyRideFrame(), smoothedFrame);
    }

    // #1167 — drive the stroke clock BEFORE the player placement so the
    // warped phase + amplitude can be baked into `boatPlacement` as
    // motion deltas (surge / pitch / balance roll / yaw / trim). The
    // ghost stroke clock stays below, where it depends on `ghostInfo`.
    const isPlayingNow = rideFrame?.isPlaying ?? false;
    const strokeDt = lastStrokeTime < 0 ? 0 : frame.time - lastStrokeTime;
    lastStrokeTime = frame.time;
    // Reset the clock when a new session starts (a transition from
    // stopped to playing). Stopping mid-row freezes the phase instead.
    if (isPlayingNow && !strokeWasPlaying && (rideFrame?.elapsedSeconds ?? 0) < 0.25) {
      resetStrokeClock(strokeClock);
    }
    strokeWasPlaying = isPlayingNow;
    const livePhase = stepStrokeClock(strokeClock, {
      cadence: rideFrame?.cadence ?? 0,
      dtSeconds: strokeDt,
      isPlaying: isPlayingNow,
    });
    // #745 FR5 — the oars park at the fraction of the frozen second.
    const phase = freeze ? frozenStrokeCycle(freeze, livePhase) : livePhase;
    // #1128 — compute the drive-to-recovery ratio for this frame; `phase`
    // stays the raw [0, 1) clock (so telemetry and freeze-tests still see
    // 0, 0.25, 0.5, 0.75 at the familiar quarters) and callers that draw
    // the oar / crew pose use `warpPhase(phase, driveFraction)` instead.
    // The ghost and fleet take the rate-curve fallback only (FR6).
    const driveTime = rideFrame?.driveTimeSeconds;
    const recoveryTime = rideFrame?.strokeRecoveryTimeSeconds;
    const measuredDriveFraction = driveFractionFromTimings(driveTime, recoveryTime);
    const driveTimingsKey = `${driveTime ?? ''}/${recoveryTime ?? ''}`;
    if (
      measuredDriveFraction !== null &&
      driveTimingsKey !== '' &&
      driveTimingsKey !== lastDriveTimingsKey
    ) {
      driveFractionAcc.record(measuredDriveFraction);
      lastDriveTimingsKey = driveTimingsKey;
    }
    const fallbackDriveFraction = driveFractionFromRate(
      strokeClock.smoothedCadenceSpm > 0 ? strokeClock.smoothedCadenceSpm : rideFrame?.cadence ?? 0,
    );
    const targetDriveFraction =
      driveFractionAcc.getMean() ?? fallbackDriveFraction;
    const driveFraction = driveFractionSmoother.update(targetDriveFraction, strokeDt);
    const warpedPlayerPhase = warpPhase(phase, driveFraction);
    const playerAmp = strokeAmplitude(rideFrame);

    // #1167 — per-stroke motion deltas. `metresPerStroke` reads pace +
    // cadence from the frame; we have no reliable scale at rest so the
    // surge collapses to zero there. `routeCurvature` is sampled with the
    // same lookahead `boatRoll` uses, from a progress estimate — placeBoat
    // will zero the yaw delta on the basin arc regardless.
    const paceSPer500 = rideFrame?.paceSPer500 ?? 0;
    const cadenceSpm = rideFrame?.cadence ?? 0;
    const motionSpeedMps = paceSPer500 > 0 ? 500 / paceSPer500 : 0;
    const strokePeriodSec = cadenceSpm > 0 ? 60 / cadenceSpm : 0;
    const metresPerStrokeNow = motionSpeedMps * strokePeriodSec;
    const progressEstimate = totalDistanceMeters > 0
      ? Math.max(0, Math.min(1, (smoothedFrame?.distanceMeters ?? 0) / totalDistanceMeters))
      : 0;
    const motionCurvature = routeCurve
      ? routeCurvatureAt(routeCurve, progressEstimate, totalDistanceMeters)
      : 0;
    const playerMotion: BoatMotion = {
      surgeOffsetMetres: surgePositionOffset(warpedPlayerPhase, playerAmp) * metresPerStrokeNow,
      pitchRad: boatPitchRadians(warpedPlayerPhase, playerAmp),
      balanceRollRad: boatBalanceRollRadians(warpedPlayerPhase, playerAmp),
      yawDeltaRad: boatYawRadians(motionCurvature, playerAmp),
      trimRad: boatTrimRadians(warpedPlayerPhase, playerAmp),
    };

    placeBoat(
      boatPlacement,
      routeCurve,
      smoothedFrame,
      totalDistanceMeters,
      curveLength,
      0,
      { reversible: !!opts.reversible, motion: playerMotion, basinTurn },
    );
    // #571 wake foam: run the CPU particle sim before the pass encodes.
    // `isMoving` gates on both `isPlaying` AND the holdBoat/finished state
    // so no spawns happen during countdown or post-finish review.
    const wakeMoving = !!rideFrame?.isPlaying && !rideFrame.holdBoat && !rideFrame.finished;
    const wakeDt = Math.max(0, frame.time - lastWakeTime);
    // #1190 FR4 — a snap (seek, Reset, loop wrap, direction change, BLE
    // rebase) jumps the boat far enough in one frame that any ongoing
    // wake trail would stretch from the old position to the new. Clear
    // the CPU trail before we push the next sample; `updateWake` does the
    // same for its own particle pool using the same threshold.
    const wakeBx = boatPlacement.world[0];
    const wakeBz = boatPlacement.world[2];
    if (
      Number.isFinite(waterWakeLastX)
      && Math.hypot(wakeBx - waterWakeLastX, wakeBz - waterWakeLastZ) > WAKE_MAX_INTERPOLATION_METRES
    ) {
      resetWakeTrail(waterWakeTrail);
      waterWakeLastX = Number.NaN;
      waterWakeLastZ = Number.NaN;
    }
    updateWake(
      wakeState,
      wakeBx,
      wakeBz,
      boatPlacement.heading,
      wakeMoving,
      wakeDt,
    );
    lastWakeTime = frame.time;
    // #894 FR1 — a wake ring every `WAKE_TRAIL_SPACING_M` the boat moves.
    if (tierCaps.drawWaterWake) {
      if (wakeMoving && !(Math.hypot(wakeBx - waterWakeLastX, wakeBz - waterWakeLastZ) < WAKE_TRAIL_SPACING_M)) {
        pushWakeSample(waterWakeTrail, wakeBx, wakeBz, frame.time);
        waterWakeLastX = wakeBx;
        waterWakeLastZ = wakeBz;
      }
    }
    device.queue.writeBuffer(
      waterFxUniforms,
      0,
      packWaterFx(waterFxScratch, tierCaps.drawWaterWake, tierCaps.drawWaterGlitter, waterWakeTrail, frame.time, !!waterSsrCapture, waterTypeFx, finishLineFx) as BufferSource,
    );
    // Stream scenery that has come within the look-ahead window as the boat
    // advances; already-loaded / in-flight models are skipped.
    // Pass the boat's position along the current lap (already wrapped by
    // `placeBoat` when the frame is looping) together with the loop flag so
    // the stream planner wraps its lookahead window around the seam.
    telemetry.scenery.frame += 1;
    for (const r of telemetry.scenery.reveals) {
      if (r.revealAlpha < 1) r.revealAlpha = revealAlpha(frame.time, r.registeredAt, 0);
    }
    registerNextScenery();
    if (opts.testMode && sceneryLoaded.size !== sceneryClearanceMeasuredAt) {
      sceneryClearanceMeasuredAt = sceneryLoaded.size;
      measureSceneryClearance(sceneryClearance, waterCurveSource, sceneryLoaded, sceneryInstanceMats, sceneryFailed);
    }
    streamScenery(boatPlacement.progress * totalDistanceMeters, !!rideFrame?.loop);
    bankPass.setBoatProgress(boatPlacement.progress);
    // #1191 FR3 — the ghost reads a wall-clock elapsed instead of the PM5
    // elapsed. When the shell plumbs it, Just-Row rests do not freeze the
    // ghost. Falls back to the erg clock for pre-#1191 shells.
    const ghostTimeSeconds = rideFrame?.ghostElapsedSeconds ?? rideFrame?.elapsedSeconds ?? frame.time;
    // #1191 FR1 — ghosts follow the player through the basin turn on a
    // reversible row.
    // #970 — extra ghosts for slot 1..N, capped by tier. Fan port-to-starboard
    // around slot 0's port-side lane: slot 1 opposite (starboard), slot 2
    // further port. The HUD gap-to-ghost stays on slot 0 by design.
    const extraGhostSources = (rideFrame?.extraGhosts ?? []) as readonly GhostSource[];
    // #986 D1 — a test-only `__TEST_GHOST_CAP` override lifts the tier cap so
    // Playwright can commit up to `MAX_EXTRA_GHOSTS` extras; production reads
    // only the tier value. The override never exceeds the scratch ceiling.
    const testGhostCap = (globalThis as unknown as { window?: { __TEST_GHOST_CAP?: number } })
      .window?.__TEST_GHOST_CAP;
    const rawCap = typeof testGhostCap === 'number' && Number.isFinite(testGhostCap)
      ? Math.max(tierCaps.extraGhostCount, Math.floor(testGhostCap))
      : tierCaps.extraGhostCount;
    const extraGhostCap = Math.min(rawCap, MAX_EXTRA_GHOSTS);
    // #1191 FR7 — slot 0 plus every extra the tier draws, fitted to the
    // channel: 7 m pitch where it fits, down to 5.5 m, and any lane that
    // still lands on the bank is a marker only.
    const ghostLanes = ghostLanesFor(1 + Math.min(extraGhostCap, extraGhostSources.length));
    const ghostLane0 = ghostLanes.slots[0];
    const ghostPlacementOpts = { reversible: !!opts.reversible, basinTurn } as const;
    const ghostInfo = placeGhost(
      ghostPlacement,
      routeCurve,
      rideFrame?.ghost ?? null,
      ghostTimeSeconds,
      totalDistanceMeters,
      curveLength,
      ghostLane0?.offset ?? -GHOST_LANE_OFFSET_M,
      ghostPlacementOpts,
    );
    const ghostMarkerOnly = !!ghostLane0?.markerOnly;
    let extraGhostsActive = 0;
    // #986 — reset every slot's active flag; the loop below re-asserts the
    // ones it drew. Keeps value in place for a one-frame debug read.
    for (let i = 0; i < telemetry.extraGhostMeters.length; i += 1) {
      const slot = telemetry.extraGhostMeters[i];
      slot.active = false;
    }
    for (let i = 0; i < extraGhostCap && i < extraGhostSources.length; i += 1) {
      // Alternate starboard, further port: slot 1 → +1 pitch, slot 2 → −2,
      // slot 3 → +2, slot 4 → −3 (#970 order; pitch from `ghostLanes`).
      const laneSlot = ghostLanes.slots[i + 1];
      const lane = laneSlot?.offset ?? 0;
      const info = placeGhost(
        extraGhostPlacements[i],
        routeCurve,
        extraGhostSources[i] ?? null,
        ghostTimeSeconds,
        totalDistanceMeters,
        curveLength,
        lane,
        ghostPlacementOpts,
      );
      if (info) {
        extraGhostsActive = i + 1;
        // #986 telemetry: publish this slot's cumulative metres so a spec can
        // read a per-ghost slope. `ghostDistanceAt` is monotonic, so successive
        // frames give a strictly non-decreasing trace.
        const slot = telemetry.extraGhostMeters[i];
        if (slot) {
          slot.value = info.metres;
          slot.active = true;
          slot.lane = lane;
          slot.markerOnly = !!laneSlot?.markerOnly;
        }
      }
      extraGhostStateScratch[i].markerOnly = !!laneSlot?.markerOnly;
    }

    // #1167 — stroke-phase integration + per-stroke motion deltas moved
    // above `placeBoat`, so the warped phase bakes into the boat matrix.
    // The ghost stroke clock stays here where it depends on `ghostInfo`.
    const ghostSource = rideFrame?.ghost ?? null;
    // #1191 FR3 — the ghost clocks on the wall clock passed in on the
    // frame (`ghostElapsedSeconds`), with the PM5 elapsed as a fallback.
    const ghostElapsed = ghostTimeSeconds;
    const ghostRow = ghostSource ? ghostStroke(ghostSource, ghostElapsed) : { rowing: false, cadence: 0 };
    if (isPlayingNow && ghostElapsed < 0.25) {
      resetStrokeClock(ghostStrokeClock);
      for (const c of extraGhostStrokeClocks) resetStrokeClock(c);
    }
    // #1191 FR4 — once the ghost reaches the route length its stroke
    // clock stops and its sweep/pose freeze at the finish.
    const ghostFinishedAtTarget = !!ghostInfo?.finished;
    const ghostRowing = isPlayingNow && ghostRow.rowing && !!ghostInfo && !ghostFinishedAtTarget;
    const ghostPhaseRaw = stepStrokeClock(ghostStrokeClock, {
      cadence: ghostRow.cadence,
      dtSeconds: strokeDt,
      isPlaying: ghostRowing,
    });
    // #1128 FR6 — ghost always rides on the rate curve (no PM5 timings).
    // `ghostPhaseRaw` is the raw clock; `ghostPhase` is the warped version
    // the oar / pose code reads below.
    const ghostPhase = warpPhase(
      ghostPhaseRaw,
      driveFractionFromRate(ghostStrokeClock.smoothedCadenceSpm),
    );
    // #571 oar-blade splash: fire a burst at catch (phase 0 crossing) and
    // finish (phase 0.5 crossing). `isMoving` matches the wake-pass gate.
    const oarSplashMoving = !!rideFrame?.isPlaying && !rideFrame.holdBoat && !rideFrame.finished;
    const oarSplashDt = Math.max(0, frame.time - lastOarSplashTime);
    updateOarSplash(
      oarSplashState,
      boatPlacement.world[0],
      boatPlacement.world[2],
      boatPlacement.heading,
      phase,
      oarSplashMoving,
      oarSplashDt,
    );
    const amp = strokeAmplitude(rideFrame);
    // #1165 — recovery drips: a short trail off each blade while out of the
    // water on the recovery. Reuses the oar-splash pool and pass. Gated to
    // medium+; hidden when the boat is stopped (amp = 0).
    updateOarDrips(
      oarSplashState,
      boatPlacement.world[0],
      boatPlacement.world[2],
      boatPlacement.heading,
      warpedPlayerPhase,
      oarSplashMoving ? amp : 0,
      tierCaps.drawRecoveryDrips,
      oarSplashDt,
    );
    // #1164 — shared puddle pool. One ageing step per frame via the
    // player's call (dt > 0); the ghost / fleet calls pass dt=0.
    updatePuddleDecals(puddleState, {
      boatKey: 'player',
      boatWorldX: boatPlacement.world[0],
      boatWorldZ: boatPlacement.world[2],
      boatHeadingRadians: boatPlacement.heading,
      warpedPhase: warpedPlayerPhase,
      // AC: nothing while the boat is stopped (amp=0) or held / finished.
      // `strokeAmplitude` already returns 0 when `!isPlaying`.
      strokeAmplitude: !rideFrame?.holdBoat && !rideFrame?.finished ? amp : 0,
      dtSeconds: oarSplashDt,
    });
    // Ghost — suppressed when its mesh is hidden (#728 FR2 seam) or the
    // player has reversed at a terminus (#748 D7-a). dt=0 so the pool is
    // not aged twice.
    const ghostSuppressedForPuddles = ghostHidden || boatPlacement.direction !== 1;
    const ghostAmpForPuddles =
      ghostRowing && !ghostSuppressedForPuddles && !rideFrame?.holdBoat && !rideFrame?.finished
        ? 1
        : 0;
    updatePuddleDecals(puddleState, {
      boatKey: 'ghost',
      boatWorldX: ghostPlacement.world[0],
      boatWorldZ: ghostPlacement.world[2],
      boatHeadingRadians: ghostPlacement.heading,
      warpedPhase: ghostPhase,
      strokeAmplitude: ghostAmpForPuddles,
      dtSeconds: 0,
    });
    lastOarSplashTime = frame.time;
    const torsoLean = Math.sin(phase * Math.PI * 2) * 0.35 * amp;
    const armPull = Math.sin(phase * Math.PI * 2 + 0.5) * 0.6 * amp;
    const headNod = Math.sin(phase * Math.PI * 2) * 0.1 * amp;
    mat4Identity(boatBones[BOAT_BONE_HULL]);
    mat4FromRotationY(boatBones[BOAT_BONE_TORSO], torsoLean);
    mat4FromRotationY(boatBones[BOAT_BONE_ARMS], armPull);
    mat4FromRotationY(boatBones[BOAT_BONE_HEAD], headNod);
    for (let i = 0; i < BOAT_BONE_COUNT; i++) mat4Identity(ghostBones[i]);

    if (!tierCaps.drawCrew) {
      mat4Identity(boatBones[BOAT_BONE_TORSO]);
      mat4Identity(boatBones[BOAT_BONE_ARMS]);
      mat4Identity(boatBones[BOAT_BONE_HEAD]);
    }
    const scullLoaded = boatScullMeshIds.length > 0;
    boatPass.boatVisible.value = !scullLoaded;
    // #728 FR1: with the scull GLB loaded the ghost is drawn from it; the
    // simplified mesh stays the fallback, as it is for the player.
    // #1191 FR1 — the ghost now follows the player through the basin and
    // down the return leg (its own direction matches the player's via
    // `placeGhost(..., { reversible })`), so the old direction-based
    // suppression is gone. `ghostHidden` is the spec-mode seam alone.
    const ghostSuppressed = ghostHidden;
    boatPass.ghostVisible.value = ghostInfo !== null && !scullLoaded && !ghostSuppressed && !ghostMarkerOnly;

    if (scullLoaded) {
      const { boatTrs } = frameScratch;
      // #1167 — placeBoat baked surge / pitch / balance roll / yaw / trim
      // into `boatPlacement.modelMatrix`. Use it directly rather than a
      // flat trans * rotY(heading), so the scull picks up the deltas.
      for (let i = 0; i < 16; i++) boatTrs[i] = boatPlacement.modelMatrix[i];

      // #720 VP-02 — same phase feeds the oar sweep, the splash burst
      // and the legacy bones (FR2). Before this, the sweep used
      // `elapsed` while splashes used `frame.time`, so blades entered
      // the water out of step with the splash.
      // #1128 — feed oarSweep and crewStrokePose the warped phase so the
      // drive takes `driveFraction` of the cycle. `phase` itself stays raw
      // for telemetry; the splash, freeze, and any other consumer that
      // counts on quarter-stroke crossings reads it as before.
      const phaseSweep = warpedPlayerPhase;
      const ampSweep = strokeAmplitude(rideFrame);
      // #672: the oar swings between the crew's catch (phase 0) and finish
      // (phase 0.5), and the rower's seat, legs, body and arms follow it.
      const crew = opts.crew === 'female' ? 'female' : 'male';
      const sweep = oarSweep(crew, phaseSweep, ampSweep);
      const stroke = crewStrokePose(crew, sweep);

      // #728 FR1 — the ghost: the same primitives at its own placement,
      // with its own sweep and pose, in its own style.
      let ghostTrs: Mat4 | null = null;
      let ghostSweep = 0;
      let ghostPose = stroke;
      // #1191 FR7 — a slot-0 lane that misses the water even at 5.5 m
      // draws no hull; its label and gap marker still show.
      if (ghostInfo && !ghostSuppressed && !ghostMarkerOnly) {
        ghostTrs = scullBoatTrs(scullGhostTrs, ghostPlacement.world, ghostPlacement.heading);
        ghostSweep = oarSweep(crew, ghostPhase, ghostRowing ? 1 : 0);
        ghostPose = crewStrokePose(crew, ghostSweep);
      }

      // #1129 — blade height and feather feed off the warped phase so the
      // sub-phase windows (extraction, drop-in, square-up) line up with the
      // actual drive/recovery split rather than a symmetric cosine.
      const playerBladeHeight = bladeHeightAngleRad(warpedPlayerPhase);
      const playerFeather = featherAngleRad(warpedPlayerPhase);
      const playerPose = scullPoseScratch.player;
      playerPose.boatTrs = boatTrs;
      playerPose.sweep = sweep;
      playerPose.stroke = stroke;
      playerPose.bladeHeightRad = playerBladeHeight;
      playerPose.featherRad = playerFeather;
      const ghostPoseArgs = scullPoseScratch.ghost;
      if (ghostTrs) {
        ghostPoseArgs.boatTrs = ghostTrs;
        ghostPoseArgs.sweep = ghostSweep;
        ghostPoseArgs.stroke = ghostPose;
        ghostPoseArgs.bladeHeightRad = bladeHeightAngleRad(ghostPhase);
        ghostPoseArgs.featherRad = featherAngleRad(ghostPhase);
      }
      const ghostStyle = ghostMask ? GHOST_MASK_STYLE : GHOST_SCULL_STYLE;
      // #970 — extra ghost instances for slots 1..N. Suppressed under the
      // same rules as slot 0 (ghostHidden, reverse-direction, non-scull
      // fallback). Shared oar pose keeps the pack strokeable even when slot
      // 0 is absent — falls back to the player's own sweep/pose so blades
      // keep moving rather than freezing at catch.
      const drawExtras = !ghostSuppressed && extraGhostsActive > 0;
      const extraGhostPoseArgs = scullPoseScratch.extraGhost;
      // #1191 FR2 — each extra slot carries its own stroke clock, so a
      // 1:45 ghost and a 2:20 ghost catch and finish on their own beats
      // even when slot 0 is absent. The slot's own `GhostSource` drives
      // cadence; the clock runs on the shared frame dt.
      for (let i = 0; i < extraGhostsActive; i += 1) {
        const source = extraGhostSources[i];
        const state = extraGhostStateScratch[i];
        if (!source) {
          state.phase = 0;
          state.rowing = false;
          state.finished = false;
          continue;
        }
        const row = ghostStroke(source, ghostElapsed);
        const finished = isGhostFinished(source, ghostElapsed, totalDistanceMeters);
        const rowing = isPlayingNow && row.rowing && !finished;
        const raw = stepStrokeClock(extraGhostStrokeClocks[i], {
          cadence: row.cadence,
          dtSeconds: strokeDt,
          isPlaying: rowing,
        });
        state.phase = warpPhase(
          raw,
          driveFractionFromRate(extraGhostStrokeClocks[i].smoothedCadenceSpm),
        );
        state.rowing = rowing;
        state.finished = finished;
      }
      // #1142 FR5 — in the cockpit the eye is inside the player's head.
      const cockpitView = rideFrame?.view === 'cockpit';
      for (const prim of boatScullPrimitives) {
        const instances = prim.instances;
        instances.length = 0;
        if (prim.visible) {
          const playerModel = scullPrimitiveTransform(prim.player, prim, playerPose);
          if (cockpitView && hiddenInCockpit(prim.nodeName)) {
            // Left out of the player's own boat only; ghosts and fleet keep theirs.
          } else if (playerMask) {
            instances.push({ model: playerModel, ...GHOST_MASK_STYLE });
          } else if (prim.surface === 'blade' && currentAppearance.bladePaint) {
            // #1142 FR3 — the player's own club blades.
            prim.playerPainted.model = playerModel;
            prim.playerPainted.paint = currentAppearance.bladePaint;
            instances.push(prim.playerPainted);
          } else {
            instances.push(playerModel);
          }
          // #1142 FR5 — only the player's boat carries the stroke coach.
          if (prim.surface === 'monitor') continue;
          if (ghostTrs) {
            const ghost = prim.ghost;
            scullPrimitiveTransform(ghost.model, prim, ghostPoseArgs);
            ghost.tint = ghostStyle.tint;
            ghost.alpha = ghostStyle.alpha;
            ghost.rim = ghostStyle.rim;
            ghost.flat = ghostStyle.flat;
            ghost.haze = ghostStyle.haze;
            instances.push(ghost);
          }
          if (drawExtras) {
            for (let i = 0; i < extraGhostsActive; i += 1) {
              // #1191 FR7 — no hull for a lane that misses the water.
              if (extraGhostStateScratch[i].markerOnly) continue;
              const place = extraGhostPlacements[i];
              const extra = prim.extraGhosts[i];
              const trs = scullBoatTrs(extraGhostTrsScratch[i], place.world, place.heading);
              // #1191 FR2 — each slot's own warped phase drives its own
              // sweep and pose, so the pack of ghosts strokes at its own
              // rates. A slot that has finished (FR4) holds a resting
              // pose at zero amplitude.
              const slotState = extraGhostStateScratch[i];
              const slotAmp = slotState.rowing ? 1 : 0;
              const slotSweep = oarSweep(crew, slotState.phase, slotAmp);
              const slotPose = crewStrokePose(crew, slotSweep);
              extraGhostPoseArgs.boatTrs = trs;
              extraGhostPoseArgs.sweep = slotSweep;
              extraGhostPoseArgs.stroke = slotPose;
              extraGhostPoseArgs.bladeHeightRad = bladeHeightAngleRad(slotState.phase);
              extraGhostPoseArgs.featherRad = featherAngleRad(slotState.phase);
              scullPrimitiveTransform(extra.model, prim, extraGhostPoseArgs);
              // #1135 RV-16 FR1 — each extra slot gets its own hue so a
              // pack of ghosts fans out in distinct colours. Slot 0's
              // style is left on GHOST_SCULL_STYLE (Dan's #728 lock).
              const perSlot = ghostMask ? ghostStyle : ghostStyleForSlot(i + 1);
              extra.tint = perSlot.tint;
              extra.alpha = perSlot.alpha;
              extra.rim = perSlot.rim;
              extra.flat = perSlot.flat;
              extra.haze = perSlot.haze;
              instances.push(extra);
            }
          }
        }
      }
      for (const prim of boatScullAltPrimitives) prim.instances.length = 0;
    }
    boatPass.boat.write(device, {
      model: boatPlacement.modelMatrix,
      bones: boatBones,
      tintRGBA: BOAT_TINT,
      ghost: false,
      visible: true,
    });
    if (ghostInfo) {
      boatPass.ghost.write(device, {
        model: ghostPlacement.modelMatrix,
        bones: ghostBones,
        tintRGBA: GHOST_TINT,
        ghost: true,
        visible: true,
      });
    }

    // #577 slice 2 — advance the fleet, position each member on the
    // route curve, write per-instance uniforms. The visible count is
    // `tierCaps.fleetCount`, clamped to the pass's capacity.
    if (!fleetState.current || fleetState.current.routeMeters !== totalDistanceMeters) {
      fleetState.current = mutableFleet(createFleet({
        count: tierCaps.fleetCount,
        routeMeters: totalDistanceMeters,
        routeId: opts.routeId,
        playerStartMeters: boatPlacement.distanceMeters,
        waterHalfWidth: fleetWater,
      }));
      lastFleetTime = frame.time;
    }
    const fleetDt = lastFleetTime >= 0 ? Math.max(0, frame.time - lastFleetTime) : 0;
    // #736 FR5 — advanced in place: no new members a frame.
    advanceFleetInPlace(fleetState.current, boatPlacement.distanceMeters, fleetDt);
    lastFleetTime = frame.time;
    const fleetMembers = fleetState.current.members;
    if (!fleetKitsFor || fleetKitsFor.members !== fleetMembers || fleetKitsFor.top !== currentAppearance.top) {
      fleetKits.length = 0;
      for (const m of fleetMembers) fleetKits.push(fleetKitFor(m.seed, currentAppearance.top));
      fleetKitsFor = { members: fleetMembers, top: currentAppearance.top };
    }
    // #577 D6b — compute the "avoid this palette entry" index once per
    // frame from the player's current unisuit top, so no fleet member
    // wears the same top colour as the player.
    const fleetExcludeIndex = fleetPaletteIndexForColor(currentAppearance.top);
    // #728 FR4 — members in the window's hidden bands are not drawn at
    // all (nor cast shadows); the rest pack into the first slots, faded
    // by their distance from the player.
    let visibleFleet = 0;
    // #736 — telemetry rows are reused, one per visible slot.
    const fleetTelemetry = telemetry.fleet.members;
    // #1140 FR1 — each member owns its own stroke clock
    // (`member.strokePhase`, `member.cadenceSpm`), advanced in
    // `advanceFleetInPlace` from the member's own effective pace via
    // `cadenceForPace`. Amplitude still rides the player's intensity.
    const fleetAmp = strokeAmplitude(rideFrame);
    for (let i = 0; i < fleetMembers.length && visibleFleet < FLEET_INSTANCE_CAPACITY; i += 1) {
      const member = fleetMembers[i];
      let relative = member.distanceMeters - boatPlacement.distanceMeters;
      const half = totalDistanceMeters / 2;
      if (relative > half) relative -= totalDistanceMeters;
      else if (relative < -half) relative += totalDistanceMeters;
      let fade = fleetFadeFor(relative);
      if (fade <= 0) continue;
      // #757 VP-33 — not behind the start or past the finish of a route
      // that does not loop.
      if (!fleetMemberOnCourse(relative, boatPlacement.distanceMeters, totalDistanceMeters, !!rideFrame?.loop)) continue;
      const slot = visibleFleet;
      visibleFleet += 1;
      const syntheticFrame = fleetFrameScratch;
      syntheticFrame.distanceMeters = member.distanceMeters;
      syntheticFrame.elapsedSeconds = frame.time;
      placeBoat(
        fleetPlacements[slot],
        routeCurve,
        syntheticFrame,
        totalDistanceMeters,
        curveLength,
        member.laneOffsetMeters,
      );
      // #1135 RV-16 FR2 — any fleet hull inside the camera's near cone
      // fades to CAMERA_NEAR_FADE_ALPHA so it stops blowing out the
      // foreground. The camera rig holds last frame's state (the new
      // one is written below this loop); a one-frame lag is invisible.
      {
        const cam = cameraRig.applied.position;
        const lookAt = cameraRig.applied.lookAt;
        const fwdX = lookAt[0] - cam[0];
        const fwdY = lookAt[1] - cam[1];
        const fwdZ = lookAt[2] - cam[2];
        const mag = Math.hypot(fwdX, fwdY, fwdZ);
        if (mag > 1e-6) {
          const world = fleetPlacements[slot].world;
          const dx = world[0] - cam[0];
          const dy = world[1] - cam[1];
          const dz = world[2] - cam[2];
          const fx = fwdX / mag;
          const fy = fwdY / mag;
          const fz = fwdZ / mag;
          const forward = dx * fx + dy * fy + dz * fz;
          const hullRadius = 4;
          if (forward > -hullRadius && forward < CAMERA_NEAR_CONE_METERS + hullRadius) {
            const radial = Math.hypot(
              dx - fx * forward,
              dy - fy * forward,
              dz - fz * forward,
            );
            const coneR = Math.max(0, forward) * Math.tan(CAMERA_NEAR_CONE_HALF_ANGLE_RAD);
            if (radial < coneR + hullRadius) {
              fade = Math.min(fade, CAMERA_NEAR_FADE_ALPHA);
            }
          }
        }
      }
      const tint = fleetTints[slot];
      tint.set(fleetHullTintFor(member.seed, fleetExcludeIndex));
      // #577 FR3 — golden-ratio steps by the member's index, so no two
      // boats in the pack share a beat.
      const strokeOffset = fleetStrokeOffsetFor(i);
      const kit = fleetKits[i];
      const row = fleetTelemetry[slot] ?? (fleetTelemetry[slot] = {
        crew: member.crew,
        hullColor: [0, 0, 0],
        strokeOffset: 0,
        index: 0,
        kit: { top: [0, 0, 0], hairstyle: 'short', hat: 'none' },
        lane: 0,
        distanceMeters: 0,
        fade: 0,
      });
      row.crew = member.crew;
      row.hullColor[0] = tint[0];
      row.hullColor[1] = tint[1];
      row.hullColor[2] = tint[2];
      row.strokeOffset = strokeOffset;
      row.index = i;
      row.kit.top[0] = kit.top[0];
      row.kit.top[1] = kit.top[1];
      row.kit.top[2] = kit.top[2];
      row.kit.hairstyle = kit.hairstyle ?? 'short';
      row.kit.hat = kit.hatStyle ?? 'none';
      row.lane = member.laneOffsetMeters;
      row.distanceMeters = member.distanceMeters;
      row.fade = fade;
      if (scullLoaded) {
        // #713 — the member rows the scull of its own crew (D2a): the
        // player's when it matches, else the other one, if that loaded.
        const ownCrew = member.crew === playerCrew || boatScullAltPrimitives.length === 0;
        const prims = ownCrew ? boatScullPrimitives : boatScullAltPrimitives;
        const memberCrew = ownCrew ? playerCrew : member.crew;
        const place = fleetPlacements[slot];
        const trs = scullBoatTrs(fleetScullTrs[slot], place.world, place.heading);
        // #1140 FR1 — each member strokes on its own clock: its own
        // `strokePhase` is advanced per frame by its own cadence in
        // `advanceFleetInPlace`, so a pace boat at 1:45 and a player
        // at 2:10 end up on different rates, not just offset in phase.
        const memberPhase = member.strokePhase;
        const memberWarped = warpPhase(
          memberPhase,
          driveFractionFromRate(member.cadenceSpm),
        );
        const memberSweep = oarSweep(memberCrew, memberWarped, fleetAmp);
        // #1164 — fleet members share the puddle pool. Per-member key so
        // each boat's phase is tracked independently. Amp mirrors the
        // sweep's amp so a frozen fleet (fleetAmp=0 while paused) spawns
        // no puddles.
        updatePuddleDecals(puddleState, {
          boatKey: `fleet:${i}`,
          boatWorldX: place.world[0],
          boatWorldZ: place.world[2],
          boatHeadingRadians: place.heading,
          warpedPhase: memberWarped,
          strokeAmplitude: fleetAmp,
          dtSeconds: 0,
        });
        const memberPose = scullPoseScratch.fleet;
        memberPose.boatTrs = trs;
        memberPose.sweep = memberSweep;
        memberPose.stroke = crewStrokePose(memberCrew, memberSweep);
        // #1129 — each fleet member reads its own warped phase.
        memberPose.bladeHeightRad = bladeHeightAngleRad(memberWarped);
        memberPose.featherRad = featherAngleRad(memberWarped);
        for (const prim of prims) {
          if (!isCrewNodeVisible(prim.nodeName ?? prim.group, kit)) continue;
          if (prim.surface === 'monitor') continue;
          const inst = prim.fleet[slot] ?? (prim.fleet[slot] = scullInstance());
          scullPrimitiveTransform(inst.model, prim, memberPose);
          inst.alpha = fade;
          // #1142 FR3 — a club's blades draw from their paint, untinted.
          inst.paint = prim.surface === 'blade' ? kit.bladePaint : undefined;
          inst.tint = inst.paint ? undefined : fleetPrimitiveTint(prim, tint, kit, inst.tint);
          prim.instances.push(inst);
        }
      }
      tint[3] *= fade;
      boatPass.fleet[slot].write(device, {
        model: fleetPlacements[slot].modelMatrix,
        bones: fleetBones,
        tintRGBA: tint,
        ghost: false,
        visible: true,
      });
    }
    // #713 FR1 — with the scull loaded the placeholder fleet is only the
    // fallback, as it is for the player and the ghost.
    boatPass.fleetVisibleCount.value = scullLoaded ? 0 : visibleFleet;
    telemetry.fleet.model = visibleFleet === 0 ? 'none' : scullLoaded ? 'scull' : 'placeholder';
    fleetTelemetry.length = visibleFleet;

    // #438 FR4 — remote rowers. Ranked by proximity, dead-reckoned via
    // the pure plan layer, then placed on the same curve as the local
    // boat. Zero cost when the source is omitted.
    // #1034 — under `__PLAYWRIGHT_TESTING`, fall back to a test-only roster
    // on `window.__TEST_REMOTE_ROWERS` so the marketing shot renderer can
    // populate the live-fleet slots without the full WS + auth stack. Each
    // entry carries `distanceOffsetM` relative to the local boat; the engine
    // re-stamps `tReceived` and recomputes `distanceM` each frame so the
    // roster stays fresh (settle is > STALE_AFTER_MS) and fanned around
    // the player as the demo ride progresses.
    interface TestRemoteRowerSeed {
      readonly playerId: string;
      readonly displayName: string;
      readonly routeId: string;
      readonly distanceOffsetM: number;
      readonly speedMps: number;
      readonly strokeRate?: number;
      /** #1083 D1 — [0, 1), 0 = catch. When set, the slot's phase follows. */
      readonly strokePhase?: number;
      /** #1083 D1 — drive fraction of the stroke cycle. */
      readonly driveRatio?: number;
    }
    const testRemoteRowers = (globalThis as unknown as {
      window?: {
        __PLAYWRIGHT_TESTING?: boolean;
        __DEBUG_REMOTE_ROWERS_ENABLED?: boolean;
        __TEST_REMOTE_ROWERS?: readonly TestRemoteRowerSeed[];
      };
    }).window;
    // The same roster is also the vehicle for the Debug panel's Multiplayer
    // simulator: a dev-only `__DEBUG_REMOTE_ROWERS_ENABLED` flag admits it too,
    // so Dan can seed live rowers without the WS + auth stack, signed in or not.
    const rosterGateOpen =
      DEBUG_TOOLS &&
      (testSeamsEnabled(testRemoteRowers) || testRemoteRowers?.__DEBUG_REMOTE_ROWERS_ENABLED === true);
    const testRosterSource: (() => readonly RemoteRower[]) | undefined =
      rosterGateOpen && Array.isArray(testRemoteRowers?.__TEST_REMOTE_ROWERS)
        ? () => {
            const t = now();
            const local = boatPlacement.distanceMeters;
            return (testRemoteRowers.__TEST_REMOTE_ROWERS ?? []).map((seed) => ({
              playerId: seed.playerId,
              displayName: seed.displayName,
              routeId: seed.routeId,
              distanceM: Math.max(0, local + seed.distanceOffsetM),
              speedMps: seed.speedMps,
              ...(typeof seed.strokeRate === 'number' ? { strokeRate: seed.strokeRate } : {}),
              ...(typeof seed.strokePhase === 'number' ? { strokePhase: seed.strokePhase } : {}),
              ...(typeof seed.driveRatio === 'number' ? { driveRatio: seed.driveRatio } : {}),
              tClient: t,
              tReceived: t,
            }));
          }
        : undefined;
    // #1083 regression fix: Debug-panel seed wins over the real presence
    // source when `__DEBUG_REMOTE_ROWERS_ENABLED` is flipped, so Dan can see
    // the fake rowers he just seeded even though `remoteRowersSource` is
    // always wired and returns `[]` while the WS session is null.
    const rowersSource = pickRemoteRowersSource(
      opts.remoteRowersSource,
      testRemoteRowers,
      testRosterSource,
    );
    let remoteFleetSlotCount = 0;
    let remoteFleetPlanThisFrame: ReturnType<typeof planRemoteBoatFleet> | null = null;
    if (rowersSource) {
      const roster = rowersSource();
      if (roster.length > 0) {
        remoteFleetPlanThisFrame = planRemoteBoatFleet(roster, boatPlacement.distanceMeters, now());
        // #1083 — the writer calls the placer once per slot in order, so a
        // per-frame counter captures the world + heading for each slot.
        let captureIndex = 0;
        remoteFleetSlotCount = writeRemoteFleet({
          device,
          boatPass,
          placements: remoteFleetPlacements,
          bones: remoteFleetBones,
          plan: remoteFleetPlanThisFrame,
          elapsedSeconds: frame.time,
          placeBoat: (placement, distanceMeters, elapsedSeconds, lane) => {
            remoteFleetSyntheticFrame.distanceMeters = distanceMeters;
            remoteFleetSyntheticFrame.elapsedSeconds = elapsedSeconds;
            placeBoat(
              remoteFleetPlaceScratch,
              routeCurve,
              remoteFleetSyntheticFrame,
              totalDistanceMeters,
              curveLength,
              lane,
            );
            placement.modelMatrix.set(remoteFleetPlaceScratch.modelMatrix);
            placement.distanceMeters = remoteFleetPlaceScratch.distanceMeters;
            if (captureIndex < remoteFleetWorlds.length) {
              const w = remoteFleetWorlds[captureIndex]!;
              w[0] = remoteFleetPlaceScratch.world[0];
              w[1] = remoteFleetPlaceScratch.world[1];
              w[2] = remoteFleetPlaceScratch.world[2];
              remoteFleetHeadings[captureIndex] = remoteFleetPlaceScratch.heading;
              captureIndex += 1;
            }
          },
        });
      } else {
        boatPass.remoteFleetVisibleCount.value = 0;
      }
    } else {
      boatPass.remoteFleetVisibleCount.value = 0;
    }
    // #1083 — now place a rower on each remote hull that isn't LOD-dropped
    // to a billboard. The pass pushes scull-primitive instances into the
    // same arrays the local scull uses; `scullLoaded` is still required
    // because the arrays live on each scull primitive.
    if (scullLoaded && remoteFleetPlanThisFrame && remoteFleetSlotCount > 0) {
      const nowMsRemote = now();
      const slots = remoteFleetPlanThisFrame.slots;
      for (let i = 0; i < remoteFleetSlotCount; i += 1) {
        const slot = slots[i]!;
        // #1083 D3 — beyond REMOTE_ROWER_BILLBOARD_M drop to hull-only. A
        // full billboard sprite is a later step; for now `useBillboard`
        // means "no rower mesh", which keeps the per-frame cost flat at
        // the 20-rower cap.
        if (slot.useBillboard) continue;
        // #1083 D5 — the publisher's own appearance when it arrived, or the
        // deterministic hash (#1083 D2) fallback for guests and for frames
        // that haven't carried one yet.
        const crew: 'male' | 'female' =
          slot.appearance?.crew ?? ((slot.appearanceKey & 1) === 0 ? 'female' : 'male');
        const ownCrew = crew === playerCrew || boatScullAltPrimitives.length === 0;
        const prims = ownCrew ? boatScullPrimitives : boatScullAltPrimitives;
        const primCrew: 'male' | 'female' = ownCrew ? playerCrew : crew;
        const kit = slot.appearance
          ? crewPaletteFromPresence(slot.appearance)
          : fleetKitFor(slot.appearanceKey, currentAppearance.top);
        const world = remoteFleetWorlds[i]!;
        const heading = remoteFleetHeadings[i]!;
        const trs = scullBoatTrs(remoteFleetScullTrs[i]!, world, heading);
        // #1083 D4 — advance each slot's phase at frame time so two rowers
        // at different rates visibly stroke out of unison.
        const phase = strokePhaseAt(slot, nowMsRemote);
        const sweep = oarSweep(primCrew, phase, 1);
        const pose = scullPoseScratch.remoteFleet;
        pose.boatTrs = trs;
        pose.sweep = sweep;
        pose.stroke = crewStrokePose(primCrew, sweep);
        const tintScratch = remoteFleetTintScratch;
        // #1142 FR4 — a rower who sent their hull colour rows in it; the
        // hashed hue (#1083 D2) is the fallback.
        const ownHull = kit.hull;
        tintScratch[0] = slot.appearance?.boat && ownHull ? ownHull[0] : slot.tintRGBA[0];
        tintScratch[1] = slot.appearance?.boat && ownHull ? ownHull[1] : slot.tintRGBA[1];
        tintScratch[2] = slot.appearance?.boat && ownHull ? ownHull[2] : slot.tintRGBA[2];
        for (const prim of prims) {
          if (!isCrewNodeVisible(prim.nodeName ?? prim.group, kit)) continue;
          if (prim.surface === 'monitor') continue;
          const inst = prim.remoteFleet[i] ?? (prim.remoteFleet[i] = scullInstance());
          scullPrimitiveTransform(inst.model, prim, pose);
          inst.alpha = slot.alpha;
          // #1142 FR3 — their own club blades, as they published them.
          inst.paint = prim.surface === 'blade' ? kit.bladePaint : undefined;
          inst.tint = inst.paint ? undefined : fleetPrimitiveTint(prim, tintScratch, kit, inst.tint);
          prim.instances.push(inst);
        }
      }
    }
    if (scullLoaded) {
      for (const prim of boatScullPrimitives) sceneryMeshPass.setInstances(prim.id, prim.instances);
      for (const prim of boatScullAltPrimitives) sceneryMeshPass.setInstances(prim.id, prim.instances);
      sceneryMeshPass.flushInstanceGroups();
    }

    telemetry.boat.x = boatPlacement.world[0];
    telemetry.boat.y = boatPlacement.world[1];
    telemetry.boat.z = boatPlacement.world[2];
    // #742 FR6 — the surface under the hull, every frame.
    telemetry.clearance.surface = surfaceAt(routeWater, surfaceLakes, boatPlacement.world[0], boatPlacement.world[2]);
    // #737 FR4 — blade clearance against the ribbon's nearer shore.
    recordClearance(telemetry.clearance, routeWater.shoreDistance(boatPlacement.world[0], boatPlacement.world[2]));
    telemetry.boat.heading = boatPlacement.heading;
    telemetry.boat.distanceMeters = boatPlacement.distanceMeters;
    telemetry.boat.progress = boatPlacement.progress;
    telemetry.boat.holding = !!rideFrame?.holdBoat;
    telemetry.boat.finished = !!rideFrame?.finished;
    telemetry.boat.isPlaying = !!rideFrame?.isPlaying;
    // #748 FR4 / FR6 — publish the signed direction, and count terminus
    // crossings by watching it flip. Each flip is one `routeCompleted`.
    if (boatPlacement.direction !== lastBoatDirection) {
      routeCompletions += 1;
      lastBoatDirection = boatPlacement.direction;
    }
    telemetry.boat.direction = boatPlacement.direction;
    telemetry.boat.routeCompletions = routeCompletions;

    let speedMps = 0;
    if (!telemetry.boat.holding && !telemetry.boat.finished && telemetry.boat.isPlaying) {
      if (lastSpeedTime >= 0) {
        const dt = Math.max(1e-3, frame.time - lastSpeedTime);
        const dd = telemetry.boat.distanceMeters - lastDistanceMeters;
        speedMps = Math.max(0, dd / dt);
      }
    }
    lastDistanceMeters = telemetry.boat.distanceMeters;
    lastSpeedTime = frame.time;
    // #745 FR5 — a frozen scene has no speed (the camera reads it).
    speedMps = frozenVelocity(freeze, speedMps);
    publishSpeedMps(telemetry, speedMps);
    streamSpeedMps = speedMps;
    telemetry.pos.x = boatPlacement.world[0];
    telemetry.pos.y = boatPlacement.world[1];
    telemetry.pos.z = boatPlacement.world[2];
    telemetry.pos.progress = boatPlacement.progress;
    telemetry.crew.cadenceSpm = Math.max(0, rideFrame?.cadence ?? 0);
    telemetry.crew.strokePhase = phase;
    // #1083 Phase 4 — publish the local rower's state once per frame. The
    // publisher throttles; this call is cheap and fire-and-forget.
    if (opts.publishLocalPresence) {
      const spm = strokeClock.smoothedCadenceSpm;
      opts.publishLocalPresence({
        distanceM: boatPlacement.distanceMeters,
        speedMps,
        ...(spm > 0 ? { strokeRate: spm } : {}),
        strokePhase: phase,
        driveRatio: 0.4,
      });
    }
    telemetry.crew.amplitude = amp;
    telemetry.crew.rowers = 1;
    if (ghostInfo) {
      telemetry.ghostMeters.value = ghostInfo.metres;
      telemetry.ghostMeters.active = true;
    } else {
      telemetry.ghostMeters.value = 0;
      telemetry.ghostMeters.active = false;
    }
    // #728 FR1 telemetry: what the ghost is drawn with, and its stroke.
    telemetry.ghostMeters.model = !ghostInfo ? 'none' : boatScullMeshIds.length > 0 ? 'scull' : 'placeholder';
    telemetry.ghostMeters.cadenceSpm = ghostRowing ? ghostRow.cadence : 0;
    telemetry.ghostMeters.strokePhase = ghostPhase;
    telemetry.ghostMeters.lane = ghostLane0?.offset ?? -GHOST_LANE_OFFSET_M;
    telemetry.ghostMeters.markerOnly = ghostMarkerOnly;

    const { camBoat, camTangent, camSample, up, camForward, lightDirection } = frameScratch;
    camBoat[0] = boatPlacement.world[0];
    camBoat[1] = boatPlacement.world[1];
    camBoat[2] = boatPlacement.world[2];
    routeCurve.sample(boatPlacement.progress, camSample);
    camTangent[0] = camSample.tangent[0];
    camTangent[1] = camSample.tangent[1];
    camTangent[2] = camSample.tangent[2];
    // FR5 — the side camera sits on the outside of the bend 30 m ahead.
    {
      const lengthM = routeCurve.lengthMeters;
      const step = lengthM > 0 ? 30 / lengthM : 0;
      let ahead = boatPlacement.progress + step;
      ahead = isSceneryRoute(opts.route) && opts.route.isClosedLoop ? ahead % 1 : Math.min(1, ahead);
      routeCurve.sample(ahead, bendAhead);
      cameraBendSign = bendSignFromTangents(camTangent, bendAhead.tangent, cameraBendSign);
    }
    const cameraDt = lastCameraTime < 0 ? 0 : frame.time - lastCameraTime;
    lastCameraTime = frame.time;
    stepCameraRig(cameraRig, {
      boat: camBoat,
      tangent: camTangent,
      velocityMps: speedMps,
      view: rideFrame?.view ?? 'chase',
      bendSign: cameraBendSign,
      ceilingAt,
      dt: cameraDt,
      aspect: height > 0 ? width / height : 1,
      reducedMotion: reducedMotionQuery?.matches ?? false,
      // #1136 FR3 — the cockpit view couples a small head bob to the
      // sculler's slide; other views ignore the field.
      strokePhase: phase,
      // A spec's seek teleports the boat; the camera goes with it.
      snap: seekMeters !== null,
    });
    const eye = cameraRig.applied.position;
    const target = cameraRig.applied.lookAt;
    mat4LookAt(frame.view, eye, target, up);
    const fovY = (cameraRig.applied.fov * Math.PI) / 180;
    projectionWithInsets(frame.proj, fovY, width, height, viewportInsets, CAMERA_NEAR_M, CAMERA_FAR_M);
    mat4Multiply(frame.viewProj, frame.proj, frame.view);
    // #727 FR1 — kit scenery draws only the cells inside this view.
    sceneryMeshPass.setView(frame.viewProj, eye);
    // #733 VP-15 FR3 telemetry: where the player boat lands on screen, and
    // the area the HUD leaves clear, so a spec can check one is inside the
    // other in every camera view.
    {
      const c = Math.cos(boatPlacement.heading);
      const sn = Math.sin(boatPlacement.heading);
      const bx = boatPlacement.world[0];
      const by = boatPlacement.world[1];
      const bz = boatPlacement.world[2];
      const pts = BOAT_FOOTPRINT.map(
        ([x, y, z]) => [bx + c * x + sn * z, by + y, bz - sn * x + c * z] as [number, number, number],
      );
      telemetry.boat.screenBounds = projectedBounds(frame.viewProj, pts, width, height);
      telemetry.boat.clearRect = clearRect(width, height, viewportInsets);
    }
    // #728 FR2 — the ghost's marker past 30 m, for the host to draw.
    // #748 D7-a — on reverse traversal the ghost is hidden, so the marker
    // goes away with it.
    {
      const marker: GhostMarker | null = ghostInfo && !ghostSuppressed
        ? ghostMarker({
            ghostWorld: [ghostPlacement.world[0], ghostPlacement.world[1], ghostPlacement.world[2]],
            gapMeters: gapMeters(boatPlacement.distanceMeters, ghostInfo.metres),
            viewProj: frame.viewProj,
            width,
            height,
          })
        : null;
      telemetry.ghostMeters.marker = marker;
      // FR2 spec seam: the ghost's box on screen, as for the player boat.
      if (ghostInfo) {
        const c = Math.cos(ghostPlacement.heading);
        const sn = Math.sin(ghostPlacement.heading);
        const [gx, gy, gz] = [ghostPlacement.world[0], ghostPlacement.world[1], ghostPlacement.world[2]];
        const pts = BOAT_FOOTPRINT.map(
          ([x, y, z]) => [gx + c * x + sn * z, gy + y, gz - sn * x + c * z] as [number, number, number],
        );
        telemetry.ghostMeters.screenBounds = projectedBounds(frame.viewProj, pts, width, height);
      } else {
        telemetry.ghostMeters.screenBounds = null;
      }
      const key = marker ? `${Math.round(marker.x)},${Math.round(marker.y)},${marker.meters},${marker.ahead}` : '';
      if (key !== ghostMarkerKey) {
        ghostMarkerKey = key;
        opts.onGhostMarker?.(marker);
      }
    }
    // #1191 FR6 — per-slot labels. Each visible ghost within 150 m gets
    // a chip over its hull in its slot hue. Projected through the same
    // view-proj matrix as the marker above so the two paths agree.
    if (opts.onGhostLabels) {
      ghostLabelsScratch.length = 0;
      const labels = rideFrame?.ghostLabels;
      const slot0Text = labels?.[0];
      if (ghostInfo && !ghostSuppressed && slot0Text) {
        const gap = gapMeters(boatPlacement.distanceMeters, ghostInfo.metres);
        const lbl = ghostLabel({
          slot: 0,
          text: slot0Text,
          color: ghostLabelColorForSlot(0),
          ghostWorld: [ghostPlacement.world[0], ghostPlacement.world[1], ghostPlacement.world[2]],
          gapMeters: gap,
          viewProj: frame.viewProj,
          width,
          height,
        });
        if (lbl) ghostLabelsScratch.push(lbl);
      }
      if (!ghostSuppressed) {
        for (let i = 0; i < extraGhostsActive; i += 1) {
          const text = labels?.[i + 1];
          if (!text) continue;
          const place = extraGhostPlacements[i];
          const slotMetres = telemetry.extraGhostMeters[i]?.value ?? 0;
          const gap = gapMeters(boatPlacement.distanceMeters, slotMetres);
          const lbl = ghostLabel({
            slot: i + 1,
            text,
            color: ghostLabelColorForSlot(i + 1),
            ghostWorld: [place.world[0], place.world[1], place.world[2]],
            gapMeters: gap,
            viewProj: frame.viewProj,
            width,
            height,
          });
          if (lbl) ghostLabelsScratch.push(lbl);
        }
      }
      // Cheap key: slot + rounded x/y + text. The host renders a chip
      // per label, so a two-pixel drift still skips the DOM rewrite.
      const lKey = ghostLabelsScratch
        .map((l) => `${l.slot}:${Math.round(l.x)},${Math.round(l.y)}:${l.text}`)
        .join('|');
      if (lKey !== ghostLabelsKey) {
        ghostLabelsKey = lKey;
        opts.onGhostLabels(ghostLabelsScratch.slice());
      }
    }
    frame.camPos[0] = eye[0];
    frame.camPos[1] = eye[1];
    frame.camPos[2] = eye[2];

    packFrameUniforms(frame, uniformScratch);
    device.queue.writeBuffer(frameUniforms, 0, uniformScratch as BufferSource);

    camForward[0] = target[0] - eye[0];
    camForward[1] = target[1] - eye[1];
    camForward[2] = target[2] - eye[2];
    lightDirection[0] = -frame.sunDir[0];
    lightDirection[1] = -frame.sunDir[1];
    lightDirection[2] = -frame.sunDir[2];
    // #1187 FR5 — the governor may shed the farthest cascade.
    const activeCascades = Math.max(1, atlas.cascades - governor.cascadesShed);
    const computed = computeCascades({
      cascades: activeCascades,
      near: 0.5,
      far: 400,
      // #733: cover the whole canvas, including what shows through the HUD.
      // #735 FR4: fitted with the FOV actually drawn.
      fovY: effectiveFovY(fovY, height, viewportInsets),
      aspect: width / height,
      camPos: eye,
      camForward,
      camUp: up,
      lightDirection,
      lambda: 0.5,
      tileTexels: atlas.tileSize,
    }, frameScratch.cascades);
    shadowStage.payload.cascadeCount = activeCascades;
    for (let i = 0; i < 4; i++) {
      const dst = shadowStage.payload.cascades[i] ?? { viewProj: mat4() };
      shadowStage.payload.cascades[i] = dst;
      if (i < activeCascades) {
        // #727 FR2 — a far cascade not due this frame keeps its tile, so the
        // lit passes keep reading it with the matrix it was drawn with.
        const due = !cascadeDrawn[i] || cascadeDue(i, activeCascades, telemetry.frameStats.frame, shadowCfg.farCascadeCadence);
        dst.refresh = due;
        cascadeDrawn[i] = true;
        if (due) {
          // #1187 FR3 — the cascade is drawn with its static cache's widened
          // footprint; that is redrawn only once the slice outgrows it.
          const need = computed.cascades[i];
          const cache = staticCaches[i];
          const version = sceneryMeshPass.staticCasterVersion;
          const holds = staticCacheHolds(cache, need, lightDirection, version);
          if (!holds) refitStaticCascadeCache(cache, need, lightDirection, version, atlas.tileSize);
          dst.staticRedraw = !holds;
          dst.viewProj.set(cache.viewProj);
          shadowCpu.cascadeViewProj[i].set(cache.viewProj);
          shadowCpu.cascadeRadius[i] = cache.radius;
        }
        shadowCpu.cascadeSplits[i] = computed.splits[i] ?? 0;
      } else {
        // A shed cascade is redrawn in full if it comes back.
        cascadeDrawn[i] = false;
        staticCaches[i].valid = false;
        shadowCpu.cascadeViewProj[i].fill(0);
        shadowCpu.cascadeSplits[i] = 0;
        shadowCpu.cascadeRadius[i] = 0;
      }
    }
    shadowCpu.cascadeCount = activeCascades;
    packShadowUniforms(shadowCpu, shadowScratch);
    device.queue.writeBuffer(shadowUniformsBuf, 0, shadowScratch as BufferSource);
    // #736 — written in place rather than a new array a frame.
    const lastSplits = telemetry.shadows.lastSplits;
    lastSplits.length = computed.splits.length;
    for (let i = 0; i < computed.splits.length; i += 1) lastSplits[i] = computed.splits[i];

    const outputTexture = context.getCurrentTexture();
    const outputView = outputTexture.createView();
    const sceneView = (msaaTargets ? msaaTargets.colour : sceneTexture).createView();
    const depthView = (msaaTargets ? msaaTargets.depth : depthTexture).createView();
    graph.run(device, sceneView, depthView, pixelWidth, pixelHeight, frame, outputView);
    if (pixelProbe?.pending) pixelProbe.capture(outputTexture);

    telemetry.frameStats.frame += 1;
    telemetry.frameStats.dtMs = realDtMs;
    // FR6: what the simulation stepped by. The first frame back from a
    // hidden tab restarts the clocks, so it steps by nothing.
    telemetry.frameStats.simDtMs = resuming ? 0 : Math.min(realDtMs, SIM_DT_CLAMP_MS);
    if (!resuming && realDtMs > 0) recordFrameDt(pacing, realDtMs);
    summariseFramePacing(pacing, telemetry.framePacing);
    telemetry.frameStats.cpuMs = now() - cpuStart;
    // #584 AC3: the GPU-side frame time, read back one frame behind by the
    // timer's bracket passes. Stays 0 when the adapter has no `timestamp-query`.
    telemetry.frameStats.gpuMs = gpuTimer?.gpuMs ?? 0;
    if (telemetry.frameStats.gpuMs > 0) recordFrameDt(gpuWindow, telemetry.frameStats.gpuMs);
    // #1187 FR5 — a new row gives the governor its chance to recover.
    const row = readRowGeneration();
    if (row !== governorRow) {
      governorRow = row;
      governor.beginRow(now());
      // The probe ran before the row began: tell this row it wants a lower tier next time.
      if (governor.probeTierDrop) noteRowTierDropDue();
    }
    if (resuming) governor.reset(now());
    else if (realDtMs > 0) {
      const action: GovernorAction | null = governor.sample({
        nowMs: now(),
        dtMs: realDtMs,
        gpuMs: readForcedGpuMs() ?? telemetry.frameStats.gpuMs,
        // A pinned governor (visual baselines, `__ROWER3D_FORCE_GPU_MS`) is
        // pinned on the CPU side too.
        cpuMs: readForcedGpuMs() === null ? telemetry.frameStats.cpuMs : 0,
      });
      if (action) {
        noteRowGovernorStep();
        if (action === 'tier-drop' || governor.probeTierDrop) noteRowTierDropDue();
      }
    }
    setRowRenderScale(governor.renderScale);
    telemetry.surface.governorSteps = governor.steps;
    telemetry.surface.cascadesShed = governor.cascadesShed;
    telemetry.surface.tierDropDue = governor.tierDropDue || governor.probeTierDrop;
    if (!warmupCostSent && governor.probeResult) {
      warmupCostSent = true;
      opts.onWarmupCost?.(governor.probeResult);
    }
    if (telemetry.frameStats.frame % GPU_SUMMARY_EVERY_FRAMES === 0) summariseFramePacing(gpuWindow, gpuSummary);
    let draws = 0;
    let otherPasses = 0;
    for (const p of graph.passes) {
      if (p.name.startsWith('shadow')) continue;
      if (p.name === 'postfx') continue;
      if (p.name === 'boat' && !boatPass.boatVisible.value && !boatPass.ghostVisible.value) continue;
      draws += 1;
      if (!GROUPED_PASSES.has(p.name)) otherPasses += 1;
    }
    // #737 FR2 — this frame's counts, by group; cumulative ones in total*.
    assembleRenderStats(telemetry.renderStats, {
      passes: draws,
      otherPasses,
      sceneryDispatch: telemetry.scenery.dispatchCount,
      sceneryMesh: sceneryMeshPass.stats,
      sprites: { draws: telemetry.scenery.spriteDraws, pools: telemetry.scenery.pools },
      buildings: telemetry.buildings,
      shadows: telemetry.shadows,
      shadowAtlasBytes: telemetry.shadows.atlasBytes,
    });
    // #737 FR3 — the debug panel's frame cost and pacing, against the tier's budget.
    writePanelStats(panelStats, {
      stats: telemetry.renderStats,
      pacing: telemetry.framePacing,
      tier: opts.tier,
      now: Date.now(),
      gpuMedianMs: gpuSummary.p50,
    });
    recordRenderStats(panelStats);
    // #1187 FR7 — the row's frame times, for the session telemetry.
    if (!resuming && realDtMs > 0) {
      recordRowFrame({
        tier: panelStats.performanceMode,
        dtMs: realDtMs,
        gpuMs: telemetry.frameStats.gpuMs,
        cpuMs: telemetry.frameStats.cpuMs,
      });
    }
    let trees = 0;
    let meshes = 0;
    let treesDrawn = 0;
    let treesRead = false;
    for (const p of telemetry.scenery.pools) {
      if (p.kind !== 'foliage') continue;
      trees += p.instanceCount;
      meshes += 1;
      if (p.drawn >= 0) {
        treesDrawn += p.drawn;
        treesRead = true;
      }
    }
    telemetry.foliage.trees = trees;
    telemetry.foliage.meshes = meshes;
    telemetry.foliage.draws = telemetry.scenery.foliageDraws ?? 0;
    // #737 FR4 — what the GPU cull kept, read back every few frames; −1
    // until the first read lands.
    telemetry.foliage.drawn = treesRead ? treesDrawn : meshes === 0 ? 0 : -1;
    telemetry.foliage.speciesDrawn = speciesDrawnOf(telemetry.scenery.pools);
    telemetry.foliage.biome = profileForProgressAtBoat?.(boatPlacement.progress, 'left') ?? null;
    telemetry.camera.x = eye[0];
    telemetry.camera.y = eye[1];
    telemetry.camera.z = eye[2];
    telemetry.camera.lookX = target[0];
    telemetry.camera.lookY = target[1];
    telemetry.camera.lookZ = target[2];
    telemetry.camera.fov = cameraRig.applied.fov;
    {
      const ceiling = ceilingAt(eye[0], eye[2]);
      telemetry.camera.ceiling = Number.isFinite(ceiling) ? ceiling : null;
    }
  };

  // Lazy flora atlas load (#562 FR2 / FR3). The decoder lives in its own
  // chunk — the engine's main chunk doesn't pull it unless a KTX2 asset is
  // actually fetched. The texture itself is published to telemetry so the
  // smoke can read atlasKind + atlasBytes without a GPU readback.
  type AtlasHandle = Awaited<ReturnType<typeof loadFloraAtlas>>;
  let atlasHandle: AtlasHandle | null = null;
  void loadFloraAtlas(device, opts.tier, {
    url: assetUrl('/assets/flora/atlas'),
    // #917 FR1 — 8 species slices × 2×2 variant tiles of 256²; the atlas
    // is a 4×2 grid of 512² slices.
    pngWidth: 2048,
    pngHeight: 1024,
  })
    .then((handle) => {
      if (disposed) {
        handle.texture.dispose();
        return;
      }
      atlasHandle = handle;
      opts.onLoadPhase?.('atlas', 'done');
      telemetry.textures.atlasKind = handle.kind;
      telemetry.textures.transcodedMs = handle.transcodedMs;
      telemetry.textures.mipsGenerated = handle.texture.mipLevelCount;
      const bytesFmt = handle.kind === 'ktx2' ? 'bc7-rgba-unorm-srgb' : 'rgba8unorm-srgb';
      telemetry.textures.atlasBytes = textureBytes(
        handle.texture.width,
        handle.texture.height,
        bytesFmt,
        handle.texture.mipLevelCount,
      );
    })
    .catch(() => {
      telemetry.textures.atlasKind = 'placeholder';
      if (!disposed) opts.onLoadPhase?.('atlas', 'failed');
    });

  const setAppearance = (palette: CrewPalette): void => {
    currentAppearance = palette;
    for (const prim of boatScullPrimitives) {
      // #736 FR4 — hair and hat visibility only change with the palette.
      prim.visible = isCrewNodeVisible(prim.nodeName, palette);
      if (!prim.slot || !prim.authoredColors) continue;
      const tinted = tintPrimitiveColors(prim.authoredColors, prim.slot, palette);
      sceneryMeshPass.writeColors(prim.id, tinted);
    }
  };

  // #578 FR2 — expose the seam on a window global so an attach caller
  // without a scene reference (the Svelte picker in a sibling component)
  // can still push a palette change. Gated to Playwright + the shell's
  // own useRowerAppearance effect; a stray page cannot reach into the
  // engine without discovering the key.
  const SET_APPEARANCE_KEY = '__ROWER3D_SET_APPEARANCE' as const;
  try {
    (globalThis as unknown as Record<string, unknown>)[SET_APPEARANCE_KEY] = setAppearance;
  } catch { /* non-browser (SSR) — the shell never calls it there anyway */ }

  const setViewportInsets = (insets: unknown): void => {
    if (disposed) return;
    viewportInsets = sanitiseInsets(insets);
  };

  const setConditions = (conditions: unknown): void => {
    if (disposed || !isLightingConditions(conditions)) return;
    applyLighting(conditionsToFrameLighting(conditions));
    telemetry.conditions.updates += 1;
  };

  const setWaterState = (state: unknown): void => {
    if (disposed || !isWaterState(state)) return;
    applyWaterState(state);
    telemetry.waterState.updates += 1;
  };
  // #730 — the same seam for specs that switch conditions mid-row. The
  // shell goes through `RideRenderer.setConditions`; this is for tests.
  const SET_CONDITIONS_KEY = '__ROWER3D_SET_CONDITIONS' as const;
  const SET_WATER_STATE_KEY = '__ROWER3D_SET_WATER_STATE' as const;
  const HIDE_GHOST_KEY = '__ROWER3D_HIDE_GHOST' as const;
  const GHOST_MASK_KEY = '__ROWER3D_GHOST_MASK' as const;
  const PLAYER_MASK_KEY = '__ROWER3D_PLAYER_MASK' as const;
  const HOLD_FRAME_KEY = '__ROWER3D_HOLD_FRAME' as const;
  const SEEK_METERS_KEY = '__ROWER3D_SEEK_METERS' as const;
  const READ_PIXELS_KEY = '__ROWER3D_READ_PIXELS' as const;
  const SCENERY_CLEARANCE_KEY = '__ROWER3D_SCENERY_CLEARANCE' as const;
  if (opts.testMode) {
    try {
      // #761 — read by scenery-clearance.spec.ts.
      (globalThis as unknown as Record<string, unknown>)[SCENERY_CLEARANCE_KEY] = sceneryClearance;
      // #807 — draw a frame and sample its pixels from the GPU.
      (globalThis as unknown as Record<string, unknown>)[READ_PIXELS_KEY] = (grid = 20, minBrightness = 15) => {
        const result = pixelProbe!.request(grid, minBrightness);
        frameOnce();
        return result;
      };
      (globalThis as unknown as Record<string, unknown>)[SET_CONDITIONS_KEY] = setConditions;
      (globalThis as unknown as Record<string, unknown>)[SET_WATER_STATE_KEY] = setWaterState;
      (globalThis as unknown as Record<string, unknown>)[HIDE_GHOST_KEY] = (hidden: boolean) => {
        ghostHidden = !!hidden;
      };
      (globalThis as unknown as Record<string, unknown>)[GHOST_MASK_KEY] = (on: boolean) => {
        ghostMask = !!on;
      };
      (globalThis as unknown as Record<string, unknown>)[PLAYER_MASK_KEY] = (on: boolean) => {
        playerMask = !!on;
      };
      (globalThis as unknown as Record<string, unknown>)[HOLD_FRAME_KEY] = (on: boolean) => {
        holdFrame = !!on;
      };
      (globalThis as unknown as Record<string, unknown>)[SEEK_METERS_KEY] = (metres: number | null) => {
        seekMeters = typeof metres === 'number' && Number.isFinite(metres) ? Math.max(0, metres) : null;
      };
    } catch { /* non-browser */ }
  }
  // Reference so a build-time dead-code pass doesn't drop the helper:
  void flatPrimitiveColors;

  // #726 FR1 — the first frame the player sees already holds every model
  // with an instance within the start window, so nothing arrives on screen
  // in the opening seconds. They register here, all at once and without a
  // fade: the loading bar is still up. One still loading after
  // START_SCENERY_TIMEOUT_MS joins the stream queue and fades in (FR3).
  /**
   * #1221 — the camera's pose at the start, as the first frame will place
   * it: the boat on the start line (the same origin as the near window
   * below), the view the host asks for, the fog the conditions set. Null
   * when the route has no length.
   */
  const startCameraPose = (): StartPose | null => {
    if (!(routeCurve.lengthMeters > 0)) return null;
    const ride = opts.getFrame?.() ?? null;
    const sample = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    routeCurve.sample(0, sample);
    const target = cameraTarget(
      { boat: sample.position, tangent: sample.tangent, velocityMps: 0, view: ride?.view ?? 'chase', bendSign: 0, ceilingAt },
      createRigTarget(),
    );
    const aspect = height > 0 ? width / height : 1;
    const fovY = (portraitFov(target.fov, aspect) * Math.PI) / 180;
    return {
      eyeX: target.position[0],
      eyeZ: target.position[2],
      forwardX: target.lookAt[0] - target.position[0],
      forwardZ: target.lookAt[2] - target.position[2],
      halfFovRadians: Math.atan(Math.tan(fovY / 2) * Math.max(1, aspect)),
      fogDensity: frame.fog[1],
      farPlane: CAMERA_FAR_M,
    };
  };
  let firstFrameDrawn = false;
  const frameOnce = (): void => {
    drawFrame();
    if (firstFrameDrawn || disposed) return;
    firstFrameDrawn = true;
    const failed = new Set(telemetry.scenery.failedIds);
    telemetry.scenery.registeredAtFirstFrame = [...sceneryLoaded].filter((id) => !failed.has(id));
    opts.onLoadPhase?.('frame', 'done');
  };
  opts.onLoadPhase?.('scene', 'done');
  // #726 FR7 — the start waits only for what is near, not the far silhouettes.
  // #957 FR5 — "near" is now the small first-frame window
  // (`FIRST_FRAME_LOOKAHEAD_METERS`); everything else inside the normal
  // look-ahead streams in through the same path as `streamScenery`, so a
  // kit-dense start never holds the row up and the host cap (#287) is kept.
  // #1221 (#1189 FR3) — and everything the start camera can see: in its
  // frustum, inside fog visibility and the model's own draw distance. The
  // near window stays so the bow, side and stern views are dressed too.
  const startPose = startCameraPose();
  const startVisibleIds = startPose
    ? sceneryVisibleFromPose(sceneryPlan, startPose, {
      drawDistanceFor: sceneryDrawDistanceFor,
      radiusFor: (id) => footprintRadiusFor(id, BUILT_IN_FOOTPRINT_LOOKUP),
      fogExemptFor: (id) => !!silhouetteRowOf(id),
    })
    : [];
  const nearWindowIds = sceneryModelsToLoad(
    sceneryPlan,
    new Set(),
    0,
    FIRST_FRAME_LOOKAHEAD_METERS,
    Infinity,
    { kindFloors: false },
  );
  const firstFrameIds = [...new Set([...nearWindowIds, ...startVisibleIds])];
  telemetry.scenery.startVisibleIds = startVisibleIds;
  const streamedNearIds = sceneryModelsToLoad(
    sceneryPlan,
    new Set(firstFrameIds),
    0,
    streamLookaheadMeters(0),
    Infinity,
    { kindFloors: false },
  );
  telemetry.scenery.nearStartIds = firstFrameIds;
  // #287 / #870 FR5 — a static host answers 503 past ~20 GLB fetches at
  // once; firstFrameIds is small enough to stay well inside the cap, and
  // streamedNearIds trickles through `streamScenery`'s own loop below.
  for (const id of firstFrameIds) sceneryLoading.add(id);
  // #1221 — the start set is larger now, so the streamed-near models wait
  // for it to settle and then go through the same limiter: the two never
  // hold more than START_FETCH_CONCURRENCY host fetches between them (#287).
  for (const id of streamedNearIds) sceneryLoading.add(id);
  const streamNearStart = (): void => {
    void mapWithLimit(streamedNearIds, START_FETCH_CONCURRENCY, async (id) => {
      if (disposed) return;
      try {
        const decoded = await loadSceneryModel(id);
        if (!disposed) sceneryRegistrations.push({ id, decoded });
      } catch {
        sceneryLoading.delete(id);
        sceneryLoaded.add(id);
        if (!telemetry.scenery.failedIds.includes(id)) telemetry.scenery.failedIds.push(id);
        telemetry.scenery.failed = telemetry.scenery.failedIds.length;
      }
    });
  };
  // #1221 — the loading bar counts the start models in.
  let startSettled = 0;
  opts.onLoadCount?.('scenery-near', 0, firstFrameIds.length);
  const nearStart = mapWithLimit(
    firstFrameIds,
    START_FETCH_CONCURRENCY,
    async (id) => {
      try {
        const decoded = await loadSceneryModel(id);
        if (disposed) return;
        if (firstFrameDrawn) {
          sceneryRegistrations.push({ id, decoded });
          return;
        }
        registerSceneryModel(id, decoded);
        sceneryMeshPass.setInstances(id, sceneryInstancesFor(id));
        sceneryLoading.delete(id);
        sceneryLoaded.add(id);
        telemetry.scenery.registered = sceneryLoaded.size - telemetry.scenery.failed;
      } catch {
        sceneryLoading.delete(id);
        sceneryLoaded.add(id);
        if (!telemetry.scenery.failedIds.includes(id)) telemetry.scenery.failedIds.push(id);
        telemetry.scenery.failed = telemetry.scenery.failedIds.length;
      } finally {
        startSettled += 1;
        if (!disposed) opts.onLoadCount?.('scenery-near', startSettled, firstFrameIds.length);
      }
    },
  ).then(() => {
    streamNearStart();
    return (streamedNearIds.length > 0 ? 'streaming' : 'done') as 'streaming' | 'done';
  });
  let startTimer: ReturnType<typeof setTimeout> | undefined;
  const nearStatus = await Promise.race([
    nearStart,
    new Promise<'failed'>((resolve) => {
      startTimer = setTimeout(() => resolve('failed'), START_SCENERY_TIMEOUT_MS);
    }),
  ]);
  clearTimeout(startTimer);
  opts.onLoadPhase?.('scenery-near', nearStatus);

  return {
    device,
    frameOnce,
    resume() {
      resumePending = true;
    },
    setAppearance,
    setConditions,
    setWaterState,
    setViewportInsets,
    dispose() {
      if (disposed) return;
      disposed = true;
      stopObserving();
      graph.dispose();
      gpuTimer?.dispose();
      decoderPool.dispose();
      kitTexturesReleased = true;
      for (const texture of kitTextures) texture.destroy();
      strokeMonitorTexture?.destroy();
      for (const pool of scenePools) pool.dispose();
      // #890 FR3 — no separate buildings pool to dispose.
      postFx.dispose();
      sceneTexture.destroy();
      depthTexture.destroy();
      msaaTargets?.colour.destroy();
      msaaTargets?.depth.destroy();
      frameUniforms.destroy();
      lightingUniforms.destroy();
      shadowUniformsBuf.destroy();
      sproutUniforms.destroy();
      atlasHandle?.texture.dispose();
      atlas.dispose();
      try {
        delete (globalThis as unknown as Record<string, unknown>)[SET_APPEARANCE_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SET_CONDITIONS_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SET_WATER_STATE_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[HIDE_GHOST_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[GHOST_MASK_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[PLAYER_MASK_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[HOLD_FRAME_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SEEK_METERS_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[READ_PIXELS_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SCENERY_CLEARANCE_KEY];
      } catch { /* non-browser */ }
      clearPolygonWaterTelemetry();
      clearRenderStats();
      session.dispose();
    },
  };
};
