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

import { cameraSnaps, frozenClock, frozenProgress, frozenVelocity, readSceneFreeze } from './sceneFreeze';
import { CAMERA_FAR_M, cameraNearFor } from './cameraRange';
import {
  mat4LookAt,
  mat4Multiply,
} from '../math/mat4';
import { vec3, vec3Copy, vec3Scale } from '../math/vec3';
import { bendSignFromTangents, cameraTarget, createCameraRig, createRigTarget } from './camera';
import { stageAspectFor, stepCameraRig, waterEdgesAtBoat } from './camera';
import { aimCamera } from './cameraAim';
import { bendAheadProgress, orientWaterEdges, startCameraSample } from './cameraTravel';
import { type StartPose } from './startVisibility';
import {
  NO_INSETS,
  projectionWithInsets,
  type ViewportInsets,
} from '../math/projectionWithInsets';
import { createBankPass } from '../passes/bank';
import { createBoatPass } from '../passes/boat';
// #890 FR3 — buildings pass retired: the kit-mesh pass draws every building.
import { seasonIndex, type Season } from '../../scenery/vegetationPalette';
import { createSceneLife } from './sceneLife';
import {
  DEFAULT_WATER_STATE,
  isWaterState,
  waterStateParams,
  type WaterState,
} from '../../domain/waterState';
import { createCloudsPass } from '../passes/clouds';
import { createRainOverlayPass } from '../passes/rainOverlay';
import { createWakeParticlesPass } from '../passes/wakeParticles';
import { createWakeState, updateWake, wakeHalfWidthMetres, wakeLifetimeSec, wakeSpawnIntervalSec, wakeSpeedMps } from './wakeParticles';
import { bowWaveIntensity } from '../plan/oarBlade';
import { createWaterMotion } from './waterMotion';
import { createOarSplashPass } from '../passes/oarSplashParticles';
import { airborneOarDripCount, clearOarDrips, createOarSplashState } from './oarSplashParticles';
import { createPuddleDecalsPass } from '../passes/puddleDecals';
import { createPuddleDecalState } from './puddleDecals';
import { createWaterPass, finishLineFor, type WaterPass } from '../passes/water';
import { createWaterSsrCapturePass } from '../passes/waterSsrCapture';
import { createSkyPass } from '../passes/sky';
import { createWaterPolygonPass } from '../passes/waterPolygon';
import { polygonRefineTriangleBudget } from '../plan/waterPolygon';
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
} from './waterDetectionSummary';
import { createSceneryMeshPass } from '../passes/sceneryMesh';
import {
  fetchRoutePlacementsRegistry,
} from '../../scenery/placementsForRoute';
import type { RoutePlacementsRegistry } from '../../scenery/routePlacements';
import { createInstancePool, drawnScenePools, type InstancePool, type PoolInput } from '../plan/instancePools';
// #890 FR3 — the buildings pool/pass has been retired; the kit-mesh pass
// draws every building. The segment cap and visibility rank run in
// `sceneryRoute.ts` and the resolved kit entries arrive on the engine
// route's `sceneryGlbs`.
import { loadBoatMesh } from '../plan/boatMeshLoader';
import {
  DEFAULT_CREW_PALETTE,
  flatPrimitiveColors,
  tintPrimitiveColors,
  isCrewNodeVisible,
  type CrewPalette,
} from '../plan/crewPalette';
import { dominantGrassProfile } from '../plan/grassDensityPlan';
import { publishBoatSource, publishFallback } from './health';
import {
  createPlacement,
  placeBoat,
} from './characterPlacement';
import { createDistanceSmoother } from './distanceSmoother';
import { copyRideFrame, type RideFrame } from './rideFrame';
import { RouteCurve } from '../math/curve';
import {
  fleetWaterHalfWidth,
} from './fleet';
import { DEFAULT_WATER_HALF_WIDTH_M, buildWaterStrip } from '../plan/waterStrip';
import { createStripSurface } from '../plan/waterSwell';
import { lakeWater, poolsOffWater, routeWaterFootprint, surfaceAt, withBasins, withLakes } from '../plan/waterFootprint';
import { basinBuoyPosition, basinTurnFor, basinsForCurve } from '../plan/basinFootprint';
import { assetUrl } from '../../utils/assetUrl';
import { createSceneryPass } from './sceneryPass';
import { recordClearance } from './clearance';
import { createPixelProbe } from './pixelProbe';
import { createFrameGrab } from './frameGrab';
import { clearRenderStats } from '../renderStats';

import { FOLIAGE_SHAPES, FOLIAGE_VARIANT_COUNT } from '../../scenery/foliageTexture';
import { createFoliageAtlasPainter } from '../../scenery/foliageAtlasPaint';
import FoliageAtlasWorker from '../../scenery/foliageAtlasWorker?worker';
import { uploadFoliageAtlas } from './foliageAtlasUpload';
import { loadFloraAtlas } from './textureLoader';
import { mipLevelCountFor, textureBytes, warmMipPipelines } from './textures';
import { createFrameGraph, type FrameGraph, type Pass } from './frameGraph';
import { createGpuFrameTimer } from './gpuFrameTimer';
import { shaderGrassStrengthFor } from './shaderGrass';
import type { PerformanceMode } from '../../scenery/sceneryPlacement';
import type { SceneryProfile } from '../../adapters/routeEnrichmentService';
import { createShadowStage, type ShadowTelemetry } from './shadowStage';
import { antialiasWithTaa, postFxaaFor, taaOn } from './msaa';
import { measureAttachAsync } from './attachMeasure';
import { chromaticAberrationEnabled, cloudsDrawn, resolvedTier, tierCapsFor, withWaterSsr } from './tierCaps';
import { publishSpeedMps, type TelemetryHandles } from './telemetry';
import { createPostFx, type PostFxCaps } from './postFx';
import { createTaa, taaSharpen, withoutTaa } from './taa';
import { exposureKeyFor, gradeContrastFor } from './postFxMath';
import {
  conditionsToFrameLighting,
  isLightingConditions,
} from '../plan/conditionsLighting';
import { createScullPosing } from './scullPosing';
import { createSceneryLoader, createSceneryStreaming, BOAT_SCULL_ALT_PREFIX, BOAT_SCULL_PREFIX } from './assetStreaming';
import { framePasses, kitReflects } from './framePasses';
import { placeCourse, raceFinishProgress } from './coursePlacement';
import { planCourseRamps } from './courseRamps';
import { createFrameUniforms } from './frameUniforms';
import { createRenderTargets } from './renderTargets';
import { createFrameStats } from './frameStats';
import { createGhostOverlays } from './ghostOverlays';
import { isSceneryRoute, type RideSceneHandle, type RideSceneOpts } from './rideSceneTypes';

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

