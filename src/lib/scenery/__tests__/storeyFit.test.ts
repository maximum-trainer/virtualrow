// `storey-fit` — a low single home draws the two-storey house, not the three-storey one squashed.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STOREY_LOW_BASES, STOREY_LOW_H, STOREY_LOW_MAX_M, storeyLowId } from '../storeyFit';
import { buildingSpecToKitInstances } from '../buildingKit';
import type { FootprintLookup } from '../sceneryFootprints';

describe('storeyLowId', () => {
  it('takes the two-storey sibling for a single plain home below the threshold only', () => {
    fc.assert(
      fc.property(fc.constantFrom(...STOREY_LOW_BASES), fc.double({ min: 0.5, max: 30, noNaN: true }), fc.boolean(), (base, h, single) => {
        const id = storeyLowId(base, h, single);
        expect(id).toBe(single && h < STOREY_LOW_MAX_M ? `${base}-low` : null);
      }),
    );
  });

  it('leaves variants and other models as they are', () => {
    for (const id of ['d-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-flat', 'd-osm-residential-large', 'd-osm-house-medium']) {
      expect(storeyLowId(id, 8, true)).toBeNull();
    }
  });

  it('splits two from three storeys at the geometric mean of their heights', () => {
    expect(STOREY_LOW_MAX_M).toBeCloseTo(Math.sqrt(STOREY_LOW_H * 13), 6);
    expect(STOREY_LOW_MAX_M).toBeGreaterThan(11);
    expect(STOREY_LOW_MAX_M).toBeLessThan(12);
  });

  it('names models the kit ships', () => {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), 'public/assets/scenery/manifest.json'), 'utf8')) as { models: Record<string, unknown> };
    for (const base of STOREY_LOW_BASES) expect(manifest.models[`${base}-low`]).toBeDefined();
  });

  it('draws a low home with the two-storey house, scaled from its own height, through buildingKit', () => {
    const lookup: FootprintLookup = () => ({ minX: -7, maxX: 7, minZ: -5, maxZ: 5, extentX: 14, extentZ: 10, radius: 7, centreX: 0, centreZ: 0 });
    const spec = { x: 3, z: 4, halfWidth: 7, halfDepth: 5, height: 9, profile: 'residential' as const, id: 77 };
    const on = buildingSpecToKitInstances(spec, lookup, { storeyFit: true });
    const off = buildingSpecToKitInstances(spec, lookup, {});
    expect(on.assetId).toBe('d-osm-residential-medium-low');
    expect(on.instances[0]!.scaleY).toBeCloseTo(9 / STOREY_LOW_H, 6);
    expect(off.assetId).toBe('d-osm-residential-medium');
    expect(off.instances[0]!.scaleY).toBeCloseTo(9 / 13, 6);
    // A long low footprint repeats the house: each copy is two storeys, rowVariety or not.
    const row = buildingSpecToKitInstances({ ...spec, halfWidth: 30 }, lookup, { storeyFit: true, terraces: true, rowVariety: true });
    expect(row.instances.length).toBeGreaterThan(1);
    expect(row.assetId).toBe('d-osm-residential-medium-low');
    for (const inst of row.instances) expect(inst.variantId ?? row.assetId).toBe('d-osm-residential-medium-low');
    // With house-balconies and house-dormers, some two-storey houses take balconies, some
    // dormers, never both and never a three-storey variant.
    const seen = new Set<string>();
    for (let i = 0; i < 300; i += 1) seen.add(buildingSpecToKitInstances({ ...spec, id: i }, lookup, { storeyFit: true, houseDormers: true, oriels: true, houseBalconies: true }).assetId);
    expect(seen).toEqual(new Set(['d-osm-residential-medium-low', 'd-osm-residential-medium-low-dormers', 'd-osm-residential-medium-low-balconies']));
    // With house-shops, some of those still plain keep a shop below.
    const shops = new Set<string>();
    for (let i = 0; i < 300; i += 1) shops.add(buildingSpecToKitInstances({ ...spec, id: i }, lookup, { storeyFit: true, houseDormers: true, houseBalconies: true, houseShops: true }).assetId);
    expect(shops.has('d-osm-residential-medium-low-shop')).toBe(true);
    expect([...shops].some((id) => /-(balconies|dormers)-shop$/.test(id))).toBe(false);
    // A taller home keeps the three-storey house.
    expect(buildingSpecToKitInstances({ ...spec, height: 13 }, lookup, { storeyFit: true }).assetId).toBe('d-osm-residential-medium');
  });
});
