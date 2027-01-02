import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { OUTBUILDING_IDS, OUTBUILDING_MAX_M2, TAGGED_OUTBUILDING_MAX_M2, outbuildingFor } from '../outbuildings';

describe('outbuildings (outbuildings)', () => {
  it('draws a garage for a garage, a shed for a shed', () => {
    expect(outbuildingFor(18, 'garage', 'industrial', 1)).toBe('d-osm-outbuilding-garage');
    expect(outbuildingFor(50, 'garages', 'industrial', 1)).toBe('d-osm-outbuilding-garage');
    expect(outbuildingFor(9, 'shed', 'industrial', 1)).toBe('d-osm-outbuilding-shed');
  });

  it('draws a garden house (a Laube) as the board shed, never a garage, as large as allotments allow', () => {
    // Hamburg's Alster at Eppendorf: 255 allotment houses of 20 to 40 m², half of them drawn as garages.
    for (let id = 0; id < 64; id++) {
      for (const area of [12, 24, 29, 39, 55]) expect(outbuildingFor(area, 'allotment_house', 'residential', id)).toBe('d-osm-outbuilding-shed');
    }
    expect(outbuildingFor(80, 'allotment_house', 'residential', 1)).toBeNull();
  });

  it('law: a home lot under the bound is an outbuilding, at or over it never', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 400, noNaN: true }), fc.constantFrom('residential', 'house'), fc.integer(), (area, profile, id) => {
        const out = outbuildingFor(area, undefined, profile, id);
        if (area < OUTBUILDING_MAX_M2) expect(OUTBUILDING_IDS).toContain(out);
        else expect(out).toBeNull();
      }),
    );
  });

  it('law: shops, works and big tagged garages keep their kit building', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 400, noNaN: true }), fc.constantFrom('commercial', 'industrial', 'civic'), fc.integer(), (area, profile, id) => {
        expect(outbuildingFor(area, undefined, profile, id)).toBeNull();
        if (area >= TAGGED_OUTBUILDING_MAX_M2) expect(outbuildingFor(area, 'garage', profile, id)).toBeNull();
      }),
    );
  });
});
