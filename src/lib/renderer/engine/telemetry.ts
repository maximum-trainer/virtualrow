/**
 * Writes the `__ROWER3D_*` globals the engine publishes each frame, keeping
 * the same shapes the three scene's `Rower3D.tsx` and `src/webgpu/health.ts`
 * write on `main` (P2-AC5 of #550 — a schema snapshot diffs this).
 *
 * The UI thread's host leaves these to the engine (no sink callback).
 */

import type { Rower3DSurface } from './surface';
import type { FramePacingSummary } from './framePacing';
import { OAR_REACH_METRES } from './clearance';
import { emptyRenderGroups } from './frameRenderStats';

/** #737 FR2 — one group's share of a frame. */
export interface Rower3DRenderGroup {
  draws: number;
  instances: number;
  triangles: number;
}

/** #737 FR2 — the frame by what drew it; `scene` is the lit groups together. */
export interface Rower3DRenderGroups {
  scene: Rower3DRenderGroup;
  sceneryMesh: Rower3DRenderGroup;
  sprites: Rower3DRenderGroup;
  buildings: Rower3DRenderGroup;
  shadows: Rower3DRenderGroup;
  /** `terrain-heightmap` — the land beyond the bank; nothing without it. */
  land: Rower3DRenderGroup;
}

/**
 * Every field is this frame's own (#737 FR2) except the `total*` ones,
 * which accumulate since the scene was built. See `frameRenderStats.ts`.
 */
export interface Rower3DRenderStats {
  /** Passes that ran this frame. */
  draws: number;
  /**
   * Real draw calls this frame: one per ungrouped pass (sky, water, bank,
   * boat, …) plus every scene and shadow draw. What the spec harness reads
   * as the frame's draw count (perf-budget, scenery-kit-budgets).
   */
  drawCalls: number;
  /** Triangles submitted this frame, scene and shadows. */
  triangles: number;
  /** Instances drawn this frame, scene and shadows. */
  instances: number;
  /**
   * Per-pass counts for scenery (#555 FR6): the cull dispatches, and the
   * sprite + kit-mesh draws and triangles, this frame.
   */
  sceneryDispatch: number;
  sceneryDraws: number;
  sceneryTriangles: number;
  /** #737 FR2 — the scenery counts summed since the scene was built. */
  totalSceneryDispatch: number;
  totalSceneryDraws: number;
  totalSceneryTriangles: number;
  groups: Rower3DRenderGroups;
  /** Shadow stage counts (#559 FR7). */
  shadowDraws: number;
  shadowTriangles: number;
  shadowAtlasBytes: number;
  /** #727 FR5 — kit meshes resident (registered) this frame, and their GPU bytes. */
  residentMeshes: number;
  residentMeshBytes: number;
}

export interface Rower3DFrameStats {
  frame: number;
  /** #737 FR1 — the real interval since the previous drawn frame. */
  dtMs: number;
  /**
   * #737 FR6 — the step the simulation took this frame: `dtMs` clamped to
   * 100 ms, and 0 on the first frame back from a hidden tab.
   */
  simDtMs: number;
  /**
   * GPU-side frame time read back from the `timestamp-query` feature when
   * the adapter has it (D6-c of #584 FR3). Zero when the feature is absent.
   */
  gpuMs: number;
  /**
   * Gfx lab — each pass's GPU time, ms, by pass name, when the lab asked for
   * per-pass timing (`window.__ROWER3D_PASS_TIMING`). Absent otherwise.
   */
  passMs?: Readonly<Record<string, number>>;
  /**
   * CPU-side frame-encode time measured via `performance.now()` around the
   * engine's command-buffer build + submit. Always populated — the fallback
   * for `gpuMs: 0` on an adapter without `timestamp-query` (D6-c of #584 FR3).
   */
  cpuMs: number;
}

export interface Rower3DCamera {
  x: number;
  y: number;
  z: number;
  lookX: number;
  lookY: number;
  lookZ: number;
  /** Vertical field of view the frame was drawn with, degrees. */
  fov: number;
  /** #1186 FR5 — the vertical angle across the whole canvas, degrees (`fov` spans the clear stage). */
  fovV: number;
  /** #1186 FR5 — the horizontal angle across the canvas, degrees. */
  fovH: number;
  /** #724 FR4 — the bridge-deck underside over the camera; null in open sky. */
  ceiling?: number | null;
}

/** #724 — a bridge span as placed: model, world spot, turn, fitted scale and headroom. */
export interface Rower3DSpan {
  id: string;
  x: number;
  z: number;
  rotationY: number;
  scale: number;
  ceiling: number | null;
}

/**
 * #1003 — the init step currently in flight while `kind === 'pending'`.
 * A measurement harness that finds the engine still pending at 90 s reads
 * this to tell a slow adapter (`requesting-device`) from pipeline/mesh
 * compile fan-out (`building-scene`) from `onSubmittedWorkDone` not
 * draining (`warming-up`).
 */
export type Rower3DPendingPhase =
  | 'requesting-device'
  | 'building-scene'
  | 'warming-up';

