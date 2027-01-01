/**
 * Boat + ghost placement helpers (#570 FR1-FR3 / D6-a). Keeps the per-frame
 * curve read + model-matrix construction + stroke-phase derivation in one
 * testable spot so `attach.ts` stays about wiring and the unit tests can
 * exercise `holdBoat` / `finished` / `ghostDistanceAt` without a GPU.
 *
 * Stroke driver (D3-a): the stroke phase advances with cadence (strokes per
 * minute → cycles per second) scaled by `isPlaying`. The amplitude ridden
 * by the crew uniforms (`uStrokeAmp`) is `intensityFactor` clamped to [0, 1].
 */

import { vec3, vec3Set, type Vec3 } from '../math/vec3';
import {
  mat4,
  mat4FromRotationX,
  mat4FromRotationY,
  mat4FromRotationZ,
  mat4Multiply,
} from '../math/mat4';
import type { Mat4 } from '../math/mat4';
import type { RouteCurve } from '../math/curve';
import type { RideFrame } from './rideFrame';
import { ghostDistanceAt, type GhostSource } from '../../scene/ghost';
import { boatRollRadians, routeCurvatureAt } from './boatRoll';
import { BASIN_BUOY_OFFSET_M, BASIN_TURN_RADIUS_M, type BasinTurnSize } from '../plan/basinFootprint';
import { basinTurnLength, basinTurnPoseAt } from '../plan/basinTurn';
import { basinTraversalAt, type BasinTraversal } from '../plan/basinTraversal';
import { WATER_SURFACE_Y } from '../plan/waterStrip';
import type { SurfacePoint } from '../plan/waterSwell';

// 20 cm above the water line (water surface sits at WATER_SURFACE_Y = −0.1).
// The GLB scull's local origin is authored at hull-waterline, so lifting
// the model matrix 20 cm keeps the hull clearly above the water surface
// however the waves jostle — a shell that dips into its own waterline
// reads as sinking from the chase camera.
const BOAT_HEIGHT_Y = 0.2;
/**
 * `boat-waterline` — where the boat floats on the drawn water instead (the
 * `surface` option), its waterline origin sits this far above the surface:
 * the shell's bottom (local −0.11 m) on the water, with room for the
 * stroke's trim to dip the stern, and the blades, posed for the old 20 cm
 * lift, 8 cm lower.
 */
export const HULL_SIT_M = 0.12;
/** Metres from the middle to where the hull rests on the water, bow and stern. */
export const HULL_REST_M = 3.5;

/**
 * Where a hull heading `heading` at (x, z) rests on `surface`: its height
 * (the middle weighted twice with bow and stern) and its slope bow-up, or
 * null where any of the three is off the water.
 */
export const hullOnSurface = (
  surface: (x: number, z: number) => SurfacePoint | null,
  x: number,
  z: number,
  heading: number,
): { y: number; slope: number } | null => {
  const fx = Math.sin(heading) * HULL_REST_M;
  const fz = Math.cos(heading) * HULL_REST_M;
  const mid = surface(x, z);
  const bow = surface(x + fx, z + fz);
  const stern = surface(x - fx, z - fz);
  if (!mid || !bow || !stern) return null;
  return { y: (bow.y + 2 * mid.y + stern.y) / 4, slope: (bow.y - stern.y) / (2 * HULL_REST_M) };
};

export interface PlacementState {
  modelMatrix: Mat4;
  world: Vec3;
  progress: number;
  distanceMeters: number;
  heading: number;
  /** #748 FR4 — +1 forward, −1 reverse. Always +1 unless `reversible` was
   *  on when placeBoat ran. */
  direction: 1 | -1;
  /**
   * #1167 FR1 — surge offset in world units baked into `modelMatrix`.
   * `world` stays on the un-offset smoothed path (chase camera, wake,
   * scenery streaming read it); the scull / fallback hull matrix picks up
   * the surge through `modelMatrix` directly. Zero when no motion was
   * passed to `placeBoat`.
   */
  renderOffsetX: number;
  renderOffsetZ: number;
  /**
   * Unit XZ direction the boat travels: the route tangent, flipped on a
   * reverse leg, round the buoy on a basin loop. No stroke yaw or rest
   * swing. The camera frames along it (`cameraTravel.ts`).
   */
  travel: Vec3;
}

