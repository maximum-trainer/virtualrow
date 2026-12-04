/**
 * Remote-boat fleet planner (issue #438, Phase 2b — FR3 / FR4 / NFR1).
 *
 * Picks up to `REMOTE_FLEET_CAPACITY` visible remote rowers each frame,
 * drops the ones whose TTL has expired, and emits the per-slot inputs the
 * engine needs to write into `boatPass.remoteFleet[i]`. The engine itself
 * composes the model matrix from the route curve; this file stays pure
 * and GPU-free so the mutation gate (StrykerJS) and `fast-check` cover it
 * alongside the smoother.
 *
 * The capacity is set from AC11: the synthetic-load harness drives 20
 * remote rowers and the frame loop must stay at ≥ 55 fps on the top tier.
 * Beyond the cap the furthest-away rowers are dropped (stable by distance
 * to the local boat so the drop order is deterministic across frames).
 */

import type { RemoteRower } from '../../adapters/presenceService';
import { remoteBoatTint, smoothRemoteRower, type SmoothedRemoteRower } from './remoteBoats';

export const REMOTE_FLEET_CAPACITY = 20;

export interface RemoteBoatSlot {
  readonly playerId: string;
  readonly displayName: string;
  /** Dead-reckoned metres along the route. The engine samples the curve at this. */
  readonly distanceM: number;
  /** [0, 1]; drives the hull alpha for the stale fade (FR3). */
  readonly alpha: number;
  readonly tintRGBA: readonly [number, number, number, number];
}

export interface RemoteFleetPlan {
  readonly slots: readonly RemoteBoatSlot[];
  /** Rowers past their visible cap or evicted this frame. Reported for telemetry. */
  readonly droppedPlayerIds: readonly string[];
}

/**
 * Compute the per-frame fleet plan.
 *
 * Deterministic in `(rowers, localDistanceM, nowMs)`:
 *   - Evicted ('gone') rowers are left out and reported as dropped.
 *   - The remaining rowers are sorted by proximity to `localDistanceM`
 *     (closest first) so the local rower's neighbours are drawn even
 *     when the room is above capacity.
 *   - Ties resolve lexicographically on `playerId` so two frames in a
 *     row with the same roster produce the same slot order (NFR2 —
 *     stable so property tests and golden captures can rely on it).
 */
export const planRemoteBoatFleet = (
  rowers: readonly RemoteRower[],
  localDistanceM: number,
  nowMs: number,
): RemoteFleetPlan => {
  const dropped: string[] = [];
  const visible: Array<{ smoothed: SmoothedRemoteRower; dist: number }> = [];
  for (const rower of rowers) {
    const smoothed = smoothRemoteRower(rower, nowMs);
    if (smoothed.visibility === 'gone') {
      dropped.push(rower.playerId);
      continue;
    }
    visible.push({ smoothed, dist: Math.abs(smoothed.distanceM - localDistanceM) });
  }
  visible.sort((a, b) => {
    if (a.dist !== b.dist) return a.dist - b.dist;
    return a.smoothed.playerId < b.smoothed.playerId ? -1 : 1;
  });
  const slots: RemoteBoatSlot[] = [];
  for (let i = 0; i < visible.length; i += 1) {
    const { smoothed } = visible[i]!;
    if (i >= REMOTE_FLEET_CAPACITY) {
      dropped.push(smoothed.playerId);
      continue;
    }
    slots.push({
      playerId: smoothed.playerId,
      displayName: smoothed.displayName,
      distanceM: smoothed.distanceM,
      alpha: smoothed.alpha,
      tintRGBA: remoteBoatTint(smoothed.playerId),
    });
  }
  return { slots, droppedPlayerIds: dropped };
};
