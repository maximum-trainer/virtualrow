import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HOUSE_TURRET_BASES, HOUSE_TURRET_SHARE, houseTurretId } from '../houseTurrets';

describe('houseTurrets (house-turrets)', () => {
  it('raises a corner turret on about its share of each block', () => {
    for (const base of HOUSE_TURRET_BASES) {
      const ids = Array.from({ length: 4000 }, (_, i) => houseTurretId(base, i));
      const share = ids.filter((id) => id === `${base}-turret`).length / ids.length;
      expect(share).toBeGreaterThan(HOUSE_TURRET_SHARE - 0.03);
      expect(share).toBeLessThan(HOUSE_TURRET_SHARE + 0.03);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(houseTurretId('d-osm-residential-medium', id)).toBe('d-osm-residential-medium');
        expect(houseTurretId('d-osm-residential-medium-gable-cross', id)).toBe('d-osm-residential-medium-gable-cross');
      }),
    );
  });
});
