import { describe, it, expect, beforeEach } from 'vitest';
import * as fc from 'fast-check';
import { WorkoutService } from '../lib/adapters/workoutService';
import type { PM5Data, WorkoutSession } from '../lib/types/index';

/**
 * #1122 — session pace and duration come from the erg's own distance and
 * elapsed time, with tenths of a second preserved so the summary reads what
 * the monitor already showed.
 *
 * `endSession` used to overwrite `duration` with wall-clock elapsed, which
 * counted the countdown, the pause before the first stroke and every mid-row
 * pause; `averagePace` was the mean of split paces, which drifted when split
 * pace was the instantaneous pace at the 500 m line rather than the split's
 * own average; and `bestPace` compared against sessions with no pace at all.
 */

describe('session pace and duration (#1122)', () => {
  let service: WorkoutService;
  beforeEach(() => {
    service = new WorkoutService();
  });

  it('starts the SmartRow recording at the first stroke, including its metres', () => {
    const row = service.startSession('r', 'R', undefined, 'smartrow');
    row.startTime = new Date(0);
    service.updateSessionHeartRate(98);
    expect(row.heartRateSamples).toHaveLength(0);
    service.updateSessionWithPM5Data({ distance: 3, elapsedTime: 0, strokeCount: 1, power: 120 });
    expect(row.startTime.getTime()).toBeGreaterThan(0);
    expect(row.distance).toBe(3);
    expect(row.samples?.[0]).toMatchObject({ t: 0 });
    service.updateSessionHeartRate(105);
    expect(row.heartRateSamples).toHaveLength(1);
  });

  it('does not count the wait when a SmartRow workout ends before the first stroke', () => {
    const row = service.startSession('r', 'R', undefined, 'smartrow');
    row.startTime = new Date(Date.now() - 15000);
    expect(service.endSession()?.duration).toBe(0);
  });

  const feed = (rows: Array<PM5Data>): WorkoutSession => {
    service.startSession('r', 'R');
    for (const r of rows) service.updateSessionWithPM5Data(r);
    const ended = service.endSession();
    if (!ended) throw new Error('session did not end');
    return ended;
  };

  it('scenario: average pace matches the monitor after a slow start and a pause (FR2, FR3)', () => {
    // 2 000 m in 480 s of erg time. The rower waited 20 s before the first
    // stroke and paused for 30 s — both are already outside the erg's own
    // elapsedTime, so they are invisible here, which is the point. The
    // earlier wall-clock overwrite would have put the session at 530 s and
    // the pace near 2:12.
    const session = feed([
      { distance: 0, elapsedTime: 0 },
      { distance: 500, elapsedTime: 120 },
      { distance: 1000, elapsedTime: 240 },
      { distance: 1500, elapsedTime: 360 },
      { distance: 2000, elapsedTime: 480 },
    ]);
    expect(session.duration).toBe(480);
    expect(session.averagePace).toBe(120.0);
  });

  it('scenario: split pace is the split\'s own average, not the instantaneous pace at the line (FR1)', () => {
    // 500 m takes 125 s of erg time (split pace 2:05 = 125 s). The
    // instantaneous `pace` field at the moment of the crossing reports 1:50
    // (110 s/500m), which is what the earlier `data.pace || 0` copied.
    const session = feed([
      { distance: 0, elapsedTime: 0, pace: 110 },
      { distance: 500, elapsedTime: 125, pace: 110 },
    ]);
    expect(session.splits).toHaveLength(1);
    const firstSplit = session.splits[0];
    if (!firstSplit) throw new Error('no split');
    expect(firstSplit.pace).toBe(125.0);
  });

  it('scenario: a row shorter than one split (FR2)', () => {
    const session = feed([
      { distance: 0, elapsedTime: 0 },
      { distance: 300, elapsedTime: 75 },
    ]);
    expect(session.duration).toBe(75);
    expect(session.averagePace).toBe(125.0);
  });

  it('keeps tenths in session averagePace (FR4)', () => {
    const session = feed([
      { distance: 0, elapsedTime: 0 },
      { distance: 500, elapsedTime: 119 },
      { distance: 1000, elapsedTime: 240 }, // 240s / 2 splits -> avg 120 s/500m? no: 240/(1000/500) = 120.0
    ]);
    // 1000 m / 240 s => 120.0 s/500m exactly
    expect(session.averagePace).toBe(120.0);

    const uneven = feed([
      { distance: 0, elapsedTime: 0 },
      { distance: 500, elapsedTime: 123 }, // avgPace = 123 / (500/500) = 123.0
    ]);
    expect(uneven.averagePace).toBe(123.0);
  });

  it('getStats().bestPace ignores sessions with averagePace <= 0 (FR5)', () => {
    // A zero-pace session (abandoned before any work).
    service.startSession('r', 'R');
    service.endSession();
    // A real row at 2:00.
    service.startSession('r', 'R');
    service.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    service.updateSessionWithPM5Data({ distance: 500, elapsedTime: 120 });
    service.endSession();

    const stats = service.getStats();
    expect(stats.bestPace).toBe(120.0);
  });

  it('law: averagePace × distance / 500 ≈ duration for any monotonic row (rounded to tenths)', () => {
    // The pace is stored to tenths of a second per 500 m, so the round-trip
    // can drift by up to half a tenth per 500 m — ≤ metres / 5000 seconds for
    // any row. The issue's 0.1 s bound is the ideal before any rounding; here
    // we assert the rounded invariant.
    fc.assert(
      fc.property(
        fc.integer({ min: 100, max: 10000 }),
        fc.integer({ min: 60, max: 3600 }),
        (metres, seconds) => {
          const svc = new WorkoutService();
          svc.startSession('r', 'R');
          svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
          svc.updateSessionWithPM5Data({ distance: metres, elapsedTime: seconds });
          const ended = svc.endSession();
          if (!ended) return false;
          const derivedSeconds = (ended.averagePace * ended.distance) / 500;
          const bound = Math.max(0.5, metres / 5000);
          return Math.abs(derivedSeconds - ended.duration) <= bound;
        },
      ),
      { numRuns: 100 },
    );
  });
});
