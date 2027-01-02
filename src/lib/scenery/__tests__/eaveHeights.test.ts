import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { EAVE_WALL_FOR_BAND, eaveHeight } from '../eaveHeights';

describe('eaveHeights (eave-heights)', () => {
  it('stands a one-storey cottage of 3 m at nearly its own size', () => {
    expect(eaveHeight(3, 5.5, EAVE_WALL_FOR_BAND.small) / 5.5).toBeCloseTo(3 / 3.2, 6);
  });

  it('law: never shorter than given, never past the model below its height, unchanged above it', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.5, max: 60, noNaN: true }), fc.double({ min: 3, max: 30, noNaN: true }), fc.double({ min: 0.3, max: 0.95, noNaN: true }), (h, full, wallShare) => {
        const e = eaveHeight(h, full, full * wallShare);
        expect(e).toBeGreaterThanOrEqual(h - 1e-9);
        if (h < full) expect(e).toBeLessThanOrEqual(full + 1e-9);
        else expect(e).toBe(h);
      }),
    );
  });
});
