/**
 * Remote rowers on the right clock (RR-07 / RR-09 laptop check, 15 Dec 2026).
 *
 * Every `RemoteRower` time (`tReceived`, `tClient`, `tListed`) is stamped on
 * the wall clock (`Date.now()`): the presence services and the race store
 * both use it. The engine's frame clock is `performance.now()`, some 1.7e12 ms
 * behind, so stepping the RR-11 smoother on it put every render time before
 * the first sample: each boat was drawn at the oldest of its last eight
 * samples, metres behind where the race board had it. This module steps the
 * smoother and plans the fleet on the rowers' own clock.
 */

import type { RemoteRower } from '../../adapters/presenceService';
import { createRemoteSmoother } from '../plan/remoteTrack';
import { planRemoteBoatFleet, type RemoteFleetPlan } from '../plan/remoteBoatFleet';

/** The clock every `RemoteRower` time is stamped on. */
export const remoteRowerClock = (): number => Date.now();

export interface RemoteRosterStep {
  readonly plan: RemoteFleetPlan;
  /** The time the plan was made, on the rowers' clock (stroke phase anchors). */
  readonly nowMs: number;
}

export const createRemoteRoster = (clock: () => number = remoteRowerClock) => {
  const smoother = createRemoteSmoother();
  return {
    clock,
    /**
     * Smooth this frame's roster and plan its slots; null when nobody is out.
     * `localRouteM` is the local boat's route position and `routeLengthM` the
     * route's length, which every remote boat stays within (#1418 RR-20).
     */
    step(rowers: readonly RemoteRower[], localRouteM: number, routeLengthM?: number): RemoteRosterStep | null {
      const nowMs = clock();
      const roster = smoother.step(rowers, nowMs, routeLengthM);
      if (roster.length === 0) return null;
      return { plan: planRemoteBoatFleet(roster, localRouteM, nowMs, routeLengthM), nowMs };
    },
  };
};
