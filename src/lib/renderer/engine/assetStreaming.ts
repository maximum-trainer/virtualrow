/**
 * #1141 FR1 — the scene's asset loading and streaming: the scull GLBs (one
 * mesh per articulated node), the scenery kit GLBs (decoded off-thread, then
 * registered with the kit-mesh pass inside a per-frame budget), the stream
 * plan that fetches models as the boat nears them and frees the ones it has
 * left, and the start set the first frame waits for.
 *
 * Split out of `rideScene.ts`. `createSceneryLoader` is built once the
 * passes exist; `createSceneryStreaming` once the course is placed. Both run
 * in the same order, and on the same frames, as the single-file scene did.
 */

/// <reference types="@webgpu/types" />

import { isPerformanceMode, tierAtLeast } from '../../domain/performanceTier';
import { lod1Wanted } from '../plan/lifeLod';
import { BUILDING_FAR_PATHS } from '../../scenery/buildingFarPaths.generated';
import { TREELINE_MODEL_ID, treelineBaseId } from '../../scenery/treelinePlan';
import { SCENERY_FOOTPRINTS } from '../../scenery/sceneryFootprints.generated';
import { LAMP_GLASS_CODE } from './sceneryMeshBuffers';
import { LOD1_REFERENCE_RADIUS_M, hasLod1Rung, lodBySizeInput, parkedCarLodInput } from '../plan/sceneryLod';
import { loadBuildingAtlas, type BuildingAtlas } from './buildingAtlasLoader';
import { kitModelMaterial } from '../../scenery/buildingMaterials';
import { mat4, mat4Identity, type Mat4 } from '../math/mat4';
import type { RouteCurve } from '../math/curve';
import { FLEET_INSTANCE_CAPACITY } from '../passes/boat';
import { REMOTE_FLEET_CAPACITY } from '../plan/remoteBoatFleet';
import type { SceneryInstance, SceneryMeshPass } from '../passes/sceneryMesh';
import { revealAlpha, computeRevealVisibility } from '../passes/sceneryReveal';
import {
  classifyPaintSlot,
  tintPrimitiveColors,
  isCrewNodeVisible,
  type CrewPalette,
} from '../plan/crewPalette';
import { INSTANCE_CELL_METRES } from '../plan/instanceCells';
import { sceneryLodReachFor } from '../plan/sceneryLod';

/** #1358 — `{ lodReachMetres }` for a model that splits its LOD at its pivot, else nothing. */
const lodReachInput = (id: string): { lodReachMetres?: number } => {
  const reach = sceneryLodReachFor(id);
  return reach === undefined ? {} : { lodReachMetres: reach };
};
import {
  TREE_DRAW_METRES,
  sceneryCastsShadowFor,
  sceneryDrawDistanceAt,
  sceneryDrawDistanceFor,
  isGroundDetail,
  sceneryShadowDistanceFor,
  SCRUB_TREE_IDS,
  TREE_CROSSFADE_SHARE,
  treeDistancesFor,
  treelineFarDistances,
  buildingFarDistances,
} from '../plan/sceneryDrawDistance';
import { mergeNodeGeometry } from '../plan/scullNodeMerge';
import { scullPartUvs } from '../plan/scullSurfaceUvs';
import { otherPuppetFigure } from '../../scene/graphicsFeatures';
import { DEFAULT_LOOK, type FigureId, type RowerLook } from '../../scene/rowerAppearance';
import {
  createGlbDecoderPool,
  type GlbDecoderPool,
  type GlbDecoderPoolOptions,
} from '../../scenery/glbDecoderPool';
import GlbDecodeWorker from '../../scenery/glbDecodeWorker?worker';
import type { SceneryLook } from '../../scenery/glbDecodeWorker';
import { GROUND_HAZE_END_M } from '../plan/groundPlane';
import { silhouetteBaseId, silhouetteRowOf } from '../../scenery/distantSilhouettes';
import { BUILT_IN_FOOTPRINT_LOOKUP, footprintRadiusFor } from '../../scenery/sceneryFootprints';
import { terraceOf } from '../../scenery/osmTerraces';
import { assetUrl } from '../../utils/assetUrl';
import { loadSceneryManifest } from '../../utils/sceneryManifest';
import type { CameraRigState } from './camera';
import type { PlacementState } from './characterPlacement';
import type { FrameUniforms } from './frameGraph';
import { createDecodeReuse } from './decodeReuse';
import { loadRockPhoto } from './groundDetailLoader';
import { CLIFF_ROCK_MODELS } from '../../scenery/cliffs';
import { createKitAlbedoCache, loadKitAlbedo, withLeafPhotoAtlas } from './kitTextureLoader';
import { START_FETCH_CONCURRENCY, mapWithLimit } from './mapWithLimit';
import { addSceneryClearance, emptySceneryClearance, measureSceneryClearance } from './sceneryClearance';
import { farRungSuffix, isTreeCardDir, ownFarSuffix, sceneryAssetDirFor, sceneryFolderFor, sceneryLookFor } from './sceneryFolder';
import { TREE_CARD_IDS } from '../../scenery/treeCardIds';
import {
  createRegistrationQueue,
  FIRST_FRAME_LOOKAHEAD_METERS,
  planSceneryStream,
  sceneryModelsToLoad,
  sceneryModelsToUnload,
  wantsHqRung,
  SCENERY_REGISTER_BUDGET_MS,
  streamLookaheadMeters,
  streamNeedsRecheck,
  type SceneryStreamEntry,
  type StreamLook,
  type CurveDistanceSample,
} from './sceneryStreamPlan';
import { MAX_EXTRA_GHOSTS, scullInstance, type BoatScullPrimitive } from './scullPosing';
import { sceneryVisibleFromPose, type StartPose } from './startVisibility';
import type { Rower3DSceneryReveal, TelemetryHandles } from './telemetry';
import { lateMipPipelineCompiles } from './textures';
import type { BuildingTierCaps } from './tierCaps';

