/**
 * #1141 FR1 — every boat on the water, posed for one frame: the player's
 * stroke and boat motion, the race ghosts (slot 0 and the extras), their oar
 * splashes and puddles, the scull primitives' per-instance transforms, the
 * placeholder fleet and the remote (live) rowers.
 *
 * Split out of `rideScene.ts`. The pure pieces (`writeTint`,
 * `fleetPrimitiveTint`, `poseBones`, `createScullPoseScratch`) are exported
 * and tested on their own; `createScullPosing` holds the per-scene clocks and
 * scratch and is driven once a frame by the scene's `drawFrame`, in the same
 * order the single-file scene ran it.
 */

/// <reference types="@webgpu/types" />

import { mat4, mat4FromRotationY, mat4Identity, type Mat4 } from '../math/mat4';
import type { RouteCurve } from '../math/curve';
import { puppetFigureFor, type GraphicsFeatureFlags } from '../../scene/graphicsFeatures';
import type { SurfacePoint } from '../plan/waterSwell';
import type { BoatPass } from '../passes/boat';
import { FLEET_INSTANCE_CAPACITY } from '../passes/boat';
import type { SceneryInstance, SceneryInstanceStyle, SceneryMeshPass } from '../passes/sceneryMesh';
import {
  BOAT_BONE_ARMS,
  BOAT_BONE_COUNT,
  BOAT_BONE_HEAD,
  BOAT_BONE_HULL,
  BOAT_BONE_TORSO,
} from '../plan/boatMesh';
import {
  boatBalanceRollRadians,
  boatPitchRadians,
  boatTrimRadians,
  boatYawRadians,
  surgePositionOffset,
} from '../plan/boatMotion';
import type { BasinTurnSize } from '../plan/basinFootprint';
import { CAMERA_NEAR_CONE_HALF_ANGLE_RAD, CAMERA_NEAR_CONE_METERS, CAMERA_NEAR_FADE_ALPHA } from '../plan/cameraNearFade';
import {
  crewPaletteFromPresence,
  isCrewNodeVisible,
  paintFor,
  type CrewPalette,
  type PaintSlot,
} from '../plan/crewPalette';
import { crewStrokePose, type CrewStrokePose, type MutVec3 } from '../plan/crewStroke';
import {
  DriveFractionAccumulator,
  DriveFractionSmoother,
  driveFractionFromRate,
  driveFractionFromTimings,
} from '../plan/driveFraction';
import { figureFor, fleetKitFor, fleetStrokeOffsetFor } from '../plan/fleetKit';
import { ghostLaneLayout, type GhostLaneLayout } from '../plan/ghostLanes';
import { GHOST_SCULL_STYLE } from '../plan/ghostStyle';
import { ghostStyleForSlot } from '../plan/ghostStylePerSlot';
import { REMOTE_FLEET_CAPACITY, remoteLabelAlpha, strokePhaseAt, type RemoteBoatSlot, type RemoteFleetPlan } from '../plan/remoteBoatFleet';
import { boatDistance, boatRungAt, rungModel } from '../plan/boatLod';
import { assignFallbackHulls, linearRgbToHex, type LinearRgb } from '../plan/remoteHullTints';
import { createRemoteRoster } from './remoteRoster';
import { isFleetTintable, scullBoatTrs, scullPrimitiveTransform } from '../plan/scullInstances';
import { DEBUG_TOOLS, testSeamsEnabled } from '../../deployEnv';
import type { RemoteRower } from '../../types/presence';

/** #438 FR5 — one remote hull this frame, as the name chip needs it. */
export interface RemoteLabelSource {
  playerId: string;
  displayName: string;
  distanceM: number;
  alpha: number;
  /** #1409 (RR-12) FR4 / #1419 (RR-21) FR5 — the hull colour (`#RRGGBB`) for the chip's border. */
  colour: string;
  readonly world: Float32Array;
}
import {
  GHOST_LANE_OFFSET_M,
  ghostStroke,
  isGhostFinished,
  type GhostSource,
} from '../../scene/ghost';
import { routeCurvatureAt } from './boatRoll';
import { hiddenInCockpit, type CameraRigState } from './camera';
import { crewDriverFor, type ScullPoseArgs } from './crewDriver';
import { createShadowCasters, type Crews } from './crewModels';
import { hullSitFor } from './featureOptions';
import { boatFloatMotion } from '../plan/boatFloat';
import {
  createPlacement,
  placeBoat,
  placeGhost,
  strokeAmplitude,
  type BoatMotion,
  type PlacementState,
} from './characterPlacement';
import {
  advanceFleetInPlace,
  createFleet,
  fleetFadeFor,
  fleetHullTintFor,
  fleetMemberOnCourse,
  fleetPaletteIndexForColor,
  fleetWaterHalfWidth,
  mutableFleet,
  type MutableFleetState,
} from './fleet';
import { updateBladeWater, updateOarDrips, updateOarSplash, type OarDripTips, type OarSplashState } from './oarSplashParticles';
import { pickRemoteRowersSource } from './pickRemoteRowersSource';
import { updatePuddleDecals, type PuddleDecalState } from './puddleDecals';
import {
  createPresenceLanes,
  makeRemoteFleetBones,
  makeRemoteFleetPlacements,
  publishRemoteFleetTelemetry,
  writeRemoteFleet,
  remotePlacementRow,
} from './remoteFleetWriter';
import type { RideFrame } from './rideFrame';
import { frozenStrokeCycle, type SceneFreeze } from './sceneFreeze';
import { createStrokeClock, resetStrokeClock, stepStrokeClock } from './strokeClock';
import type { TelemetryHandles } from './telemetry';
import type { BuildingTierCaps } from './tierCaps';
import { boatTintFromAthlete } from './boatPaint';

/**
 * #970 — slot 0 (`ghostPlacement`) + up to this many extras, one per
 * committed slot beyond 0. Scratch kept across frames so the draw loop
 * allocates nothing. Production tier caps (`extraGhostCount`) draw at most
 * 2 extras; the ceiling here is 4 so #986's `__TEST_GHOST_CAP` can push to
 * N = 5 total (slot 0 + 4 extras) in e2e, and mirrors the
 * `extraGhostMeters` scratch in `telemetry.ts`.
 */
export const MAX_EXTRA_GHOSTS = 4;

/** #1414 (RR-17) — the slots a frame with no remote rowers publishes. */
const NO_REMOTE_SLOTS: readonly RemoteBoatSlot[] = [];

/** #736 — a styled scull instance rewritten in place each frame. */
export interface ScullInstance {
  model: Mat4;
  tint: [number, number, number, number] | readonly [number, number, number, number] | undefined;
  alpha: number;
  rim: number;
  flat: number;
  haze: number;
  /** #1142 FR3 — a blade's club paint; undefined keeps the vertex colour. */
  paint: readonly [number, number, number, number] | undefined;
}

