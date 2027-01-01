import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { PM5SimulatorService } from '../lib/adapters/pm5SimulatorService';
import { WorkoutService } from '../lib/adapters/workoutService';
import { buildC2Payload } from '../lib/adapters/c2PushService';
import type { WorkoutSession } from '../lib/types/index';
import { c2ResultErrors } from './__helpers__/c2LogbookApi';

/**
 * The dev PM5 simulator, rowed through the real recorder, must give a row
 * the Concept2 Logbook accepts: the same checker as
 * c2LogbookApiConformance.test.ts, fed from the simulator instead of a fixture.
 */

interface Leg {
  seconds: number;
  pace: number;
  heartRate: number;
  rowing: boolean;
}

const TICK_MS = 250;

function rowSimulator(legs: Leg[]): WorkoutSession {
  const sim = new PM5SimulatorService();
  const recorder = new WorkoutService();
  sim.addListener((data) => recorder.updateSessionWithPM5Data(data));
  recorder.startSession('sim', 'Simulator row');
  let now = 1_000_000;
  sim.startAt(now);
  sim.stop(); // drive ticks by hand: no real timer
  for (const leg of legs) {
    sim.updateSettings({ pace: leg.pace, heartRate: leg.heartRate, isRowing: leg.rowing });
    for (let t = 0; t < leg.seconds * 1000; t += TICK_MS) {
      now += TICK_MS;
      sim.tickAt(now);
    }
  }
  const ended = recorder.endSession();
  if (!ended) throw new Error('session did not end');
  return ended;
}

function errorsFor(session: WorkoutSession): { detail: string[]; summary: string[] } {
  return {
    detail: c2ResultErrors(buildC2Payload(session)),
    summary: c2ResultErrors(buildC2Payload(session, new Date(), { detail: false })),
  };
}

describe('PM5 simulator rows meet the Concept2 Logbook upload rules', () => {
  it('a steady 2 km at 2:00/500m', () => {
    const session = rowSimulator([{ seconds: 480, pace: 120, heartRate: 140, rowing: true }]);
    expect(session.distance).toBeGreaterThan(1990);
    expect(errorsFor(session)).toEqual({ detail: [], summary: [] });
  });

  it('a row with a pause and a pace change in it', () => {
    const session = rowSimulator([
      { seconds: 300, pace: 125, heartRate: 135, rowing: true },
      { seconds: 60, pace: 125, heartRate: 135, rowing: false },
      { seconds: 300, pace: 110, heartRate: 160, rowing: true },
    ]);
    expect(errorsFor(session)).toEqual({ detail: [], summary: [] });
  });

  it('a 50 km row (the longest the Logbook push supports)', () => {
    const session = rowSimulator([{ seconds: 50_000 * 125 / 500 + 5, pace: 125, heartRate: 145, rowing: true }]);
    expect(session.distance).toBeGreaterThanOrEqual(50_000);
    const payload = buildC2Payload(session);
    expect(c2ResultErrors(payload)).toEqual([]);
    // The Worker's results cap (#1725) is 2 MB.
    expect(JSON.stringify(payload).length).toBeLessThan(2 * 1024 * 1024);
  });

  it('a row that starts and ends paused (fast-check seed 175837006, CI 12-31)', () => {
    const session = rowSimulator([
      { seconds: 5, pace: 95, heartRate: 0, rowing: false },
      { seconds: 254, pace: 127, heartRate: 0, rowing: true },
      { seconds: 5, pace: 95, heartRate: 0, rowing: false },
    ]);
    expect(errorsFor(session)).toEqual({ detail: [], summary: [] });
  });

  // fast-check seed 1414464771 (01-01): the last 2 m came in under a tenth
  // of a second, so the tail split had no time and its metres were dropped.
  it('a row whose last metres take no time', () => {
    const session = rowSimulator([
      { seconds: 5, pace: 95, heartRate: 0, rowing: false },
      { seconds: 32, pace: 114, heartRate: 0, rowing: true },
      { seconds: 73, pace: 101, heartRate: 0, rowing: true },
    ]);
    expect(errorsFor(session)).toEqual({ detail: [], summary: [] });
  });

  it('any mix of simulator legs', () => {
    const leg = fc.record({
      seconds: fc.integer({ min: 5, max: 400 }),
      pace: fc.integer({ min: 95, max: 180 }),
      heartRate: fc.integer({ min: 0, max: 190 }),
      rowing: fc.boolean(),
    });
    fc.assert(
      fc.property(fc.array(leg, { minLength: 1, maxLength: 5 }).filter((ls) => ls.some((l) => l.rowing && l.seconds >= 30)), (legs) => {
        expect(errorsFor(rowSimulator(legs))).toEqual({ detail: [], summary: [] });
      }),
      { numRuns: 40 },
    );
  });
});
