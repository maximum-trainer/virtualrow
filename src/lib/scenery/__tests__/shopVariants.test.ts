import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SHOP_VARIANTS, shopVariantId } from '../shopVariants';

describe('shop-variants', () => {
  it('splits the small shops about evenly over the base and its two variants', () => {
    const counts = new Map<string, number>();
    for (let id = 0; id < 3000; id += 1) {
      const v = shopVariantId('d-osm-commercial-small', id);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect([...counts.keys()].sort()).toEqual(['d-osm-commercial-small', ...SHOP_VARIANTS.map((s) => `d-osm-commercial-small-${s}`)].sort());
    for (const c of counts.values()) expect(c / 3000).toBeGreaterThan(0.28);
  });

  it('leaves every other model alone and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(shopVariantId('d-osm-commercial-medium', id)).toBe('d-osm-commercial-medium');
        expect(shopVariantId('d-osm-commercial-small', id)).toBe(shopVariantId('d-osm-commercial-small', id));
      }),
    );
  });
});