/**
 * #726 FR1 — how long the start waits for the scenery near it. A model that
 * is still loading after this streams in later with the FR3 fade, so a slow
 * network costs a fade, not a stuck loading bar.
 */
export const START_SCENERY_TIMEOUT_MS = 20_000;

/** The player's scull: one mesh id per node, `boat-scull:<n>`. */
export const BOAT_SCULL_PREFIX = 'boat-scull';
/** #713 D2a — the other crew's scull, drawn only for fleet members. */
export const BOAT_SCULL_ALT_PREFIX = 'boat-scull-alt';
export const COURSE_FURNITURE_MAX_INSTANCES = 1024;
/**
 * Instance slots for a route model the route places `count` of. At a flat
 * 1024, `setInstances` drew only the first 1024 of a longer list: on a 20 km
 * course the reed margin (2868 pieces) stopped about 7 km in.
 */
export const routeModelSlots = (count: number): number => Math.max(COURSE_FURNITURE_MAX_INSTANCES, Math.ceil(count));

/**
 * #688 — the sceneryMeshPass's shadow-depth loop iterates every
 * registered mesh with instances; small props (buoys, flagpoles,
 * distance markers, bank railings) drop tiny, invisible-at-tier shadows
 * whose depth raster outweighs the visual benefit. Flag them here so
 * the pass skips them in `forEachActiveShadowCaster` while still
 * drawing them in the lit colour pass.
 */
export const SHADOW_NEUTRAL_MODEL_IDS: ReadonlySet<string> = new Set<string>([
  'a01-buoy-lane-sphere',
  'a02-buoy-turn-cylinder',
  'a07-distance-marker-post',
  'a11-bank-railing',
  'a12-regatta-flagpole',
]);

/**
 * Build the default scenery decoder options: a Worker factory in the browser,
 * none in SSR / jsdom tests (the pool falls back to the inline decoder).
 */
export const defaultSceneryDecoderOptions = (): GlbDecoderPoolOptions => {
  if (typeof Worker === 'undefined') return {};
  return {
    workerFactory: () => new GlbDecodeWorker({ name: 'scenery-decode' }),
  };
};

/**
 * How many instances a scull mesh holds: player, slot-0 ghost, extra ghosts,
 * the fleet where drawn, and every remote rower (#1421 RR-23 FR1: a rower at
 * every distance, at every tier). Remote boats are pushed last, so a cap
 * without them dropped their hulls past the 14th boat (6th at basic) of a
 * full room (laptop run 6, 15 Dec 2026).
 */
export const scullInstanceCount = (fleetCount: number): number =>
  2 + MAX_EXTRA_GHOSTS + (fleetCount > 0 ? FLEET_INSTANCE_CAPACITY : 0) + REMOTE_FLEET_CAPACITY;

export type DecodedScenery = Awaited<ReturnType<GlbDecoderPool['decode']>>;
/**
 * Whether a rung's UVs reach the pass: when the rung carries the atlas
 * (a textured model, or a tier-F model drawn as leaf cards: `treeline-cards`)
 * or it is a kit tree, whose UV lane holds the leaf codes. Without them a
 * card rung draws its cards as solid squares. Pure.
 */
export const rungKeepsUvs = (id: string, rung: Partial<Pick<DecodedScenery, 'albedo' | 'uvs'>>): boolean =>
  !!rung.albedo || sceneryFolderFor(id) === 'tier-e' || (rung.uvs !== undefined && carriesGlassMarks(rung.uvs));

/**
 * `glass-variety` / `window-detail` — a flat rung (no texture) whose decoder
 * marked window panes (`markWindowPanes`: a pane's flat vertex, uv.z 0, has
 * its id and (u, v) in uv.xy). Without its UVs every pane reads the zero
 * buffer: one id, no frame, no room; and a lamp's glass (`markLampGlass`) never lights.
 */
const carriesGlassMarks = (uvs: Float32Array): boolean => {
  for (let i = 0; i + 2 < uvs.length; i += 3) {
    if (uvs[i + 2] === LAMP_GLASS_CODE || (uvs[i + 2] === 0 && (uvs[i] !== 0 || uvs[i + 1] !== 0))) return true;
  }
  return false;
};

export type DecodedSceneryLods = DecodedScenery & { lod1?: DecodedScenery; lod0_hq?: DecodedScenery; far?: DecodedScenery };

