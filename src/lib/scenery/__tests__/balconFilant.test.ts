import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FILANT_BASES, FILANT_SHARE, filantId } from '../balconFilant';
import { houseBalconyId } from '../houseBalconies';

describe('balcon-filant', () => {
  it('runs one balcony across the front of about its share of the balconied three-storey blocks', () => {
    expect(FILANT_SHARE).toBe(0.4);
    expect([...FILANT_BASES].sort()).toEqual(['d-osm-residential-medium', 'd-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);
    for (const base of FILANT_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (filantId(`${base}-balconies`, id) === `${base}-filant`) n += 1;
      expect(n / 3000).toBeCloseTo(FILANT_SHARE, 1);
    }
  });

  it('only ever turns a balconied block into one, never a plain one or a two-storey house', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(filantId('d-osm-residential-medium', id)).toBe('d-osm-residential-medium');
        expect(filantId('d-osm-residential-medium-low-balconies', id)).toBe('d-osm-residential-medium-low-balconies');
        expect(filantId('d-osm-residential-medium-gable-dormers', id)).toBe('d-osm-residential-medium-gable-dormers');
        const b = houseBalconyId('d-osm-residential-medium-gable', id);
        expect([b, 'd-osm-residential-medium-gable-filant']).toContain(filantId(b, id));
      }),
    );
  });
});
