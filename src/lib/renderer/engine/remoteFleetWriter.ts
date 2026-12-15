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
import { REMOTE_FLEET_CAPACITY, strokePhaseAt, type RemoteBoatSlot } from '../plan/remoteBoatFleet';
import { oarSweep } from '../plan/crewStroke';
import type { Crew } from '../../scene/crewModel';
import { GHOST_LANE_OFFSET_M } from '../../scene/ghost';
import { LANE_BANK_CLEARANCE_M } from './fleet';
import type { Rower3DRemoteFleet } from './telemetry';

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
  /** #1418 (RR-20) — the way the boat moves along the route. */
  dir: 1 | -1,
) => void;

/**
 * #1418 (RR-20) FR3 / FR6 — the ride a remote boat at `routeM` moving `dir`
 * is placed as. Coming down the route it is a reverse row (#955) that has
 * rowed `routeLengthM - routeM`: `placeBoat` then yaws the hull for it and
 * mirrors its lane, so it passes on the far side of the centreline.
 */
export const remotePlacementRow = (
  routeM: number,
  dir: 1 | -1,
  routeLengthM: number,
): { readonly distanceMeters: number; readonly startDirection: 1 | -1 } => {
  const at = routeLengthM > 0 ? Math.max(0, Math.min(routeLengthM, routeM)) : Math.max(0, routeM);
  return dir === -1 && routeLengthM > 0
    ? { distanceMeters: routeLengthM - at, startDirection: -1 }
    : { distanceMeters: at, startDirection: 1 };
};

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
 * #1406 (RR-09) FR1 — the fallback lane for a slot with no assigned lane:
 * never the player's own line. A scull's blades reach ~2.9 m off its
 * centreline, so lanes sit a full `GHOST_LANE_OFFSET_M` (8 m) apart, as
 * the placeholder fleet's do. Pattern: +Δ, −Δ, +2Δ, −2Δ, …
 */
export const laneOffsetForRemoteSlot = (slot: number, step = GHOST_LANE_OFFSET_M): number => {
  const magnitude = (Math.floor(slot / 2) + 1) * step;
  return slot % 2 === 0 ? magnitude : -magnitude;
};

/** Lanes already in use: `hard` never shared (the race ghosts), `soft` shared only when nothing else fits (placeholder boats). */
export interface TakenLanes {
  readonly hard: readonly number[];
  readonly soft: readonly number[];
}

/** How many lanes out each side a live rower may be given. */
const PRESENCE_LANES_PER_SIDE = 12;

/**
 * #1406 FR1–FR4 — a lane per live rower, kept while it stays in the roster
 * so boats do not swap sides as the proximity order changes (FR3). Lanes are
 * ±8 m apart and never the player's own line (FR1); a lane whose centre is
 * closer than `LANE_BANK_CLEARANCE_M` to its bank is skipped (FR2); the race
 * ghosts' lanes are never taken and the placeholder fleet's only when no
 * other lane fits (FR4). With more rowers than lanes, the least-used lane is
 * shared (the rowers are at different distances). Water too narrow for any
 * lane puts the rower one pitch out on the wider side.
 */