export interface Rower3DContextState {
  /**
   * `lost` is #584 FR1: the current device has signalled `device.lost` and
   * the engine is attempting a reattach. The frame loop stops drawing to
   * the dead device while in `lost`; on retry success it goes back to
   * `ready`, on retry failure it goes to `unavailable` with
   * reason `renderer-unavailable`.
   */
  kind: 'pending' | 'ready' | 'lost' | 'unavailable';
  backend: 'webgpu' | 'webgl' | 'none';
  reason?: string | undefined;
  /**
   * #1003 — the init step in flight while `kind === 'pending'` or `'lost'`
   * (during a reattach). Cleared when `kind` reaches `'ready'`. Lets a
   * measurement harness distinguish a slow boot from a wedged init.
   */
  phase?: Rower3DPendingPhase;
  /**
   * #1003 — `performance.now()` when `kind` first became `'pending'` (or
   * when a reattach began). Cleared when `kind` reaches `'ready'`. A spec
   * computes elapsed pending time as `performance.now() - pendingSinceMs`.
   */
  pendingSinceMs?: number;
}

/**
 * #584 FR1 — user-facing banner the Svelte ride view shows while the engine
 * is handling a device loss. `visible` + `message` map 1:1 to the retired
 * WebGL spec's banner copy (D2-a).
 */
export interface Rower3DBanner {
  visible: boolean;
  message: string;
  /**
   * `restoring` while the engine is attempting a reattach; `failed` once the
   * reattach has run out of tries; empty string outside a loss event.
   */
  variant: '' | 'restoring' | 'failed';
}

export interface Rower3DPos {
  x: number;
  y: number;
  z: number;
  progress: number;
}

export interface Rower3DRoute {
  hasCurve: boolean;
  totalDistance: number;
  curveLength: number;
  builds?: number;
  /** #724 — every bridge span the scene placed. */
  spans?: Rower3DSpan[];
  /** #742 FR3 — progress ranges lying alongside another part of the route. */
  selfParallel?: Array<[number, number]>;
  /** #742 FR3 — scenery and furniture instances not placed because they stood on the route's water. */
  rejectedOnWater?: number;
  /** #1323 — each bridge approach ramp the scene placed. */
  ramps?: Rower3DRamp[];
  /** #1323 FR6 — scenery and furniture instances not placed because they stood on a ramp. */
  rejectedOnRamps?: number;
}

export interface Rower3DRamp {
  spanId: string;
  side: 'left' | 'right';
  kind: string;
  carriage: string;
  length: number;
  gradient: number;
  deckHeight: number;
  footHeight: number;
  steepened: boolean;
  turnDegrees: number;
  pieces: number;
}

export interface Rower3DClearance {
  /** #737 FR4 — the narrowest blade clearance (metres) over the row so far. */
  min: number;
  /** #737 FR4 — frames that measured one (frames on the route's ribbon). */
  samples: number;
  /** #737 FR4 — this frame's clearance; null off the ribbon (open lake water). */
  current: number | null;
  /** #737 FR4 — centreline to blade tip the clearance is measured from. */
  oarReachM: number;
  /** #742 FR6 — what lies under the boat's hull this frame. */
  surface?: 'water' | 'land';
}

/**
 * Compatible shape with today's `publishFoliage` writes in
 * `src/lib/scene/foliageComponents.tsx` (`trees`, `meshes`, `drawn`).
 */
export interface Rower3DFoliage {
  trees: number;
  meshes: number;
  drawn: number;
  /** #870 — foliage draw calls this frame: only pools in view and in range. */
  draws: number;
  /** #1184 FR6 — far-LOD tree instances drawn; 0 until the far LOD lands (FR1). */
  farDrawn: number;
  /** #1184 FR6 — distinct foliage species with a tree drawn this frame. */
  speciesDrawn: number;
  /** #1184 FR6 — scenery profile of the bank at the boat; null off a scenery route. */
  biome: string | null;
}

/**
 * Per-pool scenery entry (#555 FR6). The engine writes
 * `__ROWER3D_SCENERY = { pools, dispatchCount, drawCount }`.
 */
export interface Rower3DSceneryEntry {
  kind: string;
  speciesIndex: number;
  chunkIndex: number;
  instanceCount: number;
  drawn: number;
}

/** #726 FR3 — one kit model's fade-in, as the shader runs it. */
export interface Rower3DSceneryReveal {
  id: string;
  /** `scenery.frame` on the frame the model registered. */
  registeredAtFrame: number;
  /** `frame.time` (seconds) it registered at. */
  registeredAt: number;
  /** Fade progress this frame, 0..1, before the per-instance distance skip. */
  revealAlpha: number;
  /** #1189 FR6 — distance (m) from the camera to the nearest instance at reveal. */
  distanceMeters?: number;
  /** #1189 FR6 — true when the nearest instance was inside the camera frustum at reveal. */
  inFrustum?: boolean;
  /** #1189 FR6 — linear fog transmittance at `distanceMeters`, 0..1. */
  fogTransmittance?: number;
  /**
   * #1189 FR6 — true when the model was drawn visibly at reveal (in frustum,
   * fog ≥ 5 %, inside draw distance). The AC counts the reveals with this
   * flag set after the first frame as `visibleReveals`.
   */
  visibleAtReveal?: boolean;
}