/**
 * #1167 — within-stroke motion deltas (`src/lib/renderer/plan/boatMotion.ts`)
 * applied to the player boat on top of the smoothed placement. Scull-only;
 * ghost / fleet / remote keep their flat transforms.
 */
export interface BoatMotion {
  /** Signed along-tangent position offset in metres (FR1). */
  surgeOffsetMetres: number;
  /** Bow pitch in radians (X axis), FR3. */
  pitchRad: number;
  /** Stroke-synced balance roll in radians (Z axis), stacks on curvature roll — FR4. */
  balanceRollRad: number;
  /** Signed yaw delta in radians (Y axis), stacks on tangent heading — FR6. */
  yawDeltaRad: number;
  /** Fore-aft trim in radians (X axis), stacks on pitch — FR7. */
  trimRad: number;
  /** `boat-float` — metres the hull rides over (+) or under where it lies at rest. */
  heaveMetres?: number | undefined;
  /** `boat-float` — how much of the bend's lean the hull takes (the oars hold it level); 1 when absent. */
  leanShare?: number | undefined;
}

const makeTranslation = (out: Mat4, x: number, y: number, z: number): Mat4 => {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  return out;
};

export const createPlacement = (): PlacementState => ({
  modelMatrix: mat4(),
  world: vec3(),
  progress: 0,
  distanceMeters: 0,
  heading: 0,
  direction: 1,
  renderOffsetX: 0,
  renderOffsetZ: 0,
  travel: vec3(0, 0, -1),
});

// #736 — scratch for `placeBoat`, which runs for the player, the ghost and
// every fleet member each frame. Nothing here outlives one call.
const placeScratch = {
  point: { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 },
  rotY: mat4(),
  rotZ: mat4(),
  rotX: mat4(),
  rotYZ: mat4(),
  rot: mat4(),
  trans: mat4(),
};

/**
 * Boat placement: `holdBoat` pins progress to 0 (countdown), `finished`
 * pins it to 1. Otherwise `distanceMeters / totalLength`, clamped.
 *
 * With `options.reversible` on, `distanceMeters` is read through
 * `basinTraversalAt` instead: continued rowing past the finish arcs the
 * boat through the finish basin and down the route backwards, and the
 * returned `direction` sign flips yaw, lateral offset and curvature roll
 * (#748 FR3 / FR4 / D4-a).
 */
