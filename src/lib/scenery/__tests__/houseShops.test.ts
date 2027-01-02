import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HOUSE_SHOP_BASES, HOUSE_SHOP_SHARE, houseShopId } from '../houseShops';

describe('house-shops', () => {
  it('puts a shop in about its share of the plain three-storey blocks', () => {
    for (const base of HOUSE_SHOP_BASES) {
      const ids = Array.from({ length: 3000 }, (_, id) => houseShopId(base, id));
      expect(ids.filter((v) => v === `${base}-shop`).length / 3000).toBeCloseTo(HOUSE_SHOP_SHARE, 1);
    }
  });

  it('covers the pitched seven-storey blocks, not the flat slab or a block with bay windows', () => {
    expect(HOUSE_SHOP_BASES.has('d-osm-residential-large-mansard')).toBe(true);
    expect(HOUSE_SHOP_BASES.has('d-osm-residential-large')).toBe(false);
    expect(HOUSE_SHOP_BASES.has('d-osm-residential-large-hip-oriel')).toBe(false);
  });

  it('leaves a varied block or house, or another model, alone', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-balconies', 'd-osm-residential-medium-low-balconies', 'd-osm-commercial-small'), fc.nat(), (other, id) => {
        expect(houseShopId(other, id)).toBe(other);
      }),
    );
  });
});
