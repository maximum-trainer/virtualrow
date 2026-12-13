import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { cadenceForPace, kcalPerHourFromPower, powerFromPace } from '../../lib/domain/concept2';

describe('#1140 powerFromPace', () => {
  it('matches the acceptance scenario: 2:00/500m → 203 W (±1)', () => {
    expect(powerFromPace(120)).toBeGreaterThanOrEqual(202);
    expect(powerFromPace(120)).toBeLessThanOrEqual(204);
  });

  it('is zero at or below zero pace', () => {
    expect(powerFromPace(0)).toBe(0);
    expect(powerFromPace(-1)).toBe(0);
    expect(powerFromPace(Number.NaN)).toBe(0);
    expect(powerFromPace(Number.POSITIVE_INFINITY)).toBe(0);
  });

  it('matches the Concept2 formula at common split paces', () => {
    // 1:30 / 500 m → 2.8 × (500/90)^3 ≈ 480 W
    expect(powerFromPace(90)).toBeGreaterThanOrEqual(479);
    expect(powerFromPace(90)).toBeLessThanOrEqual(481);
    // 2:30 / 500 m → 2.8 × (500/150)^3 ≈ 104 W
    expect(powerFromPace(150)).toBeGreaterThanOrEqual(103);
    expect(powerFromPace(150)).toBeLessThanOrEqual(105);
  });

  it('is strictly decreasing with pace (faster pace → more watts)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 60, max: 300, noNaN: true }),
        fc.double({ min: 1, max: 60, noNaN: true }),
        (pace, delta) => {
          const faster = powerFromPace(pace);
          const slower = powerFromPace(pace + delta);
          expect(faster).toBeGreaterThanOrEqual(slower);
        },
      ),
    );
  });
});

describe('#1140 kcalPerHourFromPower', () => {
  it('matches the acceptance scenario: 203 W for 60 min → 998 kcal (±5)', () => {
    // kcal/h = (4 × 203) / 1.1639 + 300 = 697.83 + 300 = 997.83 → 998
    const kcalPerHour = kcalPerHourFromPower(203);
    expect(Math.round(kcalPerHour)).toBe(998);
  });

  it('returns the resting term alone at or below zero watts', () => {
    expect(kcalPerHourFromPower(0)).toBe(300);
    expect(kcalPerHourFromPower(-10)).toBe(300);
  });

  it('is zero for non-finite watts', () => {
    expect(kcalPerHourFromPower(Number.NaN)).toBe(0);
  });

  it('is strictly increasing with power', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 600, noNaN: true }),
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        (watts, delta) => {
          expect(kcalPerHourFromPower(watts + delta)).toBeGreaterThan(kcalPerHourFromPower(watts));
        },
      ),
    );
  });
});

describe('#1140 cadenceForPace', () => {
  it('matches the pinned pace boat at 1:45 (105 s/500m) → 30 spm', () => {
    expect(cadenceForPace(105)).toBe(30);
  });

  it('returns 36 at or below a 1:30 split', () => {
    expect(cadenceForPace(90)).toBe(36);
    expect(cadenceForPace(60)).toBe(36);
  });

  it('returns 24 at a 2:00 split and 18 at a 3:00 split', () => {
    expect(cadenceForPace(120)).toBe(24);
    expect(cadenceForPace(180)).toBe(18);
  });

  it('caps at 18 past a 3:00 split', () => {
    expect(cadenceForPace(240)).toBe(18);
  });

  it('is monotonically non-increasing with pace', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 60, max: 300, noNaN: true }),
        fc.double({ min: 0.1, max: 100, noNaN: true }),
        (pace, delta) => {
          expect(cadenceForPace(pace)).toBeGreaterThanOrEqual(cadenceForPace(pace + delta));
        },
      ),
    );
  });

  it('is zero at or below zero pace', () => {
    expect(cadenceForPace(0)).toBe(0);
    expect(cadenceForPace(-10)).toBe(0);
    expect(cadenceForPace(Number.NaN)).toBe(0);
  });
});
