import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RISALIT_BASES, RISALIT_SHARE, risalitId } from '../blockRisalits';

describe('blockRisalits (block-risalit)', () => {
  it('gives about its share of the plain pitched blocks a risalit', () => {
    for (const base of RISALIT_BASES) {
      const n = Array.from({ length: 4000 }, (_, i) => risalitId(base, i)).filter((id) => id === `${base}-risalit`).length;
      expect(Math.abs(n / 4000 - RISALIT_SHARE)).toBeLessThan(0.04);
    }
  });

  it('leaves every other model alone, a variant already drawn included', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large', 'd-osm-residential-large-mansard-turret', 'd-osm-residential-medium-mansard', 'd-osm-commercial-large'), fc.integer(), (asset, id) => risalitId(asset, id) === asset),
    );
  });
});