export interface SceneryLoaderDeps {
  device: GPUDevice;
  sceneryMeshPass: SceneryMeshPass;
  tierCaps: Pick<BuildingTierCaps, 'fleetCount' | 'drawSceneryHq' | 'shadowSceneryHq' | 'farTreeMetres'>;
  /** #1184 FR7 — the View distance tier, which scales how far kit trees draw. */
  distanceTier?: string | undefined;
  /** `foliage-cards` — load the trees that have one from their leaf-card build. */
  foliageCards?: boolean | undefined;
  /** `mixed-reeds` — reeds and grass on whole-plant cards. */
  mixedReeds?: boolean | undefined;
  /** `kit-facades` — load the OSM buildings from their facade build. */
  facades?: boolean | undefined;
  /** `kit-ridges` — load the backdrop hills from their ridge build. */
  ridges?: boolean | undefined;
  /** `'cards'` (`treeline-cards`) — load the distant treeline strip from its leaf-card build. */
  treeline?: 'cards' | false | undefined;
  /** `'cards'` (`woodhill-cards`) — load the wooded hillside from its leaf-card build. */
  woodhill?: 'cards' | false | undefined;
  /** `kit-bridge-detail` — load the concrete road bridge from its detailed build. */
  bridgeDetail?: boolean | undefined;
  /** `kit-launch-hull` — the umpire / coach launch from its hull build. */
  launchHull?: boolean | undefined;
  /** `kit-pylon` — load the electricity pylon from its braced build. */
  pylon?: boolean | undefined;
  /** `kit-moored-hulls` — load the moored dinghy and cruiser from their hull builds. */
  mooredHulls?: boolean | undefined;
  /** `kit-bank-plants` — load the fern clump and hedgerow from their builds. */
  bankPlants?: boolean | undefined;
  /** `far-cards` — a card tree's far rung from its card build. */
  farCards?: boolean | undefined;
  /** `treeline-far` — treeline strips draw a row of crowns past 400 m (`treelineFarDistances`). */
  treelineFar?: boolean | undefined;
  /** `treeline-ridge` — the strips' far rung is one wood edge, not a row of crowns (`ownFarSuffix`). */
  treelineRidge?: boolean;
  /** `treeline-far-near` — the strips' crowns from 250 m (`TREELINE_NEAR_MESH_METRES`). */
  treelineFarNear?: boolean | undefined;
  /** `scrub-far` — the alder scrub draws and hands over like a kit tree. */
  scrubFar?: boolean | undefined;
  /** `terrain-heightmap` — the route's land is a mesh ({@link loaderDistanceRules}). */
  onTerrain?: boolean | undefined;
  /** `life-lod` — fetch the figures' and birds' LOD1s (`lod1Wanted`). */
  lifeLod?: boolean | undefined;
  /** `building-far` — OSM kit buildings draw a box past ~100 × their radius (`buildingFarDistances`). */
  buildingFar?: boolean | undefined;
  /** `lod-by-size` — a small card tree takes its LOD1 nearer (`lod1MetresBySize`). */
  lodBySize?: boolean | undefined;
  /** `leaf-photo` — the card trees read the leaf atlas stamped with photographed leaves. */
  leafPhoto?: boolean | undefined;
  /** How many instances the route places of a model, for its slots (`routeModelSlots`). */
  instanceCountFor?: ((id: string) => number) | undefined;
  /** `bark-natural` — trunks decoded from their sRGB hex, not lifted 3.5×. */
  barkNatural?: boolean | undefined;
  /** `species-tone` — each species' crown at its own brightness. */
  speciesTone?: boolean | undefined;
  /** `ramp-turf` — the bridge embankment in the bank's grass, not waterline algae. */
  rampTurf?: boolean | undefined;
  /** `card-ground` — the reed fringe's sedge mat lit as ground. */
  cardGround?: boolean | undefined;
  /** `card-core-shade` — a card strip's core darker than its cards. */
  coreShade?: boolean | undefined;
  /** `baked-ao` — hand the kit's baked per-vertex AO (#1040) to the pass. */
  bakedAo?: boolean | undefined;
  /** `kit-textured` — the authored kit buildings sample the material atlas. */
  kitTextured?: boolean | undefined;
  /** `puppet-rower` — the player's figure (`puppetFigureFor`); the others' too, but for a man's and a woman's mixed field. */
  figure?: FigureId | null | undefined;
  /** The tier: below high the puppet crews and the coach come from their light models. */
  tier?: string | undefined;
  /** Whether they are carved puppets or people: what their bodies are made of. */
  look?: RowerLook | undefined;
  glbDecoderPool?: GlbDecoderPoolOptions | undefined;
  /** The player's palette now (the picker can change it mid-row). */
  appearance: () => CrewPalette;
  /** `terrain-cliffs` — the rock photo's loader (tests stub it). */
  loadRockPhoto?: (device: GPUDevice) => Promise<GPUTexture | null>;
  /** #1194 FR5 — the material atlas loader (tests stub it). */
  loadAtlas?: (device: GPUDevice) => Promise<BuildingAtlas | null>;
  /** #1194 FR5 — told when the atlas lands (`__ROWER3D_BUILDINGS.materials`). */
  onBuildingMaterials?: (kind: BuildingAtlas['kind']) => void;
}

/**
 * `baked-ao` — a rung's baked AO for the pass, only with the flag on. Every
 * kit GLB carries `_AO` (#1040), but the decode used to leave it behind, so
 * the kit has always drawn as if fully open; off keeps that look exactly.
 */
export const rungAo = (rung: Pick<DecodedScenery, 'ao'>, on: boolean): { ao: Float32Array } | Record<string, never> =>
  on && rung.ao ? { ao: rung.ao } : {};

/** #1194 FR5 — the models that sample the building material atlas; `kit-textured` adds the authored buildings. */
export const usesBuildingAtlas = (id: string, kitTextured = false): boolean =>
  id.startsWith('d-osm-') || kitModelMaterial(id, kitTextured) !== null;

export type SceneryLoader = ReturnType<typeof createSceneryLoader>;

/**
 * The loader's distance rules in one place: how far a model's mesh draws,
 * how far it shows at all, and the band its far rung covers (null: none).
 * A kit tree takes the tier's band; with `scrubFar` (`scrub-far`) the alder
 * scrub keeps its 250 m mesh and its far rung takes over from where that
 * mesh starts to fade. `onTerrain`: a model on a hill ends where the hill has
 * dissolved, or it would hang in the sky; the silhouettes stay. Pure.
 */
export const loaderDistanceRules = (
  scrubFar: boolean,
  trees: { meshMetres: number; farMetres: number; farStartMetres: number },
  distanceTier?: string,
  onTerrain = false,
) => {
  const drawFor = (id: string): number => {
    const metres = sceneryDrawDistanceAt(id, distanceTier);
    return onTerrain && metres === 0 && silhouetteRowOf(id) === null ? GROUND_HAZE_END_M : metres;
  };
  const farBand = (id: string): { startMetres: number; drawMetres: number } | null => {
    if (trees.farMetres <= 0) return null;
    if (sceneryDrawDistanceFor(id) === TREE_DRAW_METRES) return { startMetres: trees.farStartMetres, drawMetres: trees.farMetres };
    if (scrubFar && SCRUB_TREE_IDS.has(id)) return { startMetres: drawFor(id) * (1 - TREE_CROSSFADE_SHARE), drawMetres: trees.farMetres };
    return null;
  };
  return { drawFor, farBand, visibleFor: (id: string): number => farBand(id)?.drawMetres ?? drawFor(id) };
};