export interface Rower3DScenery {
  pools: Rower3DSceneryEntry[];
  dispatchCount: number;
  drawCount: number;
  /** Draws split (#562 FR6). `spriteDraws + solidDraws` equals `drawCount`. */
  spriteDraws: number;
  solidDraws: number;
  solidTriangles: number;
  /** #870 — foliage pools drawn this frame (in view and in range). */
  foliageDraws?: number;
  /** #726 FR5 — kit models registered with the mesh pass now. */
  registered: number;
  /** #727 FR3 — kit models unloaded behind the boat so far. */
  unloaded: number;
  /** #726 FR6 — kit models whose fetch or decode failed, and which. */
  failed: number;
  failedIds: string[];
  /** #726 FR3 — frames drawn since the scene was built. */
  frame: number;
  /** #726 FR3 — models streamed in mid-ride, in registration order. */
  reveals: Rower3DSceneryReveal[];
  /**
   * #1189 FR6 — reveals in `reveals` with `visibleAtReveal` set, counted
   * across the whole session (not just the current frame). The AC
   * `visibleReveals is 0 after the first rendered frame` reads this.
   * A reveal whose visibility is not yet known (no camera data yet) does
   * not count.
   */
  visibleReveals: number;
  /**
   * #726 FR1 / #1221 — the models awaited before the first frame: an
   * instance inside the near start window, or visible from the start pose.
   */
  nearStartIds: string[];
  /** #1221 (#1189 FR3) — models visible from the start pose (frustum, fog, draw distance). */
  startVisibleIds: string[];
  /**
   * #1222 (#1189 FR5) — scenery pipelines compiled synchronously after
   * loading (a texture upload in a format the warm-up did not cover). 0 on a
   * healthy row: every variant is compiled with `createRenderPipelineAsync`.
   */
  lateShaderCompiles: number;
  /** #726 FR1 — models registered when the first frame was drawn; null before it. */
  registeredAtFirstFrame: string[] | null;
  /**
   * #909 AC2 / #449 AC9 — the composed placements the engine drew from the
   * three sources (`composePlacementsForRoute`), with their resolved world
   * positions. Tier-r entries carry `distanceAlongRouteMeters` as authored
   * in `route-placements.json` so a spec can check the placed position is
   * within tolerance of its authored distance along the course.
   */
  composed: Rower3DComposedPlacement[];
  /**
   * Per kit model: the route progress where the boat passes closest to one
   * of its instances, and how far off the line that instance stands. The
   * gfx lab's `GFX_FOCUS=<id>` parks the boat there to frame the model.
   */
  focus?: Record<string, { progress: number; lateralM: number; x?: number; z?: number; count?: number; front?: [number, number]; frontM?: number }>;
  /** #764 FR10 — what the map's land cover put in the scene; null without it. */
  landCover?: {
    classesPresent: number[];
    woodlandPolygons: number;
    treelineInstances: number;
    hedgeMetres: number;
    /** #885 FR3 — kit trees inside the real woods. */
    woodlandTrees: number;
    /** Whole blocks of trees through the body of the woods. */
    woodlandBlocks?: number;
    /** #885 FR3 — the land-cover mask's bytes (at most 4 MB). */
    maskBytes: number;
  } | null;
  /** #763 FR9 — the landforms the real terrain put on the horizon; null without elevation data. */
  relief?: { runs: number; placed: number; maxElevationDeg: number } | null;
  /** #885 FR6 — the tier budget each real-map layer was planned to; null without a scenery route. */
  layerBudgets?: Rower3DLayerBudgets | null;
  /** #886 FR5, FR6 — how the landforms and kit trees sit against the hills; null without elevation data. */
  grounding?: Rower3DGrounding | null;
}

/**
 * #909 AC2 / #449 AC9 — one composed scenery placement as the engine
 * resolved it. The spec reads `__ROWER3D_SCENERY.composed`, filters to
 * `source: 'tier-r'`, and checks each entry's placed position matches
 * its authored `distanceAlongRouteMeters` within ±5 m.
 */
export interface Rower3DComposedPlacement {
  modelId: string;
  source: 'tier-r' | 'hand-authored' | 'synthetic';
  side: 'left' | 'right' | 'centre';
  kind: 'buoy' | 'furniture' | 'span' | 'overhead';
  /** Fraction of the route, [0, 1]. */
  progress: number;
  /** World X, Z of the resolved instance. */
  x: number;
  z: number;
  /** Tier-r only — the registry's authored distance. `null` for other sources. */
  distanceAlongRouteMeters: number | null;
  /** Tier-r only — the registry's authored lateral offset. `null` when unset. */
  lateralOffsetMeters: number | null;
  /**
   * #1182 FR6 — placement class relative to the water: `bank`,
   * `waterside`, `afloat` or `bank-edge`. Spans and buoys read as
   * `bank` for shape convenience and are excluded from the #1182
   * clearance checks via `kind`.
   */
  placement: 'bank' | 'waterside' | 'afloat' | 'bank-edge';
  /**
   * #1182 FR6 — the perpendicular distance from the item's river-side
   * edge to the waterline, in metres. Positive = inner face past the
   * waterline on land; negative = inner face reaches into the water.
   */
  distanceToWaterlineMeters: number;
}

