import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { PORCH_SHUTTER_SHARE, porchShutterId } from '../porchShutters';
import { HOUSE_PORCH_BASES, housePorchId } from '../housePorches';

describe('porch-shutters', () => {
  it('hangs shutters beside the front windows of about its share of the small homes with a porch', () => {
    expect(PORCH_SHUTTER_SHARE).toBe(0.4);
    for (const base of HOUSE_PORCH_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (porchShutterId(`${base}-porch`, id) === `${base}-porch-shutters`) n += 1;
      expect(n / 3000).toBeCloseTo(PORCH_SHUTTER_SHARE, 1);
    }
  });

  it('only ever turns a single home with a porch into one, never a row or a plain home', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(porchShutterId('d-osm-residential-small', id)).toBe('d-osm-residential-small');
        expect(porchShutterId('d-osm-residential-small-x2-porch', id)).toBe('d-osm-residential-small-x2-porch');
        expect(porchShutterId('d-osm-residential-small-shutters', id)).toBe('d-osm-residential-small-shutters');
        const p = housePorchId('d-osm-house-small-hip', id);
        expect([p, 'd-osm-house-small-hip-porch-shutters']).toContain(porchShutterId(p, id));
      }),
    );
  });
});
