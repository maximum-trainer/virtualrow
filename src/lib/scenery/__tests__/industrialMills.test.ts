import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MILL_BASE, MILL_SHARE, millId, millMaterialCode } from '../industrialMills';

describe('industrialMills (industrial-mills)', () => {
  it('turns about its share of the large works into mills', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => millId(MILL_BASE, i));
    expect(Math.abs(ids.filter((id) => id.endsWith('-mill')).length / ids.length - MILL_SHARE)).toBeLessThan(0.04);
  });

  it('law: every other model is left alone, and only a mill takes the brick code', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-industrial-medium', 'd-osm-industrial-small', 'd-osm-commercial-large'), fc.integer(), (asset, id) => {
        expect(millId(asset, id)).toBe(asset);
        expect(millMaterialCode(asset)).toBeNull();
      }),
    );
    expect(millMaterialCode('d-osm-industrial-large-mill')).not.toBeNull();
  });
});
