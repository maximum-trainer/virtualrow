// #1418 (RR-20) FR3 / FR6 — a remote boat coming down the route is placed as a
// reverse row: at its route position, its hull turned round, its lane mirrored.
import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import { createPlacement, placeBoat } from '../characterPlacement';
import { remotePlacementRow } from '../remoteFleetWriter';
import type { RideFrame } from '../rideFrame';
import type { RideSceneOpts } from '../rideSceneTypes';
import { basinTraversalAt } from '../../plan/basinTraversal';

const LENGTH = 5_000;
const curve = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -LENGTH)], false);
const frame = (patch: Partial<RideFrame>): RideFrame => ({
  paceSPer500: 120,
  distanceMeters: 0,
  cadence: 24,
  isPlaying: true,
  holdBoat: false,
  finished: false,
  intensityFactor: 1,
  elapsedSeconds: 10,
  ghost: null,
  ...patch,
});
const placeRemote = (routeM: number, dir: 1 | -1, lane: number) => {
  const row = remotePlacementRow(routeM, dir, LENGTH);
  return placeBoat(createPlacement(), curve(), frame(row), LENGTH, LENGTH, lane);
};
const wrap = (a: number): number => Math.atan2(Math.sin(a), Math.cos(a));

describe('remotePlacementRow (#1418 RR-20)', () => {
  it('moving up the route it is a forward row at its route position', () => {
    expect(remotePlacementRow(1_200, 1, LENGTH)).toEqual({ distanceMeters: 1_200, startDirection: 1 });
  });

  it('coming down it is a reverse row that has rowed the rest of the route', () => {
    expect(remotePlacementRow(4_700, -1, LENGTH)).toEqual({ distanceMeters: 300, startDirection: -1 });
  });

  it('holds the position on the route', () => {
    expect(remotePlacementRow(6_000, 1, LENGTH).distanceMeters).toBe(LENGTH);
    expect(remotePlacementRow(-3, -1, LENGTH)).toEqual({ distanceMeters: LENGTH, startDirection: -1 });
  });

  it('Scenario: Reverse rower — 50 m ahead of me at 4,650 m, bow toward me, off my line', () => {
    const me = placeBoat(createPlacement(), curve(), frame({ distanceMeters: 4_650 }), LENGTH, LENGTH, 0);
    const them = placeRemote(4_700, -1, 6);
    // 50 m further along the route (it runs along −z).
    expect(me.world[2]! - them.world[2]!).toBeCloseTo(50, 3);
    // Bow toward me: the hull is turned round.
    expect(Math.abs(wrap(them.heading - me.heading))).toBeCloseTo(Math.PI, 6);
    expect(Math.abs(them.world[0]!)).toBeCloseTo(6, 6);
  });

  it('FR6: boats meeting head-on sit on opposite sides of the centreline', () => {
    const up = placeRemote(2_500, 1, 6);
    const down = placeRemote(2_500, -1, 6);
    expect(Math.sign(up.world[0]!)).toBe(-Math.sign(down.world[0]!));
    expect(up.world[2]).toBeCloseTo(down.world[2]!, 6);
  });

  it('Scenario: Rower past the turn — 400 m into the return leg is drawn at 4,600 m, heading back', () => {
    // The publisher's own placement: rowed 5,000 m + the basin turn + 400 m.
    const radius = 20;
    const t = basinTraversalAt(LENGTH + Math.PI * radius + 400, LENGTH, radius);
    const routeM = t.routeProgress * LENGTH;
    expect(routeM).toBeCloseTo(4_600, 6);
    expect(t.direction).toBe(-1);
    const them = placeRemote(routeM, t.direction, 0);
    const forward = placeRemote(routeM, 1, 0);
    expect(them.world[2]).toBeCloseTo(-4_600, 3);
    expect(Math.abs(wrap(them.heading - forward.heading))).toBeCloseTo(Math.PI, 6);
  });
});

describe('the engine publishes route position (#1418 RR-20 FR1, rideSceneTypes)', () => {
  it('publishLocalPresence takes routeM and dir beside the metres rowed', () => {
    const seen: unknown[] = [];
    const publish: NonNullable<RideSceneOpts['publishLocalPresence']> = (u) => void seen.push(u);
    publish({ distanceM: 300, speedMps: 4, routeM: 4_700, dir: -1 });
    expect(seen).toEqual([{ distanceM: 300, speedMps: 4, routeM: 4_700, dir: -1 }]);
  });
});
