import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ROOF_GARDEN_BASES, ROOF_GARDEN_SHARE, roofGardenId } from '../roofGardens';

describe('roof-gardens', () => {
  it('plants the terrace of about its share of the set-back blocks', () => {
    expect(ROOF_GARDEN_SHARE).toBe(0.45);
    expect([...ROOF_GARDEN_BASES]).toEqual(['d-osm-residential-large-setback']);
    let n = 0;
    for (let id = 0; id < 3000; id += 1) if (roofGardenId('d-osm-residential-large-setback', id) === 'd-osm-residential-large-setback-garden') n += 1;
    expect(n / 3000).toBeCloseTo(ROOF_GARDEN_SHARE, 1);
  });

  it('never touches another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(roofGardenId('d-osm-residential-large', id)).toBe('d-osm-residential-large');
        expect(roofGardenId('d-osm-residential-large-balconies', id)).toBe('d-osm-residential-large-balconies');
        expect(roofGardenId('d-osm-residential-large-setback', id)).toBe(roofGardenId('d-osm-residential-large-setback', id));
      }),
    );
  });
});
