import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MANSARD_TOWER_BASE, MANSARD_TOWER_SHARE, mansardTowerId } from '../mansardTowers';

describe('mansardTowers (mansard-towers)', () => {
  it('raises a pavilion on about a fifth of the two-storey mansard houses', () => {
    const ids = Array.from({ length: 3000 }, (_, i) => mansardTowerId(MANSARD_TOWER_BASE, i));
    const share = ids.filter((id) => id === `${MANSARD_TOWER_BASE}-tower`).length / ids.length;
    expect(share).toBeGreaterThan(MANSARD_TOWER_SHARE - 0.04);
    expect(share).toBeLessThan(MANSARD_TOWER_SHARE + 0.04);
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(mansardTowerId('d-osm-residential-medium-gable-low', id)).toBe('d-osm-residential-medium-gable-low');
        expect(mansardTowerId('d-osm-residential-medium-mansard', id)).toBe('d-osm-residential-medium-mansard');
      }),
    );
  });
});
