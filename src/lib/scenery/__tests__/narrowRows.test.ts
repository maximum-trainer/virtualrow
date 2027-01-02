import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { NARROW_ROW_IDS, NARROW_ROW_MAX, NARROW_ROW_SHARE, narrowRowCount, narrowRowId, narrowRowTakes } from '../narrowRows';

describe('narrowRows (narrow-rows)', () => {
  it('stands as many row houses as fit at the row\'s scale', () => {
    expect(narrowRowCount(21, 3.6, 1)).toBe(6);
  });

  it('law: at least two, at most the cap, and each house within a third of its own width', () => {
    fc.assert(
      fc.property(fc.double({ min: 7, max: 60, noNaN: true }), fc.double({ min: 0.6, max: 1.6, noNaN: true }), (halfAlong, s) => {
        const n = narrowRowCount(halfAlong, 3.6, s);
        expect(n).toBeGreaterThanOrEqual(2);
        expect(n).toBeLessThanOrEqual(NARROW_ROW_MAX);
        if (n > 2 && n < NARROW_ROW_MAX) expect(Math.abs(halfAlong / (3.6 * s * n) - 1)).toBeLessThan(0.34);
      }),
    );
  });

  it('takes about its share of the rows', () => {
    const n = Array.from({ length: 4000 }, (_, i) => narrowRowTakes(i)).filter(Boolean).length;
    expect(Math.abs(n / 4000 - NARROW_ROW_SHARE)).toBeLessThan(0.04);
  });

  it('mixes all four row houses', () => {
    const ids = new Set(Array.from({ length: 80 }, (_, i) => narrowRowId(i)));
    expect([...ids].sort()).toEqual([...NARROW_ROW_IDS].sort());
  });
});
