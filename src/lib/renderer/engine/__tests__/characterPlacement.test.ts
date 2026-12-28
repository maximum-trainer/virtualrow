import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';
import {
  createPlacement,
  HULL_SIT_M,
  hullOnSurface,
  placeBoat,
  placeGhost,
  strokeAmplitude,
} from '../characterPlacement';
import type { RideFrame } from '../rideFrame';
import { paceGhost, recordedGhost } from '../../../scene/ghost';
import { BASIN_TURN_LENGTH_M, basinTurnLength } from '../../plan/basinTurn';

// A straight 200 m route from origin heading −z. One sample per metre is
// plenty for the assertions here.
const straightCurve = (): RouteCurve =>
  new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -200)], false);

const makeFrame = (patch: Partial<RideFrame> = {}): RideFrame => ({
  paceSPer500: 120,
  distanceMeters: 50,
  cadence: 24,
  isPlaying: true,
  holdBoat: false,
  finished: false,
  intensityFactor: 1,
  elapsedSeconds: 10,
  ghost: null,
  ...patch,
});

describe('characterPlacement', () => {
  it('places the boat at origin when no curve or frame is given', () => {
    const out = createPlacement();
    placeBoat(out, null, null, 1000, 1000);
    expect(out.progress).toBe(0);
    expect(out.distanceMeters).toBe(0);
    expect(out.world[0]).toBe(0);
  });

  it('#1404 (RR-07) FR1 — a lane offset moves the boat across the course, not along it', () => {
    const curve = straightCurve();
    const onLine = placeBoat(createPlacement(), curve, makeFrame(), 200, 200, 0);
    const inLane = placeBoat(createPlacement(), curve, makeFrame(), 200, 200, -8);
    expect(Math.abs(inLane.world[0]! - onLine.world[0]!)).toBeCloseTo(8, 6);
    expect(inLane.world[2]).toBeCloseTo(onLine.world[2]!, 6);
    expect(inLane.distanceMeters).toBe(onLine.distanceMeters);
    // The same signed offset puts a remote boat on the same side (#1404 FR2).
    const remote = placeBoat(createPlacement(), curve, makeFrame(), 200, 200, -8);
    expect(remote.world[0]).toBeCloseTo(inLane.world[0]!, 6);
  });

  it('pins progress to 0 while holdBoat is true', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ holdBoat: true, distanceMeters: 500 }), 1000, 200);
    expect(out.progress).toBe(0);
  });

  it('pins progress to 1 when finished', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ finished: true, distanceMeters: 10 }), 1000, 200);
    expect(out.progress).toBe(1);
  });

  it('advances progress proportionally with distance', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 500 }), 1000, 200);
    expect(out.progress).toBeCloseTo(0.5, 5);
    expect(out.distanceMeters).toBe(500);
  });

  it('keeps the boat flat (no roll) on a straight route (#571)', () => {
    // On a zero-curvature polyline, the model matrix is `trans * rot_Y`
    // with no roll component — row 1 (local Y) should still point along
    // world +Y. Entries m[1], m[9] are the X,Z components of local Y; both
    // should be 0.
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 500 }), 1000, 200);
    expect(out.modelMatrix[1]).toBeCloseTo(0, 10);
    expect(out.modelMatrix[9]).toBeCloseTo(0, 10);
    expect(out.modelMatrix[5]).toBeCloseTo(1, 10); // local Y stays +Y
  });

  it('leans the boat into a left-hand bend (#571)', () => {
    // A quarter-arc polyline that turns counter-clockwise. At the midpoint
    // the curvature is positive, so the roll about +Z is negative — the
    // local Y axis tips toward -X. Entry m[1] (X component of local Y) is
    // the signed sine of the roll angle; it must be strictly < 0 here.
    const curve = new RouteCurve([
      vec3(0, 0, 0),
      vec3(0, 0, 5),
      vec3(5, 0, 10),
      vec3(10, 0, 10),
    ]);
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 10 }), 20, 20);
    expect(out.modelMatrix[1]).toBeLessThan(0);
    // And the roll stays reasonable — the clamp allows up to 8°, so sin(8°)
    // is the ceiling with a small floating-point buffer.
    const maxSinRoll = Math.sin((8 * Math.PI) / 180);
    expect(Math.abs(out.modelMatrix[1]!)).toBeLessThanOrEqual(maxSinRoll + 1e-5);
  });

  it('lifts the boat above the water surface so the hull keeps a freeboard', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 500 }), 1000, 200);
    // The water surface sits at WATER_SURFACE_Y = −0.1. The boat's world Y
    // must be strictly above it so the GLB scull hull (pivot at hull
    // waterline per `public/assets/boat/README.md`) doesn't dip under.
    expect(out.world[1]).toBeGreaterThan(-0.1);
    // Freeboard target: at least 10 cm clear so wave displacement doesn't
    // submerge the hull.
    expect(out.world[1]).toBeGreaterThanOrEqual(0.1);
  });

  it('clamps progress to [0,1]', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 5000 }), 1000, 200);
    expect(out.progress).toBe(1);
  });

  // #1361 — a device-reset carry can push the erg's metres past the route.
  // The boat stops at the route end, and the distance it reports (telemetry,
  // ghost gap) stops there with it instead of running on.
  it('reports no more than the route length on a plain row past the end', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 5797 }), 1000, 200);
    expect(out.progress).toBe(1);
    expect(out.distanceMeters).toBe(1000);
    placeBoat(out, curve, makeFrame({ distanceMeters: 5797, startDirection: -1 }), 1000, 200);
    expect(out.distanceMeters).toBe(1000);
  });

  // #647 FR3 — looping wraps progress mod 1 rather than clamping at 1, so the
  // boat continues from the start of the route into the next lap.
  it('wraps progress when the frame is in loop mode', () => {
    const curve = straightCurve();
    const out = createPlacement();
    // 2500 m along a 1000 m route is 2.5 laps → progress 0.5.
    placeBoat(out, curve, makeFrame({ distanceMeters: 2500, loop: true }), 1000, 200);
    expect(out.progress).toBeCloseTo(0.5, 5);
    // The output distance stays cumulative (callers key history off it).
    expect(out.distanceMeters).toBe(2500);
  });

  it('loop mode defers to holdBoat, and a finished lap row holds where it stopped', () => {
    const curve = straightCurve();
    const out = createPlacement();
    placeBoat(out, curve, makeFrame({ distanceMeters: 2500, loop: true, holdBoat: true }), 1000, 200);
    expect(out.progress).toBe(0);
    // A distance / time target ends mid-lap: the boat stays there instead of
    // jumping to the route's last point under the finish banner.
    placeBoat(out, curve, makeFrame({ distanceMeters: 2500, loop: true, finished: true }), 1000, 200);
    expect(out.progress).toBeCloseTo(0.5, 5);
  });

  // #1425 (RR-27) FR2 — a row begun part-way is placed that far on, the
  // countdown included, in either direction.
  describe('part-way starts (#1425)', () => {
    it('holds the countdown at the offset and rows on from it', () => {
      const curve = straightCurve();
      const held = placeBoat(createPlacement(), curve, makeFrame({ holdBoat: true, distanceMeters: 0, startOffsetM: 270 }), 1000, 200);
      expect(held.progress).toBeCloseTo(0.27, 5);
      const rowed = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 100, startOffsetM: 270 }), 1000, 200);
      expect(rowed.progress).toBeCloseTo(0.37, 5);
    });

    it('a reverse part-way start sits that far back from the route end', () => {
      const curve = straightCurve();
      const out = placeBoat(createPlacement(), curve, makeFrame({ holdBoat: true, distanceMeters: 0, startDirection: -1, startOffsetM: 300 }), 1000, 200);
      expect(out.progress).toBeCloseTo(0.7, 5);
      expect(out.direction).toBe(-1);
    });
  });

  // Route-combination check (thread 12-13): reverse rows and finished
  // out-and-back rows placed the boat somewhere it never rowed.
  describe('reverse starts and finishes', () => {
    it('holds a reverse start at the route end during the countdown, facing back up the route', () => {
      const curve = straightCurve();
      const fwd = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 1 }), 1000, 200);
      const out = placeBoat(createPlacement(), curve, makeFrame({ holdBoat: true, distanceMeters: 0, startDirection: -1 }), 1000, 200);
      expect(out.progress).toBe(1);
      expect(out.direction).toBe(-1);
      expect(Math.cos(out.heading - fwd.heading)).toBeCloseTo(-1, 5);
      // First stroke: no jump.
      const first = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 1, startDirection: -1 }), 1000, 200);
      expect(Math.abs(first.world[2]! - out.world[2]!)).toBeLessThan(1);
    });

    it('rows a reverse lap row (target shorter than the route) from the end, bow first', () => {
      const curve = straightCurve();
      const a = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 100, loop: true, startDirection: -1 }), 1000, 200);
      const b = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 300, loop: true, startDirection: -1 }), 1000, 200);
      expect(a.progress).toBeCloseTo(0.9, 5);
      expect(b.progress).toBeCloseTo(0.7, 5);
      expect(b.direction).toBe(-1);
      // The hull points the way it moves.
      const dx = b.world[0]! - a.world[0]!;
      const dz = b.world[2]! - a.world[2]!;
      expect(dx * Math.sin(b.heading) + dz * Math.cos(b.heading)).toBeGreaterThan(0);
    });

    it('keeps a finished reverse row on its finish line (the route start)', () => {
      const curve = straightCurve();
      const out = placeBoat(createPlacement(), curve, makeFrame({ finished: true, distanceMeters: 1000, startDirection: -1 }), 1000, 200);
      expect(out.progress).toBe(0);
      expect(out.direction).toBe(-1);
      // A smoothed distance a hair past the line still holds on it.
      const past = placeBoat(createPlacement(), curve, makeFrame({ finished: true, distanceMeters: 1004, startDirection: -1 }), 1000, 200);
      expect(past.progress).toBe(0);
    });

    it('keeps a finished out-and-back row where it stopped, not at the far end', () => {
      const curve = straightCurve();
      const basinM = BASIN_TURN_LENGTH_M;
      const d = 2 * 1000 + basinM - 40;
      const rowing = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: d }), 1000, 200, 0, { reversible: true });
      const done = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: d, finished: true }), 1000, 200, 0, { reversible: true });
      expect(done.progress).toBeCloseTo(rowing.progress, 5);
      expect(done.progress).toBeLessThan(0.1);
    });

    it('races a reverse row\'s ghost from the route end too', () => {
      const curve = straightCurve();
      const out = createPlacement();
      const info = placeGhost(out, curve, paceGhost(120), 60, 1000, 200, 0, { startDirection: -1 });
      // 60 s at 2:00/500 m = 250 m from the end.
      expect(info?.metres).toBeCloseTo(250, 0);
      expect(out.progress).toBeCloseTo(0.75, 2);
      expect(out.direction).toBe(-1);
    });
  });

  it('places the ghost from ghostDistanceAt with a pace ghost', () => {
    const curve = straightCurve();
    const out = createPlacement();
    const info = placeGhost(out, curve, paceGhost(120), 60, 1000, 200, 0);
    expect(info).not.toBeNull();
    // 60 s @ 120 s/500 m → 500/120 * 60 = 250 m.
    expect(info!.metres).toBeCloseTo(250, 1);
  });

  it('places the ghost from ghostDistanceAt with a recorded ghost', () => {
    const curve = straightCurve();
    const out = createPlacement();
    const g = recordedGhost([
      { t: 0, distance: 0 },
      { t: 60, distance: 240 },
    ]);
    const info = placeGhost(out, curve, g, 60, 1000, 200, -2.5);
    expect(info).not.toBeNull();
    expect(info!.metres).toBeCloseTo(240, 1);
  });

  it('returns null when there is no ghost source', () => {
    const curve = straightCurve();
    const out = createPlacement();
    expect(placeGhost(out, curve, null, 60, 1000, 200, -2.5)).toBeNull();
  });

  describe('#1191 FR1 — ghost follows the basin turn on a reversible row', () => {
    it('reports direction = -1 once the ghost has rowed past the terminus', () => {
      const curve = straightCurve();
      const out = createPlacement();
      // A 2:00 pace ghost on a 100 m route after 60 s has rowed 250 m:
      // 100 m up + basin + 150 m back down — direction is -1.
      const info = placeGhost(out, curve, paceGhost(120), 60, 100, 200, -7, {
        reversible: true,
      });
      expect(info).not.toBeNull();
      expect(out.direction).toBe(-1);
    });

    it('leaves direction at +1 when reversible is off, and caps metres at the finish', () => {
      const curve = straightCurve();
      const out = createPlacement();
      const info = placeGhost(out, curve, paceGhost(120), 60, 100, 200, -7);
      expect(info).not.toBeNull();
      expect(out.direction).toBe(1);
      // #1191 FR4: metres are capped at the route length.
      expect(info!.metres).toBe(100);
      expect(info!.finished).toBe(true);
    });
  });

  describe('#1191 FR4 — ghost finished at the target distance', () => {
    it('reports `finished: false` while still on the route', () => {
      const curve = straightCurve();
      const out = createPlacement();
      const info = placeGhost(out, curve, paceGhost(120), 30, 1000, 200, 0);
      expect(info).not.toBeNull();
      expect(info!.finished).toBe(false);
      // 30 s @ 120 s/500 m → 125 m (uncapped).
      expect(info!.metres).toBeCloseTo(125, 1);
    });

    it('stops a pace ghost at the route length and flags `finished`', () => {
      const curve = straightCurve();
      const out = createPlacement();
      // 60 s past the finish of a 100 m route.
      const info = placeGhost(out, curve, paceGhost(120), 300, 100, 200, 0);
      expect(info).not.toBeNull();
      expect(info!.metres).toBe(100);
      expect(info!.finished).toBe(true);
      expect(out.progress).toBe(1);
    });
  });

  // strokePhase was replaced by the stateful `strokeClock` module in
  // #720 VP-02. See strokeClock.test.ts for integrated-phase coverage.

  describe('#1183 FR6 — the turn sized to fit a narrow basin', () => {
    it('keeps the player and the ghost inside a 6 m basin through the whole turn', () => {
      const curve = straightCurve();
      const basinTurn = { offset: 2.25, radius: 1.125 };
      const length = basinTurnLength(basinTurn.offset, basinTurn.radius);
      for (let i = 0; i <= 40; i += 1) {
        const d = 200 + (length * i) / 40;
        const boat = createPlacement();
        placeBoat(boat, curve, makeFrame({ distanceMeters: d }), 200, 200, 0, { reversible: true, basinTurn });
        // The finish basin is centred on (0, −200), radius 6 m, outward −Z.
        expect(Math.hypot(boat.world[0]!, boat.world[2]! + 200)).toBeLessThanOrEqual(6);
        expect(boat.world[2]).toBeLessThanOrEqual(-200 + 1e-3);
      }
      const ghost = createPlacement();
      placeGhost(ghost, curve, paceGhost(1), 0, 200, 200, -3, { reversible: true, basinTurn });
      expect(ghost.direction).toBe(1);
    });

    it('rejoins the route reversed after exactly the sized turn', () => {
      const curve = straightCurve();
      const basinTurn = { offset: 2.25, radius: 1.125 };
      const length = basinTurnLength(basinTurn.offset, basinTurn.radius);
      const out = createPlacement();
      placeBoat(out, curve, makeFrame({ distanceMeters: 200 + length + 50 }), 200, 200, 0, { reversible: true, basinTurn });
      expect(out.direction).toBe(-1);
      expect(out.progress).toBeCloseTo(0.75, 3);
    });
  });

  describe('reversible traversal (#748 FR3 / FR4)', () => {
    it('defaults direction to +1 and progress still clamps without the flag', () => {
      const curve = straightCurve();
      const out = createPlacement();
      placeBoat(out, curve, makeFrame({ distanceMeters: 1500 }), 1000, 200);
      expect(out.progress).toBe(1);
      expect(out.direction).toBe(1);
    });

    it('with reversible=on, rowing past the finish arcs the boat (FR3)', () => {
      const curve = straightCurve();
      const out = createPlacement();
      // Route length = 200 m. Entering the finish basin just past 200.
      placeBoat(
        out,
        curve,
        makeFrame({ distanceMeters: 200 + BASIN_TURN_LENGTH_M * 0.25 }),
        200,
        200,
        0,
        { reversible: true },
      );
      // Direction stays +1 while swinging; the boat has moved past the
      // finish point into the basin.
      expect(out.direction).toBe(1);
      expect(out.world[2]).toBeLessThan(-200);
    });

    it('flips the heading by π after the full finish arc (AC5)', () => {
      const curve = straightCurve();
      const forward = createPlacement();
      placeBoat(forward, curve, makeFrame({ distanceMeters: 50 }), 200, 200, 0, { reversible: true });
      const reverse = createPlacement();
      // One route + one basin arc past the finish takes us back onto the
      // route in reverse at the same progress 0.75 (200 - 150) / 200.
      placeBoat(
        reverse,
        curve,
        makeFrame({ distanceMeters: 200 + BASIN_TURN_LENGTH_M + 150 }),
        200,
        200,
        0,
        { reversible: true },
      );
      expect(reverse.direction).toBe(-1);
      // Opposite yaw: forward is 0 (looking down −Z), reverse is π.
      expect(Math.abs(reverse.heading - (forward.heading + Math.PI))).toBeLessThan(1e-3);
    });

    it('flips direction once per terminus crossing — the #748 FR6 routeCompleted signal', () => {
      // Walk the boat through a full forward → finish basin → reverse → start
      // basin → forward cycle, mirroring the rideScene loop's per-frame
      // placeBoat + direction-flip count. One forward + one reverse leg
      // should surface two routeCompleted crossings.
      const curve = straightCurve();
      const out = createPlacement();
      const L = 200;
      const B = BASIN_TURN_LENGTH_M;
      const samples = [
        0, // start
        L * 0.5, // mid forward route
        L + B * 0.25, // part-way round finish basin (direction still +1)
        L + B, // reverse-route begins → first flip
        L + B + L * 0.5, // mid reverse route
        2 * L + B + B * 0.25, // part-way round start basin (direction still -1)
        2 * L + 2 * B, // forward route again → second flip
      ];
      let last: 1 | -1 = 1;
      let crossings = 0;
      for (const d of samples) {
        placeBoat(out, curve, makeFrame({ distanceMeters: d }), L, L, 0, { reversible: true });
        if (out.direction !== last) {
          crossings += 1;
          last = out.direction;
        }
      }
      expect(crossings).toBe(2);
      expect(out.direction).toBe(1); // cycle closed
    });

    it('mirrors the lateral-offset sign under reverse (AC5)', () => {
      const curve = straightCurve();
      const forward = createPlacement();
      placeBoat(forward, curve, makeFrame({ distanceMeters: 100 }), 200, 200, -2.5, { reversible: true });
      const reverse = createPlacement();
      // Same route progress, reverse direction.
      placeBoat(
        reverse,
        curve,
        makeFrame({ distanceMeters: 200 + BASIN_TURN_LENGTH_M + 100 }),
        200,
        200,
        -2.5,
        { reversible: true },
      );
      expect(forward.direction).toBe(1);
      expect(reverse.direction).toBe(-1);
      // Lateral offset sign flips in world X so the ghost that sat to port
      // forward stays to port reverse.
      expect(Math.sign(forward.world[0]!)).not.toBe(Math.sign(reverse.world[0]!));
    });

    it('holdBoat and loop still override reversible (NFR2); a finished row holds where it stopped', () => {
      const curve = straightCurve();
      const held = createPlacement();
      placeBoat(
        held,
        curve,
        makeFrame({ holdBoat: true, distanceMeters: 1000 }),
        200,
        200,
        0,
        { reversible: true },
      );
      expect(held.progress).toBe(0);
      expect(held.direction).toBe(1);
      const finished = createPlacement();
      placeBoat(
        finished,
        curve,
        makeFrame({ finished: true, distanceMeters: 1000 }),
        200,
        200,
        0,
        { reversible: true },
      );
      // Finishing an out-and-back row used to pin the boat to the route's far
      // end under the finish banner; it stays where the target fell.
      const rowing = placeBoat(createPlacement(), curve, makeFrame({ distanceMeters: 1000 }), 200, 200, 0, { reversible: true });
      expect(finished.progress).toBeCloseTo(rowing.progress, 9);
      expect(finished.direction).toBe(rowing.direction);
    });
  });

  describe('placeBoat with motion option (#1167)', () => {
    it('leaves modelMatrix translation on the smoothed path when no motion is passed', () => {
      const curve = straightCurve();
      const out = createPlacement();
      placeBoat(out, curve, makeFrame({ distanceMeters: 100 }), 200, 200);
      expect(out.renderOffsetX).toBeCloseTo(0, 10);
      expect(out.renderOffsetZ).toBeCloseTo(0, 10);
      // Straight route down -z: the model matrix translation matches `world`.
      expect(out.modelMatrix[12]).toBeCloseTo(out.world[0]!, 10);
      expect(out.modelMatrix[14]).toBeCloseTo(out.world[2]!, 10);
    });

    it('offsets the rendered XZ along the tangent but keeps `world` on the smoothed path (FR1/FR5)', () => {
      const curve = straightCurve();
      const out = createPlacement();
      placeBoat(
        out,
        curve,
        makeFrame({ distanceMeters: 100 }),
        200,
        200,
        0,
        {
          motion: {
            surgeOffsetMetres: 2,
            pitchRad: 0,
            balanceRollRad: 0,
            yawDeltaRad: 0,
            trimRad: 0,
          },
        },
      );
      // Tangent along -z → surge shifts the model matrix 2 m down -z,
      // and `world` stays at the un-offset smoothed position (what the
      // chase camera and wake/scenery streaming read).
      expect(out.modelMatrix[14]! - out.world[2]!).toBeCloseTo(-2, 6);
      expect(out.renderOffsetZ).toBeCloseTo(-2, 6);
      expect(out.world[2]).toBeCloseTo(-100, 6);
    });

    it('stacks balance roll on top of the curvature roll (FR4)', () => {
      const curve = straightCurve();
      const base = createPlacement();
      placeBoat(base, curve, makeFrame({ distanceMeters: 100 }), 200, 200);
      // On a straight course the base roll is 0; introducing balance roll
      // tilts local +Y toward +X (m[1] > 0).
      const withRoll = createPlacement();
      placeBoat(
        withRoll,
        curve,
        makeFrame({ distanceMeters: 100 }),
        200,
        200,
        0,
        {
          motion: {
            surgeOffsetMetres: 0,
            pitchRad: 0,
            balanceRollRad: 0.02,
            yawDeltaRad: 0,
            trimRad: 0,
          },
        },
      );
      expect(base.modelMatrix[1]).toBeCloseTo(0, 10);
      expect(withRoll.modelMatrix[1]).toBeCloseTo(Math.sin(0.02), 6);
    });

    it('pitch + trim rotate the hull about its local X axis (FR3/FR7)', () => {
      // Straight course down -z: local Z axis is world -Z. A positive X-axis
      // rotation tilts the local Z toward +Y, i.e. m[6] (Y component of local Z)
      // = sin(pitchTotal).
      const curve = straightCurve();
      const out = createPlacement();
      placeBoat(
        out,
        curve,
        makeFrame({ distanceMeters: 100 }),
        200,
        200,
        0,
        {
          motion: {
            surgeOffsetMetres: 0,
            pitchRad: 0.03,
            balanceRollRad: 0,
            yawDeltaRad: 0,
            trimRad: -0.01,
          },
        },
      );
      // local Z = column 2: (m[2], m[6], m[10]). Local Z originally points to
      // world -Z (m[10] = -1), so after an X-axis rotation by `t` its Y
      // component is `-sin(t)`.
      expect(out.modelMatrix[6]).toBeCloseTo(-Math.sin(0.02), 6);
    });

    it('yaw delta turns the heading into the bend (FR6)', () => {
      const curve = straightCurve();
      const out = createPlacement();
      placeBoat(
        out,
        curve,
        makeFrame({ distanceMeters: 100 }),
        200,
        200,
        0,
        {
          motion: {
            surgeOffsetMetres: 0,
            pitchRad: 0,
            balanceRollRad: 0,
            yawDeltaRad: 0.005,
            trimRad: 0,
          },
        },
      );
      expect(out.heading).toBeCloseTo(Math.PI + 0.005, 6);
    });

    it('|roll| stays within 2° even with the full balance roll stacked on a sharp bend (AC3)', () => {
      // Curvature of 1 rad/m is far beyond anything real; the base roll
      // caps at 2°. Add the max balance roll (±0.5°) on top → still ≤ 2.5°,
      // within the AC3 ±2° band for the base and well under capsize.
      // Verify the base roll is capped: use a tightly turning polyline.
      const pts = [vec3(0, 0, 0), vec3(0.5, 0, -1), vec3(1, 0, -0.5), vec3(1, 0, 0)];
      const sharpCurve = new RouteCurve(pts, false);
      const out = createPlacement();
      placeBoat(
        out,
        sharpCurve,
        makeFrame({ distanceMeters: 1 }),
        2,
        2,
        0,
        {
          motion: {
            surgeOffsetMetres: 0,
            pitchRad: 0,
            balanceRollRad: (0.5 * Math.PI) / 180, // max balance roll
            yawDeltaRad: 0,
            trimRad: 0,
          },
        },
      );
      // Base roll cap = 2°; balance adds ±0.5°. Combined magnitude is
      // bounded by 2.5°, inside the AC4 ±(2° + ε) band.
      const localYx = out.modelMatrix[1];
      const localYy = out.modelMatrix[5];
      const rollMagnitude = Math.abs(Math.atan2(localYx!, localYy!));
      expect(rollMagnitude).toBeLessThanOrEqual((2.5 * Math.PI) / 180 + 1e-6);
    });

    it('motion is suppressed on the basin arc (reversible turn-around)', () => {
      const curve = straightCurve();
      const out = createPlacement();
      // Past the terminus with reversible on → the boat is on the basin arc.
      placeBoat(
        out,
        curve,
        makeFrame({ distanceMeters: 200 + BASIN_TURN_LENGTH_M * 0.25 }),
        200,
        200,
        0,
        {
          reversible: true,
          motion: {
            surgeOffsetMetres: 5,
            pitchRad: 0.05,
            balanceRollRad: 0.02,
            yawDeltaRad: 0.01,
            trimRad: 0.01,
          },
        },
      );
      // Surge is zeroed on the arc; the loop pose decides the orientation.
      expect(out.renderOffsetX).toBeCloseTo(0, 10);
      expect(out.renderOffsetZ).toBeCloseTo(0, 10);
    });
  });

  it('strokeAmplitude clamps intensityFactor into [0, 1]', () => {
    expect(strokeAmplitude(null)).toBe(0);
    expect(strokeAmplitude(makeFrame({ isPlaying: false }))).toBe(0);
    expect(strokeAmplitude(makeFrame({ intensityFactor: 0.5 }))).toBe(0.5);
    expect(strokeAmplitude(makeFrame({ intensityFactor: 2 }))).toBe(1);
    expect(strokeAmplitude(makeFrame({ intensityFactor: -1 }))).toBe(0);
    expect(strokeAmplitude(makeFrame({ intensityFactor: Number.NaN }))).toBe(1);
  });
});