export const placeBoat = (
  out: PlacementState,
  curve: RouteCurve | null,
  frame: RideFrame | null,
  totalLengthMeters: number,
  // Curve length is passed for future per-metre resampling (parked in #556);
  // included on the signature so callers that know it don't recompute.
  _curveLengthMetres: number,
  lateralOffsetX = 0,
  options: {
    reversible?: boolean;
    /** #1183 FR6 — the turn that fits the route's basins (`basinTurnFor`). */
    basinTurn?: BasinTurnSize;
    motion?: BoatMotion;
    /**
     * `boat-waterline` — the drawn water at scene (x, z) (`createStripSurface`).
     * The hull sits on it, pitched and rolled to its slope; null keeps the lift.
     */
    surface?: ((x: number, z: number) => SurfacePoint | null) | undefined;
    /** `puppet-rower` — the hull's origin over the water it lies in; absent keeps the old heights. */
    sitMetres?: number | undefined;
  } = {},
): PlacementState => {
  if (!curve || !frame) {
    out.progress = 0;
    out.distanceMeters = 0;
    out.heading = 0;
    out.direction = 1;
    out.renderOffsetX = 0;
    out.renderOffsetZ = 0;
    vec3Set(out.travel, 0, 0, -1);
    makeTranslation(out.modelMatrix, lateralOffsetX, BOAT_HEIGHT_Y, 0);
    out.world[0] = lateralOffsetX;
    out.world[1] = BOAT_HEIGHT_Y;
    out.world[2] = 0;
    return out;
  }
  const total = totalLengthMeters > 0 ? totalLengthMeters : 1;
  // The scull loops round the buoy out in the half-disc (`basinTurn.ts`);
  // the traversal sees that loop as a basin phase of the same length
  // (π·R ≡ loop length).
  const turnOffset = options.basinTurn?.offset ?? BASIN_BUOY_OFFSET_M;
  const turnRadius = options.basinTurn?.radius ?? BASIN_TURN_RADIUS_M;
  const turnLength = basinTurnLength(turnOffset, turnRadius);

  // #748 FR3 — reverse-traversal state machine. Active past the terminus
  // when `reversible` is on and the row is not a lap row. The basin phases
  // place the boat on the disc's rim; the route phases use the signed
  // direction for yaw and lateral sign.
  //
  // #955 — a reverse starting direction offsets the traversal cycle by a
  // half so the boat sets off from the route's end and rows back toward
  // its start. The engine picks it up here through the RideFrame.
  //
  // The countdown (`holdBoat`) is the traversal at 0 m, so a reverse start
  // waits at the route's end, not its start. A finished row holds where it
  // stopped: a reverse row on its own finish line (the route start), an
  // out-and-back or lap row wherever its target fell. Only a plain forward
  // row pins to the route's end, which is its finish line.
  const startDir: 1 | -1 = frame.startDirection === -1 ? -1 : 1;
  const lapRow = !!frame.loop;
  const reversible = options.reversible === true && !lapRow;
  // #1425 (RR-27) FR2 — a row begun part-way is placed that far on, the
  // countdown included.
  const offsetM = frame.startOffsetM !== undefined && frame.startOffsetM > 0 ? frame.startOffsetM : 0;
  const rowedM = (frame.holdBoat ? 0 : frame.distanceMeters) + offsetM;
  const traversal: BasinTraversal | null = !lapRow && (reversible || startDir === -1)
    ? basinTraversalAt(
      // A plain reverse row ends on the route start: a smoothed distance a
      // hair past it must not swing the boat into the start basin.
      frame.finished && !reversible ? Math.min(rowedM, total) : rowedM,
      total,
      turnLength / Math.PI,
      startDir,
    )
    : null;

  let progress: number;
  if (lapRow) {
    // #647 FR3: looping wraps the boat back to the start of the route when it
    // reaches the finish, so the rower can keep going. The seam is a single
    // `progress 1 → 0` boundary (`0 → 1` rowed in reverse); `routeCurve.sample(0)`
    // and `.sample(1)` agree for a closed route and are within a hair of each
    // other otherwise.
    const raw = rowedM / total;
    const wrapped = raw - Math.floor(raw);
    const lap = wrapped < 0 ? wrapped + 1 : wrapped;
    progress = startDir === -1 ? (rowedM > 0 ? 1 - lap : 1) : lap;
  } else if (traversal) {
    progress = traversal.routeProgress;
  } else if (frame.finished) {
    progress = 1;
  } else {
    const raw = rowedM / total;
    progress = Math.max(0, Math.min(1, raw));
  }

  const direction: 1 | -1 = traversal ? traversal.direction : lapRow ? startDir : 1;
  const onBasinArc = traversal
    && (traversal.phase === 'finish-basin' || traversal.phase === 'start-basin');

  const point = curve.sample(progress, placeScratch.point);
  const tangentLen = Math.hypot(point.tangent[0]!, point.tangent[2]!) || 1;
  const tx = point.tangent[0]! / tangentLen;
  const tz = point.tangent[2]! / tangentLen;
  // Perpendicular to tangent in XZ ('left-hand': tangent × up for +Y).
  // Lateral offset flips under direction = −1 so the ghost that sat port
  // of the forward boat stays port of the reverse boat (AC5 mirror).
  const perpX = -tz;
  const perpZ = tx;
  const lateralSigned = lateralOffsetX * direction;
  let px = perpX * lateralSigned;
  let pz = perpZ * lateralSigned;

  // Position vector starts at the route sample; the basin arc overrides
  // X/Z with the rim position.
  let worldX = point.position[0];
  let worldZ = point.position[2];
  let basinYaw = 0;
  let travelX = tx * direction;
  let travelZ = tz * direction;
  if (onBasinArc && traversal) {
    // Outward from the terminus: along the tangent past the finish, against
    // it before the start.
    const sign = traversal.phase === 'finish-basin' ? 1 : -1;
    const ox = tx * sign;
    const oz = tz * sign;
    const pose = basinTurnPoseAt((traversal.basinAngle / Math.PI) * turnLength, turnOffset, turnRadius);
    worldX = point.position[0]! + ox * pose.forward - oz * pose.lateral;
    worldZ = point.position[2]! + oz * pose.forward + ox * pose.lateral;
    const dx = ox * pose.dirForward - oz * pose.dirLateral;
    const dz = oz * pose.dirForward + ox * pose.dirLateral;
    basinYaw = Math.atan2(dx, dz);
    const dLen = Math.hypot(dx, dz);
    if (dLen > 1e-9) {
      travelX = dx / dLen;
      travelZ = dz / dLen;
    }
    // Lateral offset is suppressed on the loop — the ghost would otherwise
    // slide outside the basin disc.
    px = 0;
    pz = 0;
  }

  const { rotY, rotZ, rotX, rotYZ, rot, trans } = placeScratch;
  // Yaw: tangent heading, flipped by `direction` so the boat points down
  // the route the way it is moving. In the basin, the hull follows the
  // loop round the buoy.
  let yaw = point.angle ?? 0;
  if (onBasinArc && traversal) {
    yaw = basinYaw;
  } else if (direction === -1) {
    yaw += Math.PI;
  }
  // #1139 FR3 — on a structured rest the hull swings slightly off line.
  if (!onBasinArc && frame?.restYawRad) yaw += frame.restYawRad;
  // #571 boat lean: curvature roll flips with the direction so a right-
  // handed bend read forward reads the same mirror-way back (AC5).
  const curvature = onBasinArc ? 0 : routeCurvatureAt(curve, progress, total) * direction;
  const baseRoll = boatRollRadians(curvature);
  // #1167 — within-stroke deltas stack on top of the base yaw / roll and
  // introduce pitch + trim about the boat's local X axis. Suppressed on
  // the basin arc so the loop-round-the-buoy pose stays clean.
  const motion = options.motion;
  const applyMotion = !!motion && !onBasinArc;
  const yawDelta = applyMotion ? motion!.yawDeltaRad : 0;
  const addRoll = applyMotion ? motion!.balanceRollRad : 0;
  const pitchTotal = applyMotion ? motion!.pitchRad + motion!.trimRad : 0;
  const surgeMetres = applyMotion ? motion!.surgeOffsetMetres : 0;
  // Surge pushes the rendered hull along the boat's forward direction.
  // Reverse-direction rowing points the hull the other way, and the
  // surge should still move the boat forward from the rower's view.
  const surgeX = tx * surgeMetres * direction;
  const surgeZ = tz * surgeMetres * direction;
  const boatX = worldX! + px + surgeX;
  const boatZ = worldZ! + pz + surgeZ;
  const heading = yaw + yawDelta;
  // The hull rests on the surface at bow, middle and stern: the drawn
  // water bends along the strip's triangle edges, and one of them runs down
  // the middle of the river, so the slope at the middle alone left an end
  // under water. Bow up = a negative turn about local x. No roll: the
  // sculler keeps the boat level, and rolling a 3 m oar span buried a blade.
  const floatOn = options.surface ? hullOnSurface(options.surface, boatX, boatZ, heading) : null;
  const surfacePitch = floatOn ? -Math.atan(floatOn.slope) : 0;
  mat4FromRotationY(rotY, heading);
  mat4FromRotationZ(rotZ, baseRoll * (applyMotion ? motion!.leanShare ?? 1 : 1) + addRoll);
  if (applyMotion || floatOn) {
    mat4FromRotationX(rotX, pitchTotal + surfacePitch);
    mat4Multiply(rotYZ, rotY, rotZ);
    mat4Multiply(rot, rotYZ, rotX);
  } else {
    mat4Multiply(rot, rotY, rotZ);
  }
  const sit = options.sitMetres;
  const heave = applyMotion ? motion!.heaveMetres ?? 0 : 0;
  const translateY = heave + (floatOn
    ? floatOn.y + (sit ?? HULL_SIT_M)
    : onBasinArc ? WATER_SURFACE_Y + (sit ?? BOAT_HEIGHT_Y)
      : point.position[1]! + (sit === undefined ? BOAT_HEIGHT_Y : WATER_SURFACE_Y + sit));
  makeTranslation(trans, boatX, translateY, boatZ);
  mat4Multiply(out.modelMatrix, trans, rot);

  out.progress = progress;
  // #1361 — a plain (non-lap, non-turnaround) row has nowhere to go past
  // its end: report the route length, as the ghost does (#1191 FR4), so a
  // reset carry on the erg can't run the boat's metres past the course.
  out.distanceMeters = !lapRow && !reversible
    ? Math.min(Math.max(0, frame.distanceMeters), total)
    : Math.max(0, frame.distanceMeters);
  out.heading = yaw + yawDelta;
  out.direction = direction;
  // `world` stays on the un-offset smoothed path — the chase camera, wake
  // trail and scenery streaming read it, and FR5 pins them to the mean so
  // the boat surges within the frame (#1167 FR1 / FR5).
  out.world[0] = worldX! + px;
  out.world[1] = translateY;
  out.world[2] = worldZ! + pz;
  out.renderOffsetX = surgeX;
  out.renderOffsetZ = surgeZ;
  vec3Set(out.travel, travelX, 0, travelZ);
  return out;
};

