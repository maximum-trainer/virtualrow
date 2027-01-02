import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LOFT_FRONTS, loftFrontId } from '../commercialLofts';

describe('loftFrontId (loft-fronts)', () => {
  it('spreads the loft over its three fronts, about a third each', () => {
    const ids = Array.from({ length: 3000 }, (_, i) => loftFrontId('d-osm-commercial-medium-loft', i));
    for (const front of ['d-osm-commercial-medium-loft', ...LOFT_FRONTS]) {
      const share = ids.filter((id) => id === front).length / ids.length;
      expect(share).toBeGreaterThan(0.28);
      expect(share).toBeLessThan(0.39);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(loftFrontId('d-osm-commercial-medium', id)).toBe('d-osm-commercial-medium');
        expect(loftFrontId('d-osm-commercial-medium-masonry', id)).toBe('d-osm-commercial-medium-masonry');
      }),
    );
  });
});