/** One articulated node of a loaded scull GLB, and its instances this frame. */
export interface BoatScullPrimitive {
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
  slot?: PaintSlot | undefined;
  /** GLB node name; decides hairstyle / hat sibling visibility (#672). */
  nodeName?: string;
  /**
   * #1142 — `blade` wears each instance's club paint (FR3).
   */
  surface?: 'blade';
  /** #1142 FR3 — the player's instance of a blade, carrying its paint. */
  playerPainted: { model: Mat4; paint: readonly [number, number, number, number] | undefined };
  /**
   * Snapshot of the authored per-vertex RGBA (or a flat buffer when
   * the GLB only shipped a scalar `baseColor`), kept so the alpha
   * channel survives a re-tint and so a reset-to-default is one
   * writeBuffer away.
   */
  authoredColors?: Float32Array | undefined;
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

/**
 * A scull instance as the kit-mesh pass takes it. The pass reads an absent
 * tint and an `undefined` one alike (no tint), so the record goes as it is.
 */
const asSceneryInstance = (s: ScullInstance): SceneryInstance => s as SceneryInstanceStyle;

export const scullInstance = (): ScullInstance => ({
  model: mat4(),
  tint: undefined,
  alpha: 1,
  rim: 0,
  flat: 0,
  haze: 1,
  paint: undefined,
});

/**
 * #736 — set a fleet instance's tint in its own tuple. Fleet instances only
 * ever hold tuples made here, so the one they have is safe to rewrite.
 */
export const writeTint = (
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

/**
 * #713 D3a / D5a — a fleet member's style per primitive. The hull takes
 * the member's palette colour, sun-shaded; each crew slot (top, shorts,
 * shoes, hair, hat) takes the member's own kit colour, so a member never
 * wears the player's picks, whichever crew's scull it rows.
 */
export const fleetPrimitiveTint = (
  prim: Pick<BoatScullPrimitive, 'nodeName' | 'group' | 'slot' | 'authoredColors'>,
  hull: Float32Array,
  kit: CrewPalette,
  current: ScullInstance['tint'],
): ScullInstance['tint'] => {
  if (isFleetTintable(prim.nodeName ?? prim.group)) return writeTint(current, hull[0]!, hull[1]!, hull[2]!);
  if (prim.slot) {
    // A boat slot the kit leaves out keeps the scull's authored colour,
    // not the player's pick that the shared vertex colours carry (#650).
    const c = paintFor(kit, prim.slot) ?? prim.authoredColors;
    if (c) return writeTint(current, c[0], c[1], c[2]);
  }
  return undefined;
};

/** #736 — scull poses handed to `scullPrimitiveTransform`, rewritten per boat. */
export const createScullPoseScratch = (restPose: CrewStrokePose) => ({
  player: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 } as ScullPoseArgs,
  ghost: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 } as ScullPoseArgs,
  // Slots 1..N get their own scratch: sharing slot 0's made every
  // primitive after the hull draw slot 0's crew and oars at the last
  // extra's pose, so the green ghost rowed as a bare hull.
  extraGhosts: Array.from({ length: MAX_EXTRA_GHOSTS }, (): ScullPoseArgs => ({ boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 })),
  fleet: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 } as ScullPoseArgs,
  // #1083 — the remote slot's pose, rewritten per slot per frame.
  remoteFleet: { boatTrs: mat4(), sweep: 0, stroke: restPose, bladeHeightRad: 0, featherRad: 0 } as ScullPoseArgs,
});

/**
 * The legacy placeholder boat's bones for a stroke phase: the torso leans,
 * the arms pull and the head nods with the stroke, scaled by its amplitude.
 * Below the tier that draws a crew, only the hull bone is set.
 */
export const poseBones = (bones: Mat4[], phase: number, amp: number, drawCrew: boolean): void => {
  const torsoLean = Math.sin(phase * Math.PI * 2) * 0.35 * amp;
  const armPull = Math.sin(phase * Math.PI * 2 + 0.5) * 0.6 * amp;
  const headNod = Math.sin(phase * Math.PI * 2) * 0.1 * amp;
  mat4Identity(bones[BOAT_BONE_HULL]!);
  mat4FromRotationY(bones[BOAT_BONE_TORSO]!, torsoLean);
  mat4FromRotationY(bones[BOAT_BONE_ARMS]!, armPull);
  mat4FromRotationY(bones[BOAT_BONE_HEAD]!, headNod);
  if (!drawCrew) {
    mat4Identity(bones[BOAT_BONE_TORSO]!);
    mat4Identity(bones[BOAT_BONE_ARMS]!);
    mat4Identity(bones[BOAT_BONE_HEAD]!);
  }
};

/** The hull's reach from its middle, for the near-cone test, metres. */
const HULL_RADIUS_M = 4;

/** #1135 RV-16 FR2 — `fade`, or less for a hull inside the camera's near cone. Pure. */
export const nearCameraFade = (camera: Pick<CameraRigState['applied'], 'position' | 'lookAt'>, world: ArrayLike<number>, fade: number): number => {
  const [cam, lookAt] = [camera.position, camera.lookAt];
  const fwdX = lookAt[0]! - cam[0]!;
  const fwdY = lookAt[1]! - cam[1]!;
  const fwdZ = lookAt[2]! - cam[2]!;
  const mag = Math.hypot(fwdX, fwdY, fwdZ);
  if (mag <= 1e-6) return fade;
  const dx = world[0]! - cam[0]!;
  const dy = world[1]! - cam[1]!;
  const dz = world[2]! - cam[2]!;
  const forward = (dx * fwdX + dy * fwdY + dz * fwdZ) / mag;
  if (forward <= -HULL_RADIUS_M || forward >= CAMERA_NEAR_CONE_METERS + HULL_RADIUS_M) return fade;
  const k = forward / mag;
  const radial = Math.hypot(dx - fwdX * k, dy - fwdY * k, dz - fwdZ * k);
  const coneR = Math.max(0, forward) * Math.tan(CAMERA_NEAR_CONE_HALF_ANGLE_RAD);
  return radial < coneR + HULL_RADIUS_M ? Math.min(fade, CAMERA_NEAR_FADE_ALPHA) : fade;
};

/** How a ghost is drawn (`plan/ghostStyle.ts`). */
type GhostStyle = Pick<ScullInstance, 'tint' | 'alpha' | 'rim' | 'flat' | 'haze'>;

