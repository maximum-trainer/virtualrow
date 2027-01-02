import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { CORNICE_BASES, CORNICE_SHARE, corniceId } from '../corniceFronts';

describe('corniceFronts (cornice-fronts)', () => {
  it('turns about its share of each mansard house into a cornice front', () => {
    for (const base of CORNICE_BASES) {
      const ids = Array.from({ length: 4000 }, (_, i) => corniceId(base, i));
      expect(Math.abs(ids.filter((v) => v === `${base}-cornice`).length / ids.length - CORNICE_SHARE)).toBeLessThan(0.04);
    }
  });

  it('law: every other model is left alone', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-medium', 'd-osm-residential-medium-mansard-low', 'd-osm-residential-large-mansard'), fc.integer(), (asset, id) => {
        expect(corniceId(asset, id)).toBe(asset);
      }),
    );
  });
});
