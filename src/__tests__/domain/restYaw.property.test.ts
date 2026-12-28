// #1139 FR3 — while it rests the boat turns slightly off the course line.
// (D1, the maintainer 12-12: the boat keeps following PM5 metres through a rest.)

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { restYawRad, restYawRecoveryRad, REST_YAW_MAX_RAD } from '../../lib/domain/restBoatSpeed';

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
