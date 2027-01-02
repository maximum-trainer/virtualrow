import { describe, expect, it } from 'vitest';
import { LARGE_BLOCK_PITCHED, PITCHED_BLOCKS_ROW_HIP, PITCHED_BLOCKS_SHARE, largeBlockForm } from '../regionalRoofs';

describe('pitched-blocks (regionalRoofs)', () => {
  const forms = (share: number, rowHip: number, inRow: boolean) =>
    Array.from({ length: 4000 }, (_, id) => largeBlockForm('continental', 'hip', id, undefined, 20, inRow, share, rowHip));

  it('pitches more of central Europe\'s untagged blocks', () => {
    const before = forms(LARGE_BLOCK_PITCHED.share, 0, false).filter((f) => f !== null).length / 4000;
    const after = forms(PITCHED_BLOCKS_SHARE.continental!, 0, false).filter((f) => f !== null).length / 4000;
    expect(Math.abs(after - PITCHED_BLOCKS_SHARE.continental!)).toBeLessThan(0.04);
    expect(after).toBeGreaterThan(before);
  });

  it('puts about its share of a row\'s blocks under a hip, the rest under the mansard', () => {
    const row = forms(1, PITCHED_BLOCKS_ROW_HIP, true);
    expect(Math.abs(row.filter((f) => f === 'hip').length / 4000 - PITCHED_BLOCKS_ROW_HIP)).toBeLessThan(0.04);
    expect(row.every((f) => f === 'hip' || f === 'steep')).toBe(true);
  });

  it('keeps every row under the mansard without the flag, and a flat tag flat', () => {
    expect(forms(1, 0, true).every((f) => f === 'steep')).toBe(true);
    expect(largeBlockForm('continental', 'hip', 1, 'flat', 20, true, 1, 1)).toBeNull();
  });
});
