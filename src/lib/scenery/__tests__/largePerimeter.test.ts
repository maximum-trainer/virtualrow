import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LARGE_PERIMETER_MAX, perimeterCell } from '../largePerimeter';

describe('largePerimeter (large-perimeter)', () => {
  it('keeps every cell of a grid two deep', () => {
    for (let k = 0; k < 4; k += 1) for (let r = 0; r < 2; r += 1) expect(perimeterCell(k, r, 4, 2)).toBe(true);
  });

  it('leaves the courtyard of a four by four block open', () => {
    let kept = 0;
    for (let k = 0; k < 4; k += 1) for (let r = 0; r < 4; r += 1) if (perimeterCell(k, r, 4, 4)) kept += 1;
    expect(kept).toBe(12);
    expect(perimeterCell(1, 2, 4, 4)).toBe(false);
  });

  it('never keeps more than twenty copies (six a side round the edge)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: LARGE_PERIMETER_MAX }), fc.integer({ min: 1, max: LARGE_PERIMETER_MAX }), (a, d) => {
        let kept = 0;
        for (let k = 0; k < a; k += 1) for (let r = 0; r < d; r += 1) if (perimeterCell(k, r, a, d)) kept += 1;
        expect(kept).toBeLessThanOrEqual(20);
        expect(kept).toBe(a * d - Math.max(0, a - 2) * Math.max(0, d - 2));
      }),
    );
  });
});