/** #886 FR5, FR6 — `__ROWER3D_SCENERY.grounding`. */
export interface Rower3DGrounding {
  landforms: number;
  /** The smallest margin by which a landform clears the water its bank needs (metres); negative breaks FR1/FR2. */
  minLandformClearanceM: number | null;
  trees: number;
  /** Kit trees standing more than 0.2 m below the landform surface at their (x, z) (FR3, FR4). */
  treesInsideLandforms: number;
}

/** #885 FR6 — the per-tier budgets the real-map layer plans read (`tierCaps` and the plan modules). */
export interface Rower3DLayerBudgets {
  treelines: number;
  woodlandTrees: number;
  /** Whole blocks of trees through the body of the woods. */
  woodlandBlocks?: number;
  /** Horizon landforms per 4 km of course (#763 FR7). */
  reliefPer4Km: number;
  skylines: number;
  landmarks: number;
  buildingsPerKm: number;
  maskBytes: number;
}

/**
 * Texture-pipeline telemetry (#562 FR2 / FR3). Written once per attach when
 * the flora atlas resolves; carries the atlas kind (ktx2 / png / placeholder),
 * the uploaded GPU footprint and the transcode cost. Published as
 * `__ROWER3D_TEXTURES`.
 */
export interface Rower3DTextures {
  atlasKind: 'ktx2' | 'png' | 'placeholder' | 'pending' | 'none';
  atlasBytes: number;
  mipsGenerated: number;
  transcodedMs: number;
}

/** Shadow telemetry (#559 FR7). */
export interface Rower3DShadows {
  cascades: number;
  atlasSize: number;
  drawsPerCascade: number;
  lastSplits: number[];
  draws: number;
  triangles: number;
  /** #737 FR2 — instances drawn into the cascades this frame. */
  instances: number;
  atlasBytes: number;
}

/**
 * Buildings telemetry (#566 FR1/FR4, AC8). `pool` is the resident
 * instance count on the pool buffer, `drawn` the number issued this frame
 * (no per-building cull in P6 so these match), `triangles` the resulting
 * primitive count, and `footprintM2` the sum of `halfWidth*halfDepth*4` for
 * the route — the AC6 memory check uses it together with `instances *
 * BUILDINGS_FLOATS_PER_INSTANCE * 4` as the resident bound.
 */
export interface Rower3DBuildings {
  routes: number;
  drawn: number;
  pool: number;
  triangles: number;
  footprintM2: number;
  resident: boolean;
  cast: boolean;
  /** #765 FR10 — real footprints kept in the near (to 600 m) and mid (to 1,200 m) bands. */
  near: number;
  mid: number;
  /** #765 FR10 — town skyline strips and landmark models placed from the map. */
  skylineInstances: number;
  landmarks: number;
  /** #765 FR10 — where the built form came from: network, cache, the course's bundle (#1181) or unavailable. */
  source: 'network' | 'cache' | 'bundle' | 'unavailable';
  /** #846 FR1 — the wall and roof materials bound: KTX2, PNG, or the flat placeholder until one loads. */
  materials: 'ktx2' | 'png' | 'placeholder';
}

/**
 * Boat telemetry (#570 FR6 / AC1). Published as `__ROWER3D_BOAT`. Carries
 * the per-frame world placement + the derived progress; the HUD reads this
 * to decide the finish ribbon and the camera to decide where to look.
 */
export interface Rower3DBoat {
  x: number;
  y: number;
  z: number;
  heading: number;
  distanceMeters: number;
  progress: number;
  holding: boolean;
  finished: boolean;
  isPlaying: boolean;
  /**
   * #748 FR4 — +1 forward, −1 reverse. Stays +1 on a non-reversible route;
   * flips through the finish and start basins on a reversible row.
   */
  direction: 1 | -1;
  /**
   * #748 FR6 — terminus crossings since the row began. Increments at each
   * direction flip (finish-basin → reverse-route, and start-basin →
   * forward-route), so a forward-then-reverse row records
   * `routeCompletions === 2`. Zero when `reversible` is off and the boat
   * never leaves the route.
   */
  routeCompletions: number;
  /** Which boat-mesh buffer the engine is drawing (#570 D1-b, extended
   *  in #623 Phase 1 so the user-facing path can report `'failed'`
   *  instead of silently drawing the procedural stub — see D4-a). */
  meshSource: 'baked' | 'procedural' | 'failed';
  /**
   * #733 VP-15 — the player boat on screen (bow, stern, both blade tips and
   * the rower's head), in CSS px of the canvas, or null before the first
   * frame or when part of it is behind the camera.
   */
  screenBounds: { left: number; top: number; right: number; bottom: number } | null;
  /** #733 VP-15 — the canvas area the HUD leaves clear, in CSS px. */
  clearRect: { left: number; top: number; right: number; bottom: number };
}

