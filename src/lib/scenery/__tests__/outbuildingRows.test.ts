import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { OUTBUILDING_ROW_MAX, OUTBUILDING_ROW_STRETCH, outbuildingRowCount } from '../outbuildingRows';
import { buildingSpecToKitInstances, type BuildingSpec } from '../buildingKit';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';

describe('outbuilding-rows (outbuildingRowCount)', () => {
  it('keeps one model up to half again its length, then stands a row', () => {
    expect(outbuildingRowCount(1)).toBe(1);
    expect(outbuildingRowCount(OUTBUILDING_ROW_STRETCH)).toBe(1);
    expect(outbuildingRowCount(2.8)).toBe(2);
    expect(outbuildingRowCount(3.4)).toBe(3);
    expect(outbuildingRowCount(40)).toBe(OUTBUILDING_ROW_MAX);
  });

  it('law: no copy is stretched past the bound unless the row is full', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.05, max: 50, noNaN: true }), (rel) => {
        const n = outbuildingRowCount(rel);
        expect(n).toBeGreaterThanOrEqual(1);
        expect(n).toBeLessThanOrEqual(OUTBUILDING_ROW_MAX);
        if (n < OUTBUILDING_ROW_MAX) expect(rel / n).toBeLessThanOrEqual(OUTBUILDING_ROW_STRETCH + 1e-9);
      }),
    );
  });
});

describe('outbuilding-rows in the kit (buildingSpecToKitInstances)', () => {
  // A long riverside boathouse of a rowing club: 56 m by 14 m, 6 m high.
  const boathouse: BuildingSpec = { x: 0, z: 0, halfWidth: 28, halfDepth: 7, height: 6, tagKind: 'boathouse', id: 4711 };
  const options = { institutions: 'mediterranean' as const, rowVariety: true, osmTerraces: true };
  const lookup = BUILT_IN_FOOTPRINT_LOOKUP;
  const boats = (rows: boolean) => {
    const out = buildingSpecToKitInstances(boathouse, lookup, { ...options, outbuildingRows: rows });
    expect(out.assetId).toMatch(/boathouse/);
    return out.instances.map((i) => ({ assetId: i.variantId ?? out.assetId, instance: i }));
  };

  it('stretches one boathouse along a long footprint without the flag', () => {
    expect(boats(false)).toHaveLength(1);
  });

  it('stands the same boathouse again along it with the flag, each less stretched', () => {
    const one = boats(false)[0]!;
    const row = boats(true);
    expect(row.length).toBeGreaterThan(1);
    expect(new Set(row.map((b) => b.assetId))).toEqual(new Set([one.assetId]));
    for (const b of row) expect(b.instance.scaleXZ[0] / b.instance.scaleY).toBeLessThanOrEqual((OUTBUILDING_ROW_STRETCH + 0.01) * 1.04);
  });
});
