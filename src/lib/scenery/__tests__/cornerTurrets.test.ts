import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { TURRET_BASES, TURRET_SHARE, turretId } from '../cornerTurrets';

describe('corner-turrets', () => {
  it('crowns 60 % of what the oriels and shops leave, so the pitched block splits about evenly', () => {
    expect(TURRET_SHARE).toBe(0.6);
  });

  it('raises a turret on about its share of the plain pitched seven-storey blocks', () => {
    expect([...TURRET_BASES].sort()).toEqual(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard']);
    for (const base of TURRET_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (turretId(base, id) === `${base}-turret`) n += 1;
      expect(n / 3000).toBeCloseTo(TURRET_SHARE, 1);
    }
  });

  it('never touches a variant or another model, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(turretId('d-osm-residential-large-mansard-oriel', id)).toBe('d-osm-residential-large-mansard-oriel');
        expect(turretId('d-osm-residential-large', id)).toBe('d-osm-residential-large');
        expect(turretId('d-osm-residential-large-hip', id)).toBe(turretId('d-osm-residential-large-hip', id));
      }),
    );
  });
});
