import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BANK_STRIP_METRES, bankFootingAt } from '../bankFooting';
import { BANK_LIFT_METRES } from '../../renderer/plan/bankStrip';
import { BANK_RELIEF_RAMP_METRES } from '../../renderer/plan/bankRelief';

// A straight 1 km course along +x, water 20 m either side, banks 2 m high.
const footing = bankFootingAt({ course: [[0, 0], [1000, 0]], lengthM: 1000, halfWidthAt: () => 20, reliefAt: () => 2 });

describe('bankFootingAt', () => {
  it('stands on the bank at its relief height, past the ramp', () => {
    expect(footing(500, 20 + 30)).toBeCloseTo(BANK_LIFT_METRES + 2, 6);
    expect(footing(500, -(20 + 30))).toBeCloseTo(BANK_LIFT_METRES + 2, 6);
  });

  it('climbs the ramp from the waterline', () => {
    expect(footing(500, 20)).toBeCloseTo(BANK_LIFT_METRES, 6);
    const mid = footing(500, 20 + BANK_RELIEF_RAMP_METRES / 2);
    expect(mid).toBeGreaterThan(BANK_LIFT_METRES);
    expect(mid).toBeLessThan(BANK_LIFT_METRES + 2);
  });

  it('takes the water-side edge of something that reaches towards the water', () => {
    expect(footing(500, 20 + 8, 8)).toBeCloseTo(BANK_LIFT_METRES, 6);
    expect(footing(500, 20 + 30, 8)).toBeCloseTo(BANK_LIFT_METRES + 2, 6);
  });

  it('lifts nothing on the water or past the bank strip', () => {
    expect(footing(500, 10)).toBe(0);
    expect(footing(500, 20 + BANK_STRIP_METRES + 5)).toBe(0);
  });

  it('never stands above the relief nor below the water (property)', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1000, noNaN: true }), fc.double({ min: -150, max: 150, noNaN: true }), fc.double({ min: 0, max: 20, noNaN: true }), (x, z, reach) => {
        const y = footing(x, z, reach);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(BANK_LIFT_METRES + 2 + 1e-9);
      }),
    );
  });
});