/**
 * Crew telemetry (#570 FR6 / AC5). Published as `__ROWER3D_CREW`. Carries
 * the stroke driver outputs so a spec can assert the crew is moving at
 * cadence.
 */
export interface Rower3DCrew {
  cadenceSpm: number;
  strokePhase: number;
  amplitude: number;
  rowers: number;
}

/**
 * Ghost metres (#570 FR6). Published as `__ROWER3D_GHOST_METERS`. Zero
 * when there is no ghost or `elapsedSeconds <= 0`.
 */
export interface Rower3DGhostMetersHandle {
  value: number;
  active: boolean;
  /** #728 FR1 — what the ghost is drawn with this frame. */
  model?: 'scull' | 'placeholder' | 'none';
  /** #728 FR1 — the ghost's own stroke rate while it rows, else 0. */
  cadenceSpm?: number;
  strokePhase?: number;
  /** #728 FR3 — the ghost's lateral offset, metres (negative = port). */
  lane?: number;
  /** #1191 FR7 — the lane misses the water even at 5.5 m: no hull is drawn. */
  markerOnly?: boolean;
  /** #728 FR2 — the marker over a ghost more than 30 m away, or null. */
  marker?: { x: number; y: number; meters: number; ahead: boolean } | null;
  /** #728 FR2 — the ghost's CSS-px box on the canvas, or null. */
  screenBounds?: { left: number; top: number; right: number; bottom: number } | null;
}

/**
 * The fleet (#713). Published as `__ROWER3D_FLEET`: what each visible
 * member is drawn with this frame.
 */
export interface Rower3DFleet {
  model: 'scull' | 'placeholder' | 'none';
  members: {
    crew: 'male' | 'female';
    /** The member's hull colour, linear rgb (D3a). */
    hullColor: number[];
    /** Its share of a stroke ahead of the player's phase: frac(index × φ) (#577 FR3). */
    strokeOffset: number;
    /** The member's index in the fleet. */
    index: number;
    /** #713 D5a — what the member wears: top colour (linear rgb), hairstyle, hat. */
    kit: { top: number[]; hairstyle: string; hat: string };
    lane: number;
    distanceMeters: number;
    fade: number;
  }[];
}

/**
 * #1414 (RR-17) FR5 — `__ROWER3D_REMOTE_FLEET`: where each live or race
 * crew's boat is drawn this frame, and the water the lanes must fit (the
 * route's narrow-water half-widths, metres, the same ones the lanes are
 * fitted to). Lane offsets are signed: positive is right of the course line.
 */
export interface Rower3DRemoteFleet {
  water: { left: number; right: number };
  members: {
    id: string;
    /** The crew's race colour (`#RRGGBB`), or '' outside a race. */
    colour: string;
    laneMeters: number;
    distanceMeters: number;
  }[];
}

/**
 * Boat speed (#570 — world-scale spec reads `__ROWER3D_SPEED_MPS`). The
 * engine computes this from the per-frame `distanceMeters` delta divided by
 * frame dt; zero when the boat is holding (`holdBoat`) or paused.
 */
export interface Rower3DSpeedHandle {
  value: number;
}

/**
 * Conditions telemetry (#730 VP-12 FR5). Published as
 * `__ROWER3D_CONDITIONS`: the lighting the engine applied for the rower's
 * Dawn / Midday / Golden hour / Overcast / Dusk choice, or `default` when
 * the shell passed none. `updates` counts live switches since attach.
 */
export interface Rower3DConditions {
  name: string;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  sunDir: number[];
  sunDisc: number;
  cloudCover: number;
  shadowStrength: number;
  exposureBias: number;
  fogDensityScale: number;
  skyZenith: number[];
  skyHorizon: number[];
  updates: number;
}

/** #1146 FR1/FR5 — `__ROWER3D_WATER_STATE`: the water state in force. */
export interface Rower3DWaterState {
  name: string;
  windStrength: number;
  waveScale: number;
  chopScale: number;
  sprayScale: number;
  updates: number;
}

/** #1146 FR2 — `__ROWER3D_WILDLIFE`: the ducks and swans. */
export interface Rower3DWildlife {
  total: number;
  drawn: number;
  scattered: number;
  /** Bird kit GLBs that failed to load (they stay undrawn). */
  kitFailed: number;
  near: { kind: string; s: number; d: number; mode: string; gapM: number }[];
}

