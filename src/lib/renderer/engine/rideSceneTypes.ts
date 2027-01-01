/**
 * The engine's ride-scene contract: what a route must carry for the scene to
 * dress it (`SceneryRoute`), what `attach` passes `createRideScene`
 * (`RideSceneOpts`), and the handle it gets back (`RideSceneHandle`).
 *
 * Split out of `rideScene.ts` (#1141 FR1) so the scene's modules can share
 * the types without importing the scene itself.
 */

/// <reference types="@webgpu/types" />

import type { GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { TreeClimate } from '../../scenery/treeClimate';
import type { RaceCourse } from '../../scenery/courseFurniture';
import type { TowpathSample } from '../../utils/towpaths';
import type { RowingClub } from '../../utils/rowingClubs';
import type { PoolInput } from '../plan/instancePools';
import type { LandCoverMask } from '../../scenery/landCoverMask';
import type { Rower3DBuildings, Rower3DScenery } from './telemetry';
import type { SceneryProfile } from '../../adapters/routeEnrichmentService';
import type { GroundPatch } from '../../scenery/groundPatches';
import type { StreetStyle } from '../../scenery/streetStyles';
import type { ShoreBiome } from '../../scenery/biomeMap';
import type { WaterDetectionSummary } from './waterDetectionSummary';
import type { Season } from '../../scenery/vegetationPalette';
import type { GrabbedFrame } from './frameGrab';
import type { WaterState } from '../../domain/waterState';
import type { CrewPalette } from '../plan/crewPalette';
import type { RideFrame } from './rideFrame';
import type { SceneEye, SceneXr } from './xrSession';
import type { GhostLabel, GhostMarker } from '../plan/ghostStyle';
import type { ViewportInsets } from '../math/projectionWithInsets';
import type { RemoteRower } from '../../adapters/presenceService';
import type { RemoteRowerLabel } from '../plan/remoteRowerLabel';
import type { Terrain } from '../../scenery/terrain';
import type { ProbeResult } from '../plan/gpuGovernor';
import type { LightingConditions } from '../plan/conditionsLighting';
import type { GlbDecoderPoolOptions } from '../../scenery/glbDecoderPool';

/** #726 FR1 — what the engine waits on before the ride is drawn. */
export type EngineLoadPhase = 'scene' | 'boat' | 'crew' | 'atlas' | 'scenery-near' | 'frame';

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
  /** `ground-climate` — the route's summer dryness (`groundDrynessFor`), set only above 0. */
  groundDryness?: number;
  /** `regional-hedgerows` — the route's tree climate (`treeClimateFor`), for the trees the engine plants itself. */
  treeClimate?: TreeClimate;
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
   * closed-loop detection in the pre-#542 scene (`src/lib/scene/curve.ts`).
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
      leanRad?: number;
      /** `terrain-cliffs` — how a rock face climbs along its own x, metres a metre. */
      climb?: number;
      osmTint?: [number, number, number, number];
      materialCode?: number;
      regionPaint?: [number, number];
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
  /** `house-grounds`, `mapped-ways`, `field-trails` — the terraces, drives, paths and trails on the ground. */
  groundPatches?: readonly GroundPatch[];
  /** `regional-streets` — the colours and lines of the region's streets; one look everywhere when omitted. */
  streetStyle?: StreetStyle;
  /**
   * #1146 FR3 — the OSM footway or cycleway on each bank at a progress
   * (0..1): its distance from the route line and its kind, or null where
   * that bank has none. Omitted → no towpath figures.
   */
  towpathForProgress?: (progress: number, side: 'left' | 'right') => TowpathSample | null;
  /** #1146 FR7 — the named rowing clubs beside the route (OSM), for a club start. */
  rowingClubs?: readonly RowingClub[];
  /**
   * #745 FR1 — the route's land relief (scene units above the flat bank) at a
   * progress, from its elevation profile. Omitted → flat.
   */
  reliefForProgress?: (progress: number) => number;
  /** `terrain-heightmap` — the land beyond the banks (`scenery/terrain.ts`). Omitted → the flat ground plane. */
  terrain?: Terrain;
}

export const isSceneryRoute = (route: unknown): route is SceneryRoute =>
  !!route && typeof route === 'object' && Array.isArray((route as SceneryRoute).pools);

/** #753 FR1 — the route's stake turns in scene XZ; none on a smoke route. */
export const turnBuoysOf = (route: unknown): ReadonlyArray<{ x: number; z: number }> =>
  isSceneryRoute(route) ? route.turnBuoys ?? [] : [];

export interface RideSceneOpts {
  tier?: string;
  /**
   * Graphics-overhaul flags (docs/graphics-roadmap.md), resolved by `attach`
   * from the tier and the developer overrides. Omitted = every flag off,
   * today's look. A pass reads its own flag at creation.
   */
  graphicsFeatures?: GraphicsFeatureFlags;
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
   * #438 FR5 — a name chip per remote rower within ~200 m (maintainer 12-13: drawn
   * like the ghost labels). Called with the current list when it changes.
   */
  onRemoteLabels?: (labels: readonly RemoteRowerLabel[]) => void;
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
  /** #1410 (RR-13) FR2, FR3 — the race being rowed, marked on the water in place of the route's start and finish. */
  raceCourse?: RaceCourse | undefined;
  /**
   * #1083 Phase 4 — called once per rendered frame with the local rower's
   * telemetry: distance, speed, stroke rate and stroke phase. The shell's
   * presence publisher consumes this; omitted means the engine publishes
   * nothing. Feature-flagged off in dev/tests.
   */
  publishLocalPresence?: (update: {
    distanceM: number;
    speedMps: number;
    /** #1418 (RR-20) FR1 — route position (progress x route length) and direction. */
    routeM?: number;
    dir?: 1 | -1;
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

export type { SceneEye, SceneXr };

export interface RideSceneHandle {
  readonly device: GPUDevice;
  /** Draw one frame. The outer rAF loop (or the test harness) calls this; an immersive frame passes its `XRFrame`. */
  frameOnce(xrFrame?: XRFrame | null): void;
  /** Present into an immersive session, or back on the canvas with null. Takes effect on the next frame. */
  setXr(xr: SceneXr | null): void;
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
  /** #1578 — draw a frame now and copy it out for the row's screenshot. */
  captureFrame(): Promise<GrabbedFrame | null>;
  /** #1578 — settles once a grab in flight has been read, so dispose can wait for it; null when none is. */
  captureSettled(): Promise<void> | null;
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