/** The player's stroke this frame, read by everything posed after the boat is placed. */
export interface PlayerStrokeStep {
  isPlaying: boolean;
  /** Seconds since the last stroke step (0 on the first frame back). */
  strokeDt: number;
  /** The raw [0, 1) clock: telemetry, freeze and the quarter-stroke crossings read it. */
  phase: number;
  /** The phase warped by the drive fraction: oar sweep, crew pose, drips and puddles read it. */
  warpedPhase: number;
  /** Stroke amplitude from the ride frame (0 when stopped). */
  amp: number;
  /** #1167 — the per-stroke motion deltas `placeBoat` bakes into the hull. */
  motion: BoatMotion;
}

/** The race ghosts this frame: where slot 0 is, how many extras are on the water, and how slot 0 strokes. */
export interface GhostStep {
  ghostInfo: ReturnType<typeof placeGhost>;
  ghostMarkerOnly: boolean;
  ghostLane0: GhostLaneLayout['slots'][number] | undefined;
  extraGhostSources: readonly GhostSource[];
  extraGhostsActive: number;
  ghostElapsed: number;
  ghostRow: { rowing: boolean; cadence: number };
  ghostRowing: boolean;
  ghostPhase: number;
}

export interface ScullPosingDeps {
  device: GPUDevice;
  telemetry: TelemetryHandles;
  boatPass: BoatPass;
  sceneryMeshPass: SceneryMeshPass;
  tierCaps: BuildingTierCaps;
  opts: {
    crew?: 'male' | 'female' | undefined;
    reversible?: boolean | undefined;
    routeId?: string | undefined;
    athleteId?: string | undefined;
    remoteRowersSource?: (() => readonly RemoteRower[]) | undefined;
    graphicsFeatures?: GraphicsFeatureFlags | undefined;
  };
  routeCurve: RouteCurve;
  curveLength: number;
  totalDistanceMeters: number;
  basinTurn: BasinTurnSize;
  fleetWater: ReturnType<typeof fleetWaterHalfWidth>;
  boatPlacement: PlacementState;
  /** The boats' loaded models, the player's crew and the other one. */
  crews: Crews;
  boatScullMeshIds: readonly string[];
  playerCrew: 'male' | 'female';
  /** `boat-waterline` — the drawn water, for the boats that float on it (`boat-float`). */
  floatOnWater?: ((x: number, z: number) => SurfacePoint | null) | undefined;
  /** The player's palette now (the picker can change it mid-row). */
  appearance: () => CrewPalette;
  cameraRig: CameraRigState;
  oarSplashState: OarSplashState;
  puddleState: PuddleDecalState;
  freeze: SceneFreeze | null;
  emptyRideFrame: () => RideFrame;
  /** The frame clock. Remote rowers are on their own (wall) clock: `remoteRoster.ts`. */
  now: () => number;
}

export type ScullPosing = ReturnType<typeof createScullPosing>;

