import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MASONRY_FRONTS, masonryFrontId } from '../masonryCommercial';

describe('masonryFrontId (masonry-fronts)', () => {
  it('spreads the masonry block over its three fronts, about a third each', () => {
    const ids = Array.from({ length: 3000 }, (_, i) => masonryFrontId('d-osm-commercial-medium-masonry', i));
    for (const front of ['d-osm-commercial-medium-masonry', ...MASONRY_FRONTS]) {
      const share = ids.filter((id) => id === front).length / ids.length;
      expect(share).toBeGreaterThan(0.28);
      expect(share).toBeLessThan(0.39);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(masonryFrontId('d-osm-commercial-medium', id)).toBe('d-osm-commercial-medium');
        expect(masonryFrontId('d-osm-commercial-large-masonry', id)).toBe('d-osm-commercial-large-masonry');
      }),
    );
  });
});
