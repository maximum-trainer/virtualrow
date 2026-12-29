import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { boatFloatMotion } from '../boatFloat';
import { PUPPET_BLADE_CLEARANCE_M, PUPPET_BLADE_DEPTH_M } from '../oarBlade';

const phase = fc.double({ min: 0, max: 0.9999, noNaN: true });
const amp = fc.double({ min: 0, max: 1, noNaN: true });
const time = fc.double({ min: 0, max: 7200, noNaN: true });

describe('boatFloatMotion', () => {
  it('law: never swamps the hull, never lifts a working blade out or drags a free one', () => {
    fc.assert(
      fc.property(phase, amp, time, (p, a, t) => {
        const m = boatFloatMotion(p, a, t);
        // The bow or stern dips less than the 12 cm of freeboard, with room for waves.
        expect(Math.abs(m.pitchRad) * 4.1 + Math.abs(m.heaveMetres)).toBeLessThan(0.07);
        // The spoons are 2.5 m out.
        const spoon = Math.abs(m.balanceRollRad) * 2.5 + Math.abs(m.heaveMetres);
        if (a === 1) expect(spoon).toBeLessThan(p < 0.5 ? PUPPET_BLADE_DEPTH_M : PUPPET_BLADE_CLEARANCE_M);
      }),
    );
  });

  it('puts the stern down at the catch and the bow down at the finish', () => {
    expect(boatFloatMotion(0, 1, 0).pitchRad).toBeLessThan(0); // negative = bow up
    expect(boatFloatMotion(0.5, 1, 0).pitchRad).toBeGreaterThan(0);
  });

  it('keeps moving a little at rest', () => {
    const a = boatFloatMotion(0, 0, 1);
    const b = boatFloatMotion(0, 0, 2);
    expect(a.balanceRollRad).not.toBeCloseTo(b.balanceRollRad, 5);
  });

  it('law: a small step in time or phase is a small step of the hull', () => {
    fc.assert(
      fc.property(phase, amp, time, (p, a, t) => {
        const m = boatFloatMotion(p, a, t);
        const n = boatFloatMotion((p + 1e-3) % 1, a, t + 1 / 60);
        expect(Math.abs(m.balanceRollRad - n.balanceRollRad)).toBeLessThan(0.001);
        expect(Math.abs(m.heaveMetres - n.heaveMetres)).toBeLessThan(0.001);
      }),
    );
  });
});
