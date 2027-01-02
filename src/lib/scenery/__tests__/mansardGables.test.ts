import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MANSARD_GABLE_SHARE, mansardGableId } from '../mansardGables';

describe('mansardGables (mansard-gables)', () => {
  it('gables about its share of the plain and the shop-fronted mansard blocks', () => {
    for (const base of ['d-osm-residential-large-mansard', 'd-osm-residential-large-mansard-shop']) {
      const ids = Array.from({ length: 4000 }, (_, i) => mansardGableId(base, i));
      const share = ids.filter((id) => id === `${base}-gable`).length / ids.length;
      expect(Math.abs(share - MANSARD_GABLE_SHARE)).toBeLessThan(0.04);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large-mansard-turret', 'd-osm-residential-large-hip', 'd-osm-residential-medium-mansard', 'd-osm-residential-large'), fc.integer(), (asset, id) => {
        expect(mansardGableId(asset, id)).toBe(asset);
      }),
    );
  });
});
