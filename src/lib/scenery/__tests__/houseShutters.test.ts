import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { HOUSE_SHUTTER_BASES, HOUSE_SHUTTER_SHARE, LOW_SHUTTER_BASES, hasShutterVariant, houseShutterId } from '../houseShutters';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { housePorchId } from '../housePorches';
import { isGardenHome } from '../gardenBoundaries';

describe('house-shutters', () => {
  it('hangs shutters on about its share of the small homes, and keeps them garden homes', () => {
    for (const base of HOUSE_SHUTTER_BASES) {
      // The low hip's shutters only with `regional-architecture` (`lowHips`).
      const ids = Array.from({ length: 3000 }, (_, id) => houseShutterId(base, id, HOUSE_SHUTTER_SHARE, LOW_SHUTTER_BASES.has(base)));
      expect(ids.filter((v) => v === `${base}-shutters`).length / 3000).toBeCloseTo(HOUSE_SHUTTER_SHARE, 1);
      expect(isGardenHome(`${base}-shutters`)).toBe(true);
    }
  });

  const rows = ['', '-hip', '-steep', '-gambrel'].flatMap((form) => ['-x2', '-x3', '-x1-d2', '-x2-d2', '-x3-d2'].map((row) => `d-osm-residential-small${row}${form}`));

  it('hangs them on the New England home\'s rows too, each served from the terrace set', () => {
    for (const row of rows) {
      expect(hasShutterVariant(row), row).toBe(true);
      const ids = Array.from({ length: 3000 }, (_, id) => houseShutterId(row, id));
      expect(ids.filter((v) => v === `${row}-shutters`).length / 3000).toBeCloseTo(HOUSE_SHUTTER_SHARE, 1);
      expect(existsSync(join(process.cwd(), 'public/assets/buildings/terraces', `${row}-shutters.glb`)), `${row}-shutters`).toBe(true);
    }
  });

  it('never on a porched home or row, the house-small rows, the lone x1, or another model', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(houseShutterId(housePorchId('d-osm-residential-small', id), id).endsWith('-porch-shutters')).toBe(false);
        expect(houseShutterId('d-osm-residential-small-x2-porch', id)).toBe('d-osm-residential-small-x2-porch');
        expect(houseShutterId('d-osm-house-small-x2', id)).toBe('d-osm-house-small-x2');
        expect(houseShutterId('d-osm-residential-small-x1', id)).toBe('d-osm-residential-small-x1');
        expect(houseShutterId('d-osm-residential-small-x2-low', id)).toBe('d-osm-residential-small-x2-low');
        expect(houseShutterId('d-osm-residential-medium', id)).toBe('d-osm-residential-medium');
      }),
    );
  });
});

describe('house-shutters: regional-architecture (share and the low hip)', () => {
  it('lists the low hips among the bases, but shutters them only when asked', () => {
    expect([...LOW_SHUTTER_BASES].sort()).toEqual(['d-osm-house-small-low', 'd-osm-residential-small-low']);
    for (const base of LOW_SHUTTER_BASES) {
      expect(HOUSE_SHUTTER_BASES.has(base)).toBe(true);
      expect(existsSync(join(process.cwd(), 'public/assets/scenery/tier-d-osm', `${base}-shutters.glb`)), base).toBe(true);
    }
    fc.assert(
      fc.property(fc.constantFrom(...LOW_SHUTTER_BASES), fc.nat(), (base, id) => {
        expect(houseShutterId(base, id)).toBe(base);
        expect(hasShutterVariant(base)).toBe(false);
        expect(hasShutterVariant(base, true)).toBe(true);
      }),
    );
  });

  it('takes a share, the constant by default, and a larger share shutters a superset', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-house-small', 'd-osm-residential-small-hip', 'd-osm-residential-small-x2', 'd-osm-house-small-low'), fc.nat(), (base, id) => {
        expect(houseShutterId(base, id, HOUSE_SHUTTER_SHARE, false)).toBe(houseShutterId(base, id));
        if (houseShutterId(base, id, HOUSE_SHUTTER_SHARE, true) !== base) expect(houseShutterId(base, id, 0.6, true)).not.toBe(base);
      }),
    );
    const ids = Array.from({ length: 4000 }, (_, id) => houseShutterId('d-osm-house-small-low', id, 0.6, true));
    expect(ids.filter((v) => v.endsWith('-shutters')).length / 4000).toBeCloseTo(0.6, 1);
  });
});
