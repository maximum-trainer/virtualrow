import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MASTERS_CATEGORIES,
  adjustedSeconds,
  allowance,
  allowance1000,
  handicapLabel,
  type MastersCategory,
  type ScullClass,
} from '../../lib/domain/mastersHandicap';

// The paper's printed 1x tables (p.9, Tables 1 and 2), as seconds against
// category A of the same class.
const PUBLISHED: Record<ScullClass, Record<MastersCategory, number>> = {
  M1x: { A: 0, B: 2.18, C: 5.2, D: 8.97, E: 13.38, F: 19.35, G: 27.42, H: 38.33, I: 53.08, J: 68.37, K: 82.64, L: 99.75, M: 120.25 },
  W1x: { A: 0, B: 2.47, C: 5.89, D: 10.19, E: 15.24, F: 22.09, G: 31.37, H: 43.96, I: 61.04, J: 78.78, K: 95.38, L: 115.31, M: 139.24 },
};

describe('#1143 FR4 World Rowing masters handicaps', () => {
  it('uses the published 1x allowances as printed', () => {
    for (const cls of ['M1x', 'W1x'] as const) {
      for (const cat of MASTERS_CATEGORIES) {
        expect(allowance1000(cls, cat)).toBe(PUBLISHED[cls][cat]);
      }
    }
  });

  it('AC: with handicaps on, a category-F rower’s adjusted time is raw time minus the published F allowance', () => {
    expect(adjustedSeconds(240, 'M1x', 'F', 1000)).toBeCloseTo(240 - 19.35, 9);
    expect(adjustedSeconds(260, 'W1x', 'F', 1000)).toBeCloseTo(260 - 22.09, 9);
  });

  it('doubles the 1000 m allowance over 2,000 m and says so', () => {
    expect(allowance('M1x', 'F', 2000)).toBeCloseTo(2 * allowance1000('M1x', 'F'), 9);
    expect(handicapLabel(2000)).toContain('×2');
    expect(handicapLabel(1000)).not.toContain('×');
  });

  it('grows with each older category and never makes a time negative', () => {
    fc.assert(
      fc.property(fc.constantFrom<ScullClass>('M1x', 'W1x'), fc.double({ min: 0, max: 2000, noNaN: true }), fc.integer({ min: 100, max: 6000 }), (cls, raw, d) => {
        for (let i = 1; i < MASTERS_CATEGORIES.length; i++) {
          expect(allowance(cls, MASTERS_CATEGORIES[i]!, d)).toBeGreaterThanOrEqual(allowance(cls, MASTERS_CATEGORIES[i - 1]!, d));
        }
        for (const cat of MASTERS_CATEGORIES) expect(adjustedSeconds(raw, cls, cat, d)).toBeGreaterThanOrEqual(0);
      }),
    );
  });
});
