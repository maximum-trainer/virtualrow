import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { ROOF_CLUTTER_SHARE, ROOF_DECKS, ROOF_MIN_HALF_ACROSS_M, ROOF_PLANTS, roofClutterFor } from '../roofClutter';
import { SCENERY_FOOTPRINTS } from '../sceneryFootprints.generated';

describe('roofClutterFor (roof-clutter)', () => {
  it('puts something on about ROOF_CLUTTER_SHARE of the flat blocks, all three pieces in use', () => {
    const seen = new Set<string>();
    let n = 0;
    for (let id = 0; id < 2000; id += 1) {
      const r = roofClutterFor('d-osm-residential-large', id, 15, 8, 1);
      if (r) {
        n += 1;
        seen.add(r.plant);
      }
    }
    expect(n / 2000).toBeGreaterThan(ROOF_CLUTTER_SHARE - 0.05);
    expect(n / 2000).toBeLessThan(ROOF_CLUTTER_SHARE + 0.05);
    expect(seen).toEqual(new Set(ROOF_PLANTS));
  });

  it('leaves pitched, unlisted and narrow roofs bare', () => {
    for (let id = 0; id < 200; id += 1) {
      expect(roofClutterFor('d-osm-residential-large-hip', id, 15, 8, 1)).toBeNull();
      expect(roofClutterFor('d-osm-house-small', id, 15, 8, 1)).toBeNull();
      expect(roofClutterFor('d-osm-residential-large', id, 15, ROOF_MIN_HALF_ACROSS_M - 0.1, 1)).toBeNull();
    }
  });

  it('keeps the piece on the roof, at the deck as the block is stretched', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...Object.keys(ROOF_DECKS)),
        fc.integer({ min: 0, max: 0x7fffffff }),
        fc.double({ min: 6, max: 40, noNaN: true }),
        fc.double({ min: 4.5, max: 20, noNaN: true }),
        fc.double({ min: 0.6, max: 3, noNaN: true }),
        (assetId, id, halfAlong, halfAcross, scaleY) => {
          const r = roofClutterFor(assetId, id, halfAlong, halfAcross, scaleY);
          if (!r) return;
          const fp = SCENERY_FOOTPRINTS[r.plant]!;
          // The piece's farthest corner from its origin, either way round.
          const reachX = Math.max(-fp.minX, fp.maxX);
          const reachZ = Math.max(-fp.minZ, fp.maxZ);
          expect(Math.abs(r.along) + reachX).toBeLessThanOrEqual(halfAlong + 0.3);
          expect(Math.abs(r.across) + reachZ).toBeLessThanOrEqual(halfAcross + 0.3);
          expect(r.lift).toBeCloseTo(ROOF_DECKS[assetId]! * scaleY, 9);
        },
      ),
    );
  });

  it('ships a footprint for every piece', () => {
    for (const id of ROOF_PLANTS) expect(SCENERY_FOOTPRINTS[id]).toBeDefined();
  });
});
