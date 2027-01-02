// `fire-escapes` — cast-iron fire escapes on the backs of New England's flat blocks.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { FIRE_ESCAPE_BASES, FIRE_ESCAPE_CLIMATES, FIRE_ESCAPE_ID, FIRE_ESCAPE_SHARE, fireEscapeFor } from '../fireEscapes';

describe('fire-escapes', () => {
  it('hangs one on about its share of the flat seven-storey blocks, stably per building', () => {
    for (const base of FIRE_ESCAPE_BASES) {
      const got = Array.from({ length: 3000 }, (_, id) => fireEscapeFor(base, id, 9, 7, 1));
      expect(got.filter((f) => f !== null).length / 3000).toBeCloseTo(FIRE_ESCAPE_SHARE, 1);
      expect(Array.from({ length: 3000 }, (_, id) => fireEscapeFor(base, id, 9, 7, 1))).toEqual(got);
    }
  });

  it('stands against the back wall, inside the wall length, at the block height', () => {
    fc.assert(
      fc.property(fc.nat(), fc.double({ min: 6, max: 30, noNaN: true }), fc.double({ min: 5, max: 12, noNaN: true }), fc.double({ min: 0.6, max: 1.6, noNaN: true }), (id, halfAlong, halfAcross, scaleY) => {
        const f = fireEscapeFor('d-osm-residential-large', id, halfAlong, halfAcross, scaleY);
        if (f === null) return;
        expect(f.across).toBeCloseTo(halfAcross - 0.2, 6);
        expect(Math.abs(f.along) + 2.6).toBeLessThanOrEqual(halfAlong + 1e-9);
        expect(f.scaleY).toBe(scaleY);
      }),
    );
  });

  it('skips a wall too short for it, the stepped and pitched blocks, and anything else', () => {
    expect(Array.from({ length: 200 }, (_, id) => fireEscapeFor('d-osm-residential-large', id, 3, 7, 1)).every((f) => f === null)).toBe(true);
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-large-setback', 'd-osm-residential-large-hip', 'd-osm-residential-medium', 'd-osm-commercial-large'), fc.nat(), (base, id) => fireEscapeFor(base, id, 9, 7, 1) === null),
    );
  });

  it('is New England only, and names one kit piece', () => {
    expect([...FIRE_ESCAPE_CLIMATES]).toEqual(['na-east']);
    expect(FIRE_ESCAPE_ID).toBe('d-osm-fire-escape');
  });
});
