/**
 * Camera framing follows the way the boat travels, not the route's canonical
 * coordinate order. On a reverse start (#955 D8) or the return leg of a
 * turnaround row (#748) the boat rows against the route tangent; the camera
 * views (chase, side, bow, stern, high, cockpit) frame it exactly as they do
 * on the forward route. `placeBoat` writes the travel tangent
 * (`PlacementState.travel`); these helpers orient the rest of the camera
 * inputs to it.
 */

import { vec3, type Vec3 } from '../math/vec3';
import type { CurvePoint, RouteCurve } from '../math/curve';

/** How far ahead the side camera reads the bend (#1186 FR5). */
export const BEND_LOOK_AHEAD_METRES = 30;

/**
 * Progress {@link BEND_LOOK_AHEAD_METRES} ahead of the boat in the way it is
 * travelling: up the route for `direction` +1, back down it for −1. Wraps on
 * a closed loop, stays on the route otherwise.
 */
export const bendAheadProgress = (progress: number, direction: 1 | -1, lengthM: number, closedLoop: boolean): number => {
  if (!(lengthM > 0)) return progress;
  const ahead = progress + (direction * BEND_LOOK_AHEAD_METRES) / lengthM;
  if (closedLoop) return ahead - Math.floor(ahead);
  return Math.max(0, Math.min(1, ahead));
};

/**
 * Water either side of the boat, measured against the route tangent
 * (`left` on its −perp side), turned to the travel direction: rowing against
 * the route swaps the sides.
 */
export const orientWaterEdges = (
  edges: { left: number; right: number },
  direction: 1 | -1,
): { left: number; right: number } => {
  if (direction === -1) {
    const left = edges.left;
    edges.left = edges.right;
    edges.right = left;
  }
  return edges;
};

/**
 * Where the boat sits before the first stroke, facing its first metres: the
 * route start for a forward row, the route end facing back up it for a
 * reverse one.
 */
export const startCameraSample = (curve: RouteCurve, direction: 1 | -1): CurvePoint => {
  const sample: CurvePoint = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
  curve.sample(direction === -1 ? 1 : 0, sample);
  if (direction === -1) negateXZ(sample.tangent);
  return sample;
};

const negateXZ = (t: Vec3): void => {
  t[0] = -t[0]!;
  t[1] = -t[1]!;
  t[2] = -t[2]!;
};
