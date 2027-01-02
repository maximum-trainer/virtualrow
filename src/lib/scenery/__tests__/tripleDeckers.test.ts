import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { DECKER_BASES, DECKER_CLIMATES, DECKER_SHARE, deckerId } from '../tripleDeckers';

describe('triple-deckers', () => {
  it('stacks porches on about its share of the plain two- and three-storey blocks', () => {
    expect([...DECKER_BASES].sort()).toEqual([
      'd-osm-residential-medium',
      'd-osm-residential-medium-gable',
      'd-osm-residential-medium-gable-low',
      'd-osm-residential-medium-low',
    ]);
    for (const base of DECKER_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (deckerId(base, id) === `${base}-decker`) n += 1;
      expect(n / 3000).toBeCloseTo(DECKER_SHARE, 1);
    }
  });

  it('only in New England and the Great Lakes', () => {
    expect([...DECKER_CLIMATES]).toEqual(['na-east']);
  });

  it('never touches a variant or another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(deckerId('d-osm-residential-medium-gable-low-shop', id)).toBe('d-osm-residential-medium-gable-low-shop');
        expect(deckerId('d-osm-residential-medium-mansard', id)).toBe('d-osm-residential-medium-mansard');
        expect(deckerId('d-osm-residential-medium', id)).toBe(deckerId('d-osm-residential-medium', id));
      }),
    );
  });
});
