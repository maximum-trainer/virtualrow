import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { NARROW_IDS, NARROW_MARGIN, narrowFrontFor } from '../narrowFronts';

describe('narrowFronts (narrow-fronts)', () => {
  it('takes the town house for a plot that squeezes the block to half its width', () => {
    // The block at 0.46 of its width; the town house nearly true.
    const n = narrowFrontFor(Math.abs(Math.log(0.46)), 0.92, 0.84, 7);
    expect(NARROW_IDS).toContain(n);
  });

  it('keeps the block where it already fits', () => {
    expect(narrowFrontFor(0.05, 2, 1, 7)).toBeNull();
  });

  // Its front stays where the block's was: a plot running the other way
  // (10 m front, 7 m deep) keeps the block rather than show a party wall.
  it('never turns the house to fit a plot that runs the other way', () => {
    expect(narrowFrontFor(Math.abs(Math.log(10 / 14)), 10 / 7, 7 / 10, 3)).toBeNull();
  });

  it('only ever fits better than the block, by the margin', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 2, noNaN: true }), fc.double({ min: 0.2, max: 5, noNaN: true }), fc.double({ min: 0.2, max: 5, noNaN: true }), fc.integer(), (block, a, b, id) => {
        const n = narrowFrontFor(block, a, b, id);
        if (!n) return;
        expect(Math.max(Math.abs(Math.log(a)), Math.abs(Math.log(b)))).toBeLessThan(block - NARROW_MARGIN);
      }),
    );
  });

  it('splits the plots between the two fronts', () => {
    const ids = new Set(Array.from({ length: 64 }, (_, i) => narrowFrontFor(1, 1, 1, i)!));
    expect(ids.size).toBe(2);
  });
});
