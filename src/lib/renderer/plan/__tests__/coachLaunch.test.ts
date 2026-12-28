import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COACH_LAUNCH_LATERAL_M,
  COACH_LAUNCH_MAX_SPEED_MPS,
  COACH_LAUNCH_LEAD_M,
  COACH_STATION_M,
  LAUNCH_COCKPIT_M,
  coachYawToBoat,
  createCoachLaunch,
  stepCoachLaunch,
} from '../coachLaunch';
import type { RideFrame } from '../../engine/rideFrame';

const DT = 1 / 60;

describe('coach launch (#1146 FR4)', () => {
  it('is not there for a free row', () => {
    const st = createCoachLaunch();
    for (let i = 0; i < 120; i += 1) stepCoachLaunch(st, false, i, 1, DT);
    expect(st.visible).toBe(false);
  });

  it('shadows the boat 12 m off the stroke (port) side, out ahead, during a workout', () => {
    const st = createCoachLaunch();
    let boatS = 500;
    for (let t = 0; t < 30; t += DT) {
      stepCoachLaunch(st, true, boatS, 1, DT);
      boatS += 4 * DT;
    }
    expect(st.visible).toBe(true);
    expect(st.d).toBe(-COACH_LAUNCH_LATERAL_M);
    const ahead = st.s - boatS;
    expect(ahead).toBeGreaterThan(COACH_LAUNCH_LEAD_M - 4);
    expect(ahead).toBeLessThanOrEqual(COACH_LAUNCH_LEAD_M);
  });

  it('keeps to the stroke side when a turn-around row reverses the boat', () => {
    const st = createCoachLaunch();
    stepCoachLaunch(st, true, 1000, -1, DT);
    expect(st.d).toBe(COACH_LAUNCH_LATERAL_M);
  });

  it('law: holds station at any steady pace a single can row', () => {
    fc.assert(
      fc.property(fc.double({ min: 1.5, max: 6.5, noNaN: true }), fc.double({ min: 0, max: 5000, noNaN: true }), (speed, s0) => {
        const st = createCoachLaunch();
        let boatS = s0;
        for (let t = 0; t < 40; t += DT) {
          stepCoachLaunch(st, true, boatS, 1, DT);
          boatS += speed * DT;
        }
        // Steady-state lag of a spring at this pace: speed / gain, inside 6 m.
        expect(st.s - boatS).toBeLessThanOrEqual(COACH_LAUNCH_LEAD_M);
        expect(st.s - boatS).toBeGreaterThan(COACH_LAUNCH_LEAD_M - 6);
      }),
      { numRuns: 40 },
    );
  });

  it('law: never moves faster than a launch can', () => {
    fc.assert(
      fc.property(fc.double({ min: -500, max: 500, noNaN: true }), (jump) => {
        const st = createCoachLaunch();
        stepCoachLaunch(st, true, 1000, 1, DT);
        const before = st.s;
        stepCoachLaunch(st, true, 1000 + jump, 1, DT);
        expect(Math.abs(st.s - before)).toBeLessThanOrEqual(COACH_LAUNCH_MAX_SPEED_MPS * DT + 1e-9);
      }),
    );
  });

  // the maintainer, 12 Dec: the launch showed cut off at the edge of the chase view.
  it('law: shows whole in a 16:9 chase view at any steady pace', () => {
    const vFov = (58 * Math.PI) / 180;
    const halfH = Math.atan(Math.tan(vFov / 2) * (16 / 9));
    const cameraBack = 8.4; // the chase camera's lag at demo speed (camera.ts)
    const halfLength = 2.6; // a08-umpire-launch footprint, extentX 5.2 m
    const halfBeam = 0.9;
    fc.assert(
      fc.property(fc.double({ min: 1.5, max: 6.5, noNaN: true }), (speed) => {
        const st = createCoachLaunch();
        let boatS = 1000;
        for (let t = 0; t < 40; t += DT) {
          stepCoachLaunch(st, true, boatS, 1, DT);
          boatS += speed * DT;
        }
        const nearAlong = st.s - halfLength - (boatS - cameraBack);
        expect(nearAlong).toBeGreaterThan(0);
        expect(Math.atan2(Math.abs(st.d) + halfBeam, nearAlong)).toBeLessThan(halfH - 0.05);
      }),
      { numRuns: 30 },
    );
  });

  it('drops back and goes once the workout ends', () => {
    const st = createCoachLaunch();
    let boatS = 0;
    for (let t = 0; t < 20; t += DT) {
      stepCoachLaunch(st, true, boatS, 1, DT);
      boatS += 4 * DT;
    }
    for (let t = 0; t < 120 && st.visible; t += DT) {
      stepCoachLaunch(st, false, boatS, 1, DT);
      boatS += 4 * DT;
    }
    expect(st.visible).toBe(false);
  });
});

describe('RideFrame.structuredWorkout (#1146 FR4)', () => {
  it('is optional: an older shell that omits it rows free, with no launch', () => {
    const free: Pick<RideFrame, 'structuredWorkout'> = {};
    const st = createCoachLaunch();
    stepCoachLaunch(st, !!free.structuredWorkout, 0, 1, DT);
    expect(st.visible).toBe(false);
    const workout: Pick<RideFrame, 'structuredWorkout'> = { structuredWorkout: true };
    stepCoachLaunch(st, !!workout.structuredWorkout, 0, 1, DT);
    expect(st.visible).toBe(true);
  });

  it('#1324: the coach stands inside the cockpit, on its floor, aft of the helm and clear of the benches', () => {
    const [x, y, z] = COACH_STATION_M;
    expect(x).toBeGreaterThan(0.05);
    expect(x).toBeLessThan(1.25);
    expect(y).toBe(LAUNCH_COCKPIT_M.floorY);
    expect(Math.abs(z)).toBeLessThan(LAUNCH_COCKPIT_M.zHalf - 0.25);
  });

  it('Law (#1324): the coach turns to face the boat, which is always off the starboard side, so the yaw never wraps', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 5000, noNaN: true }),
        fc.double({ min: -60, max: 60, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        (boatS, gap, direction) => {
          const st = { visible: true, s: boatS + gap, d: -direction * COACH_LAUNCH_LATERAL_M, speed: 0 };
          const yaw = coachYawToBoat(st, boatS, direction);
          expect(yaw).toBeGreaterThan(0);
          expect(yaw).toBeLessThan(Math.PI);
          // Rebuild the boat's position in the launch frame from the yaw: it lies along the coach's facing.
          const ahead = (boatS - st.s) * direction - COACH_STATION_M[0];
          const across = -st.d * direction - COACH_STATION_M[2];
          const err = Math.abs(Math.atan2(across * Math.cos(yaw) - ahead * Math.sin(yaw), ahead * Math.cos(yaw) + across * Math.sin(yaw)));
          expect(err).toBeLessThan(1e-9);
        },
      ),
    );
  });
});
