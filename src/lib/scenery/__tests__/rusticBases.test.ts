// `rusticated-bases` — the Gründerzeit base on the plain three-storey house.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RUSTIC_BASES, RUSTIC_CLIMATES, RUSTIC_SHARE, rusticId } from '../rusticBases';

describe('rusticated-bases', () => {
  it('dresses about its share of the plain mansard and gabled houses, stably per building', () => {
    expect([...RUSTIC_BASES].sort()).toEqual(['d-osm-residential-medium-gable', 'd-osm-residential-medium-mansard']);
    for (const base of RUSTIC_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => rusticId(base, id));
      expect(ids.filter((v) => v === `${base}-rustic`).length / 4000).toBeCloseTo(RUSTIC_SHARE, 1);
      expect(Array.from({ length: 4000 }, (_, id) => rusticId(base, id))).toEqual(ids);
    }
  });

  it('is a central European form, not New England or the Mediterranean', () => {
    expect([...RUSTIC_CLIMATES].sort()).toEqual(['continental', 'oceanic']);
  });

  it('never touches a variant or another model', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('d-osm-residential-medium-mansard-oriel', 'd-osm-residential-medium-gable-shop', 'd-osm-residential-medium', 'd-osm-residential-large'),
        fc.nat(),
        (base, id) => rusticId(base, id) === base,
      ),
    );
  });
});
