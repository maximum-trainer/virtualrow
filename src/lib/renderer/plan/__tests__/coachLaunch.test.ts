import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COACH_LAUNCH_LATERAL_M,
  COACH_LAUNCH_MAX_SPEED_MPS,
  COACH_LAUNCH_TRAIL_M,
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

  it('shadows the boat 10 m off the stroke (port) side during a workout', () => {
    const st = createCoachLaunch();
    let boatS = 500;
    for (let t = 0; t < 30; t += DT) {
      stepCoachLaunch(st, true, boatS, 1, DT);
      boatS += 4 * DT;
    }
    expect(st.visible).toBe(true);
    expect(st.d).toBe(-COACH_LAUNCH_LATERAL_M);
    expect(Math.abs(boatS - COACH_LAUNCH_TRAIL_M - st.s)).toBeLessThan(4);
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
        expect(boatS - st.s).toBeGreaterThan(0);
        expect(boatS - st.s).toBeLessThan(COACH_LAUNCH_TRAIL_M + 6);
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
});