export const createScullPosing = (deps: ScullPosingDeps) => {
  const {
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
    crews,
    boatScullMeshIds,
    playerCrew,
    cameraRig,
    oarSplashState,
    puddleState,
    freeze,
    emptyRideFrame,
  } = deps;
  // `puppet-rower` — which figure rows, and `boat-float` — how its boat lies in the water.
  const puppet = puppetFigureFor(opts.graphicsFeatures) !== null;
  const driver = crewDriverFor(puppet);
  const boatScullPrimitives = crews.own.near;
  const boatScullAltPrimitives = crews.alt.near;
  const everyModel = [crews.own, crews.alt].flatMap((c) => [c.near, c.mid, c.far, c.shadow]);
  const casters = { own: createShadowCasters(crews.own.shadow), alt: createShadowCasters(crews.alt.shadow) };
  /** `boat-lod` — a boat's model from where the camera stood a frame ago, its shadow cast as it is posed. */
  const modelFor = (whose: keyof Crews, pose: ScullPoseArgs, at: ArrayLike<number>): readonly BoatScullPrimitive[] => {
    casters[whose].cast(pose);
    return rungModel(crews[whose], boatRungAt(boatDistance(cameraRig.applied.position, at), cameraRig.applied.fov));
  };
  /** A race ghost: the player's crew in `style`, blended over the water. */
  const drawGhost = (pose: ScullPoseArgs, at: ArrayLike<number>, style: GhostStyle, recordOf: (prim: BoatScullPrimitive) => ScullInstance): void => {
    for (const prim of modelFor('own', pose, at)) {
      if (!isCrewNodeVisible(prim.nodeName, deps.appearance())) continue;
      const ghost = recordOf(prim);
      scullPrimitiveTransform(ghost.model, prim, pose);
      ghost.tint = style.tint;
      ghost.alpha = style.alpha;
      ghost.rim = style.rim;
      ghost.flat = style.flat;
      ghost.haze = style.haze;
      prim.instances.push(asSceneryInstance(ghost));
    }
  };
  const floats = opts.graphicsFeatures?.['boat-float'] === true;
  const bladeWater = opts.graphicsFeatures?.['oar-water'] === true;
  const afloat = { sitMetres: hullSitFor(opts.graphicsFeatures), surface: deps.floatOnWater } as const;
  /** Where a boat other than the player's lies: on the water when it floats, else as it always did. */
  const otherBoat = puppet ? afloat : {};
  const otherTrs = (out: Mat4, place: PlacementState): Mat4 => {
    if (!puppet) return scullBoatTrs(out, place.world, place.heading);
    out.set(place.modelMatrix);
    return out;
  };
  const ghostPlacement = createPlacement();
  const extraGhostPlacements = Array.from({ length: MAX_EXTRA_GHOSTS }, () => createPlacement());
  const extraGhostTrsScratch = Array.from({ length: MAX_EXTRA_GHOSTS }, () => mat4());
  const boatBones = [mat4(), mat4(), mat4(), mat4()];
  const ghostBones = [mat4(), mat4(), mat4(), mat4()];
  for (let i = 0; i < BOAT_BONE_COUNT; i++) {
    mat4Identity(boatBones[i]!);
    mat4Identity(ghostBones[i]!);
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
  for (let i = 0; i < BOAT_BONE_COUNT; i += 1) mat4Identity(fleetBones[i]!);
  // #438 FR4 — remote-fleet state. Separate from the placeholder fleet
  // so the pack of synthetic boats keeps rendering when nobody else is
  // on the route. Never written when `remoteRowersSource` is omitted.
  // RR-07/09 — rower times are on the wall clock, not the frame clock.
  const remoteRoster = createRemoteRoster();
  const remoteFleetPlacements = makeRemoteFleetPlacements();
  // #1406 (RR-09) — each live rower's lane, held while it stays in the roster.
  const presenceLanes = createPresenceLanes();
  const ghostLaneOffsets: number[] = [];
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
   * #713 D5a — each member's kit, rebuilt only when the fleet or the
   * player's top changes (the member's top steps past the player's).
   */
  const fleetKits: CrewPalette[] = [];
  let fleetKitsFor: { members: readonly unknown[]; top: CrewPalette['top'] } | null = null;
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
  /** #736 — the frame a fleet member is placed from, rewritten per member. */
  const fleetFrameScratch = emptyRideFrame();
  /** #736 — scull poses handed to `scullPrimitiveTransform`, rewritten per boat. */
  const restPose = crewStrokePose(opts.crew === 'female' ? 'female' : 'male', 0);
  const scullPoseScratch = createScullPoseScratch(restPose);
  // #1083 — world + heading captured for each remote slot by the writer's
  // placer callback, so the scull-primitive loop can place the rower
  // without running placeBoat a second time.
  const remoteFleetWorlds: Float32Array[] = Array.from(
    { length: REMOTE_FLEET_CAPACITY },
    () => new Float32Array(3),
  );
  const remoteFleetHeadings = new Float32Array(REMOTE_FLEET_CAPACITY);
  // #438 FR5 — this frame's remote boats for the name chips (ghostOverlays).
  const remoteLabelSources: RemoteLabelSource[] = Array.from({ length: REMOTE_FLEET_CAPACITY }, (_, i) => ({
    playerId: '',
    displayName: '',
    distanceM: 0,
    alpha: 0,
    colour: '',
    world: remoteFleetWorlds[i]!,
  }));
  let remoteLabelCount = 0;
  const remoteFleetScullTrs: Mat4[] = Array.from({ length: REMOTE_FLEET_CAPACITY }, () => mat4());
  // #1083 — scratch hull-tint buffer the primitive-tint lookup reads from.
  const remoteFleetTintScratch = new Float32Array(3);
  // #1421 (RR-23) FR4 — the per-frame hull assignment, reused across frames.
  const remoteKits: CrewPalette[] = [];
  const remoteHullSlots: Array<{ playerId: string; fixedHull: LinearRgb | undefined }> = Array.from(
    { length: REMOTE_FLEET_CAPACITY },
    () => ({ playerId: '', fixedHull: undefined }),
  );
  const remoteHullView: Array<{ playerId: string; fixedHull: LinearRgb | undefined }> = [];
  const remoteHulls: LinearRgb[] = [];
  /** #736 — per-frame matrices and vectors, reused rather than allocated each frame. */
  const frameScratch = {
    boatTrs: mat4(),
    // #1165 — the two spoon centres for the recovery drips.
    spoon: [0, 0, 0] as MutVec3,
    dripTips: { portX: 0, portZ: 0, stbdX: 0, stbdZ: 0 } as OarDripTips,
    otherTips: { portX: 0, portZ: 0, stbdX: 0, stbdZ: 0 } as OarDripTips,
  };
  /** The two spoons of a posed scull in world space (x, z), into `out`. */
  const spoonTips = (args: ScullPoseArgs, m: Mat4, out: OarDripTips): OarDripTips => {
    const { spoon } = frameScratch;
    driver.spoon('left', args, spoon);
    out.portX = m[0]! * spoon[0] + m[4]! * spoon[1] + m[8]! * spoon[2] + m[12]!;
    out.portZ = m[2]! * spoon[0] + m[6]! * spoon[1] + m[10]! * spoon[2] + m[14]!;
    driver.spoon('right', args, spoon);
    out.stbdX = m[0]! * spoon[0] + m[4]! * spoon[1] + m[8]! * spoon[2] + m[12]!;
    out.stbdZ = m[2]! * spoon[0] + m[6]! * spoon[1] + m[10]! * spoon[2] + m[14]!;
    return out;
  };

  const player: PlayerStrokeStep = {
    isPlaying: false,
    strokeDt: 0,
    phase: 0,
    warpedPhase: 0,
    amp: 0,
    motion: { surgeOffsetMetres: 0, pitchRad: 0, balanceRollRad: 0, yawDeltaRad: 0, trimRad: 0 },
  };
  const ghosts: GhostStep = {
    ghostInfo: null,
    ghostMarkerOnly: false,
    ghostLane0: undefined,
    extraGhostSources: [],
    extraGhostsActive: 0,
    ghostElapsed: 0,
    ghostRow: { rowing: false, cadence: 0 },
    ghostRowing: false,
    ghostPhase: 0,
  };
  let scullLoadedNow = false;
  let ghostSuppressedNow = false;

  /** #737 FR6 — the first frame back from a hidden tab restarts the clocks. */
  const resume = (frameTime: number): void => {
    lastStrokeTime = -1;
    lastFleetTime = -1;
    lastOarSplashTime = frameTime;
  };

  /**
   * #1167 — drive the stroke clock BEFORE the player placement so the
   * warped phase + amplitude can be baked into `boatPlacement` as motion
   * deltas (surge / pitch / balance roll / yaw / trim).
   */
  const stepPlayer = (
    frame: { readonly time: number },
    rideFrame: RideFrame | null,
    smoothedFrame: RideFrame | null,
  ): PlayerStrokeStep => {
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
    const warpedPlayerPhase = driver.warp(phase, driveFraction);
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
    if (floats) Object.assign(playerMotion, boatFloatMotion(warpedPlayerPhase, playerAmp, frame.time));
    player.isPlaying = isPlayingNow;
    player.strokeDt = strokeDt;
    player.phase = phase;
    player.warpedPhase = warpedPlayerPhase;
    player.motion = playerMotion;
    return player;
  };

  /** Slot 0 and the extra ghosts: placed on their lanes, slot 0 stroking on its own clock. */
  const placeGhosts = (frame: { readonly time: number }, rideFrame: RideFrame | null): GhostStep => {
    const { isPlaying: isPlayingNow, strokeDt } = player;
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
    // A reverse row's ghosts set off from the route end with the rower.
    const ghostPlacementOpts = {
      reversible: !!opts.reversible,
      basinTurn,
      ...otherBoat,
      ...(rideFrame?.startDirection === -1 ? { startDirection: -1 as const } : {}),
    } as const;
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
    // #1406 (RR-09) FR4 — the lanes the ghosts row in, kept clear of live rowers.
    ghostLaneOffsets.length = 0;
    if (ghostInfo) ghostLaneOffsets.push(ghostLane0?.offset ?? -GHOST_LANE_OFFSET_M);
    let extraGhostsActive = 0;
    // #986 — reset every slot's active flag; the loop below re-asserts the
    // ones it drew. Keeps value in place for a one-frame debug read.
    for (let i = 0; i < telemetry.extraGhostMeters.length; i += 1) {
      const slot = telemetry.extraGhostMeters[i]!;
      slot.active = false;
    }
    for (let i = 0; i < extraGhostCap && i < extraGhostSources.length; i += 1) {
      // Alternate starboard, further port: slot 1 → +1 pitch, slot 2 → −2,
      // slot 3 → +2, slot 4 → −3 (#970 order; pitch from `ghostLanes`).
      const laneSlot = ghostLanes.slots[i + 1];
      const lane = laneSlot?.offset ?? 0;
      const info = placeGhost(
        extraGhostPlacements[i]!,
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
      extraGhostStateScratch[i]!.markerOnly = !!laneSlot?.markerOnly;
      if (info) ghostLaneOffsets.push(lane);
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
    const ghostPhase = driver.warp(
      ghostPhaseRaw,
      driveFractionFromRate(ghostStrokeClock.smoothedCadenceSpm),
    );
    ghosts.ghostInfo = ghostInfo;
    ghosts.ghostMarkerOnly = ghostMarkerOnly;
    ghosts.ghostLane0 = ghostLane0;
    ghosts.extraGhostSources = extraGhostSources;
    ghosts.extraGhostsActive = extraGhostsActive;
    ghosts.ghostElapsed = ghostElapsed;
    ghosts.ghostRow = ghostRow;
    ghosts.ghostRowing = ghostRowing;
    ghosts.ghostPhase = ghostPhase;
    return ghosts;
  };

  /** #571 / #1165 / #1164 — oar splashes, recovery drips and puddle rings for the player and slot 0. */
  const stepOarEffects = (frame: { readonly time: number }, rideFrame: RideFrame | null): void => {
    const { phase, warpedPhase: warpedPlayerPhase } = player;
    const { ghostInfo, ghostRowing, ghostPhase } = ghosts;
    // #571 oar-blade splash: fire a burst at catch (phase 0 crossing) and
    // finish (phase 0.5 crossing). `isMoving` matches the wake-pass gate.
    const oarSplashMoving = !!rideFrame?.isPlaying && !rideFrame.holdBoat && !rideFrame.finished;
    const oarSplashDt = Math.max(0, frame.time - lastOarSplashTime);
    const amp = strokeAmplitude(rideFrame);
    // `oar-water` — where the two spoons are now; the splash, the drips and
    // the puddles all start there.
    const blades = bladeWater ? spoonTips(driver.pose(scullPoseScratch.player, playerCrew, warpedPlayerPhase, amp), boatPlacement.modelMatrix, frameScratch.dripTips) : undefined;
    if (blades) {
      updateBladeWater(oarSplashState, blades, boatPlacement.heading, warpedPlayerPhase, oarSplashMoving ? amp : 0, oarSplashDt);
    } else {
      updateOarSplash(
        oarSplashState,
        boatPlacement.world[0]!,
        boatPlacement.world[2]!,
        boatPlacement.heading,
        phase,
        oarSplashMoving,
        oarSplashDt,
      );
    }
    // #1165 — recovery drips: a short trail off each blade while out of the
    // water on the recovery. Reuses the oar-splash pool and pass. Gated to
    // medium+; hidden when the boat is stopped (amp = 0). The beads leave
    // the spoon where the oar has swept it to, in the boat's placed frame.
    if (tierCaps.drawRecoveryDrips && !blades) {
      spoonTips(driver.pose(scullPoseScratch.player, playerCrew, warpedPlayerPhase, amp), boatPlacement.modelMatrix, frameScratch.dripTips);
    }
    updateOarDrips(
      oarSplashState,
      frameScratch.dripTips,
      warpedPlayerPhase,
      oarSplashMoving ? amp : 0,
      tierCaps.drawRecoveryDrips,
      oarSplashDt,
      driver.bladeHeightM(warpedPlayerPhase),
    );
    // #1164 — shared puddle pool. One ageing step per frame via the
    // player's call (dt > 0); the ghost / fleet calls pass dt=0.
    updatePuddleDecals(puddleState, {
      boatKey: 'player',
      boatWorldX: boatPlacement.world[0]!,
      boatWorldZ: boatPlacement.world[2]!,
      boatHeadingRadians: boatPlacement.heading,
      warpedPhase: warpedPlayerPhase,
      // AC: nothing while the boat is stopped (amp=0) or held / finished.
      // `strokeAmplitude` already returns 0 when `!isPlaying`.
      strokeAmplitude: !rideFrame?.holdBoat && !rideFrame?.finished ? amp : 0,
      dtSeconds: oarSplashDt,
      blades,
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
      boatWorldX: ghostPlacement.world[0]!,
      boatWorldZ: ghostPlacement.world[2]!,
      boatHeadingRadians: ghostPlacement.heading,
      warpedPhase: ghostPhase,
      strokeAmplitude: ghostAmpForPuddles,
      dtSeconds: 0,
      blades: bladeWater && ghostInfo ? spoonTips(driver.pose(scullPoseScratch.ghost, playerCrew, ghostPhase, ghostRowing ? 1 : 0), ghostPlacement.modelMatrix, frameScratch.otherTips) : undefined,
    });
    lastOarSplashTime = frame.time;
    player.amp = amp;
  };

  /**
   * The player and the ghosts' sculls: the placeholder bones, which mesh
   * draws them, every scull primitive's instance for the player, slot 0
   * and the extra ghosts, and the placeholder boats' uniforms.
   */
  const poseLocalSculls = (rideFrame: RideFrame | null): void => {
    const { phase, warpedPhase: warpedPlayerPhase, amp, isPlaying: isPlayingNow, strokeDt } = player;
    const {
      ghostInfo,
      ghostMarkerOnly,
      extraGhostSources,
      extraGhostsActive,
      ghostElapsed,
      ghostRowing,
      ghostPhase,
    } = ghosts;
    poseBones(boatBones, phase, amp, tierCaps.drawCrew);
    for (let i = 0; i < BOAT_BONE_COUNT; i++) mat4Identity(ghostBones[i]!);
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
      for (let i = 0; i < 16; i++) boatTrs[i] = boatPlacement.modelMatrix[i]!;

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
      const crew = playerCrew;
      const playerPose = driver.pose(scullPoseScratch.player, crew, phaseSweep, ampSweep);
      playerPose.boatTrs = boatTrs;

      // #728 FR1 — the ghost: the same primitives at its own placement,
      // with its own sweep and pose, in its own style.
      let ghostTrs: Mat4 | null = null;
      // #1191 FR7 — a slot-0 lane that misses the water even at 5.5 m
      // draws no hull; its label and gap marker still show.
      const ghostPoseArgs = scullPoseScratch.ghost;
      if (ghostInfo && !ghostSuppressed && !ghostMarkerOnly) {
        ghostTrs = otherTrs(scullGhostTrs, ghostPlacement);
        driver.pose(ghostPoseArgs, crew, ghostPhase, ghostRowing ? 1 : 0).boatTrs = ghostTrs;
      }
      const ghostStyle = ghostMask ? GHOST_MASK_STYLE : GHOST_SCULL_STYLE;
      // #970 — extra ghost instances for slots 1..N. Suppressed under the
      // same rules as slot 0 (ghostHidden, reverse-direction, non-scull
      // fallback). Shared oar pose keeps the pack strokeable even when slot
      // 0 is absent — falls back to the player's own sweep/pose so blades
      // keep moving rather than freezing at catch.
      const drawExtras = !ghostSuppressed && extraGhostsActive > 0;
      // #1191 FR2 — each extra slot carries its own stroke clock, so a
      // 1:45 ghost and a 2:20 ghost catch and finish on their own beats
      // even when slot 0 is absent. The slot's own `GhostSource` drives
      // cadence; the clock runs on the shared frame dt.
      for (let i = 0; i < extraGhostsActive; i += 1) {
        const source = extraGhostSources[i];
        const state = extraGhostStateScratch[i]!;
        if (!source) {
          state.phase = 0;
          state.rowing = false;
          state.finished = false;
          continue;
        }
        const row = ghostStroke(source, ghostElapsed);
        const finished = isGhostFinished(source, ghostElapsed, totalDistanceMeters);
        const rowing = isPlayingNow && row.rowing && !finished;
        const raw = stepStrokeClock(extraGhostStrokeClocks[i]!, {
          cadence: row.cadence,
          dtSeconds: strokeDt,
          isPlaying: rowing,
        });
        state.phase = driver.warp(
          raw,
          driveFractionFromRate(extraGhostStrokeClocks[i]!.smoothedCadenceSpm),
        );
        state.rowing = rowing;
        state.finished = finished;
        // Posed once a frame, not once for each of the scull's meshes.
        if (drawExtras && !state.markerOnly) {
          const args = scullPoseScratch.extraGhosts[i]!;
          driver.pose(args, crew, state.phase, rowing ? 1 : 0).boatTrs = otherTrs(extraGhostTrsScratch[i]!, extraGhostPlacements[i]!);
        }
      }
      // #1142 FR3 — the player's own club blades; FR5 — in the cockpit the
      // eye is inside the player's head.
      const playerBladePaint = deps.appearance().bladePaint;
      const cockpitView = rideFrame?.view === 'cockpit';
      for (const model of everyModel) for (const prim of model) prim.instances.length = 0;
      casters.own.begin();
      casters.alt.begin();
      casters.own.cast(playerPose);
      for (const prim of boatScullPrimitives) {
        const instances = prim.instances;
        if (prim.visible) {
          const playerModel = scullPrimitiveTransform(prim.player, prim, playerPose);
          if (cockpitView && hiddenInCockpit(prim.nodeName)) {
            // Left out of the player's own boat only; ghosts and fleet keep theirs.
          } else if (playerMask) {
            instances.push({ model: playerModel, ...GHOST_MASK_STYLE });
          } else if (prim.surface === 'blade' && playerBladePaint) {
            prim.playerPainted.model = playerModel;
            prim.playerPainted.paint = playerBladePaint;
            instances.push(prim.playerPainted);
          } else {
            instances.push(playerModel);
          }
        }
      }
      if (ghostTrs) drawGhost(ghostPoseArgs, ghostPlacement.world, ghostStyle, (prim) => prim.ghost);
      for (let i = 0; drawExtras && i < extraGhostsActive; i += 1) {
        // #1191 FR7 — no hull for a lane that misses the water.
        if (extraGhostStateScratch[i]!.markerOnly) continue;
        // #1135 RV-16 FR1 — each extra slot gets its own hue so a
        // pack of ghosts fans out in distinct colours. Slot 0's
        // style is left on GHOST_SCULL_STYLE (maintainer's #728 lock).
        drawGhost(scullPoseScratch.extraGhosts[i]!, extraGhostPlacements[i]!.world, ghostMask ? ghostStyle : ghostStyleForSlot(i + 1), (prim) => prim.extraGhosts[i]!);
      }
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

    scullLoadedNow = scullLoaded;
    ghostSuppressedNow = ghostSuppressed;
  };

  /** #577 — the placeholder fleet: advanced, placed on its lanes, faded, posed and drawn. */
  const poseFleet = (frame: { readonly time: number }, rideFrame: RideFrame | null): void => {
    const currentAppearance = deps.appearance();
    const scullLoaded = scullLoadedNow;
    // #577 slice 2 — advance the fleet, position each member on the
    // route curve, write per-instance uniforms. The visible count is
    // `tierCaps.fleetCount`, clamped to the pass's capacity.
    if (!fleetState.current || fleetState.current.routeMeters !== totalDistanceMeters) {
      fleetState.current = mutableFleet(createFleet({
        count: tierCaps.fleetCount,
        routeMeters: totalDistanceMeters,
        routeId: opts.routeId ?? null,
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
      for (const m of fleetMembers) fleetKits.push(fleetKitFor(m.seed, currentAppearance.top, currentAppearance.look));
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
      const member = fleetMembers[i]!;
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
        fleetPlacements[slot]!,
        routeCurve,
        syntheticFrame,
        totalDistanceMeters,
        curveLength,
        member.laneOffsetMeters,
        otherBoat,
      );
      // #1135 RV-16 FR2 — any fleet hull inside the camera's near cone
      // fades to CAMERA_NEAR_FADE_ALPHA so it stops blowing out the
      // foreground. The camera rig holds last frame's state (the new
      // one is written below this loop); a one-frame lag is invisible.
      fade = nearCameraFade(cameraRig.applied, fleetPlacements[slot]!.world, fade);
      const tint = fleetTints[slot]!;
      tint.set(fleetHullTintFor(member.seed, fleetExcludeIndex));
      // #577 FR3 — golden-ratio steps by the member's index, so no two
      // boats in the pack share a beat.
      const strokeOffset = fleetStrokeOffsetFor(i);
      const kit = fleetKits[i]!;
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
      row.hullColor[0] = tint[0]!;
      row.hullColor[1] = tint[1]!;
      row.hullColor[2] = tint[2]!;
      row.strokeOffset = strokeOffset;
      row.index = i;
      row.kit.top[0] = kit.top[0]!;
      row.kit.top[1] = kit.top[1]!;
      row.kit.top[2] = kit.top[2]!;
      row.kit.hairstyle = kit.hairstyle ?? 'short';
      row.kit.hat = kit.hatStyle ?? 'none';
      row.lane = member.laneOffsetMeters;
      row.distanceMeters = member.distanceMeters;
      row.fade = fade;
      if (scullLoaded) {
        // #713 — the member rows the scull of its own crew (D2a): the
        // player's when it matches, else the other one, if that loaded.
        const ownCrew = member.crew === playerCrew || boatScullAltPrimitives.length === 0;
        const memberCrew = ownCrew ? playerCrew : member.crew;
        const place = fleetPlacements[slot]!;
        const trs = otherTrs(fleetScullTrs[slot]!, place);
        // #1140 FR1 — each member strokes on its own clock: its own
        // `strokePhase` is advanced per frame by its own cadence in
        // `advanceFleetInPlace`, so a pace boat at 1:45 and a player
        // at 2:10 end up on different rates, not just offset in phase.
        const memberPhase = member.strokePhase;
        const memberWarped = driver.warp(
          memberPhase,
          driveFractionFromRate(member.cadenceSpm),
        );
        const memberPose = driver.pose(scullPoseScratch.fleet, memberCrew, memberWarped, fleetAmp);
        memberPose.boatTrs = trs;
        // #1164 — fleet members share the puddle pool. Per-member key so
        // each boat's phase is tracked independently. Amp mirrors the
        // sweep's amp so a frozen fleet (fleetAmp=0 while paused) spawns
        // no puddles.
        updatePuddleDecals(puddleState, {
          boatKey: `fleet:${i}`,
          boatWorldX: place.world[0]!,
          boatWorldZ: place.world[2]!,
          boatHeadingRadians: place.heading,
          warpedPhase: memberWarped,
          strokeAmplitude: fleetAmp,
          dtSeconds: 0,
          blades: bladeWater ? spoonTips(memberPose, trs, frameScratch.otherTips) : undefined,
        });
        for (const prim of modelFor(ownCrew ? 'own' : 'alt', memberPose, place.world)) {
          if (!isCrewNodeVisible(prim.nodeName ?? prim.group, kit)) continue;
          const inst = prim.fleet[slot] ?? (prim.fleet[slot] = scullInstance());
          scullPrimitiveTransform(inst.model, prim, memberPose);
          inst.alpha = fade;
          // #1142 FR3 — a club's blades draw from their paint, untinted.
          inst.paint = prim.surface === 'blade' ? kit.bladePaint : undefined;
          inst.tint = inst.paint ? undefined : fleetPrimitiveTint(prim, tint, kit, inst.tint);
          prim.instances.push(asSceneryInstance(inst));
        }
      }
      tint[3]! *= fade;
      boatPass.fleet[slot]!.write(device, {
        model: fleetPlacements[slot]!.modelMatrix,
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
  };

  /** #438 FR4 / #1083 — the remote (live) rowers: hulls through the writer, a rower on each near one. */
  const poseRemoteFleet = (frame: { readonly time: number }): void => {
    const currentAppearance = deps.appearance();
    const scullLoaded = scullLoadedNow;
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
        __TEST_REMOTE_ROWERS?: readonly TestRemoteRowerSeed[];
      };
    }).window;
    // #1424 (RR-26) FR7 — marketing shots only: the Debug panel's bots go
    // through the real presence path, so the seam opens with test seams alone.
    const rosterGateOpen = DEBUG_TOOLS && testSeamsEnabled(testRemoteRowers);
    const testRosterSource: (() => readonly RemoteRower[]) | undefined =
      rosterGateOpen && (testRemoteRowers?.__TEST_REMOTE_ROWERS?.length ?? 0) > 0
        ? () => {
            const t = remoteRoster.clock();
            const local = boatPlacement.distanceMeters;
            return (testRemoteRowers?.__TEST_REMOTE_ROWERS ?? []).map((seed) => ({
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
    // A marketing shot's canned roster wins over the always-wired real one.
    const rowersSource = pickRemoteRowersSource(opts.remoteRowersSource, testRosterSource);
    let remoteFleetSlotCount = 0;
    remoteLabelCount = 0;
    let remoteFleetPlanThisFrame: RemoteFleetPlan | null = null;
    let remoteFleetClockMs = 0;
    if (rowersSource) {
      // #1408 (RR-11) — every remote rower glides between its samples.
      // #1418 (RR-20) FR5 — gaps by route position, every boat held on the route.
      const rosterStep = remoteRoster.step(rowersSource(), boatPlacement.progress * totalDistanceMeters, totalDistanceMeters);
      if (rosterStep) {
        remoteFleetPlanThisFrame = rosterStep.plan;
        remoteFleetClockMs = rosterStep.nowMs;
        // #1406 FR1–FR4 — lanes by player id, off the player's line, inside the
        // banks, clear of the ghosts and (while others are free) the placeholder fleet.
        const lanes = presenceLanes.assign(
          remoteFleetPlanThisFrame.slots.filter((s) => s.laneOffsetM === undefined).map((s) => s.playerId),
          fleetWater,
          { hard: ghostLaneOffsets, soft: fleetState.current?.members.map((m) => m.laneOffsetMeters) ?? [] },
        );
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
          laneFor: (id) => lanes.get(id),
          scullLoaded,
          placeBoat: (placement, routeM, elapsedSeconds, lane, dir) => {
            // #1418 FR3 / FR6 — a boat coming down the route is placed as a reverse row.
            const row = remotePlacementRow(routeM, dir, totalDistanceMeters);
            remoteFleetSyntheticFrame.distanceMeters = row.distanceMeters;
            remoteFleetSyntheticFrame.startDirection = row.startDirection;
            remoteFleetSyntheticFrame.elapsedSeconds = elapsedSeconds;
            placeBoat(
              remoteFleetPlaceScratch,
              routeCurve,
              remoteFleetSyntheticFrame,
              totalDistanceMeters,
              curveLength,
              lane,
              otherBoat,
            );
            placement.modelMatrix.set(remoteFleetPlaceScratch.modelMatrix);
            placement.distanceMeters = routeM;
            if (captureIndex < remoteFleetWorlds.length) {
              const w = remoteFleetWorlds[captureIndex]!;
              w[0] = remoteFleetPlaceScratch.world[0]!;
              w[1] = remoteFleetPlaceScratch.world[1]!;
              w[2] = remoteFleetPlaceScratch.world[2]!;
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
    // #1414 (RR-17) FR5 — where each remote boat went, for the laptop race spec.
    publishRemoteFleetTelemetry(
      telemetry.remoteFleet,
      remoteFleetPlanThisFrame?.slots ?? NO_REMOTE_SLOTS,
      remoteFleetPlacements,
      remoteFleetPlanThisFrame ? remoteFleetSlotCount : 0,
      fleetWater,
    );
    // #1083 — now place a rower on each remote hull (#1421 FR1: at every
    // distance). The pass pushes scull-primitive instances into the
    // same arrays the local scull uses; `scullLoaded` is still required
    // because the arrays live on each scull primitive.
    if (remoteFleetPlanThisFrame) {
      const slots = remoteFleetPlanThisFrame.slots;
      // #1421 (RR-23) FR4 — a hull they sent (or a race colour) wins; the
      // rest get one clear of every other boat in view, mine included.
      remoteHullView.length = 0;
      for (let i = 0; i < remoteFleetSlotCount; i += 1) {
        const slot = slots[i]!;
        const kit = slot.appearance
          ? { ...crewPaletteFromPresence(slot.appearance), ...figureFor(slot.appearanceKey, currentAppearance.look) }
          : fleetKitFor(slot.appearanceKey, currentAppearance.top, currentAppearance.look);
        remoteKits[i] = kit;
        const entry = remoteHullSlots[i]!;
        entry.playerId = slot.playerId;
        entry.fixedHull = slot.appearance?.boat ? kit.hull : slot.raceColour !== undefined ? slot.tintRGBA : undefined;
        remoteHullView.push(entry);
      }
      assignFallbackHulls(remoteHullView, currentAppearance.hull, remoteHulls);
    }
    // #438 FR5 — name + place of each remote hull written this frame.
    if (remoteFleetPlanThisFrame) {
      const slots = remoteFleetPlanThisFrame.slots;
      for (let i = 0; i < remoteFleetSlotCount && i < remoteLabelSources.length; i += 1) {
        const slot = slots[i];
        const src = remoteLabelSources[i];
        if (!slot || !src) continue;
        src.playerId = slot.playerId;
        src.displayName = slot.displayName;
        src.distanceM = slot.distanceM;
        // #1513 FR6 — a crew over the line keeps its boat, not its label.
        src.alpha = remoteLabelAlpha(slot);
        // #1419 (RR-21) FR5 — the chip's border is the boat's hull colour.
        const hull = remoteHulls[i];
        src.colour = slot.raceColour ?? (hull ? linearRgbToHex(hull) : '');
        remoteLabelCount = i + 1;
      }
    }
    if (scullLoaded && remoteFleetPlanThisFrame && remoteFleetSlotCount > 0) {
      const nowMsRemote = remoteFleetClockMs;
      const slots = remoteFleetPlanThisFrame.slots;
      for (let i = 0; i < remoteFleetSlotCount; i += 1) {
        const slot = slots[i]!;
        // #1421 (RR-23) FR1 — every live rower keeps its rower at every
        // distance: the RR-10 FR5 rule for race crews (no lower-detail rig).
        // #1083 D5 — the publisher's own appearance when it arrived, or the
        // deterministic hash (#1083 D2) fallback for guests and for frames
        // that haven't carried one yet.
        const crew: 'male' | 'female' =
          slot.appearance?.crew ?? ((slot.appearanceKey & 1) === 0 ? 'female' : 'male');
        const ownCrew = crew === playerCrew || boatScullAltPrimitives.length === 0;
        const primCrew: 'male' | 'female' = ownCrew ? playerCrew : crew;
        const kit = remoteKits[i]!;
        const world = remoteFleetWorlds[i]!;
        const heading = remoteFleetHeadings[i]!;
        const trs = puppet ? remoteFleetPlacements[i]!.modelMatrix : scullBoatTrs(remoteFleetScullTrs[i]!, world, heading);
        // #1083 D4 — advance each slot's phase at frame time so two rowers
        // at different rates visibly stroke out of unison.
        // #1407 (RR-10) FR6 — a crew over the line sits easy.
        const slotPhase = strokePhaseAt(slot, nowMsRemote);
        const pose = driver.pose(
          scullPoseScratch.remoteFleet,
          primCrew,
          puppet ? driver.warp(slotPhase, driveFractionFromRate(slot.strokeRateSpm)) : slotPhase,
          slot.easy ? 0 : 1,
        );
        pose.boatTrs = trs;
        const tintScratch = remoteFleetTintScratch;
        // #1142 FR4 / #1421 FR4 — their own hull, a race colour, or a clear fallback.
        const hull = remoteHulls[i]!;
        tintScratch[0] = hull[0];
        tintScratch[1] = hull[1];
        tintScratch[2] = hull[2];
        for (const prim of modelFor(ownCrew ? 'own' : 'alt', pose, world)) {
          if (!isCrewNodeVisible(prim.nodeName ?? prim.group, kit)) continue;
          const inst = prim.remoteFleet[i] ?? (prim.remoteFleet[i] = scullInstance());
          scullPrimitiveTransform(inst.model, prim, pose);
          inst.alpha = slot.alpha;
          // #1142 FR3 — their own club blades, as they published them.
          inst.paint = prim.surface === 'blade' ? kit.bladePaint : undefined;
          inst.tint = inst.paint ? undefined : fleetPrimitiveTint(prim, tintScratch, kit, inst.tint);
          prim.instances.push(asSceneryInstance(inst));
        }
      }
    }
    if (scullLoaded) {
      for (const model of everyModel) for (const prim of model) sceneryMeshPass.setInstances(prim.id, prim.instances);
      sceneryMeshPass.flushInstanceGroups();
    }
  };

  /** #728 FR1 / #986 — what the ghost is drawn with, where, and how it strokes. */
  const publishGhostTelemetry = (): void => {
    const { ghostInfo, ghostMarkerOnly, ghostLane0, ghostRowing, ghostRow, ghostPhase } = ghosts;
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
  };

  return {
    player,
    ghosts,
    ghostPlacement,
    extraGhostPlacements,
    /** The player's stroke clock (its smoothed cadence goes out with presence). */
    strokeClock,
    /** #438 FR5 — the remote boats drawn this frame, for their name chips. */
    remoteLabels(): readonly RemoteLabelSource[] {
      return remoteLabelSources.slice(0, remoteLabelCount);
    },
    get scullLoaded(): boolean {
      return scullLoadedNow;
    },
    get ghostSuppressed(): boolean {
      return ghostSuppressedNow;
    },
    resume,
    stepPlayer,
    placeGhosts,
    stepOarEffects,
    poseLocalSculls,
    poseFleet,
    poseRemoteFleet,
    publishGhostTelemetry,
    // #728 FR2 / #734 AC2 spec seams (test mode).
    setGhostHidden(hidden: boolean): void {
      ghostHidden = hidden;
    },
    setGhostMask(on: boolean): void {
      ghostMask = on;
    },
    setPlayerMask(on: boolean): void {
      playerMask = on;
    },
  };
};
