import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  COACH_CYCLE_S,
  COACH_MEGAPHONE_RAISED_RAD,
  COACH_MEGAPHONE_REST_RAD,
  FIGURE_GAITS,
  GAIT_SPEED_MPS,
  MAX_JOINT_RAD,
  figurePose,
  phaseStep,
  type FigureGait,
} from '../figurePose';

const gait = fc.constantFrom<FigureGait>(...FIGURE_GAITS);
const phase = fc.double({ min: -50, max: 50, noNaN: true });

describe('figurePose (#1146 FR3, rigid limbs)', () => {
  it('Law: a gait is periodic — phase and phase + 1 give the same pose', () => {
    fc.assert(
      fc.property(gait, fc.double({ min: 0, max: 0.999, noNaN: true }), fc.integer({ min: -5, max: 5 }), (g, p, k) => {
        const a = figurePose(g, p);
        const b = figurePose(g, p + k);
        for (const key of Object.keys(a) as (keyof typeof a)[]) expect(b[key]).toBeCloseTo(a[key], 6);
      }),
    );
  });

  it('Law: walking and jogging, the right side is the left side half a stride later', () => {
    fc.assert(
      fc.property(fc.constantFrom<FigureGait>('walk', 'jog', 'cycle'), phase, (g, p) => {
        const now = figurePose(g, p);
        const later = figurePose(g, p + 0.5);
        expect(later.hipL).toBeCloseTo(now.hipR, 6);
        expect(later.kneeL).toBeCloseTo(now.kneeR, 6);
        expect(later.shoulderL).toBeCloseTo(now.shoulderR, 6);
      }),
    );
  });

  it('Law: every joint stays within reach, and knees only fold backwards', () => {
    fc.assert(
      fc.property(gait, phase, (g, p) => {
        const pose = figurePose(g, p);
        for (const v of [pose.hipL, pose.hipR, pose.shoulderL, pose.shoulderR, pose.lean]) {
          expect(Math.abs(v)).toBeLessThanOrEqual(MAX_JOINT_RAD);
        }
        expect(pose.kneeL).toBeGreaterThanOrEqual(0);
        expect(pose.kneeR).toBeGreaterThanOrEqual(0);
        expect(Math.abs(pose.bob)).toBeLessThan(0.1);
      }),
    );
  });

  it('a walker swings opposite arm and leg', () => {
    const pose = figurePose('walk', 0.25);
    expect(pose.hipL).toBeGreaterThan(0.3);
    expect(pose.shoulderL).toBeLessThan(-0.2);
  });

  it('a carrier holds both arms overhead, and a cyclist reaches for the bars', () => {
    const carry = figurePose('carry', 0.3);
    expect(carry.shoulderL).toBeGreaterThan(2.8);
    expect(carry.shoulderR).toBeGreaterThan(2.8);
    expect(figurePose('cycle', 0.1).shoulderL).toBeCloseTo(0.95);
  });

  it('a stander still moves, so it reads as alive at the start', () => {
    const a = figurePose('stand', 0);
    const b = figurePose('stand', 0.2);
    expect(a.shoulderL).not.toBeCloseTo(b.shoulderL, 3);
  });

  it('reuses the out object it is given', () => {
    const out = figurePose('walk', 0);
    expect(figurePose('jog', 0.3, out)).toBe(out);
  });

  it('Law: the phase advances by distance over stride, and a stander by time', () => {
    fc.assert(
      fc.property(gait, fc.double({ min: 0, max: 1, noNaN: true }), (g, dt) => {
        const step = phaseStep(g, dt);
        expect(step).toBeGreaterThanOrEqual(0);
        if (g === 'stand') expect(step).toBeCloseTo(dt / 4, 9);
        else expect(step).toBeGreaterThan(0 * GAIT_SPEED_MPS[g] - 1e-12);
      }),
    );
  });

  it('#1324: the coach raises the megaphone toward the crew, then rests it, once every 8 s', () => {
    expect(figurePose('coach', 0.25).shoulderL).toBeCloseTo(COACH_MEGAPHONE_RAISED_RAD, 6);
    expect(figurePose('coach', 0.75).shoulderL).toBeCloseTo(COACH_MEGAPHONE_REST_RAD, 6);
    expect(phaseStep('coach', COACH_CYCLE_S)).toBeCloseTo(1, 9);
  });

  it('Law (#1324): the coach stands braced — feet planted, no stride, the megaphone arm between rest and raised', () => {
    fc.assert(
      fc.property(phase, (p) => {
        const pose = figurePose('coach', p);
        expect(Math.abs(pose.hipL)).toBeLessThan(0.1);
        expect(Math.abs(pose.hipR)).toBeLessThan(0.1);
        expect(pose.kneeL).toBeLessThan(0.2);
        expect(pose.shoulderL).toBeGreaterThanOrEqual(COACH_MEGAPHONE_REST_RAD - 1e-9);
        expect(pose.shoulderL).toBeLessThanOrEqual(COACH_MEGAPHONE_RAISED_RAD + 1e-9);
      }),
    );
  });
});
