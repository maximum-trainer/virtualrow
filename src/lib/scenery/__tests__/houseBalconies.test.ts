// `house-balconies` — the three-storey block with balconies on its front.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HOUSE_BALCONY_BASES, HOUSE_BALCONY_SHARE, houseBalconyId } from '../houseBalconies';
import { buildingSpecToKitInstances } from '../buildingKit';
import type { FootprintLookup } from '../sceneryFootprints';

describe('houseBalconyId', () => {
  it('gives about its share of each base balconies, stably per building', () => {
    for (const base of HOUSE_BALCONY_BASES) {
      const ids = Array.from({ length: 4000 }, (_, id) => houseBalconyId(base, id));
      expect(ids.filter((v) => v === `${base}-balconies`).length / 4000).toBeCloseTo(HOUSE_BALCONY_SHARE, 1);
      expect(Array.from({ length: 4000 }, (_, id) => houseBalconyId(base, id))).toEqual(ids);
    }
  });

  it('leaves an oriel, cross-gabled, flat-roofed or large model as it is', () => {
    fc.assert(
      fc.property(
        fc.constantFrom('d-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-mansard-cross', 'd-osm-residential-medium-flat', 'd-osm-residential-large'),
        fc.nat(),
        (base, id) => houseBalconyId(base, id) === base,
      ),
    );
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of HOUSE_BALCONY_BASES) expect(manifest.models[`${base}-balconies`]).toBeDefined();
  });

  it('reaches buildingKit only with the option on', () => {
    const lookup: FootprintLookup = () => ({ minX: -7, maxX: 7, minZ: -5, maxZ: 5, extentX: 14, extentZ: 10, radius: 7, centreX: 0, centreZ: 0 });
    const seen = new Set<string>();
    const off = new Set<string>();
    for (let i = 0; i < 300; i += 1) {
      const spec = { x: i * 37.1, z: i * 11.3, halfWidth: 7, halfDepth: 5, height: 12, profile: 'residential' as const, id: i };
      seen.add(buildingSpecToKitInstances(spec, lookup, { houseBalconies: true }).assetId);
      off.add(buildingSpecToKitInstances(spec, lookup, {}).assetId);
    }
    expect([...seen].some((id) => id.endsWith('-balconies'))).toBe(true);
    expect([...off].some((id) => id.endsWith('-balconies'))).toBe(false);
  });
});
