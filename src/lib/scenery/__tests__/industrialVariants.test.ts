import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { INDUSTRIAL_VARIANTS, INDUSTRIAL_VARIANT_SHARE, industrialMaterialCode, industrialVariantId } from '../industrialVariants';

describe('industrial-variants', () => {
  it.each(Object.entries(INDUSTRIAL_VARIANTS))('turns about its share of %s into the %s', (base, suffix) => {
    let n = 0;
    for (let id = 0; id < 3000; id += 1) if (industrialVariantId(base, id) === `${base}-${suffix}`) n += 1;
    expect(n / 3000).toBeCloseTo(INDUSTRIAL_VARIANT_SHARE, 1);
  });

  it('never touches another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(industrialVariantId('d-osm-industrial-large', id)).toBe('d-osm-industrial-large');
        expect(industrialVariantId('d-osm-commercial-small', id)).toBe('d-osm-commercial-small');
        expect(industrialVariantId('d-osm-industrial-small', id)).toBe(industrialVariantId('d-osm-industrial-small', id));
      }),
    );
  });

  it('gives only the warehouse its own material code', () => {
    expect(industrialMaterialCode('d-osm-industrial-medium-warehouse')).not.toBeNull();
    expect(industrialMaterialCode('d-osm-industrial-medium')).toBeNull();
    expect(industrialMaterialCode('d-osm-industrial-small-sawtooth')).toBeNull();
  });
});
