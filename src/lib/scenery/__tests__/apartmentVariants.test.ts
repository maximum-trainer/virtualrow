import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { APARTMENT_VARIANTS, apartmentVariantId } from '../apartmentVariants';

describe('apartmentVariants (apartment-variants)', () => {
  it('gives each variant and the plain block about a quarter, a quarter and a half', () => {
    for (const [base, variants] of Object.entries(APARTMENT_VARIANTS)) {
      const ids = Array.from({ length: 4000 }, (_, i) => apartmentVariantId(base, i));
      for (const v of variants) {
        const share = ids.filter((id) => id === v).length / ids.length;
        expect(share).toBeGreaterThan(0.21);
        expect(share).toBeLessThan(0.29);
      }
      expect(ids.filter((id) => id === base).length / ids.length).toBeGreaterThan(0.45);
    }
  });

  it('leaves every other model alone', () => {
    fc.assert(
      fc.property(fc.integer(), (id) => {
        expect(apartmentVariantId('d-osm-apartments-medium', id)).toBe('d-osm-apartments-medium');
        expect(apartmentVariantId('d-osm-residential-large', id)).toBe('d-osm-residential-large');
      }),
    );
  });
});