/** #1146 FR3 / FR7 — `__ROWER3D_FIGURES`: the people on the towpaths and at the start venue. */
export interface Rower3DFigures {
  /** Figures on the route. */
  total: number;
  /** Figures drawn this frame (none below tier medium). */
  drawn: number;
  /** Part instances drawn this frame (torso, head, limbs, bikes, boats). */
  parts: number;
  /** Figure kit GLBs that failed to load. */
  kitFailed: number;
  /** Drawn figures, nearest the boat first. */
  near: { kind: string; s: number; d: number; phase: number; gapM: number }[];
  /** #1146 FR7 — the club at the start, when there is one. */
  startVenue: { name: string; side: 'left' | 'right'; source: 'venue-kit' | 'osm' } | null;
}

/** #1146 FR4 — `__ROWER3D_COACH_LAUNCH`: the coach launch. */
export interface Rower3DCoachLaunch {
  visible: boolean;
  s: number;
  lateral: number;
  /** Metres ahead (+) or behind (−) the boat, along the course. */
  gapM: number;
  kitFailed: boolean;
  /** #1324 — the coach aboard: drawn this frame, and how far it faces off the boat, degrees. */
  coach: { drawn: boolean; facingErrorDeg: number };
}

export interface TelemetryHandles {
  renderStats: Rower3DRenderStats;
  frameStats: Rower3DFrameStats;
  /** #737 FR3 — `__ROWER3D_FRAME_PACING`, refreshed every few frames. */
  framePacing: FramePacingSummary;
  camera: Rower3DCamera;
  contextState: Rower3DContextState;
  pos: Rower3DPos;
  route: Rower3DRoute;
  clearance: Rower3DClearance;
  foliage: Rower3DFoliage;
  scenery: Rower3DScenery;
  shadows: Rower3DShadows;
  textures: Rower3DTextures;
  buildings: Rower3DBuildings;
  boat: Rower3DBoat;
  crew: Rower3DCrew;
  ghostMeters: Rower3DGhostMetersHandle;
  /**
   * #986 — one cumulative-metres handle per extra ghost slot (slot 1..N).
   * A fixed-length array sized to the engine's extra-ghost scratch so a spec
   * can read a per-slot slope without reaching into the renderer. Slots not
   * rendered this frame carry `active: false`.
   */
  extraGhostMeters: Rower3DGhostMetersHandle[];
  fleet: Rower3DFleet;
  /** #1414 (RR-17) FR5 — `__ROWER3D_REMOTE_FLEET`. */
  remoteFleet: Rower3DRemoteFleet;
  speed: Rower3DSpeedHandle;
  banner: Rower3DBanner;
  conditions: Rower3DConditions;
  waterState: Rower3DWaterState;
  wildlife: Rower3DWildlife;
  figures: Rower3DFigures;
  coachLaunch: Rower3DCoachLaunch;
  /** #731 VP-13 FR4 — `__ROWER3D_SURFACE`: CSS and backing size, scale, AA. */
  surface: Rower3DSurface;
}

// Keep this a mutable record view of `window`: on `main` these globals carry
// WebGL-flavoured shapes from `src/lib/types/index.ts`; the engine's shapes
// land here as the P1/P2 cutover removes the three scene. Using a record view
// avoids a declaration-merging duel between the two shapes while the pre-#542
// scene is still on the branch.
type Win = Record<string, unknown>;

const win = (): Win | undefined => {
  const w = (globalThis as unknown as { window?: Win }).window;
  return w;
};

/**
 * The scene whose handles the globals point at. A mid-row rebuild (#753 FR5)
 * builds the new scene before the old one is disposed, so the old one must
 * not clear, or write over, the newer scene's globals.
 */
let owner: TelemetryHandles | null = null;

