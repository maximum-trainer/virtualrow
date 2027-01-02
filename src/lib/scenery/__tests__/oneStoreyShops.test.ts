import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ONE_STOREY_BASE, ONE_STOREY_IDS, ONE_STOREY_MAX_M, oneStoreyShopId } from '../oneStoreyShops';

describe('oneStoreyShops (one-storey-shops)', () => {
  it('draws a 3 m shop one storey high', () => {
    expect(ONE_STOREY_IDS).toContain(oneStoreyShopId(ONE_STOREY_BASE, 3, 1));
  });

  it('keeps the two-storey shop for a 5.5 m one, and any other model', () => {
    expect(oneStoreyShopId(ONE_STOREY_BASE, 5.5, 1)).toBeNull();
    expect(oneStoreyShopId('d-osm-commercial-small-awning', 3, 1)).toBeNull();
    expect(oneStoreyShopId(ONE_STOREY_BASE, 0, 1)).toBeNull();
  });

  it('switches at one height, the same for every shop', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.1, max: 30, noNaN: true }), fc.integer(), (h, id) => {
        expect(oneStoreyShopId(ONE_STOREY_BASE, h, id) !== null).toBe(h < ONE_STOREY_MAX_M);
      }),
    );
  });

  it('spreads them over all four fronts', () => {
    const ids = new Set(Array.from({ length: 64 }, (_, i) => oneStoreyShopId(ONE_STOREY_BASE, 3, i)));
    expect(ids).toEqual(new Set(ONE_STOREY_IDS));
  });
});
