import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BLOCK_FACADES, BLOCK_FACADE_BASE, BLOCK_FACADE_SHARE, blockFacadeId } from '../blockFacades';

describe('blockFacades (block-facades)', () => {
  it('gives about a quarter of the flat blocks another front, each of the three', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => blockFacadeId(BLOCK_FACADE_BASE, i));
    const taken = ids.filter((id) => id !== BLOCK_FACADE_BASE);
    expect(taken.length / ids.length).toBeGreaterThan(BLOCK_FACADE_SHARE - 0.04);
    expect(taken.length / ids.length).toBeLessThan(BLOCK_FACADE_SHARE + 0.04);
    expect(new Set(taken)).toEqual(new Set(BLOCK_FACADES.map((f) => `${BLOCK_FACADE_BASE}-${f}`)));
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(blockFacadeId('d-osm-residential-large-hip', id)).toBe('d-osm-residential-large-hip');
        expect(blockFacadeId('d-osm-residential-medium', id)).toBe('d-osm-residential-medium');
      }),
    );
  });
});