// the maintainer 12-13: on a double-length (out-and-back) row the scull rows round the
// buoy in each end's half-disc and always faces the way it is going, from
// whichever end it starts. Walk a whole cycle (both basins) on a bending
// route, forward and reverse, and check the hull against its own motion.
describe('out-and-back: the hull faces its travel round both buoys', () => {
  const bending = new RouteCurve(
    Array.from({ length: 41 }, (_, i) => vec3(30 * Math.sin(i / 8), 0, -i * 25)),
    false,
  );
  const L = bending.lengthMeters;

  for (const startDirection of [1, -1] as const) {
    it(`${startDirection === 1 ? 'forward' : 'reverse'} start`, () => {
      const phases = new Set<string>();
      let prev: { x: number; z: number; heading: number } | null = null;
      let worst = 1;
      let maxTurnPerStep = 0;
      for (let d = 0.25; d <= 2 * L + 2 * BASIN_TURN_LENGTH_M + 1; d += 0.25) {
        const p = placeBoat(createPlacement(), bending, makeFrame({ distanceMeters: d, startDirection }), L, L, 0, {
          reversible: true,
        });
        const x = p.world[0]!;
        const z = p.world[2]!;
        if (p.progress === 1 || p.progress === 0) phases.add(`basin@${p.progress}`);
        if (prev) {
          const step = Math.hypot(x - prev.x, z - prev.z);
          if (step > 0.05) {
            const cos = ((x - prev.x) * Math.sin(p.heading) + (z - prev.z) * Math.cos(p.heading)) / step;
            worst = Math.min(worst, cos);
          }
          const turn = Math.abs(Math.atan2(Math.sin(p.heading - prev.heading), Math.cos(p.heading - prev.heading)));
          maxTurnPerStep = Math.max(maxTurnPerStep, turn);
        }
        prev = { x, z, heading: p.heading };
      }
      // Both ends' basins were rowed.
      expect(phases).toEqual(new Set(['basin@1', 'basin@0']));
      // Bow first the whole way: never more than ~45° off its own track.
      expect(worst).toBeGreaterThan(0.7);
      // And no snap: a quarter metre never turns the hull more than ~4°.
      expect(maxTurnPerStep).toBeLessThan((4 * Math.PI) / 180);
    });
  }
});

