import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { VERANDA_BASES, VERANDA_SHARE, verandaId } from '../lowVerandas';

describe('lowVerandas (low-verandas)', () => {
  it('gives about its share of each two-storey house a veranda', () => {
    for (const base of VERANDA_BASES) {
      const ids = Array.from({ length: 4000 }, (_, i) => verandaId(base, i));
      const share = ids.filter((id) => id === `${base}-veranda`).length / ids.length;
      expect(share).toBeGreaterThan(VERANDA_SHARE - 0.03);
      expect(share).toBeLessThan(VERANDA_SHARE + 0.03);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(verandaId('d-osm-residential-medium-gable', id)).toBe('d-osm-residential-medium-gable');
        expect(verandaId('d-osm-residential-medium-gable-low-oriel', id)).toBe('d-osm-residential-medium-gable-low-oriel');
      }),
    );
  });
});
