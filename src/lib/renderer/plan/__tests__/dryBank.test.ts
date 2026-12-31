import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FIGURE_DRY_SEARCH_M, FIGURE_SHORE_CLEARANCE_M, dryBankOffset } from '../dryBank';

describe('dryBankOffset', () => {
  it('keeps a figure where it is when no water is near', () => {
    expect(dryBankOffset(() => false, 14)).toBe(14);
  });

  it('steps a figure out past drawn water that covers its path', () => {
    const out = dryBankOffset((o) => o < 30, 14)!;
    expect(out).toBeGreaterThanOrEqual(30 + FIGURE_SHORE_CLEARANCE_M - 0.5);
    expect(out).toBeLessThanOrEqual(30 + FIGURE_SHORE_CLEARANCE_M + 0.5);
  });

  it('gives null when there is no land within the search', () => {
    expect(dryBankOffset((o) => o < 14 + FIGURE_DRY_SEARCH_M + 5, 14)).toBeNull();
  });

  it('Law: the answer is never closer than asked, and has clear dry ground on its water side', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 60, noNaN: true }), fc.double({ min: 1, max: 100, noNaN: true }), (shore, from) => {
        const wet = (o: number) => o < shore;
        const out = dryBankOffset(wet, from);
        if (out === null) return shore > from + FIGURE_DRY_SEARCH_M - FIGURE_SHORE_CLEARANCE_M;
        if (out < from - 1e-9) return false;
        for (let o = out - FIGURE_SHORE_CLEARANCE_M; o <= out; o += 0.25) if (wet(o)) return false;
        return true;
      }),
    );
  });
});
