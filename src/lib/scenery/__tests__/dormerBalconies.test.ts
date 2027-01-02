import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DORMER_BALCONY_BASES, DORMER_BALCONY_SHARE, dormerBalconyId } from '../dormerBalconies';
import { houseDormerId } from '../houseDormers';

describe('dormer-balconies', () => {
  it('hangs balconies under the dormers of about its share of the three-storey blocks with dormers', () => {
    expect(DORMER_BALCONY_SHARE).toBe(0.4);
    expect([...DORMER_BALCONY_BASES].sort()).toEqual(['d-osm-residential-medium', 'd-osm-residential-medium-gable']);
    for (const base of DORMER_BALCONY_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (dormerBalconyId(`${base}-dormers`, id) === `${base}-dormers-balconies`) n += 1;
      expect(n / 3000).toBeCloseTo(DORMER_BALCONY_SHARE, 1);
    }
  });

  it('only ever turns a dormered block into one, never a plain one or a two-storey house', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(dormerBalconyId('d-osm-residential-medium', id)).toBe('d-osm-residential-medium');
        expect(dormerBalconyId('d-osm-residential-medium-low-dormers', id)).toBe('d-osm-residential-medium-low-dormers');
        expect(dormerBalconyId('d-osm-residential-medium-balconies', id)).toBe('d-osm-residential-medium-balconies');
        const d = houseDormerId('d-osm-residential-medium-gable', id);
        expect([d, 'd-osm-residential-medium-gable-dormers-balconies']).toContain(dormerBalconyId(d, id));
      }),
    );
  });
});