/**
 * Ghost placement reads `ghostDistanceAt(ghost, elapsedSeconds)` for metres,
 * then re-uses `placeBoat` with the ghost's metres and a port lateral offset.
 * No ghost = no draw: callers check `metres === null`.
 *
 * #1191 FR1 — `options.reversible` is forwarded to `placeBoat` so a ghost
 * on an out-and-back row turns at the basin and comes back down its lane
 * with the player, instead of disappearing past the finish.
 * #1191 FR4 — metres are capped at `totalLengthMeters` for non-reversible
 * rows so the ghost holds the finish line; `finished` is reported so
 * callers can freeze the pose and stop advancing its stroke clock.
 */
export const placeGhost = (
  out: PlacementState,
  curve: RouteCurve | null,
  ghost: GhostSource | null,
  elapsedSeconds: number,
  totalLengthMeters: number,
  curveLengthMetres: number,
  lateralOffsetX: number,
  options: {
    reversible?: boolean;
    basinTurn?: BasinTurnSize;
    startDirection?: 1 | -1;
    sitMetres?: number | undefined;
    surface?: ((x: number, z: number) => SurfacePoint | null) | undefined;
  } = {},
): { metres: number; finished: boolean } | null => {
  if (!ghost || !curve) return null;
  const reversible = options.reversible === true;
  // On a reversible row the basin traversal in `placeBoat` reads the raw
  // cumulative metres (it turns the boat into the basin itself); clamping
  // here would park every ghost at the terminus. On a non-reversible row,
  // cap at the route length so the ghost holds its finish pose rather than
  // rowing off the end (FR4).
  const rawMetres = ghostDistanceAt(ghost, Math.max(0, elapsedSeconds));
  const metres = reversible ? rawMetres : Math.min(rawMetres, totalLengthMeters);
  const finished = !reversible && rawMetres >= totalLengthMeters;
  const synthetic: RideFrame = {
    paceSPer500: 0,
    distanceMeters: reversible ? rawMetres : metres,
    cadence: 0,
    isPlaying: false,
    holdBoat: false,
    finished: finished,
    intensityFactor: 0,
    elapsedSeconds,
    ghost: null,
    // A reverse row's ghosts set off from the route end with the rower.
    ...(options.startDirection === -1 ? { startDirection: -1 as const } : {}),
  };
  placeBoat(out, curve, synthetic, totalLengthMeters, curveLengthMetres, lateralOffsetX, {
    reversible,
    ...(options.basinTurn ? { basinTurn: options.basinTurn } : {}),
    sitMetres: options.sitMetres,
    surface: options.surface,
  });
  return { metres, finished };
};

/** Amplitude multiplier for the crew uniforms. 0 freezes; 1 is full stroke. */
export const strokeAmplitude = (frame: RideFrame | null): number => {
  if (!frame || !frame.isPlaying) return 0;
  const i = frame.intensityFactor;
  if (!Number.isFinite(i)) return 1;
  return Math.max(0, Math.min(1, i));
};
