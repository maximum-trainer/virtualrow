/**
 * Per-frame remote-fleet writer (issue #438, Phase 2e — FR3, FR4).
 *
 * Takes the pure `planRemoteBoatFleet` output and places each visible
 * remote rower into the `boatPass.remoteFleet[i]` slot by threading the
 * route-curve's `placeBoat` through a reusable per-slot placement, then
 * writes the per-draw uniform (model + bones + tint + alpha).
 *
 * The engine owns the GPU side (device, boatPass); this helper is pure
 * at the slot level so the `remoteFleet[slot].write()` call and the
 * placement mutation are the only observable side-effects. A fake
 * `BoatPass` + fake `placeBoat` lets a unit test prove the mapping
 * without a GPU.
 */

import type { Mat4 } from '../math/mat4';
import { mat4 } from '../math/mat4';
import { BOAT_BONE_COUNT } from '../plan/boatMesh';
import type { BoatInstance } from '../passes/boat';
import type { RemoteFleetPlan } from '../plan/remoteBoatFleet';
import { REMOTE_FLEET_CAPACITY } from '../plan/remoteBoatFleet';

/** The subset of `BoatPass` the writer touches. */
export interface RemoteFleetTarget {
  readonly remoteFleet: readonly BoatInstance[];
  readonly remoteFleetVisibleCount: { value: number };
}

/** A placement the engine recycles across frames, one per remote slot. */
export interface RemoteFleetPlacement {
  modelMatrix: Mat4;
  distanceMeters: number;
  /** Signed distance offset for lane spread, set deterministically from slot index. */
  laneOffsetMeters: number;
}

/**
 * Shape of the player boat's placement so the writer can lane-stagger
 * remote boats around it without having to know about `createPlacement`.
 */
export interface LocalBoatPlacement {
  readonly distanceMeters: number;
}

/**
 * Inject-able placer: given a placement, the route's `curveLength`, total
 * distance along the route, an elapsed-seconds clock and a lane offset,
 * stamps `placement.modelMatrix` with the right transform and updates
 * `placement.distanceMeters`. In production this is `placeBoat`; tests
 * pass a stub.
 */
export type RemotePlaceBoat = (
  placement: RemoteFleetPlacement,
  distanceMeters: number,
  elapsedSeconds: number,
  laneOffsetMeters: number,
) => void;

/** Freshly-allocated per-slot state. Engine holds this for the scene's lifetime. */
export const makeRemoteFleetPlacements = (): RemoteFleetPlacement[] =>
  Array.from({ length: REMOTE_FLEET_CAPACITY }, () => ({
    modelMatrix: mat4(),
    distanceMeters: 0,
    laneOffsetMeters: 0,
  }));

/** Identity bones shared across slots — remote boats don't skin the crew yet. */
export const makeRemoteFleetBones = (): Mat4[] =>
  Array.from({ length: BOAT_BONE_COUNT }, () => mat4());

/**
 * One row of extra lane offset per rank — same shape the local fleet uses,
 * kept short so remote boats stay within the river ribbon on narrow routes.
 * Pattern: 0, +Δ, -Δ, +2Δ, -2Δ, …
 */
export const laneOffsetForRemoteSlot = (slot: number, step = 2.2): number => {
  if (slot === 0) return 0;
  const magnitude = Math.ceil(slot / 2) * step;
  return slot % 2 === 1 ? magnitude : -magnitude;
};

/**
 * Write the plan into `boatPass.remoteFleet`. Returns the number of slots
 * actually written (0 when the plan is empty). Slots past that are not
 * touched; the pass honours `remoteFleetVisibleCount.value` to decide
 * how many instances to draw.
 */
export const writeRemoteFleet = (opts: {
  device: GPUDevice;
  boatPass: RemoteFleetTarget;
  placements: RemoteFleetPlacement[];
  bones: Mat4[];
  plan: RemoteFleetPlan;
  elapsedSeconds: number;
  placeBoat: RemotePlaceBoat;
}): number => {
  const { device, boatPass, placements, bones, plan, elapsedSeconds, placeBoat } = opts;
  const count = Math.min(plan.slots.length, boatPass.remoteFleet.length, placements.length);
  const tint = new Float32Array(4);
  for (let i = 0; i < count; i += 1) {
    const slot = plan.slots[i]!;
    const placement = placements[i]!;
    // #1143 — a race opponent sits in its drawn lane; presence rowers stagger by slot.
    placement.laneOffsetMeters = slot.laneOffsetM ?? laneOffsetForRemoteSlot(i);
    placeBoat(placement, slot.distanceM, elapsedSeconds, placement.laneOffsetMeters);
    tint[0] = slot.tintRGBA[0];
    tint[1] = slot.tintRGBA[1];
    tint[2] = slot.tintRGBA[2];
    tint[3] = slot.alpha;
    boatPass.remoteFleet[i]!.write(device, {
      model: placement.modelMatrix,
      bones,
      tintRGBA: tint,
      ghost: false,
      visible: true,
    });
  }
  boatPass.remoteFleetVisibleCount.value = count;
  return count;
};
