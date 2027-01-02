import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ARCADE_BASES, ARCADE_SHARE, houseArcadeId } from '../houseArcades';

describe('houseArcades (house-arcades)', () => {
  it('stands about its share of each block behind an arcade', () => {
    for (const base of ARCADE_BASES) {
      const ids = Array.from({ length: 4000 }, (_, i) => houseArcadeId(base, i));
      const share = ids.filter((id) => id === `${base}-arcade`).length / ids.length;
      expect(share).toBeGreaterThan(ARCADE_SHARE - 0.03);
      expect(share).toBeLessThan(ARCADE_SHARE + 0.03);
      expect(new Set(ids)).toEqual(new Set([base, `${base}-arcade`]));
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(houseArcadeId('d-osm-residential-large', id)).toBe('d-osm-residential-large');
        expect(houseArcadeId('d-osm-residential-medium-gable-cross', id)).toBe('d-osm-residential-medium-gable-cross');
      }),
    );
  });
});
