import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { LOW_BOW_BASES, LOW_BOW_SHARE, lowBowId } from '../lowBowFronts';
import { buildingSpecToKitInstances } from '../buildingKit';
import type { FootprintLookup } from '../sceneryFootprints';

describe('low-bow-fronts', () => {
  it('bows the front of about its share of the two-storey houses', () => {
    expect(LOW_BOW_SHARE).toBe(0.3);
    expect([...LOW_BOW_BASES].sort()).toEqual(['d-osm-residential-medium-gable-low', 'd-osm-residential-medium-low', 'd-osm-residential-medium-mansard-low']);
    for (const base of LOW_BOW_BASES) {
      let n = 0;
      for (let id = 0; id < 3000; id += 1) if (lowBowId(base, id) === `${base}-oriel`) n += 1;
      expect(n / 3000).toBeCloseTo(LOW_BOW_SHARE, 1);
    }
  });

  it('never touches a three-storey block or a variant, and is stable per id', () => {
    fc.assert(
      fc.property(fc.nat(), (id) => {
        expect(lowBowId('d-osm-residential-medium-mansard', id)).toBe('d-osm-residential-medium-mansard');
        expect(lowBowId('d-osm-residential-medium-low-balconies', id)).toBe('d-osm-residential-medium-low-balconies');
        expect(lowBowId('d-osm-residential-medium-mansard-low', id)).toBe(lowBowId('d-osm-residential-medium-mansard-low', id));
      }),
    );
  });

  it('reaches a two-storey house through storey-fit, before its balconies, only with the option on', () => {
    const lookup: FootprintLookup = () => ({ minX: -7, maxX: 7, minZ: -5, maxZ: 5, extentX: 14, extentZ: 10, radius: 7, centreX: 0, centreZ: 0 });
    const seen = new Set<string>();
    const off = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      const spec = { x: i * 37.1, z: i * 11.3, halfWidth: 7, halfDepth: 5, height: 9, profile: 'residential' as const, id: i };
      seen.add(buildingSpecToKitInstances(spec, lookup, { storeyFit: true, houseBalconies: true, lowBowFronts: true }).assetId);
      off.add(buildingSpecToKitInstances(spec, lookup, { storeyFit: true, houseBalconies: true }).assetId);
    }
    expect(seen.has('d-osm-residential-medium-low-oriel')).toBe(true);
    expect(seen.has('d-osm-residential-medium-low-balconies')).toBe(true);
    expect([...seen].some((id) => id.includes('oriel-'))).toBe(false);
    expect([...off].some((id) => id.endsWith('-oriel'))).toBe(false);
  });
});