export const createTelemetry = (forceRender: () => void): TelemetryHandles => {
  const renderStats: Rower3DRenderStats = {
    draws: 0,
    drawCalls: 0,
    triangles: 0,
    instances: 0,
    sceneryDispatch: 0,
    sceneryDraws: 0,
    sceneryTriangles: 0,
    totalSceneryDispatch: 0,
    totalSceneryDraws: 0,
    totalSceneryTriangles: 0,
    groups: emptyRenderGroups(),
    shadowDraws: 0,
    shadowTriangles: 0,
    shadowAtlasBytes: 0,
    residentMeshes: 0,
    residentMeshBytes: 0,
  };
  const handles: TelemetryHandles = {
    renderStats,
    frameStats: { frame: 0, dtMs: 0, simDtMs: 0, gpuMs: 0, cpuMs: 0 },
    framePacing: { samples: 0, p50: 0, p95: 0, p99: 0, max: 0, over25ms: 0, over50ms: 0, longestStallMs: 0 },
    camera: { x: 0, y: 0, z: 0, lookX: 0, lookY: 0, lookZ: 0, fov: 58, fovV: 58, fovH: 58 },
    contextState: { kind: 'pending', backend: 'none' },
    surface: {
      cssWidth: 0,
      cssHeight: 0,
      devicePixelRatio: 1,
      scale: 1,
      width: 0,
      height: 0,
      antialias: 'none',
      renderScale: 1,
      governorSteps: 0,
      cascadesShed: 0,
      detailScale: 1,
      tierDropDue: false,
    },
    pos: { x: 0, y: 0, z: 0, progress: 0 },
    route: { hasCurve: false, totalDistance: 0, curveLength: 0 },
    clearance: { min: 0, samples: 0, current: null, oarReachM: OAR_REACH_METRES },
    foliage: { trees: 0, meshes: 0, drawn: 0, draws: 0, farDrawn: 0, speciesDrawn: 0, biome: null },
    scenery: {
      pools: [],
      dispatchCount: 0,
      drawCount: 0,
      spriteDraws: 0,
      solidDraws: 0,
      solidTriangles: 0,
      registered: 0,
      unloaded: 0,
      failed: 0,
      failedIds: [],
      frame: 0,
      reveals: [],
      visibleReveals: 0,
      nearStartIds: [],
      startVisibleIds: [],
      lateShaderCompiles: 0,
      registeredAtFirstFrame: null,
      composed: [],
    },
    shadows: {
      cascades: 0,
      atlasSize: 0,
      drawsPerCascade: 0,
      lastSplits: [],
      draws: 0,
      triangles: 0,
      instances: 0,
      atlasBytes: 0,
    },
    textures: { atlasKind: 'pending', atlasBytes: 0, mipsGenerated: 0, transcodedMs: 0 },
    buildings: {
      routes: 0,
      drawn: 0,
      pool: 0,
      triangles: 0,
      footprintM2: 0,
      resident: false,
      cast: false,
      near: 0,
      mid: 0,
      skylineInstances: 0,
      landmarks: 0,
      source: 'unavailable',
      materials: 'placeholder',
    },
    boat: {
      x: 0,
      y: 0,
      z: 0,
      heading: 0,
      distanceMeters: 0,
      progress: 0,
      holding: false,
      finished: false,
      isPlaying: false,
      meshSource: 'procedural',
      direction: 1,
      routeCompletions: 0,
      screenBounds: null,
      clearRect: { left: 0, top: 0, right: 0, bottom: 0 },
    },
    crew: { cadenceSpm: 0, strokePhase: 0, amplitude: 0, rowers: 1 },
    ghostMeters: { value: 0, active: false },
    // #986 — four scratch handles so a test harness can read slot 1..4
     // without caring whether the engine rendered them this frame. The
     // engine's `MAX_EXTRA_GHOSTS` is the authority on the real count; this
     // array just matches it so we can write without allocating.
    extraGhostMeters: Array.from({ length: 4 }, () => ({ value: 0, active: false })),
    fleet: { model: 'none', members: [] },
    remoteFleet: { water: { left: 0, right: 0 }, members: [] },
    speed: { value: 0 },
    banner: { visible: false, message: '', variant: '' },
    coachLaunch: { visible: false, s: 0, lateral: 0, gapM: 0, kitFailed: false, coach: { drawn: false, facingErrorDeg: 0 } },
    wildlife: { total: 0, drawn: 0, scattered: 0, kitFailed: 0, near: [] },
    figures: { total: 0, drawn: 0, parts: 0, kitFailed: 0, near: [], startVenue: null },
    waterState: { name: 'flat', windStrength: 0, waveScale: 1, chopScale: 1, sprayScale: 1, updates: 0 },
    conditions: {
      name: 'default',
      sunElevationDeg: 0,
      sunAzimuthDeg: 0,
      sunDir: [0, 1, 0],
      sunDisc: 1,
      cloudCover: 0,
      shadowStrength: 1,
      exposureBias: 0,
      fogDensityScale: 1,
      skyZenith: [0, 0, 0],
      skyHorizon: [0, 0, 0],
      updates: 0,
    },
  };
  owner = handles;
  const w = win();
  if (w) {
    w['__ROWER3D_RENDER_STATS'] = handles.renderStats;
    w['__ROWER3D_FRAME_STATS'] = handles.frameStats;
    w['__ROWER3D_FRAME_PACING'] = handles.framePacing;
    w['__ROWER3D_CAMERA'] = handles.camera;
    w['__ROWER3D_CONTEXT_STATE'] = handles.contextState;
    w['__ROWER3D_SURFACE'] = handles.surface;
    w['__ROWER3D_POS'] = handles.pos;
    w['__ROWER3D_ROUTE'] = handles.route;
    w['__ROWER3D_CLEARANCE'] = handles.clearance;
    w['__ROWER3D_FORCE_RENDER'] = forceRender;
    w['__ROWER3D_GPU_BACKEND'] = 'webgpu';
    w['__ROWER3D_FOLIAGE'] = handles.foliage;
    w['__ROWER3D_SCENERY'] = handles.scenery;
    w['__ROWER3D_SHADOWS'] = handles.shadows;
    w['__ROWER3D_TEXTURES'] = handles.textures;
    w['__ROWER3D_BUILDINGS'] = handles.buildings;
    w['__ROWER3D_BOAT'] = handles.boat;
    w['__ROWER3D_CREW'] = handles.crew;
    w['__ROWER3D_GHOST_METERS'] = handles.ghostMeters;
    // #986 — per-slot cumulative metres for ghost slot 1..N, so a spec can
    // read a per-ghost slope without probing the renderer directly.
    w['__ROWER3D_EXTRA_GHOST_METERS'] = handles.extraGhostMeters;
    w['__ROWER3D_FLEET'] = handles.fleet;
    w['__ROWER3D_REMOTE_FLEET'] = handles.remoteFleet;
    // Speed is published as a scalar so the legacy world-scale spec can
    // read it with a simple compare; the engine re-assigns the global each
    // frame via `publishSpeedMps` below.
    w['__ROWER3D_SPEED_MPS'] = 0;
    // #584 FR1 — the Svelte ride view reads this to render the user-facing
    // "lost the graphics context" / "restoring" / "could not get it back"
    // banner. The engine owns the message copy (D2-a).
    w['__ROWER3D_BANNER'] = handles.banner;
    w['__ROWER3D_CONDITIONS'] = handles.conditions;
    w['__ROWER3D_WATER_STATE'] = handles.waterState;
    w['__ROWER3D_WILDLIFE'] = handles.wildlife;
    w['__ROWER3D_FIGURES'] = handles.figures;
    w['__ROWER3D_COACH_LAUNCH'] = handles.coachLaunch;
  }
  return handles;
};