/** Which rung of a puppet scull or coach launch a tier draws: the light one below `fullFrom` (`scripts/build-light-boats.mjs`). */
export const boatRung = (tier: string | undefined, fullFrom: 'high' | 'extra-high' = 'high'): '.glb' | '.lod1.glb' =>
  isPerformanceMode(tier) && !tierAtLeast(tier, fullFrom) ? '.lod1.glb' : '.glb';

/** The coach's launch: a dozen metres off at the nearest, so high draws the light one too. */
export const coachGlbFor = (figure: FigureId, tier?: string): string => `coach-launch-${figure}${boatRung(tier, 'extra-high')}`;

/** The scull GLB a crew rows: with a man or a woman aboard, each crew has its own; the neutral build rows for both. */
export const crewGlbFor = (figure: FigureId | null | undefined, crew: 'male' | 'female', tier?: string): string =>
  figure ? `scull-puppet-${otherPuppetFigure(figure) ? crew : figure}${boatRung(tier)}` : `scull-${crew}.glb`;

/**
 * `treeline-far` / `building-far` — which models have a far rung of their own
 * kind (`ownFarWanted`), and where such a model's mesh hands over to that rung
 * once it has loaded (`ownFarDistances`). Pure.
 */
export const ownFarRules = (
  deps: Pick<SceneryLoaderDeps, 'treelineFar' | 'buildingFar' | 'treelineFarNear' | 'distanceTier' | 'onTerrain'>,
) => ({
  ownFarWanted: (id: string, dir: string): boolean =>
    (deps.treelineFar === true && treelineBaseId(id) === TREELINE_MODEL_ID) || (deps.buildingFar === true && BUILDING_FAR_PATHS.has(`${dir}/${id}`)),
  ownFarDistances: (id: string, decoded: { far?: unknown }): { meshMetres: number; farMetres: number; farStartMetres: number } | null =>
    decoded.far === undefined || !(treelineBaseId(id) === TREELINE_MODEL_ID || id.startsWith('d-osm-'))
      ? null
      : treelineBaseId(id) === TREELINE_MODEL_ID
        ? treelineFarDistances(deps.treelineFarNear === true)
        : // A terrace row switches where one of its houses would.
          buildingFarDistances(SCENERY_FOOTPRINTS[terraceOf(id)?.kit ?? id]?.radius ?? 7, deps.distanceTier, deps.onTerrain),
});

