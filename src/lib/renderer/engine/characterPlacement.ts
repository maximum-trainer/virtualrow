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

import { vec3, type Vec3 } from '../math/vec3';
import { mat4, mat4FromRotationY, mat4FromRotationZ, mat4Multiply } from '../math/mat4';
import type { Mat4 } from '../math/mat4';
import type { RouteCurve } from '../math/curve';
import type { RideFrame } from './rideFrame';
import { ghostDistanceAt, type GhostSource } from '../../../components/rower3d/ghost';
import { boatRollRadians, routeCurvatureAt } from './boatRoll';
import { BASIN_RADIUS_M, BASIN_TURN_RADIUS_M } from '../plan/basinFootprint';
import { basinTraversalAt, type BasinTraversal } from '../plan/basinTraversal';
import { WATER_SURFACE_Y } from '../plan/waterStrip';

// 20 cm above the water line (water surface sits at WATER_SURFACE_Y = −0.1).
// The GLB scull's local origin is authored at hull-waterline, so lifting
// the model matrix 20 cm keeps the hull clearly above the water surface
// however the waves jostle — a shell that dips into its own waterline
// reads as sinking from the chase camera.
const BOAT_HEIGHT_Y = 0.2;

export interface PlacementState {
  modelMatrix: Mat4;
  world: Vec3;
  progress: number;
  distanceMeters: number;
  heading: number;
  /** #748 FR4 — +1 forward, −1 reverse. Always +1 unless `reversible` was
   *  on when placeBoat ran. */
  direction: 1 | -1;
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
});

