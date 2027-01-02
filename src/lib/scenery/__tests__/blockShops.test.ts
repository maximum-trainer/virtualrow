import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { BLOCK_SHOP_BASES, BLOCK_SHOP_SHARE, blockShopId } from '../blockShops';

describe('block-shops', () => {
  it('opens shops in about its share of the flat seven-storey blocks, plain or with balconies', () => {
    expect(BLOCK_SHOP_SHARE).toBe(0.4);
    expect([...BLOCK_SHOP_BASES]).toEqual(['d-osm-residential-large', 'd-osm-residential-large-balconies']);
    for (const base of BLOCK_SHOP_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (blockShopId(base, id) === `${base}-shop`) n += 1;
      expect(n / 3000).toBeCloseTo(BLOCK_SHOP_SHARE, 1);
    }
  });

  it('leaves every other block alone', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        for (const other of ['d-osm-residential-large-ribbons', 'd-osm-residential-large-setback', 'd-osm-residential-large-hip']) expect(blockShopId(other, id)).toBe(other);
      }),
    );
  });
});