export const createPresenceLanes = (pitch = GHOST_LANE_OFFSET_M, bankClearance = LANE_BANK_CLEARANCE_M) => {
  const held = new Map<string, number>();
  const near = (a: number, b: number): boolean => Math.abs(a - b) < pitch / 2;
  return {
    assign(
      ids: readonly string[],
      water: { readonly left: number; readonly right: number } | undefined,
      taken: TakenLanes,
    ): ReadonlyMap<string, number> {
      const fits = (x: number): boolean => (water ? (x > 0 ? water.right - x : water.left + x) >= bankClearance : true);
      const candidates: number[] = [];
      for (let k = 1; k <= PRESENCE_LANES_PER_SIDE; k++) candidates.push(k * pitch, -k * pitch);
      const usable = candidates.filter((x) => fits(x) && !taken.hard.some((h) => near(h, x)));
      const roster = new Set(ids);
      for (const id of [...held.keys()]) if (!roster.has(id)) held.delete(id);
      // FR3 — a rower keeps a lane that is still usable.
      for (const [id, x] of [...held]) if (!usable.includes(x)) held.delete(id);
      const load = (x: number): number => [...held.values()].filter((y) => y === x).length;
      for (const id of ids) {
        if (held.has(id)) continue;
        const free = usable.find((x) => load(x) === 0 && !taken.soft.some((f) => near(f, x)));
        const lane =
          free ??
          (usable.length > 0
            ? usable.reduce((best, x) => (load(x) < load(best) ? x : best), usable[0] ?? pitch)
            : water && water.left > water.right ? -pitch : pitch);
        held.set(id, lane);
      }
      return new Map(held);
    },
  };
};

export type PresenceLanes = ReturnType<typeof createPresenceLanes>;

/**
 * #1083 D4 / #1407 (RR-10) FR6 — a remote slot's oar angle at `nowMs`: its
 * own stroke cycle, or the idle midway rest once the crew is over the line.
 */
export const remoteSlotSweep = (crew: Crew, slot: RemoteBoatSlot, nowMs: number): number =>
  oarSweep(crew, strokePhaseAt(slot, nowMs), slot.easy ? 0 : 1);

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
  /** #1406 FR3 — each live rower's own lane (`createPresenceLanes`), by player id. */
  laneFor?: ((playerId: string) => number | undefined) | undefined;
  /**
   * The kit scull is drawn for each slot (`scullPosing`): the pass's own
   * placeholder hull then stays hidden, as it does for the player, the ghost
   * and the fleet. Drawn on top, it showed as a second boat turned off the
   * course under every opponent (laptop check, 15 Dec 2026).
   */
  scullLoaded?: boolean;
}): number => {
  const { device, boatPass, placements, bones, plan, elapsedSeconds, placeBoat, laneFor } = opts;
  const count = Math.min(plan.slots.length, boatPass.remoteFleet.length, placements.length);
  const tint = new Float32Array(4);
  for (let i = 0; i < count; i += 1) {
    const slot = plan.slots[i]!;
    const placement = placements[i]!;
    // #1143 — a race opponent sits in its drawn lane; a live rower in the lane
    // it holds (#1406), else the slot fallback, never the player's own line.
    placement.laneOffsetMeters = slot.laneOffsetM ?? laneFor?.(slot.playerId) ?? laneOffsetForRemoteSlot(i);
    placeBoat(placement, slot.distanceM, elapsedSeconds, placement.laneOffsetMeters, slot.dir);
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
  boatPass.remoteFleetVisibleCount.value = opts.scullLoaded === true ? 0 : count;
  return count;
};

/**
 * #1414 (RR-17) FR5 — publish where each remote boat was placed this frame,
 * with the water its lane was fitted to, so a laptop spec can check every
 * race boat sits inside the water. Reuses the member records: no per-frame
 * allocation once the roster has been seen.
 */
export const publishRemoteFleetTelemetry = (
  out: Rower3DRemoteFleet,
  slots: readonly RemoteBoatSlot[],
  placements: readonly RemoteFleetPlacement[],
  count: number,
  water: { readonly left: number; readonly right: number },
): void => {
  out.water.left = water.left;
  out.water.right = water.right;
  const n = Math.min(count, slots.length, placements.length);
  for (let i = 0; i < n; i += 1) {
    const slot = slots[i]!;
    const placement = placements[i]!;
    const row = out.members[i] ?? (out.members[i] = { id: '', colour: '', laneMeters: 0, distanceMeters: 0 });
    row.id = slot.playerId;
    row.colour = slot.raceColour ?? '';
    row.laneMeters = placement.laneOffsetMeters;
    row.distanceMeters = placement.distanceMeters;
  }
  out.members.length = n;
};
