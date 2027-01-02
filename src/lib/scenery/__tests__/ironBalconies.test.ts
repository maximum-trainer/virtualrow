import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { IRONWORK_BASES, IRONWORK_ORIEL_BASES, IRONWORK_ORIEL_SHARE, IRONWORK_SHARE, ironworkId } from '../ironBalconies';

describe('iron-balconies', () => {
  it('takes a quarter of the pitched blocks the oriels leave, before the shops', () => {
    expect(IRONWORK_SHARE).toBe(0.25);
  });

  it('hangs iron balconies on about its share of the plain pitched seven-storey blocks', () => {
    expect([...IRONWORK_BASES].sort()).toEqual(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard']);
    for (const base of IRONWORK_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (ironworkId(base, id) === `${base}-ironwork`) n += 1;
      expect(n / 3000).toBeCloseTo(IRONWORK_SHARE, 1);
    }
  });

  it('hangs the piano nobile balcony between the bays of about its share of the blocks with bays', () => {
    expect(IRONWORK_ORIEL_SHARE).toBe(0.35);
    expect([...IRONWORK_ORIEL_BASES].sort()).toEqual(['d-osm-residential-large-hip-oriel', 'd-osm-residential-large-mansard-oriel', 'd-osm-residential-large-oriel']);
    for (const base of IRONWORK_ORIEL_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (ironworkId(base, id) === `${base}-ironwork`) n += 1;
      expect(n / 3000).toBeCloseTo(IRONWORK_ORIEL_SHARE, 1);
    }
  });

  it('never touches another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(ironworkId('d-osm-residential-medium-oriel', id)).toBe('d-osm-residential-medium-oriel');
        expect(ironworkId('d-osm-residential-large', id)).toBe('d-osm-residential-large');
        expect(ironworkId('d-osm-residential-medium-mansard', id)).toBe('d-osm-residential-medium-mansard');
        expect(ironworkId('d-osm-residential-large-mansard', id)).toBe(ironworkId('d-osm-residential-large-mansard', id));
      }),
    );
  });
});