export const createSceneryLoader = (deps: SceneryLoaderDeps) => {
  const { device, sceneryMeshPass, tierCaps } = deps;
  // #1184 FR1/FR7 — how far kit trees draw as meshes and as their far rung.
  const treeDistances = treeDistancesFor(tierCaps.farTreeMetres, deps.distanceTier);
  const rules = loaderDistanceRules(deps.scrubFar === true, treeDistances, deps.distanceTier, deps.onTerrain);
  const drawDistanceFor = rules.drawFor;
  const { ownFarWanted, ownFarDistances } = ownFarRules(deps);
  const assetDirFor = (id: string): string => sceneryAssetDirFor(id, deps.foliageCards === true, TREE_CARD_IDS, deps.facades === true, deps.ridges === true, deps.treeline ?? false, deps.woodhill ?? false, deps.bridgeDetail === true, deps.launchHull === true, deps.pylon === true, deps.mooredHulls === true, deps.bankPlants === true, deps.mixedReeds === true);
  const SCULL_INSTANCES = scullInstanceCount(tierCaps.fleetCount);
  const boatScullMeshIds: string[] = [];
  const boatScullPrimitives: BoatScullPrimitive[] = [];
  const boatScullAltPrimitives: BoatScullPrimitive[] = [];
  // The fetch + GLB decode + primitive merge all run off-thread in a Worker
  // pool so the main thread only pays for the final GPU buffer upload. On a
  // tier-E tree the decode step was taking long enough to drop a frame each
  // time new chunks streamed in; moving it to a worker removes that hitch.
  // In SSR and jsdom tests the pool falls back to an inline decode, so the
  // renderer behaves exactly as before where `Worker` is not available.
  const decoderPool: GlbDecoderPool = createGlbDecoderPool(
    deps.glbDecoderPool ?? defaultSceneryDecoderOptions(),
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
    const crewGlb = crewGlbFor(deps.figure, crewName, deps.tier);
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
        const prim = model.primitives[i]!;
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
        // #1142 — blade and loom coordinates for the shader.
        const pivotPoint: [number, number, number] | undefined = prim.pivotWorldMatrix
          ? [prim.pivotWorldMatrix[12] ?? 0, prim.pivotWorldMatrix[13] ?? 0, prim.pivotWorldMatrix[14] ?? 0]
          : undefined;
        const surface: BoatScullPrimitive['surface'] = slot === 'oarBlade' ? 'blade' : undefined;
        // `scenery-pbr` — blade, loom, and the hull's glossy gelcoat.
        const surfaceUvs = scullPartUvs({
          slot,
          positions: merged.positions,
          nodeWorld: prim.nodeWorldMatrix,
          pivot: pivotPoint,
          nodeName: slotKey,
          look: deps.figure ? (deps.look ?? DEFAULT_LOOK) : null,
        });
        // GLB primitives today ship one scalar baseColor per primitive; the
        // engine fans each out over its own vertices in one per-vertex buffer
        // so a palette change can rewrite the same bytes. Cached so a reset
        // to default is one writeBuffer with no second GLB fetch.
        const authoredColors = merged.colors;
        // Apply the initial appearance up-front so attach(..., { appearance })
        // skips a first-frame flash of the baked colour.
        const initialColors = slot && paint
          ? tintPrimitiveColors(authoredColors, slot, deps.appearance())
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
        const nodeWorld = mat4();
        if (prim.nodeWorldMatrix) {
          for (let k = 0; k < 16; k += 1) nodeWorld[k] = prim.nodeWorldMatrix[k]!;
        } else {
          mat4Identity(nodeWorld);
        }
        let pivotWorld: Mat4 | undefined;
        if (prim.pivotWorldMatrix) {
          pivotWorld = mat4();
          for (let k = 0; k < 16; k += 1) pivotWorld[k] = prim.pivotWorldMatrix[k]!;
        }
        out.push({
          id,
          nodeWorld,
          // Absent rather than `undefined` where the node has none (#892).
          ...(prim.groupName !== undefined ? { group: prim.groupName } : {}),
          ...(pivotWorld !== undefined ? { pivotWorld } : {}),
          slot,
          ...(slotKey !== undefined ? { nodeName: slotKey } : {}),
          ...(surface ? { surface } : {}),
          playerPainted: { model: mat4(), paint: undefined },
          authoredColors,
          visible: isCrewNodeVisible(slotKey, deps.appearance()),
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
  /**
   * Fetch and decode one scenery GLB off-thread. Registration (the GPU
   * buffers) happens later, one model per frame (#726 FR5).
   */
  // #870 FR4 — a model and its silhouettes share one GLB: fetch it once.
  const decodeOnce = createDecodeReuse((key: string, url: string, look: SceneryLook) => decoderPool.decode(key, url, look));
  const loadSceneryModel = async (id: string, opts: { hq?: boolean } = {}): Promise<DecodedSceneryLods> => {
    // #725 FR9 — a distant silhouette (`…@far`, `…@mid`) is its kit model's GLB.
    const base = silhouetteBaseId(id);
    const dir = assetDirFor(base);
    const url = assetUrl(`/assets/${dir}/${base}.glb`);
    const folder = sceneryFolderFor(base);
    const look = sceneryLookFor(folder, deps.barkNatural === true, base, deps.rampTurf === true, deps.cardGround === true, deps.coreShade === true, deps.speciesTone === true);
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
    // `osm-terraces` — a row of a kit building has the rungs its building has.
    const entry = manifest?.models[treelineBaseId(base)] ?? manifest?.models[terraceOf(base)?.kit ?? ''];
    // `life-lod` — the figures and birds draw an LOD1 only with the flag on (`lod1Wanted`).
    // `osm-lod1` — every row ships its own LOD1, whatever its kit building has.
    const hasLod = hasLod1Rung(!!entry?.lod1, dir, terraceOf(base) !== null) && lod1Wanted(dir, deps.lifeLod === true);
    // #973 FR4 — HQ is loaded only on tiers whose cap enables it
    // (`drawSceneryHq`, high / extra-high), only for models the manifest
    // lists one for. Fetched sequentially AFTER LOD0 and LOD1 so the
    // first-frame path (`#908`) is unchanged.
    // #870 FR4 — and only when the caller says the HQ ring can reach it
    // (`wantsHqRung`: not a silhouette, an instance near the route).
    const hasHq = !!entry?.lod0_hq && tierCaps.drawSceneryHq && opts.hq !== false;
    const decoded = await decodeOnce(id, url, look);
    const lod1 = hasLod
      ? await decodeOnce(`${id}.lod1`, assetUrl(`/assets/${dir}/${base}.lod1.glb`), look)
          .catch(() => undefined)
      : undefined;
    const lod0_hq = hasHq
      ? await decodeOnce(`${id}.lod0_hq`, assetUrl(`/assets/${dir}/${base}.lod0_hq.glb`), look).catch(
          () => undefined,
        )
      : undefined;
    // #1184 FR1 — a kit tree's far rung, on tiers that draw one; fetched
    // last (it is a couple of KB) so the first frame is unchanged.
    const hasFar = !!entry?.far && rules.farBand(base) !== null;
    // `treeline-far` / `building-far` — a strip's row of crowns, a building's box.
    const stripFar = ownFarWanted(base, dir);
    const far = hasFar
      ? await decodeOnce(`${id}${farRungSuffix(dir, deps.farCards === true)}`, assetUrl(`/assets/${dir}/${base}${farRungSuffix(dir, deps.farCards === true)}.glb`), look).catch(() => undefined)
      : stripFar
        ? await decodeOnce(`${id}${ownFarSuffix(base, dir, deps.treelineRidge === true)}`, assetUrl(`/assets/${dir}/${base}${ownFarSuffix(base, dir, deps.treelineRidge === true)}.glb`), look).catch(() => undefined)
        : undefined;
    const out: DecodedSceneryLods = { ...decoded };
    if (lod1) out.lod1 = lod1;
    if (lod0_hq) out.lod0_hq = lod0_hq;
    if (far) out.far = far;
    return out;
  };
  // #1194 FR5 — the building material atlas, loaded once on the first
  // kit building and shared by every one (and the masonry bridges).
  let atlasPromise: Promise<BuildingAtlas | null> | null = null;
  let atlasKind: BuildingAtlas['kind'] | 'placeholder' = 'placeholder';
  const buildingAtlas = (): Promise<BuildingAtlas | null> => {
    atlasPromise ??= (deps.loadAtlas ?? loadBuildingAtlas)(device).then(
      (atlas) => {
        if (atlas) {
          atlasKind = atlas.kind;
          deps.onBuildingMaterials?.(atlas.kind);
        }
        return atlas;
      },
      () => null,
    );
    return atlasPromise;
  };
  /** #846 FR5 — kit albedo textures loaded for the models that name one; destroyed with the scene. */
  // Shared by image URL: every tree of a bark family, and every card tree's
  // leaf atlas, is one texture.
  const kitAlbedos = createKitAlbedoCache((glbUrl, ref) => loadKitAlbedo(device, glbUrl, deps.leafPhoto === true ? withLeafPhotoAtlas(ref) : ref));
  let kitTexturesReleased = false;
  const registerSceneryModel = (id: string, decoded: DecodedSceneryLods, revealAt?: number): void => {
    // #846 FR5 — a model whose material points at a texture draws with it
    // once it has loaded; until then (and if it never does) its flat colour.
    if (decoded.albedo) {
      const glbUrl = assetUrl(`/assets/${assetDirFor(silhouetteBaseId(id))}/${silhouetteBaseId(id)}.glb`);
      void kitAlbedos.load(glbUrl, decoded.albedo).then((texture) => {
        if (!texture) return;
        // Landed after the scene went: free it (a second destroy is a no-op).
        if (kitTexturesReleased) {
          texture.destroy();
          return;
        }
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
      ...(rungKeepsUvs(id, decoded) ? { uvs: decoded.uvs } : {}),
      ...rungAo(decoded, deps.bakedAo === true),
      ...(decoded.albedo ? { textured: true } : {}),
      baseColor: decoded.baseColor,
      maxInstances: routeModelSlots(deps.instanceCountFor?.(id) ?? 0),
      castsShadow: !SHADOW_NEUTRAL_MODEL_IDS.has(id) && sceneryCastsShadowFor(id),
      // #727 FR1/FR2 — drawn only where in view, and per shadow cascade.
      cullCellMetres: INSTANCE_CELL_METRES,
      // #725 FR7 — small detail and kit trees only near the camera.
      drawDistanceMetres: ownFarDistances(id, decoded)?.meshMetres ?? drawDistanceFor(id),
      // `governor-detail` — ground detail the GPU governor may draw nearer.
      ...(isGroundDetail(id) ? { detail: true } : {}),
      shadowDistanceMetres: sceneryShadowDistanceFor(id),
      // #1358 — a long bridge splits its LOD rungs at its centre.
      ...lodReachInput(id),
      // #1184 FR1 — the far rung, from where the mesh fades out to the tier's far distance.
      ...(decoded.far && (treeDistances.farMetres > 0 || ownFarDistances(id, decoded))
        ? {
            far: {
              positions: decoded.far.positions,
              normals: decoded.far.normals,
              indices: decoded.far.indices,
              colors: decoded.far.colors,
              uvs: decoded.far.uvs,
              startMetres: ownFarDistances(id, decoded)?.farStartMetres ?? rules.farBand(id)?.startMetres ?? treeDistances.farStartMetres,
              drawMetres: ownFarDistances(id, decoded)?.farMetres ?? rules.farBand(id)?.drawMetres ?? treeDistances.farMetres,
            },
          }
        : {}),
      ...(revealAt !== undefined ? { revealAt } : {}),
      // `lod-by-size` — a card shrub takes its LOD1 where an oak at 120 m would.
      // The split is decided per cull cell, so the cells shrink with it (a
      // 120 m cell reaches nearly to the eye from 60 m away).
      ...(deps.lodBySize === true && isTreeCardDir(assetDirFor(silhouetteBaseId(id)))
        ? lodBySizeInput(SCENERY_FOOTPRINTS[silhouetteBaseId(id)]?.radius ?? LOD1_REFERENCE_RADIUS_M)
        : {}),
      ...parkedCarLodInput(id, deps.tier),
      // #727 FR4 — drawn for the cells beyond 120 m.
      ...(decoded.lod1
        ? {
            lod1: {
              positions: decoded.lod1.positions,
              normals: decoded.lod1.normals,
              indices: decoded.lod1.indices,
              colors: decoded.lod1.colors,
              ...(rungKeepsUvs(id, decoded.lod1) ? { uvs: decoded.lod1.uvs } : {}),
              ...rungAo(decoded.lod1, deps.bakedAo === true),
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
              ...(rungKeepsUvs(id, decoded.lod0_hq) ? { uvs: decoded.lod0_hq.uvs } : {}),
              ...rungAo(decoded.lod0_hq, deps.bakedAo === true),
            },
          }
        : {}),
    });
    // `terrain-cliffs` — the kit's rock wears the photographed stone.
    if (CLIFF_ROCK_MODELS.has(id)) {
      void (deps.loadRockPhoto ?? loadRockPhoto)(device).then((photo) => {
        if (photo && !kitTexturesReleased) sceneryMeshPass.setAlbedo(id, photo);
      });
    }
    // #1194 FR5 — kit buildings and masonry bridges wear the material atlas.
    if (usesBuildingAtlas(id, deps.kitTextured === true)) {
      void buildingAtlas().then((atlas) => {
        if (atlas && !kitTexturesReleased) sceneryMeshPass.setAlbedo(id, atlas.texture);
      });
    }
  };
  const dispose = (): void => {
    decoderPool.dispose();
    kitTexturesReleased = true;
    for (const texture of kitAlbedos.textures()) texture.destroy();
    void atlasPromise?.then((atlas) => atlas?.texture.destroy());
  };
  /** #1184 FR1 — how far a model draws at all: a kit tree to its far rung on tiers that draw one. */
  const visibleDistanceFor = (id: string): number =>
    rules.visibleFor(id);
  return {
    drawDistanceFor,
    visibleDistanceFor,
    /** #1194 FR5 — what the kit buildings are clad in: KTX2, PNG, or flat until the atlas lands. */
    buildingMaterials: (): BuildingAtlas['kind'] | 'placeholder' => atlasKind,
    boatScullMeshIds,
    boatScullPrimitives,
    boatScullAltPrimitives,
    loadScull,
    /** `puppet-rower` — the coach's launch, coach aboard, for the player's build. */
    loadCoach: (figure: FigureId) =>
      decoderPool.decodeModel(assetUrl(`/assets/boat/${coachGlbFor(figure, deps.tier)}`), { preserveNodeTransforms: true }),
    loadSceneryModel,
    registerSceneryModel,
    dispose,
  };
};

export interface SceneryStreamingDeps {
  device: GPUDevice;
  telemetry: TelemetryHandles;
  sceneryMeshPass: SceneryMeshPass;
  loader: Pick<SceneryLoader, 'loadSceneryModel' | 'registerSceneryModel'> & Partial<Pick<SceneryLoader, 'drawDistanceFor' | 'visibleDistanceFor'>>;
  routeCurve: RouteCurve;
  totalDistanceMeters: number;
  sceneryInstanceMats: Map<string, Mat4[]>;
  sceneryInstancesFor: (id: string) => SceneryInstance[];
  boatPlacement: PlacementState;
  cameraRig: CameraRigState;
  /** The frame uniforms: the reveal reads the clock and the fog. */
  frame: FrameUniforms;
  /** The canvas's CSS size now. */
  viewSize: () => { width: number; height: number };
  testMode: boolean;
  /**
   * `__ROWER3D_FREEZE` is set: the clock stands still, so a model streamed
   * in registers revealed; a fade from a time that never moves stays at 0.
   */
  frozen?: boolean | undefined;
  /** The route's racing-line points, for the scenery-clearance seam. */
  waterCurveSource: ReadonlyArray<readonly [number, number, number]>;
}

export interface StartLoadHooks {
  isDisposed: () => boolean;
  firstFrameDrawn: () => boolean;
  onLoadCount?: ((phase: 'scenery-near', done: number, total: number) => void) | undefined;
}

/** One model's focus spot for the gfx lab (`telemetry.scenery.focus`). */
export interface SceneryFocus {
  progress: number;
  lateralM: number;
  x?: number;
  z?: number;
  count?: number;
  front?: [number, number];
  frontM?: number;
}

/**
 * Where the boat passes closest to each model: the gfx lab frames one there.
 * `front` is the way that instance's street front faces: a kit model's front
 * is its local -z once upright, so the lab can stand the camera before it.
 * `frontM` is how far that front stands from the spot (the model's extent
 * toward -z times the instance's stretch): a deep footprint's wall can lie
 * further out than the lab's distance, which put the camera inside it. Pure.
 */
export const sceneryFocusFor = (
  sceneryPlan: readonly SceneryStreamEntry[],
  sceneryInstanceMats: ReadonlyMap<string, readonly Mat4[]>,
  totalDistanceMeters: number,
): Record<string, SceneryFocus> => {
  const focus: Record<string, SceneryFocus> = {};
  for (const entry of sceneryPlan) {
    const along = entry.nearestLateralAlongMeters;
    const lateral = entry.nearestLateralMeters;
    if (along === undefined || lateral === undefined || !Number.isFinite(along) || totalDistanceMeters <= 0) continue;
    const at = entry.nearestXZ;
    const mat = at ? sceneryInstanceMats.get(entry.id)?.find((m) => m[12] === at[0] && m[14] === at[1]) : undefined;
    focus[entry.id] = {
      progress: Math.min(1, along / totalDistanceMeters),
      lateralM: lateral,
      ...(at ? { x: at[0], z: at[1] } : {}),
      ...focusFrontOf(entry.id, mat),
      count: entry.instanceDistances?.length ?? 0,
    };
  }
  return focus;
};

/** The street front's unit direction and distance for one focus instance (`sceneryFocusFor`). Pure. */
const focusFrontOf = (id: string, mat: Mat4 | undefined): Pick<SceneryFocus, 'front' | 'frontM'> => {
  const fx = -(mat?.[8] ?? 0);
  const fz = -(mat?.[10] ?? 0);
  const fl = Math.hypot(fx, fz);
  const minZ = SCENERY_FOOTPRINTS[id]?.minZ;
  const frontM = mat && minZ !== undefined ? -minZ * Math.hypot(mat[8] ?? 0, mat[9] ?? 0, mat[10] ?? 0) : undefined;
  const front: [number, number] = [fx / fl + 0, fz / fl + 0];
  return {
    ...(fl > 1e-6 ? { front } : {}),
    ...(frontM !== undefined && frontM > 0 ? { frontM } : {}),
  };
};

export type SceneryStreaming = ReturnType<typeof createSceneryStreaming>;

export const createSceneryStreaming = (deps: SceneryStreamingDeps) => {
  const {
    device,
    telemetry,
    sceneryMeshPass,
    routeCurve,
    totalDistanceMeters,
    sceneryInstanceMats,
    sceneryInstancesFor,
    boatPlacement,
    cameraRig,
    frame,
  } = deps;
  const { loadSceneryModel, registerSceneryModel } = deps.loader;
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
      position: [cp.position[0]!, cp.position[1]!, cp.position[2]!],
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
  telemetry.scenery.focus = sceneryFocusFor(sceneryPlan, sceneryInstanceMats, totalDistanceMeters);
  // #870 FR4 — fetch a model's HQ rung only where the HQ ring can reach it.
  const loadModel = (id: string): Promise<DecodedScenery> => loadSceneryModel(id, { hq: wantsHqRung(id, entryById.get(id)) });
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
        boatPlacement.world[0]!,
        boatPlacement.world[2]!,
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
      void loadModel(id)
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
    const fx = look[0]! - eye[0]!;
    const fz = look[2]! - eye[2]!;
    if (fx === 0 && fz === 0) return null;
    const fovY = (cameraRig.applied.fov * Math.PI) / 180;
    const { width, height } = deps.viewSize();
    // Horizontal half-FOV from the vertical FOV and the viewport aspect.
    const aspect = height > 0 && width > 0 ? width / height : 1;
    const halfFovX = Math.atan(Math.tan(fovY / 2) * Math.max(1, aspect));
    return computeRevealVisibility({
      eyeX: eye[0]!,
      eyeZ: eye[2]!,
      forwardX: fx,
      forwardZ: fz,
      halfFovRadians: halfFovX,
      fogDensity: frame.fog[1]!,
      fogExempt: !!silhouetteRowOf(entry.id),
      instanceXZ: entry.instanceXZ,
      drawDistance: (deps.loader.visibleDistanceFor ?? sceneryDrawDistanceFor)(entry.id),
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
      registerSceneryModel(id, decoded, deps.frozen === true ? undefined : frame.time);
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


  /**
   * #1149 — where the browser offers idle callbacks, streamed models
   * register there, outside the frame; the 100 ms timeout keeps a busy page
   * from starving the stream. jsdom has none, so unit tests keep the
   * in-frame path.
   */
  type IdleDeadline = { timeRemaining(): number; didTimeout: boolean };
  const idleApi = globalThis as unknown as {
    requestIdleCallback?: (cb: (deadline: IdleDeadline) => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  const idleRegistration = typeof idleApi.requestIdleCallback === 'function';
  let idleHandle: number | null = null;
  let streamingDisposed = false;
  const scheduleIdleRegistration = (): void => {
    if (idleHandle !== null || sceneryRegistrations.pending === 0 || !idleApi.requestIdleCallback) return;
    idleHandle = idleApi.requestIdleCallback(() => {
      idleHandle = null;
      if (streamingDisposed) return;
      registerNextScenery();
    }, { timeout: 100 });
  };

  /**
   * #761 — test mode: keep the scenery clearance up to date as the loaded set
   * changes. #1149 — only newly loaded models are measured; an unload starts
   * over. Re-measuring everything on each load was a ~100 ms frame at 4x CPU.
   */
  const clearanceMeasured = new Set<string>();
  const clearanceAdded: string[] = [];
  const measureClearance = (): void => {
    if (!deps.testMode || sceneryLoaded.size === sceneryClearanceMeasuredAt) return;
    sceneryClearanceMeasuredAt = sceneryLoaded.size;
    let dropped = false;
    for (const id of clearanceMeasured) {
      if (!sceneryLoaded.has(id)) {
        dropped = true;
        break;
      }
    }
    if (dropped) {
      clearanceMeasured.clear();
      measureSceneryClearance(sceneryClearance, deps.waterCurveSource, sceneryLoaded, sceneryInstanceMats, sceneryFailed);
      for (const id of sceneryLoaded) clearanceMeasured.add(id);
      return;
    }
    clearanceAdded.length = 0;
    for (const id of sceneryLoaded) {
      if (!clearanceMeasured.has(id)) clearanceAdded.push(id);
    }
    addSceneryClearance(sceneryClearance, deps.waterCurveSource, clearanceAdded, sceneryInstanceMats, sceneryFailed);
    for (const id of clearanceAdded) clearanceMeasured.add(id);
  };

  /**
   * #1149 — the clearance seam is test-only work, so where the browser offers
   * idle callbacks it runs there: on the warm-up frame it was 64 ms of
   * `nearestOnPolyline` at 4x CPU inside the first frame. jsdom has none, so
   * unit tests measure in the frame as before.
   */
  const clearanceIdle = globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  let clearanceHandle: number | null = null;
  let clearanceDisposed = false;
  const scheduleClearance = (): void => {
    if (!deps.testMode || sceneryLoaded.size === sceneryClearanceMeasuredAt) return;
    if (typeof clearanceIdle.requestIdleCallback !== 'function') {
      measureClearance();
      return;
    }
    if (clearanceHandle !== null) return;
    clearanceHandle = clearanceIdle.requestIdleCallback(() => {
      clearanceHandle = null;
      if (!clearanceDisposed) measureClearance();
    }, { timeout: 500 });
  };

  /** One frame's streaming: reveal fades, the registration budget, the clearance seam, then the look-ahead fetches. */
  const stepFrame = (boatDistanceMeters: number, loop: boolean): void => {
    telemetry.scenery.frame += 1;
    for (const r of telemetry.scenery.reveals) {
      if (r.revealAlpha < 1) r.revealAlpha = revealAlpha(frame.time, r.registeredAt, 0);
    }
    // #1149 — in a browser, register in idle time between frames: a model's
    // buffers, uploads and cell layout were a 110-140 ms frame at 4x CPU.
    if (idleRegistration) scheduleIdleRegistration();
    else registerNextScenery();
    scheduleClearance();
    streamScenery(boatDistanceMeters, loop);
  };

  /**
   * #726 FR1 / FR7, #957 FR5, #1221 — load the start set the first frame
   * waits for, then trickle the rest of the near window through the stream.
   * Resolves with the `scenery-near` load phase's status.
   */
  const startLoading = async (startPose: StartPose | null, hooks: StartLoadHooks): Promise<'done' | 'streaming' | 'failed'> => {
    const startVisibleIds = startPose
      ? sceneryVisibleFromPose(sceneryPlan, startPose, {
        drawDistanceFor: deps.loader.drawDistanceFor ?? sceneryDrawDistanceFor,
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
        if (hooks.isDisposed()) return;
        try {
          const decoded = await loadModel(id);
          if (!hooks.isDisposed()) sceneryRegistrations.push({ id, decoded });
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
    hooks.onLoadCount?.('scenery-near', 0, firstFrameIds.length);
    const nearStart = mapWithLimit(
      firstFrameIds,
      START_FETCH_CONCURRENCY,
      async (id) => {
        try {
          const decoded = await loadModel(id);
          if (hooks.isDisposed()) return;
          if (hooks.firstFrameDrawn()) {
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
          if (!hooks.isDisposed()) hooks.onLoadCount?.('scenery-near', startSettled, firstFrameIds.length);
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
    return nearStatus;
  };

  return {
    sceneryLoaded,
    sceneryClearance,
    stepFrame,
    /** #1149 — drop pending idle-time registration and clearance work. */
    dispose(): void {
      streamingDisposed = true;
      if (idleHandle !== null) idleApi.cancelIdleCallback?.(idleHandle);
      idleHandle = null;
      clearanceDisposed = true;
      if (clearanceHandle !== null) clearanceIdle.cancelIdleCallback?.(clearanceHandle);
      clearanceHandle = null;
    },
    startLoading,
    /** #726 FR2 — the window follows the boat's speed (the previous frame's). */
    setSpeed(speedMps: number): void {
      streamSpeedMps = speedMps;
    },
    /** #1166 — last frame's measured travel, the wake's fallback speed. */
    speed(): number {
      return streamSpeedMps;
    },
  };
};