/**
 * Write the per-frame boat speed scalar to `window.__ROWER3D_SPEED_MPS`.
 * No-op outside a browser window (SSR, Node unit tests without a global).
 */
export const publishSpeedMps = (handles: TelemetryHandles, speedMps: number): void => {
  handles.speed.value = speedMps;
  if (owner !== handles) return;
  const w = win();
  if (w) w['__ROWER3D_SPEED_MPS'] = speedMps;
};

/**
 * #1003 — mark the engine as `pending` on the named phase and stamp
 * `pendingSinceMs` when it first entered pending for this init. A no-op
 * once `kind === 'ready'`; callers transition back through this on a
 * device-lost reattach so the clock restarts at the loss.
 */
export const publishPendingPhase = (
  handles: TelemetryHandles,
  phase: Rower3DPendingPhase,
  now: () => number = () => performance.now(),
): void => {
  // Stamp the clock on the first phase of this init pass, and restart it
  // whenever we re-enter from `ready` (a device-lost reattach).
  if (
    handles.contextState.pendingSinceMs === undefined ||
    handles.contextState.kind === 'ready'
  ) {
    handles.contextState.pendingSinceMs = now();
  }
  handles.contextState.phase = phase;
};

/** #1003 — clear the pending-init fields once the engine reaches ready. */
export const clearPendingPhase = (handles: TelemetryHandles): void => {
  delete handles.contextState.phase;
  delete handles.contextState.pendingSinceMs;
};

/** #584 FR1 — set the user-facing banner on a device-loss transition. */
export const publishBanner = (
  handles: TelemetryHandles,
  message: string,
  variant: Rower3DBanner['variant'],
): void => {
  handles.banner.visible = message.length > 0;
  handles.banner.message = message;
  handles.banner.variant = variant;
};

/**
 * Clear the globals. Given the releasing scene's handles, a no-op once a
 * newer scene has published its own; with none, clears unconditionally.
 */
export const releaseTelemetry = (handles?: TelemetryHandles): void => {
  if (handles && owner !== handles) return;
  owner = null;
  const w = win();
  if (!w) return;
  for (const key of [
    '__ROWER3D_RENDER_STATS',
    '__ROWER3D_FRAME_STATS',
    '__ROWER3D_FRAME_PACING',
    '__ROWER3D_CAMERA',
    '__ROWER3D_CONTEXT_STATE',
    '__ROWER3D_SURFACE',
    '__ROWER3D_POS',
    '__ROWER3D_ROUTE',
    '__ROWER3D_CLEARANCE',
    '__ROWER3D_FORCE_RENDER',
    '__ROWER3D_GPU_BACKEND',
    '__ROWER3D_FOLIAGE',
    '__ROWER3D_SCENERY',
    '__ROWER3D_SHADOWS',
    '__ROWER3D_TEXTURES',
    '__ROWER3D_BUILDINGS',
    '__ROWER3D_BOAT',
    '__ROWER3D_CREW',
    '__ROWER3D_GHOST_METERS',
    '__ROWER3D_EXTRA_GHOST_METERS',
    '__ROWER3D_FLEET',
    '__ROWER3D_REMOTE_FLEET',
    '__ROWER3D_SPEED_MPS',
    '__ROWER3D_BANNER',
    '__ROWER3D_CONDITIONS',
    '__ROWER3D_SET_CONDITIONS',
    '__ROWER3D_WATER_STATE',
    '__ROWER3D_SET_WATER_STATE',
    '__ROWER3D_WILDLIFE',
    '__ROWER3D_PLACE_BIRD',
    '__ROWER3D_FIGURES',
    '__ROWER3D_COACH_LAUNCH',
  ]) {
    delete w[key];
  }
};