/**
 * Build the per-device scene on `device` and configure `canvas` to render
 * it. The scene writes its frame stats into `telemetry` as it draws; the
 * outer `attach` reads those from `__ROWER3D_*` globals the same handles
 * were published under.
 *
 * `canvas` is reused across device swaps (D1-a of #584); the engine
 * reconfigures its `GPUCanvasContext` for the new device each time.
 */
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
  // #807 / #1578 — the presented frame can be copied out: specs read pixels
  // from the GPU, and the row's end-of-row screenshot is grabbed the same way.
  context.configure({
    device,
    format: outputFormat,
    alphaMode: 'opaque',
    usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC,
  });
  const pixelProbe = opts.testMode ? createPixelProbe(device) : null;
  const frameGrab = createFrameGrab(device);
  // #573 P8 — the lit passes render into an HDR offscreen target; PostFxPass
  // composites to the real swap-chain. The `format` prop every lit pass takes
  // is this HDR format; `outputFormat` is only used by the composite + DOF
  // target configs inside PostFxPass.
  const format: GPUTextureFormat = 'rgba16float';

  // #1141 FR1 — the canvas's CSS and backing sizes and the render targets
  // (`renderTargets.ts`). `width`/`height` mirror its CSS size each frame.
  const targets = createRenderTargets({ canvas, device, format, outputFormat, telemetry, opts });
  let width = targets.width;
  let height = targets.height;

  // #1141 FR1 — the uniform buffers, the shadow atlas and the frame block
  // (`frameUniforms.ts`); the scene writes them once a frame.
  const uniforms = createFrameUniforms({ device, telemetry, opts, tierCaps: tierCapsFor(opts.tier) });
  const {
    frame,
    frameUniforms,
    lightingUniforms,
    skyUniforms,
    waterFxUniforms,
    sproutUniforms,
    shadowUniformsBuf,
    shadowCmpSampler,
    atlas,
    applyLighting,
  } = uniforms;
  // #1141 FR1 — the GPU-time governor and the frame record (`frameStats.ts`).
  const stats = createFrameStats({ telemetry, opts, canShedCascades: tierCapsFor(opts.tier).drawShadows && atlas.cascades > 1 });
  const { governor } = stats;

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
  const tierCaps = withWaterSsr(tierCapsFor(opts.tier), opts.graphicsFeatures);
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
  const routeStrip = buildWaterStrip(waterCurve, { edgesForProgress: stripEdgesForProgress });
  const routeWater = routeWaterFootprint(routeStrip);
  // `boat-waterline` — the player's boat floats on the strip the water draws (`plan/waterSwell.ts`).
  const floatOn = opts.graphicsFeatures?.['boat-waterline'] === true && !useLakePolygonWater ? createStripSurface(routeStrip, { swell: opts.graphicsFeatures?.['water-flat-strip'] !== true }) : null;
  const floatOnWater = floatOn ? (x: number, z: number) => floatOn.at(x, z, frame.time) : undefined;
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
  const basinOutlines = basinList.map((b) => ({ centerX: b.center[0]!, centerZ: b.center[2]!, radius: b.radius }));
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

  const routeCurve = waterCurve;
  const curveLength = routeCurve.approximateLength(32);
  const totalDistanceMeters =
    isSceneryRoute(opts.route) && typeof opts.route.totalDistanceMeters === 'number'
      ? Math.max(1, opts.route.totalDistanceMeters)
      : Math.max(1, curveLength);
  // #685 — the per-route extras' sources (`composePlacementsForRoute`); the
  // tier-r registry fetch resolves empty on any failure so the engine boots.
  const placementsRegistry: RoutePlacementsRegistry = await fetchRoutePlacementsRegistry(
    assetUrl('').replace(/\/$/, ''),
  );
  // #1323 — the bridge approach ramps, before the pools so trees keep off them.
  const ramps = planCourseRamps({
    opts, routeCurve, totalDistanceMeters, waterEdgesForProgress, reliefForProgress: routeRelief, water: rejectOnWater, placementsRegistry,
    hedges: opts.graphicsFeatures?.['embankment-hedges'] === true, scrub: opts.graphicsFeatures?.['embankment-scrub'] === true, climate: opts.graphicsFeatures?.['regional-hedgerows'] === true && isSceneryRoute(opts.route) ? opts.route.treeClimate : undefined,
  });
  const offPools = { contains: (x: number, z: number, m?: number) => rejectOnWater.contains(x, z, m) || ramps.footprint.contains(x, z, m) };
  // D7-a of #555: wire the scenery pass unconditionally.
  const offWater = poolsOffWater(isSceneryRoute(opts.route) ? drawnScenePools(opts.route.pools, opts.graphicsFeatures) : [], offPools);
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
  const season = seasonIndex(seasonOverride ?? routeSeason ?? opts.season), groundDryness = opts.graphicsFeatures?.['ground-climate'] === true && isSceneryRoute(opts.route) ? opts.route.groundDryness ?? 0 : 0;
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
    createSceneryMeshPass({ device, format, frameUniforms, lightingUniforms, receiveShadows: tierCaps.castSceneryShadows, season, dryness: groundDryness, graphics: opts.graphicsFeatures }),
    // #1222 (#1189 FR5) — the mip-generation pipelines every streamed kit
    // texture uses, compiled off the GPU process's main thread now rather
    // than synchronously at the first upload mid-row.
    warmMipPipelines(device),
  ]));
  let currentAppearance: CrewPalette = opts.appearance ?? DEFAULT_CREW_PALETTE;
  // #1141 FR1 — the scull and scenery GLB loader (`assetStreaming.ts`). The
  // fetch + GLB decode + primitive merge run off-thread in its Worker pool.
  const loader = createSceneryLoader({
    device,
    sceneryMeshPass,
    tierCaps,
    distanceTier: opts.distanceTier, foliageCards: opts.graphicsFeatures?.['foliage-cards'] === true, barkNatural: opts.graphicsFeatures?.['bark-natural'] === true, rampTurf: opts.graphicsFeatures?.['ramp-turf'] === true, cardGround: opts.graphicsFeatures?.['card-ground'] === true, coreShade: opts.graphicsFeatures?.['card-core-shade'] === true, bakedAo: opts.graphicsFeatures?.['baked-ao'] === true,
    facades: opts.graphicsFeatures?.['kit-facades'] === true,
    ridges: opts.graphicsFeatures?.['kit-ridges'] === true,
    treeline: opts.graphicsFeatures?.['treeline-cards'] === true ? 'cards' : opts.graphicsFeatures?.['kit-treeline'] === true, woodhill: opts.graphicsFeatures?.['woodhill-cards'] === true ? 'cards' : opts.graphicsFeatures?.['kit-woodhill'] === true, bridgeDetail: opts.graphicsFeatures?.['kit-bridge-detail'] === true, launchHull: opts.graphicsFeatures?.['kit-launch-hull'] === true, pylon: opts.graphicsFeatures?.['kit-pylon'] === true, mooredHulls: opts.graphicsFeatures?.['kit-moored-hulls'] === true, bankPlants: opts.graphicsFeatures?.['kit-bank-plants'] === true, farCards: opts.graphicsFeatures?.['far-cards'] === true, instanceCountFor: (id: string) => course.sceneryInstanceMats.get(id)?.length ?? 0, leafPhoto: opts.graphicsFeatures?.['leaf-photo'] === true, lodBySize: opts.graphicsFeatures?.['lod-by-size'] === true, treelineFar: opts.graphicsFeatures?.['treeline-far'] === true, treelineFarNear: opts.graphicsFeatures?.['treeline-far-near'] === true, treelineRidge: opts.graphicsFeatures?.['treeline-ridge'] === true, scrubFar: opts.graphicsFeatures?.['scrub-far'] === true, lowFarTrees: opts.graphicsFeatures?.['low-far-trees'] === true, lifeLod: opts.graphicsFeatures?.['life-lod'] === true, buildingFar: opts.graphicsFeatures?.['building-far'] === true, kitTextured: opts.graphicsFeatures?.['kit-textured'] === true,
    glbDecoderPool: opts.glbDecoderPool,
    appearance: () => currentAppearance,
    onBuildingMaterials: (kind) => { telemetry.buildings.materials = kind; },
  });
  const { loadScull, boatScullMeshIds, boatScullPrimitives, boatScullAltPrimitives } = loader;
  const playerCrew: 'male' | 'female' = opts.crew === 'female' ? 'female' : 'male';
  await measureAttachAsync('crew', () => loadScull(playerCrew, BOAT_SCULL_PREFIX, boatScullPrimitives, true));
  // #713 D2a — the fleet rows both crews; the player's is already loaded.
  if (tierCaps.fleetCount > 0 && boatScullPrimitives.length > 0) {
    await loadScull(playerCrew === 'male' ? 'female' : 'male', BOAT_SCULL_ALT_PREFIX, boatScullAltPrimitives, false);
  }
  opts.onLoadPhase?.('crew', boatScullPrimitives.length > 0 ? 'done' : 'failed');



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
  // kill switch the pre-#542 scene also honours — see `shaderGrass.ts`.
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
    device, graphics: opts.graphicsFeatures,
    format,
    frameUniforms,
    lightingUniforms,
    shadow: shadowResources,
    curve: waterCurve,
    edgesForProgress: stripEdgesForProgress,
    footprint: bankFootprint,
    grass: { profile: bankGrassProfile, strength: bankGrassStrength },
    season, dryness: groundDryness,
    groundLast: tierCaps.leanPasses || opts.graphicsFeatures?.['ground-late'] === true,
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
        fxUniforms: waterFxUniforms,
        shadow: shadowResources,
        graphics: opts.graphicsFeatures,
        polygons: polygonLakes,
        refineMaxTriangles: polygonRefineTriangleBudget(tierCaps.polygonWaterMaxVertices),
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
  // An empty lake tessellation (rings clipped away or malformed) falls back to the strip.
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
        edgesForProgress: stripEdgesForProgress, graphics: opts.graphicsFeatures, ...(opts.graphicsFeatures?.['water-open-edges'] === true ? { openWater: (x: number, z: number) => routeWaterWithBasins.contains(x, z) } : {}),
      }),
  );
  // #890 FR3 — buildings draw as kit meshes in `sceneryMeshPass`.
  const cloudsPassPending = cloudsDrawn(opts.tier, opts.graphicsFeatures)
    ? createCloudsPass({ device, format, frameUniforms, lightingUniforms, graphics: opts.graphicsFeatures })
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
  const wakeState = createWakeState(undefined, wakeLifetimeSec(opts.graphicsFeatures), wakeSpawnIntervalSec(opts.graphicsFeatures), wakeHalfWidthMetres(opts.graphicsFeatures));
  const wakePassPending = tierCaps.drawWakeParticles
    ? createWakeParticlesPass({ device, format, frameUniforms, wakeState, graphics: opts.graphicsFeatures })
    : Promise.resolve(null);
  // #571 oar-blade splash: shared CPU state + a billboard pass. The
  // update loop below detects the catch (phase 0) and finish (phase 0.5)
  // crossings and bursts particles at both blade tips.
  const oarSplashState = createOarSplashState();
  const oarSplashPassPending = tierCaps.drawOarSplash
    ? createOarSplashPass({ device, format, frameUniforms, state: oarSplashState })
    : Promise.resolve(null);
  // #1164 — puddle decals at each extraction, every boat; #1602 FR4: only where the ripple field (FR2) is off.
  const puddleState = createPuddleDecalState();
  const puddlePassPending = tierCaps.drawOarSplash && tierCaps.rippleGridSize === 0
    ? createPuddleDecalsPass({ device, format, frameUniforms, state: puddleState, graphics: opts.graphicsFeatures })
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
    fxaa: postFxaaFor(antialiasWithTaa(tierCaps.antialias, taaOn(opts.graphicsFeatures))),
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
    waterMotion,
    postFx,
  ] = await measureAttachAsync('pipelines', () => Promise.all([
    shadowStagePending,
    createSkyPass({ device, format, frameUniforms, lightingUniforms, skyUniforms, graphics: opts.graphicsFeatures, lean: tierCaps.leanPasses }),
    bankPassPending,
    waterDebugPassPending,
    waterPassPending,
    cloudsPassPending,
    rainPassPending,
    wakePassPending,
    oarSplashPassPending,
    puddlePassPending,
    createWaterMotion(device, opts.tier, puddleState, () => [isSceneryRoute(opts.route) ? opts.route.sceneryGlbs ?? [] : [], sceneryPoolInputs.filter((p) => p.kind === 'foliage').map((p) => p.positions)], { frameUniforms, lightingUniforms, scenery: sceneryMeshPass }, opts.graphicsFeatures?.['water-spectrum'] === true),
    // `taa` — the resolve runs ahead of post-FX, in the same pass.
    createPostFx({ device, sceneFormat: format, outputFormat, caps: postCaps, sharpen: taaSharpen(opts.graphicsFeatures), contrast: gradeContrastFor(opts.graphicsFeatures), exposureKey: exposureKeyFor(opts.graphicsFeatures), bloomQuarter: opts.graphicsFeatures?.['bloom-quarter'] === true, meterHorizon: opts.graphicsFeatures?.['meter-horizon'] === true, highlightHue: opts.graphicsFeatures?.['highlight-hue'] === true }).then((p) => (taaOn(opts.graphicsFeatures) ? createTaa(device, format, p) : withoutTaa(p))),
  ]));
  const msaaResolvePass = await targets.createResolvePass();
  targets.connect(postFx);

  // #894 FR4 / #1134 — at high and up the water (river and, #1599, lakes) reflects a
  // capture of what is drawn before it; #1602 its ripple patch is connected after.
  const reflectingWater = 'setReflectionInputs' in waterPass ? (waterPass as WaterPass) : null;
  const waterSsrCapture =
    tierCaps.drawWaterSsr && reflectingWater
      ? await createWaterSsrCapturePass(device, format, targets.multisampled, targets.ssrTargets(targets.pixelWidth, targets.pixelHeight), (c, d) =>
          reflectingWater.setReflectionInputs(c, d),
        )
      : null;
  targets.connectSsr(waterSsrCapture);
  waterMotion.connect(waterPass);

  // `water-reflections` — the opaque kit ahead of the SSR capture (`framePasses.ts`).
  const passSet = { shadowStage, skyPass, cloudsPass, bankPass, sceneryPass, waterSsrCapture, waterMotionPasses: waterMotion.passes, waterPass, waterDebugPass, boatPass, groundPass: bankPass.groundPass, sceneryMeshPass, rainPass, wakePass, oarSplashPass, puddlePass, msaaResolvePass, postFx: postFx.pass, upscalePass: targets.upscalePass };
  const waterReflections = opts.graphicsFeatures?.['water-reflections'] === true;
  const reflectKit = kitReflects(waterReflections, passSet);
  sceneryMeshPass.setTranslucentDeferred(reflectKit);
  const passes: Pass[] = framePasses(passSet, waterReflections);
  // #584 AC3: GPU frame-time timer. null on adapters without `timestamp-query`
  // (CI's SwiftShader among them), where gpuMs stays 0 and the frame is
  // unchanged.
  const gpuTimer = createGpuFrameTimer(device);
  const graph: FrameGraph = createFrameGraph(passes, gpuTimer);
  stats.bind({ graph, gpuTimer, boatPass, sceneryMeshPass });

  uniforms.bind({ postFx, sceneryMeshPass, shadowStage });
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

  telemetry.route.hasCurve = true;
  telemetry.route.totalDistance = totalDistanceMeters;

  // #1146 — the birds, the coach launch and the people on the bank (`sceneLife.ts`).
  const sceneLife = createSceneLife({
    routeCurve,
    totalDistanceMeters,
    routeKey: opts.routeId ?? 'route',
    tier: resolvedTier(opts.tier), lifeLod: opts.graphicsFeatures?.['life-lod'] === true,
    waterEdgesForProgress,
    reliefForProgress: routeRelief,
    towpathForProgress: isSceneryRoute(opts.route) ? opts.route.towpathForProgress : undefined,
    rowingClubs: isSceneryRoute(opts.route) ? opts.route.rowingClubs : undefined,
    telemetry,
  });
  telemetry.route.curveLength = curveLength;
  telemetry.route.selfParallel = parallelLegs.selfParallel;

  // #1183 FR4 — the finish line the water paints its red/white band before.
  const finishLineFx = finishLineFor(routeCurve, raceFinishProgress(opts.raceCourse, totalDistanceMeters));
  // #1141 FR1 — the furniture, buoys and route GLBs, placed (`coursePlacement.ts`).
  const course = placeCourse({
    opts,
    routeCurve,
    totalDistanceMeters,
    waterEdgesForProgress,
    rejectOnWater,
    basinBuoyPlacements,
    placementsRegistry,
    ramps,
    telemetry,
    rejectedOnWater,
    // #1146 FR7 — a club at the start: its people, pontoon, launch and racks.
    extraFurniture: (composed) => sceneLife.startVenueFurniture(composed), treesOffWater: opts.graphicsFeatures?.['trees-off-water'] === true, kitTextured: opts.graphicsFeatures?.['kit-textured'] === true, landmarkClear: opts.graphicsFeatures?.['landmark-clear'] === true, venueFacing: opts.graphicsFeatures?.['venue-facing'] === true, drawnLake: opts.graphicsFeatures?.['lake-clear'] === true ? drawnLakeWater : undefined, bankAshore: opts.graphicsFeatures?.['bank-ashore'] === true,
  });
  rejectedOnWater = course.rejectedOnWater;
  const { sceneryInstanceMats, sceneryInstancesFor, ceilingAt } = course;

  // #735 VP-17 — the camera follows the rig target through damping and a
  // filtered, rate-limited FOV; see `stepCameraRig`.
  const cameraRig = createCameraRig();
  let lastCameraTime = -1;
  let cameraBendSign = 0;
  const cameraWater = { left: 0, right: 0 };
  const bendAhead = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  // Graphics-overhaul flags (docs/graphics-roadmap.md); omitted = all off.
  const cameraFraming = opts.graphicsFeatures?.['camera-framing'] === true;
  const reducedMotionQuery =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;
  const boatPlacement = createPlacement();
  // #1141 FR1 — the stream plan, the per-frame registration budget and the
  // start set the first frame waits for (`assetStreaming.ts`).
  const streaming = createSceneryStreaming({
    device,
    telemetry,
    sceneryMeshPass,
    loader,
    routeCurve,
    totalDistanceMeters,
    sceneryInstanceMats,
    sceneryInstancesFor,
    boatPlacement,
    cameraRig,
    frame,
    viewSize: () => ({ width, height }),
    testMode: !!opts.testMode, frozen: readSceneFreeze(globalThis as { __ROWER3D_FREEZE?: unknown }) !== null,
    waterCurveSource,
  });
  const profileForProgressAtBoat = isSceneryRoute(opts.route) ? opts.route.profileForProgress : undefined;
  // #728 FR3: the lanes are fitted to the river once per scene.
  const fleetWater = fleetWaterHalfWidth(waterEdgesForProgress, DEFAULT_WATER_HALF_WIDTH_M);
  // #745 FR5 — `__ROWER3D_FREEZE = { time, progress }`, set before load, pins
  // the clock, the boat and the stroke so a visual baseline can be taken at
  // any point on a route. Read once at attach.
  const freeze = readSceneFreeze(globalThis as { __ROWER3D_FREEZE?: unknown });
  const posing = createScullPosing({
    device,
    telemetry,
    boatPass,
    sceneryMeshPass,
    tierCaps,
    opts,
    routeCurve,
    curveLength,
    totalDistanceMeters,
    basinTurn,
    fleetWater,
    boatPlacement,
    boatScullPrimitives,
    boatScullAltPrimitives,
    boatScullMeshIds,
    playerCrew,
    appearance: () => currentAppearance,
    cameraRig,
    oarSplashState,
    puddleState,
    freeze,
    emptyRideFrame,
    now,
  });
  const { ghostPlacement, extraGhostPlacements } = posing;
  // #1141 FR1 — the boats' screen boxes, the ghost marker and labels (`ghostOverlays.ts`).
  const overlays = createGhostOverlays({ telemetry, opts, boatPlacement, ghostPlacement, extraGhostPlacements, remoteLabels: () => posing.remoteLabels() });
  const start = now();
  let disposed = false;
  // #1146 — the life's kits load once `disposed` exists (the callbacks read it).
  sceneLife.loadKits(loader.loadSceneryModel, sceneryMeshPass, () => disposed);
  let viewportInsets: ViewportInsets = sanitiseInsets(opts.viewportInsets);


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
  let holdFrame = false;
  let heldFrame: { time: number; ride: RideFrame | null; smoothed?: RideFrame | null } | null = null;
  const rowedFrameScratch = emptyRideFrame();
  /** #736 — the frame a fleet member is placed from, rewritten per member. */
  const frameScratch = {
    camBoat: vec3(),
    camTangent: vec3(),
    camSample: { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 },
    up: vec3(0, 1, 0),
  };
  const seekFrameScratch = emptyRideFrame();
  const freezeFrameScratch = emptyRideFrame();
  // #724 — test mode: pin the boat at a distance along the route (null rows).
  let seekMeters: number | null = null;
  // #737 VP-19 FR1/FR3 — the real interval between drawn frames, and the
  // pacing window over it. FR6: `resume()` after a hidden tab sets
  // `resumePending`, so the next frame restarts the simulation clocks
  // instead of fast-forwarding them over the time the page was hidden.
  let lastDrawMs = -1;
  let resumePending = false;

  const drawFrame = (): void => {
    if (disposed) return;
    const drawStartMs = now();
    const realDtMs = lastDrawMs < 0 ? 0 : drawStartMs - lastDrawMs;
    lastDrawMs = drawStartMs;
    const resuming = resumePending;
    resumePending = false;
    if (resuming) {
      lastSpeedTime = -1;
    }
    // #584 FR3 — cpuMs is the CPU-side encode time. Measured end-to-end so
    // the frame-graph internal work (pass encodes + submit) plus the engine's
    // uniform packs are inside the window. Follow-up: when `timestamp-query`
    // is live, publish gpuMs from the resolved query buffer; today the device
    // asks for the feature (device.ts) but no pass writes a timestamp yet.
    const cpuStart = now();
    stats.stepRenderScale(cpuStart);
    targets.resize(stats.drawnScale, () => governor.reset(now()));
    width = targets.width;
    height = targets.height;
    if (holdFrame && heldFrame) {
      frame.time = heldFrame.time;
    } else {
      frame.time = frozenClock(freeze, (now() - start) / 1000);
    }
    const rideFrame: RideFrame | null =
      holdFrame && heldFrame ? heldFrame.ride : opts.getFrame ? opts.getFrame() : null;
    if (resuming) {
      lastWakeTime = frame.time;
      posing.resume(frame.time);
      if (rideFrame) distanceSmoother.reset(rideFrame.distanceMeters ?? 0, now());
    }
    if (holdFrame && !heldFrame) heldFrame = { time: frame.time, ride: rideFrame };
    if (!holdFrame) heldFrame = null;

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
    // #1167 — the stroke is stepped before the player placement, so the
    // warped phase and amplitude bake into `boatPlacement` as motion deltas.
    const { phase, motion: playerMotion } = posing.stepPlayer(frame, rideFrame, smoothedFrame);

    placeBoat(
      boatPlacement,
      routeCurve,
      smoothedFrame,
      totalDistanceMeters,
      curveLength,
      smoothedFrame?.laneOffsetM ?? 0, // #1404 FR1 — a regatta boat rows in its own lane
      { reversible: !!opts.reversible, motion: playerMotion, basinTurn, surface: floatOnWater },
    );
    // #1146 — the birds, the coach launch and the people on the bank.
    sceneLife.update(
      {
        time: frame.time,
        boatS: boatPlacement.progress * totalDistanceMeters,
        direction: boatPlacement.direction === -1 ? -1 : 1,
        structuredWorkout: !!rideFrame?.structuredWorkout,
        finished: !!rideFrame?.finished,
      },
      sceneryMeshPass,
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
    uniforms.snapWakeTrail(wakeBx!, wakeBz!);
    // #1166 (#1129 FR7) — the bow wave and stern wash scale with boat
    // speed: emission rate, spread and height all follow
    // `bowWaveIntensity`, 0 at rest and full at 2:00 pace. The speed is the
    // monitor's pace, or last frame's measured travel when there is none.
    const wakeSpeed = wakeSpeedMps(rideFrame?.paceSPer500 ?? 0, streaming.speed());
    const wakeIntensity = bowWaveIntensity(wakeSpeed);
    updateWake(
      wakeState,
      wakeBx!,
      wakeBz!,
      boatPlacement.heading,
      wakeMoving,
      wakeDt,
      { intensity: wakeIntensity, bowWave: true },
    );
    lastWakeTime = frame.time;
    // #894 FR1 wake rings; #1602 the Kelvin wedge and the blade-ripple patch.
    const motion = waterMotion.update({ boatX: wakeBx!, boatZ: wakeBz!, heading: boatPlacement.heading, speedMps: wakeSpeed, intensity: wakeIntensity, moving: wakeMoving, dt: wakeDt });
    uniforms.writeWaterFx(
      wakeMoving, wakeBx!, wakeBz!, frame.time, waterSsrCapture ? (reflectKit ? 'kit' : true) : false, finishLineFx, wakeIntensity,
      motion.kelvin, motion.ripple, motion.shore, motion.panorama, boatPlacement.heading,
      { x: boatPlacement.modelMatrix[12]!, z: boatPlacement.modelMatrix[14]! },
    );
    // Stream scenery that has come within the look-ahead window as the boat
    // advances; already-loaded / in-flight models are skipped.
    // Pass the boat's position along the current lap (already wrapped by
    // `placeBoat` when the frame is looping) together with the loop flag so
    // the stream planner wraps its lookahead window around the seam.
    streaming.stepFrame(boatPlacement.progress * totalDistanceMeters, !!rideFrame?.loop);
    bankPass.setBoatProgress(boatPlacement.progress);
    // #1191 / #970 — slot 0 and the extra ghosts on their lanes, then the
    // oar splashes, drips and puddles of the player and slot 0.
    const { ghostInfo, extraGhostsActive } = posing.placeGhosts(frame, rideFrame);
    posing.stepOarEffects(frame, rideFrame);
    const amp = posing.player.amp;
    posing.poseLocalSculls(rideFrame);
    const ghostSuppressed = posing.ghostSuppressed;
    posing.poseFleet(frame, rideFrame);
    posing.poseRemoteFleet(frame);

    telemetry.boat.x = boatPlacement.world[0]!;
    telemetry.boat.y = boatPlacement.world[1]!;
    telemetry.boat.z = boatPlacement.world[2]!;
    // #742 FR6 — the surface under the hull, every frame.
    telemetry.clearance.surface = surfaceAt(routeWater, surfaceLakes, boatPlacement.world[0]!, boatPlacement.world[2]!);
    // #737 FR4 — blade clearance against the ribbon's nearer shore.
    recordClearance(telemetry.clearance, routeWater.shoreDistance(boatPlacement.world[0]!, boatPlacement.world[2]!));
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
    streaming.setSpeed(speedMps);
    telemetry.pos.x = boatPlacement.world[0]!;
    telemetry.pos.y = boatPlacement.world[1]!;
    telemetry.pos.z = boatPlacement.world[2]!;
    telemetry.pos.progress = boatPlacement.progress;
    telemetry.crew.cadenceSpm = Math.max(0, rideFrame?.cadence ?? 0);
    telemetry.crew.strokePhase = phase;
    // #1083 Phase 4 — publish the local rower's state once per frame. The
    // publisher throttles; this call is cheap and fire-and-forget.
    if (opts.publishLocalPresence) {
      const spm = posing.strokeClock.smoothedCadenceSpm;
      opts.publishLocalPresence({
        distanceM: boatPlacement.distanceMeters,
        speedMps, routeM: boatPlacement.progress * totalDistanceMeters, dir: boatPlacement.direction, // #1418 FR1
        ...(spm > 0 ? { strokeRate: spm } : {}),
        strokePhase: phase,
        driveRatio: 0.4,
      });
    }
    telemetry.crew.amplitude = amp;
    telemetry.crew.rowers = 1;
    posing.publishGhostTelemetry();

    const { camBoat, camTangent, camSample, up } = frameScratch;
    camBoat[0] = boatPlacement.world[0]!;
    camBoat[1] = boatPlacement.world[1]!;
    camBoat[2] = boatPlacement.world[2]!;
    routeCurve.sample(boatPlacement.progress, camSample);
    // The views frame the way the boat travels, so a reversed row looks like a forward one.
    vec3Copy(camTangent, boatPlacement.travel);
    const dir = boatPlacement.direction;
    // FR5 — the side camera sits on the outside of the bend 30 m ahead.
    const closedLoop = isSceneryRoute(opts.route) && !!opts.route.isClosedLoop;
    routeCurve.sample(bendAheadProgress(boatPlacement.progress, dir, routeCurve.lengthMeters, closedLoop), bendAhead);
    vec3Scale(bendAhead.tangent, bendAhead.tangent, dir);
    cameraBendSign = bendSignFromTangents(camTangent, bendAhead.tangent, cameraBendSign);
    const cameraDt = lastCameraTime < 0 ? 0 : frame.time - lastCameraTime;
    lastCameraTime = frame.time;
    // #1186 FR4 — water either side of the boat, so the side camera stays over it.
    waterEdgesAtBoat(stripEdgesForProgress(boatPlacement.progress), camBoat, camSample.position, camSample.tangent, cameraWater);
    orientWaterEdges(cameraWater, dir);
    stepCameraRig(cameraRig, {
      boat: camBoat,
      tangent: camTangent,
      velocityMps: speedMps,
      view: rideFrame?.view ?? 'chase',
      nudge: rideFrame?.cameraNudge, // #1609
      bendSign: cameraBendSign,
      ceilingAt,
      dt: cameraDt,
      aspect: height > 0 ? width / height : 1,
      // #1186 FR1 — the vertical FOV spans the clear rect under HUD insets.
      stageAspect: stageAspectFor(width, height, viewportInsets),
      waterEdges: cameraWater,
      reducedMotion: reducedMotionQuery?.matches ?? false,
      // #1136 FR3 — the cockpit view couples a small head bob to the
      // sculler's slide; other views ignore the field.
      strokePhase: phase,
      framing: cameraFraming,
      // A spec's seek teleports the boat; the camera goes with it.
      snap: cameraSnaps(freeze, seekMeters !== null),
    });
    aimCamera(cameraRig.applied, camBoat); // the gfx lab's GFX_AIM, test seams only
    const eye = cameraRig.applied.position;
    const target = cameraRig.applied.lookAt;
    mat4LookAt(frame.view, eye, target, up);
    const fovY = (cameraRig.applied.fov * Math.PI) / 180;
    projectionWithInsets(frame.proj, fovY, width, height, viewportInsets, cameraNearFor(cameraRig.view ?? 'chase', opts.graphicsFeatures), CAMERA_FAR_M);
    mat4Multiply(frame.viewProj, frame.proj, frame.view);
    // #727 FR1 — kit scenery draws only the cells inside this view.
    sceneryMeshPass.setView(frame.viewProj, eye);
    overlays.update(rideFrame, ghostInfo, ghostSuppressed, extraGhostsActive, frame.viewProj, width, height, viewportInsets);
    postFx.prepareFrame({ ...frame, camPos: eye }, targets.pixelWidth, targets.pixelHeight);
    uniforms.writeFrame(eye);
    // #1187 FR5 — the governor may shed the farthest cascade.
    uniforms.writeShadows(eye, target, up, fovY, width, height, viewportInsets, governor.cascadesShed);

    const outputTexture = context.getCurrentTexture();
    const outputView = targets.presentView(outputTexture.createView());
    const sceneView = targets.colourTarget.createView();
    const depthView = targets.depthTarget.createView();
    graph.run(device, sceneView, depthView, targets.pixelWidth, targets.pixelHeight, frame, outputView);
    if (pixelProbe?.pending) pixelProbe.capture(outputTexture);
    if (frameGrab.pending) frameGrab.capture(outputTexture);

    stats.record(realDtMs, resuming, cpuStart);
    telemetry.foliage.biome = profileForProgressAtBoat?.(boatPlacement.progress, 'left') ?? null;
    telemetry.camera.x = eye[0]!;
    telemetry.camera.y = eye[1]!;
    telemetry.camera.z = eye[2]!;
    telemetry.camera.lookX = target[0]!;
    telemetry.camera.lookY = target[1]!;
    telemetry.camera.lookZ = target[2]!;
    telemetry.camera.fov = cameraRig.applied.fov;
    // #1186 FR5 — both angles, so a spec can hold the horizontal rule.
    telemetry.camera.fovV = cameraRig.applied.fovV;
    telemetry.camera.fovH = cameraRig.applied.fovH;
    {
      const ceiling = ceilingAt(eye[0]!, eye[2]!);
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
  const PLACE_BIRD_KEY = '__ROWER3D_PLACE_BIRD' as const;
  const HIDE_GHOST_KEY = '__ROWER3D_HIDE_GHOST' as const;
  const GHOST_MASK_KEY = '__ROWER3D_GHOST_MASK' as const;
  const PLAYER_MASK_KEY = '__ROWER3D_PLAYER_MASK' as const;
  const HOLD_FRAME_KEY = '__ROWER3D_HOLD_FRAME' as const;
  const DRIPS_KEY = '__ROWER3D_DRIPS' as const;
  const SEEK_METERS_KEY = '__ROWER3D_SEEK_METERS' as const;
  const READ_PIXELS_KEY = '__ROWER3D_READ_PIXELS' as const;
  const SCENERY_CLEARANCE_KEY = '__ROWER3D_SCENERY_CLEARANCE' as const;
  if (opts.testMode) {
    try {
      // #761 — read by scenery-clearance.spec.ts.
      (globalThis as unknown as Record<string, unknown>)[SCENERY_CLEARANCE_KEY] = streaming.sceneryClearance;
      // #807 — draw a frame and sample its pixels from the GPU.
      (globalThis as unknown as Record<string, unknown>)[READ_PIXELS_KEY] = (grid = 20, minBrightness = 15) => {
        const result = pixelProbe!.request(grid, minBrightness);
        frameOnce(true);
        return result;
      };
      (globalThis as unknown as Record<string, unknown>)[SET_CONDITIONS_KEY] = setConditions;
      (globalThis as unknown as Record<string, unknown>)[SET_WATER_STATE_KEY] = setWaterState;
      // #1146 FR2 — put a bird a set distance ahead of the boat, off the line.
      (globalThis as unknown as Record<string, unknown>)[PLACE_BIRD_KEY] = (kind: unknown, aheadM: unknown, lateralM: unknown) => {
        const k = kind === 'swan' ? 'swan' : 'duck';
        sceneLife.placeBird(k, boatPlacement.progress * totalDistanceMeters, Number(aheadM) || 20, Number(lateralM) || 0);
      };
      (globalThis as unknown as Record<string, unknown>)[HIDE_GHOST_KEY] = (hidden: boolean) => {
        posing.setGhostHidden(!!hidden);
      };
      (globalThis as unknown as Record<string, unknown>)[GHOST_MASK_KEY] = (on: boolean) => {
        posing.setGhostMask(!!on);
      };
      (globalThis as unknown as Record<string, unknown>)[PLAYER_MASK_KEY] = (on: boolean) => {
        posing.setPlayerMask(!!on);
      };
      (globalThis as unknown as Record<string, unknown>)[HOLD_FRAME_KEY] = (on: boolean) => {
        holdFrame = !!on;
      };
      // #1165 — recovery drips: how many beads are in the air, and a way to
      // retire them, so a held frame can be drawn with and without them.
      (globalThis as unknown as Record<string, unknown>)[DRIPS_KEY] = {
        airborne: () => airborneOarDripCount(oarSplashState),
        clear: () => clearOarDrips(oarSplashState),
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
    const sample = startCameraSample(routeCurve, ride?.startDirection === -1 ? -1 : 1);
    const aspect = height > 0 ? width / height : 1;
    const stageAspect = stageAspectFor(width, height, viewportInsets);
    // #1186 — frame the start pose like the rig's first frame (same FOV and chase distance).
    const target = cameraTarget(
      {
        boat: sample.position,
        tangent: sample.tangent,
        velocityMps: 0,
        view: ride?.view ?? 'chase',
        bendSign: 0,
        ceilingAt,
        aspect,
        stageAspect,
        framing: cameraFraming,
      },
      createRigTarget(),
    );
    return {
      eyeX: target.position[0]!,
      eyeZ: target.position[2]!,
      forwardX: target.lookAt[0]! - target.position[0]!,
      forwardZ: target.lookAt[2]! - target.position[2]!,
      halfFovRadians: (Math.max(target.fovV, target.fovH) * Math.PI) / 360,
      fogDensity: frame.fog[1]!,
      farPlane: CAMERA_FAR_M,
    };
  };
  let firstFrameDrawn = false;
  const frameOnce = (force = false): void => {
    if (!force && graph.busy(performance.now())) return; // #1184 — the GPU queue is full.
    drawFrame();
    if (firstFrameDrawn || disposed) return;
    firstFrameDrawn = true;
    const failed = new Set(telemetry.scenery.failedIds);
    telemetry.scenery.registeredAtFirstFrame = [...streaming.sceneryLoaded].filter((id) => !failed.has(id));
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
  const nearStatus = await streaming.startLoading(startPose, {
    isDisposed: () => disposed,
    firstFrameDrawn: () => firstFrameDrawn,
    onLoadCount: opts.onLoadCount,
  });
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
    captureFrame() {
      if (disposed) return Promise.resolve(null);
      const grabbed = frameGrab.request();
      frameOnce(true);
      return grabbed;
    },
    captureSettled: () => frameGrab.settled(),
    dispose() {
      if (disposed) return;
      disposed = true;
      streaming.dispose();
      graph.dispose();
      waterMotion.dispose();
      gpuTimer?.dispose();
      loader.dispose();
      for (const pool of scenePools) pool.dispose();
      // #890 FR3 — no separate buildings pool to dispose.
      postFx.dispose();
      targets.dispose();
      uniforms.dispose();
      atlasHandle?.texture.dispose();
      try {
        delete (globalThis as unknown as Record<string, unknown>)[SET_APPEARANCE_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SET_CONDITIONS_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[SET_WATER_STATE_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[PLACE_BIRD_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[HIDE_GHOST_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[GHOST_MASK_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[PLAYER_MASK_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[HOLD_FRAME_KEY];
        delete (globalThis as unknown as Record<string, unknown>)[DRIPS_KEY];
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




