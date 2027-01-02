import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { MORE_DORMER_SHARE, ROW_DORMER_SHARE, hasRowDormers, moreDormerId, rowDormerId } from '../rowDormers';

describe('rowDormers (row-dormers)', () => {
  it('dormers about its share of the small home\'s gabled rows', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => rowDormerId('d-osm-residential-small-x3-d2', i));
    const share = ids.filter((id) => id.endsWith('-dormers')).length / ids.length;
    expect(share).toBeGreaterThan(ROW_DORMER_SHARE - 0.04);
    expect(share).toBeLessThan(ROW_DORMER_SHARE + 0.04);
  });

  it('leaves every other model alone: single homes, other roofs, other kits', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-small', 'd-osm-residential-small-x1', 'd-osm-residential-small-x3-d2-hip', 'd-osm-house-small-x3', 'd-osm-residential-small-x3-porch'), fc.integer(), (asset, id) => {
        expect(hasRowDormers(asset)).toBe(false);
        expect(rowDormerId(asset, id)).toBe(asset);
      }),
    );
  });

  it('dormers more of the rows under `more-dormers`, half of them with the shed dormer', () => {
    const ids = Array.from({ length: 4000 }, (_, i) => moreDormerId('d-osm-residential-small-x3-d2', i));
    const gabled = ids.filter((id) => id.endsWith('-dormers')).length / ids.length;
    const sheds = ids.filter((id) => id.endsWith('-sheds')).length / ids.length;
    expect(Math.abs(gabled + sheds - MORE_DORMER_SHARE)).toBeLessThan(0.04);
    expect(Math.abs(gabled - sheds)).toBeLessThan(0.05);
  });

  it('leaves every other model alone under `more-dormers` too', () => {
    fc.assert(fc.property(fc.constantFrom('d-osm-residential-small', 'd-osm-house-small-x3', 'd-osm-residential-small-x3-porch'), fc.integer(), (asset, id) => moreDormerId(asset, id) === asset));
  });
});
