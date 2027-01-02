import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SHOP_FRONT_BASES, SHOP_FRONT_SHARE, shopFrontId } from '../shopFronts';

describe('shop-fronts', () => {
  it('gives about its share of every small shop look a new front, the two in equal parts', () => {
    expect(SHOP_FRONT_SHARE).toBe(0.4);
    expect([...SHOP_FRONT_BASES]).toEqual(['d-osm-commercial-small', 'd-osm-commercial-small-cornice', 'd-osm-commercial-small-awning']);
    for (const base of SHOP_FRONT_BASES) {
      const n = { twin: 0, 'false-front': 0 };
      for (let id = 0; id < 4000; id += 1) {
        const got = shopFrontId(base, id);
        if (got === 'd-osm-commercial-small-twin') n.twin += 1;
        else if (got === 'd-osm-commercial-small-false-front') n['false-front'] += 1;
        else expect(got).toBe(base);
      }
      expect((n.twin + n['false-front']) / 4000).toBeCloseTo(SHOP_FRONT_SHARE, 1);
      expect(n.twin / 4000).toBeCloseTo(SHOP_FRONT_SHARE / 2, 1);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(shopFrontId('d-osm-commercial-medium', id)).toBe('d-osm-commercial-medium');
        expect(shopFrontId('d-osm-residential-small', id)).toBe('d-osm-residential-small');
      }),
    );
  });
});