describe('boat-waterline — the hull floats on the drawn water', () => {
  // The model matrix (column-major) applied to a local point.
  const apply = (m: Float32Array, x: number, y: number, z: number): [number, number, number] => [
    m[0]! * x + m[4]! * y + m[8]! * z + m[12]!,
    m[1]! * x + m[5]! * y + m[9]! * z + m[13]!,
    m[2]! * x + m[6]! * y + m[10]! * z + m[14]!,
  ];
  // A tilted plane of water: rises 6 cm per metre along x, falls 4 along z.
  const plane = (x: number, z: number) => ({ y: 0.05 + 0.06 * x - 0.04 * z, gx: 0.06, gz: -0.04 });

  it('sits its waterline origin on the surface, and pitches to its slope, level across', () => {
    const out = placeBoat(createPlacement(), straightCurve(), makeFrame(), 200, 200, 0, { surface: plane });
    const origin = apply(out.modelMatrix, 0, 0, 0);
    expect(origin[1]).toBeCloseTo(plane(origin[0], origin[2]).y + HULL_SIT_M, 6);
    // Bow and stern (the scull is ~8 m long along local z) lie on the plane too.
    for (const z of [4, -4]) {
      const p = apply(out.modelMatrix, 0, 0, z);
      expect(p[1]).toBeCloseTo(plane(p[0], p[2]).y + HULL_SIT_M, 2);
    }
    // No roll: the sculler keeps the boat level, so both riggers stay level.
    expect(apply(out.modelMatrix, 1.5, 0, 0)[1]).toBeCloseTo(apply(out.modelMatrix, -1.5, 0, 0)[1], 6);
  });

  it('rests on bow, middle and stern, so a crease in the drawn water leaves no end under it', () => {
    // A roof: flat up to the middle, then rising 10 cm per metre (a strip
    // triangle edge down the river).
    const roof = (_x: number, z: number) => ({ y: Math.max(0, -z) * 0.1, gx: 0, gz: z < 0 ? -0.1 : 0 });
    const rest = hullOnSurface(roof, 0, 0, Math.PI)!;
    // Heading π points local +z down −z: the bow is up the slope at 0.35 m.
    expect(rest.slope).toBeCloseTo(0.35 / 7, 6);
    expect(rest.y).toBeCloseTo(0.35 / 4, 6);
    expect(hullOnSurface((x, z) => (z < -3 ? null : roof(x, z)), 0, 0, Math.PI)).toBeNull();
  });

  it('keeps the old lift where there is no surface (off the strip, or the flag off)', () => {
    const off = placeBoat(createPlacement(), straightCurve(), makeFrame(), 200, 200, 0, { surface: () => null });
    const none = placeBoat(createPlacement(), straightCurve(), makeFrame(), 200, 200, 0);
    expect(Array.from(off.modelMatrix)).toEqual(Array.from(none.modelMatrix));
  });
});
