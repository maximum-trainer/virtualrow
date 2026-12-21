import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { TAA_SHARPEN, taaSharpen } from '../taa';

describe('taaSharpen', () => {
  it('sharpens when both taa and taa-sharpen are on', () => {
    expect(taaSharpen({ taa: true, 'taa-sharpen': true })).toBe(TAA_SHARPEN);
    expect(TAA_SHARPEN).toBeGreaterThan(0);
    expect(TAA_SHARPEN).toBeLessThanOrEqual(1);
  });

  it('is 0 unless both are on: no TAA, nothing to undo', () => {
    fc.assert(fc.property(fc.boolean(), fc.boolean(), (taa, sharpen) => {
      const s = taaSharpen({ taa, 'taa-sharpen': sharpen });
      return taa && sharpen ? s === TAA_SHARPEN : s === 0;
    }));
    expect(taaSharpen(undefined)).toBe(0);
  });
});
