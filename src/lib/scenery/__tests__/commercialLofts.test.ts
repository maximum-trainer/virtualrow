import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { commercialLoftId } from '../commercialLofts';
import { masonryCommercialId } from '../masonryCommercial';

describe('commercial-lofts', () => {
  it('turns about half the glass-band blocks into lofts', () => {
    let lofts = 0;
    for (let id = 0; id < 2000; id += 1) if (commercialLoftId('d-osm-commercial-medium', id) === 'd-osm-commercial-medium-loft') lofts += 1;
    expect(lofts / 2000).toBeGreaterThan(0.44);
    expect(lofts / 2000).toBeLessThan(0.56);
  });

  it('never touches a masonry block or another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(commercialLoftId('d-osm-commercial-medium-masonry', id)).toBe('d-osm-commercial-medium-masonry');
        expect(commercialLoftId('d-osm-commercial-small', id)).toBe('d-osm-commercial-small');
        expect(commercialLoftId('d-osm-commercial-medium', id)).toBe(commercialLoftId('d-osm-commercial-medium', id));
      }),
    );
  });

  it('after masonry-commercial, splits the blocks into three about evenly', () => {
    const counts = new Map<string, number>();
    for (let id = 0; id < 3000; id += 1) {
      const v = commercialLoftId(masonryCommercialId('d-osm-commercial-medium', id), id);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect(counts.size).toBe(3);
    for (const c of counts.values()) expect(c / 3000).toBeGreaterThan(0.18);
  });
});
