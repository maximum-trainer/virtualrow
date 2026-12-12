// #1139 FR3 (D1 recommended: "drift to a stop, rest metres off course") —
// during a structured rest the PM5 keeps counting metres while the boat on
// the course drifts to a stop. The tracker maps PM5 metres to course metres.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { createRestCourseTracker } from '../../lib/domain/restCourseDistance';
import {
  restDriftDistance,
  restYawRad,
  restYawRecoveryRad,
  REST_DECAY_TIME_CONSTANT_SEC,
  REST_YAW_MAX_RAD,
} from '../../lib/domain/restBoatSpeed';

/** Feed samples every `dt` seconds at a constant PM5 speed, resting on [restFrom, restTo). */
function row(opts: { seconds: number; dt: number; speed: number; restFrom: number; restTo: number }) {
  const tracker = createRestCourseTracker();
  const out: { t: number; pm: number; course: number; rest: number }[] = [];
  for (let t = 0; t <= opts.seconds + 1e-9; t += opts.dt) {
    const pm = opts.speed * t;
    const resting = t >= opts.restFrom && t < opts.restTo;
    const r = tracker.update(pm, t, resting);
    out.push({ t, pm, course: r.courseDistance, rest: r.restDistance });
  }
  return out;
}

describe('restDriftDistance', () => {
  it('is the integral of the exponential drift and tends to v0·τ', () => {
    expect(restDriftDistance(5, 0)).toBe(0);
    expect(restDriftDistance(5, 1e6)).toBeCloseTo(5 * REST_DECAY_TIME_CONSTANT_SEC, 6);
    expect(restDriftDistance(0, 3)).toBe(0);
  });
});

describe('createRestCourseTracker', () => {
  it('passes PM5 metres through untouched with no rest', () => {
    const samples = row({ seconds: 60, dt: 0.5, speed: 4, restFrom: Infinity, restTo: Infinity });
    for (const s of samples) {
      expect(s.course).toBeCloseTo(s.pm, 9);
      expect(s.rest).toBe(0);
    }
  });

  it('AC: boat speed is 0 within 5 s of a rest starting, while the PM5 keeps counting', () => {
    const samples = row({ seconds: 80, dt: 0.25, speed: 4, restFrom: 20, restTo: 80 });
    const at = (t: number) => samples.find((s) => Math.abs(s.t - t) < 1e-6)!;
    // Course speed between 5 s and 6 s into the rest, in m/s.
    const v = at(26).course - at(25).course;
    expect(v).toBeLessThan(0.04); // < 1 % of 4 m/s
    // The PM5 metres kept going and are counted as rest.
    expect(at(60).pm - at(20).pm).toBeCloseTo(160, 6);
    expect(at(60).rest).toBeGreaterThan(150);
  });

  it('resumes at PM5 speed after the rest, offset by the excluded rest metres', () => {
    const samples = row({ seconds: 100, dt: 0.5, speed: 4, restFrom: 20, restTo: 50 });
    const last = samples[samples.length - 1]!;
    const after = samples.find((s) => s.t === 60)!;
    expect(last.course - after.course).toBeCloseTo(4 * 40, 6);
    expect(last.pm - last.course).toBeCloseTo(last.rest, 6);
  });

  it('law: course metres never decrease, never exceed PM5 metres, and course + rest = PM5', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            dt: fc.double({ min: 0.05, max: 2, noNaN: true }),
            dd: fc.double({ min: 0, max: 15, noNaN: true }),
            resting: fc.boolean(),
          }),
          { minLength: 1, maxLength: 200 },
        ),
        (steps) => {
          const tracker = createRestCourseTracker();
          let t = 0;
          let pm = 0;
          let prev = 0;
          for (const s of steps) {
            t += s.dt;
            pm += s.dd;
            const r = tracker.update(pm, t, s.resting);
            expect(r.courseDistance).toBeGreaterThanOrEqual(prev - 1e-9);
            expect(r.courseDistance).toBeLessThanOrEqual(pm + 1e-9);
            expect(r.courseDistance + r.restDistance).toBeCloseTo(pm, 6);
            prev = r.courseDistance;
          }
        },
      ),
    );
  });

  it('a PM5 distance that goes backward is a new row: the tracker resets', () => {
    const tracker = createRestCourseTracker();
    tracker.update(100, 10, false);
    tracker.update(200, 20, true);
    const r = tracker.update(5, 1, false);
    expect(r.courseDistance).toBe(5);
    expect(r.restDistance).toBe(0);
  });
});

describe('#1139 FR3 — the boat turns slightly while it rests', () => {
  it('eases from straight to REST_YAW_MAX_RAD and back once work resumes', () => {
    expect(restYawRad(0)).toBe(0);
    expect(restYawRad(60)).toBeCloseTo(REST_YAW_MAX_RAD, 6);
    expect(REST_YAW_MAX_RAD).toBeLessThan(0.2); // "slightly": under ~11°
    expect(restYawRecoveryRad(REST_YAW_MAX_RAD, 0)).toBeCloseTo(REST_YAW_MAX_RAD, 9);
    expect(restYawRecoveryRad(REST_YAW_MAX_RAD, 10)).toBeLessThan(0.001);
  });

  it('law: yaw stays within [0, REST_YAW_MAX_RAD] and grows monotonically into the rest', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 600, noNaN: true }), fc.double({ min: 0, max: 5, noNaN: true }), (t, dt) => {
        const a = restYawRad(t);
        const b = restYawRad(t + dt);
        expect(a).toBeGreaterThanOrEqual(0);
        expect(b).toBeLessThanOrEqual(REST_YAW_MAX_RAD + 1e-12);
        expect(b).toBeGreaterThanOrEqual(a - 1e-12);
        expect(restYawRecoveryRad(a, dt)).toBeLessThanOrEqual(a + 1e-12);
      }),
    );
  });
});