// #736 — scratch for `placeBoat`, which runs for the player, the ghost and
// every fleet member each frame. Nothing here outlives one call.
const placeScratch = {
  point: { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 },
  rotY: mat4(),
  rotZ: mat4(),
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
  options: { reversible?: boolean; basinRadiusM?: number; basinTurnRadiusM?: number } = {},
): PlacementState => {
  if (!curve || !frame) {
    out.progress = 0;
    out.distanceMeters = 0;
    out.heading = 0;
    out.direction = 1;
    makeTranslation(out.modelMatrix, lateralOffsetX, BOAT_HEIGHT_Y, 0);
    out.world[0] = lateralOffsetX;
    out.world[1] = BOAT_HEIGHT_Y;
    out.world[2] = 0;
    return out;
  }
  const total = totalLengthMeters > 0 ? totalLengthMeters : 1;
  const basinRadius = options.basinRadiusM ?? BASIN_RADIUS_M;
  // #1033 — the scull U-turns on a tight arc around the turning buoy at
  // the basin centre (the terminus). The arc radius is much smaller than
  // the basin footprint radius, so the hull passes to one side of the buoy
  // rather than through it.
  const turnRadius = options.basinTurnRadiusM ?? BASIN_TURN_RADIUS_M;

  // #748 FR3 — reverse-traversal state machine. Only active past the
  // terminus when `reversible` is on and no holdBoat/finished/loop pin
  // overrides it. The basin phases place the boat on the disc's rim; the
  // route phases use the signed direction for yaw and lateral sign.
  const reversible = options.reversible === true
    && !frame.holdBoat && !frame.finished && !frame.loop;
  // #955 — a reverse starting direction offsets the traversal cycle by a
  // half so the boat sets off from the route's end and rows back toward
  // its start. The engine picks it up here through the RideFrame.
  const startDir: 1 | -1 = frame.startDirection === -1 ? -1 : 1;
  const traversal: BasinTraversal | null = reversible || startDir === -1
    ? basinTraversalAt(frame.distanceMeters, total, turnRadius, startDir)
    : null;

  let progress: number;
  if (frame.holdBoat) progress = 0;
  else if (frame.finished) progress = 1;
  else if (frame.loop) {
    // #647 FR3: looping wraps the boat back to the start of the route when it
    // reaches the finish, so the rower can keep going. The seam is a single
    // `progress 1 → 0` boundary; `routeCurve.sample(0)` and `.sample(1)`
    // agree for a closed route and are within a hair of each other otherwise.
    const raw = frame.distanceMeters / total;
    const wrapped = raw - Math.floor(raw);
    progress = wrapped < 0 ? wrapped + 1 : wrapped;
  } else if (traversal) {
    progress = traversal.routeProgress;
  } else {
    const raw = frame.distanceMeters / total;
    progress = Math.max(0, Math.min(1, raw));
  }

  const direction: 1 | -1 = traversal ? traversal.direction : 1;
  const onBasinArc = traversal
    && (traversal.phase === 'finish-basin' || traversal.phase === 'start-basin');

  const point = curve.sample(progress, placeScratch.point);
  const tangentLen = Math.hypot(point.tangent[0], point.tangent[2]) || 1;
  const tx = point.tangent[0] / tangentLen;
  const tz = point.tangent[2] / tangentLen;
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
  if (onBasinArc && traversal) {
    // #1033 — the arc is a tight U-turn around the turning buoy at the
    // terminus. The arc centre is one `turnRadius` forward of the terminus
    // (outward along the tangent, flipped for the start basin), so the
    // boat approaches at the terminus one beam off the buoy, swings 180°
    // and leaves one beam off the buoy on the opposite side. Basin radius
    // is the water footprint, not this arc.
    const sign = traversal.phase === 'finish-basin' ? 1 : -1;
    const centreX = point.position[0] + tx * turnRadius * sign;
    const centreZ = point.position[2] + tz * turnRadius * sign;
    const entryX = point.position[0] - centreX;
    const entryZ = point.position[2] - centreZ;
    const cos = Math.cos(traversal.basinAngle);
    const sin = Math.sin(traversal.basinAngle);
    // Rotate (entryX, entryZ) by -basinAngle around Y to sweep CCW from +Y.
    const rimX = cos * entryX - sin * entryZ;
    const rimZ = sin * entryX + cos * entryZ;
    worldX = centreX + rimX;
    worldZ = centreZ + rimZ;
    // Lateral offset is suppressed on the arc — the ghost would otherwise
    // slide outside the basin disc.
    px = 0;
    pz = 0;
  }
  // Silence the unused-param lint: `basinRadius` is kept on the options so
  // callers can still pass it, but with the turn radius split out the arc
  // no longer reads it (#1033).
  void basinRadius;

  const { rotY, rotZ, rot, trans } = placeScratch;
  // Yaw: tangent heading, flipped by `direction` so the boat points down
  // the route the way it is moving. In the basin, the hull faces
  // tangentially to the swing, which is π/2 ahead of the rim normal.
  let yaw = point.angle ?? 0;
  if (onBasinArc && traversal) {
    const sign = traversal.phase === 'finish-basin' ? 1 : -1;
    yaw = (point.angle ?? 0) + sign * traversal.basinAngle;
  } else if (direction === -1) {
    yaw += Math.PI;
  }
  mat4FromRotationY(rotY, yaw);
  // #571 boat lean: curvature roll flips with the direction so a right-
  // handed bend read forward reads the same mirror-way back (AC5).
  const curvature = onBasinArc ? 0 : routeCurvatureAt(curve, progress, total) * direction;
  const roll = boatRollRadians(curvature);
  mat4FromRotationZ(rotZ, roll);
  mat4Multiply(rot, rotY, rotZ);
  const translateY = onBasinArc ? WATER_SURFACE_Y + BOAT_HEIGHT_Y : point.position[1] + BOAT_HEIGHT_Y;
  makeTranslation(trans, worldX + px, translateY, worldZ + pz);
  mat4Multiply(out.modelMatrix, trans, rot);

  out.progress = progress;
  out.distanceMeters = Math.max(0, frame.distanceMeters);
  out.heading = yaw;
  out.direction = direction;
  out.world[0] = worldX + px;
  out.world[1] = translateY;
  out.world[2] = worldZ + pz;
  return out;
};

/**
 * Ghost placement reads `ghostDistanceAt(ghost, elapsedSeconds)` for metres,
 * then re-uses `placeBoat` with the ghost's metres and a port lateral offset.
 * No ghost = no draw: callers check `metres === null`.
 */
export const placeGhost = (
  out: PlacementState,
  curve: RouteCurve | null,
  ghost: GhostSource | null,
  elapsedSeconds: number,
  totalLengthMeters: number,
  curveLengthMetres: number,
  lateralOffsetX: number,
): { metres: number } | null => {
  if (!ghost || !curve) return null;
  const metres = ghostDistanceAt(ghost, Math.max(0, elapsedSeconds));
  const synthetic: RideFrame = {
    paceSPer500: 0,
    distanceMeters: metres,
    cadence: 0,
    isPlaying: false,
    holdBoat: false,
    finished: false,
    intensityFactor: 0,
    elapsedSeconds,
    ghost: null,
  };
  placeBoat(out, curve, synthetic, totalLengthMeters, curveLengthMetres, lateralOffsetX);
  return { metres };
};

/** Amplitude multiplier for the crew uniforms. 0 freezes; 1 is full stroke. */
export const strokeAmplitude = (frame: RideFrame | null): number => {
  if (!frame || !frame.isPlaying) return 0;
  const i = frame.intensityFactor;
  if (!Number.isFinite(i)) return 1;
  return Math.max(0, Math.min(1, i));
};
