import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import PM5 from '../lib/vendor/pm5-base.js';
import { WorkoutService } from '../lib/adapters/workoutService';
import { pm5MessageToData } from '../lib/adapters/pm5MessageMap';
import type { PM5Data } from '../lib/types/index';

// #1124, the maintainer 2026-12-13: session totals are work only, like the PM5. A real
// 500 m r1:00 / 500 m / 230 m row logged 1,230 m / 351.7 s of work plus 16 m
// and ~5 s the PM5 counts as rest; the app used to count both (1,246 m).

function reading(elapsedTime: number, distance: number, resting = false): PM5Data {
  return { elapsedTime, distance, resting };
}

describe('pm5-base general status (0x0031) workout state', () => {
  it('exposes the workout state and interval type bytes', () => {
    const pm5 = new PM5(() => {}, () => {}, () => {}, () => {});
    // A real rest frame from the 2026-12-13 capture: 150.75 s, 501.9 m,
    // interval type 2 (rest), workout state 3 (interval rest).
    const bytes = Uint8Array.from(Buffer.from('e33a009b13000802030104f50100f401008061', 'hex'));
    const data = (pm5 as unknown as {
      _extractGeneralStatus(e: { target: { value: DataView } }): Record<string, number>;
    })._extractGeneralStatus({ target: { value: new DataView(bytes.buffer) } });
    expect(data['workoutState']).toBe(3);
    expect(data['intervalType']).toBe(2);
  });
});

describe('pm5MessageToData resting flag', () => {
  it('marks workout state 3 (interval rest) as resting', () => {
    expect(pm5MessageToData({ workoutState: 3 }, 'general-status')).toEqual({ resting: true, workoutState: 3 });
  });

  it('marks any other workout state as not resting', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 255 }).filter((s) => s !== 3), (state) =>
        pm5MessageToData({ workoutState: state }, 'general-status').resting === false,
      ),
    );
  });
});

describe('WorkoutService work-only totals', () => {
  it('leaves rest metres and seconds out of distance and duration', () => {
    const svc = new WorkoutService();
    svc.startSession('r', 'R');
    svc.updateSessionWithPM5Data(reading(0, 0));
    svc.updateSessionWithPM5Data(reading(150.25, 499.9));
    svc.updateSessionWithPM5Data(reading(150.75, 501.9, true));
    svc.updateSessionWithPM5Data(reading(155.53, 516.7, true));
    // Interval 2 starts: the PM5 resets its per-interval counters.
    svc.updateSessionWithPM5Data(reading(0.37, 0));
    svc.updateSessionWithPM5Data(reading(100.37, 400));
    const session = svc.getCurrentSession()!;
    expect(session.distance).toBeCloseTo(899.9, 1);
    expect(session.duration).toBe(250);
  });

  it('still reports the rest metres on the live reading, so the boat keeps moving (D1)', () => {
    const svc = new WorkoutService();
    svc.startSession('r', 'R');
    svc.updateSessionWithPM5Data(reading(0, 0));
    svc.updateSessionWithPM5Data(reading(150, 500));
    svc.updateSessionWithPM5Data(reading(155, 516, true));
    expect(svc.getLatestReading()!.d as number).toBeCloseTo(516, 5);
    expect(svc.getCurrentSession()!.distance).toBeCloseTo(500, 5);
  });

  it('cuts the 500 m split on work metres, not on metres rowed during rest', () => {
    const svc = new WorkoutService();
    svc.startSession('r', 'R');
    svc.updateSessionWithPM5Data(reading(0, 0));
    svc.updateSessionWithPM5Data(reading(150, 490));
    svc.updateSessionWithPM5Data(reading(160, 520, true));
    expect(svc.getCurrentSession()!.splits).toHaveLength(0);
    svc.updateSessionWithPM5Data(reading(0, 0));
    svc.updateSessionWithPM5Data(reading(20, 20));
    const [split] = svc.getCurrentSession()!.splits;
    expect(split?.distance).toBe(500);
    expect(split?.time).toBeCloseTo(160, 0);
  });

  it('closes a split at the interval end when the PM5 stops just short of the mark', () => {
    // The PM5 ends a 500 m interval on its last work frame, which reads
    // 499.9 m (150.25 s); the next frame is already rest. The split is the
    // interval: 150.25 s, not a second into the next interval.
    const svc = new WorkoutService();
    svc.startSession('r', 'R');
    svc.updateSessionWithPM5Data(reading(0, 0));
    svc.updateSessionWithPM5Data(reading(150.25, 499.9));
    svc.updateSessionWithPM5Data(reading(150.75, 501.9, true));
    const [split] = svc.getCurrentSession()!.splits;
    expect(split?.distance).toBe(500);
    expect(split?.time).toBeCloseTo(150.3, 1);
  });

  it('closes the interval split when the adapter reuses one mutable PM5Data object', () => {
    // The live BLE adapter merges every characteristic into one PM5Data and
    // hands the same object over each time; the previous reading's raw view
    // is that object too, so "was it resting before?" must be kept apart.
    const svc = new WorkoutService();
    svc.startSession('r', 'R');
    const live: PM5Data = reading(0, 0);
    svc.updateSessionWithPM5Data(live);
    Object.assign(live, { elapsedTime: 150.25, distance: 499.9, resting: false });
    svc.updateSessionWithPM5Data(live);
    Object.assign(live, { elapsedTime: 150.75, distance: 501.9, resting: true });
    svc.updateSessionWithPM5Data(live);
    const [split] = svc.getCurrentSession()!.splits;
    expect(split?.distance).toBe(500);
    expect(split?.time).toBeCloseTo(150.3, 1);
  });

  it('never counts more than the device reported, whatever mix of work and rest', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ dt: fc.double({ min: 0.1, max: 5, noNaN: true }), dd: fc.double({ min: 0, max: 20, noNaN: true }), rest: fc.boolean() }), { minLength: 1, maxLength: 60 }),
        (steps) => {
          const svc = new WorkoutService();
          svc.startSession('r', 'R');
          let t = 0;
          let d = 0;
          let workD = 0;
          svc.updateSessionWithPM5Data(reading(0, 0));
          for (const s of steps) {
            t += s.dt;
            d += s.dd;
            if (!s.rest) workD += s.dd;
            svc.updateSessionWithPM5Data(reading(t, d, s.rest));
          }
          const session = svc.getCurrentSession()!;
          return Math.abs(session.distance - workD) < 1e-6 && session.distance <= d + 1e-6;
        },
      ),
    );
  });
});
