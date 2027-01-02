import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { chooseTerrace, terraceFootprint, terraceId, terraceOf } from '../osmTerraces';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';

// `osm-terraces`: an OSM building is the kit model stretched to its
// footprint, so a long footprint drew a 0.9 m window as a 3 m slot. A long
// one now takes two or three of the model side by side, each stretched less.
describe('osm-terraces', () => {
  it('reads a terrace id as its kit building and count, and nothing else', () => {
    expect(terraceOf('d-osm-residential-small-x2')).toEqual({ kit: 'd-osm-residential-small', count: 2, rows: 1 });
    expect(terraceOf('d-osm-apartments-medium-x3')).toEqual({ kit: 'd-osm-apartments-medium', count: 3, rows: 1 });
    expect(terraceOf('d-osm-house-small-x1-d2')).toEqual({ kit: 'd-osm-house-small', count: 1, rows: 2 });
    expect(terraceOf('d-osm-house-small-x1')).toBeNull();
    expect(terraceOf('d-osm-residential-small')).toBeNull();
    expect(terraceOf('d-osm-church-large-x2')).toBeNull();
    expect(terraceOf('d-osm-house-small-x4')).toBeNull();
    // `regional-roofs`: a gabled row under another roof form is the same row.
    expect(terraceOf('d-osm-residential-small-x2-d2-hip')).toEqual({ kit: 'd-osm-residential-small', count: 2, rows: 2 });
    expect(terraceOf('d-osm-house-small-x3-steep')).toEqual({ kit: 'd-osm-house-small', count: 3, rows: 1 });
    expect(terraceOf('d-osm-house-small-x3-flat')).toBeNull();
    // `more-dormers`: a row with shed dormers is its own row, served from the terraces folder.
    expect(terraceOf('d-osm-residential-small-x2-d2-sheds')).toEqual({ kit: 'd-osm-residential-small', count: 2, rows: 2 });
    expect(terraceOf('d-osm-residential-small-x3-sheds')).toEqual({ kit: 'd-osm-residential-small', count: 3, rows: 1 });
  });

  it('gives a terrace its kit building\'s footprint, as many times as long', () => {
    const kit = BUILT_IN_FOOTPRINT_LOOKUP('d-osm-house-small')!;
    const fp = terraceFootprint(kit, 3);
    expect(fp.extentX).toBeCloseTo(kit.extentX * 3);
    expect(fp.minX).toBeCloseTo(kit.minX * 3);
    expect(fp.maxX).toBeCloseTo(kit.maxX * 3);
    expect(fp.extentZ).toBe(kit.extentZ);
    expect(fp.radius).toBeCloseTo(Math.max(kit.extentX * 3, kit.extentZ) / 2);
    // Every consumer (draw distance, culling, clearance) finds it by id.
    expect(BUILT_IN_FOOTPRINT_LOOKUP('d-osm-house-small-x3')).toEqual(fp);
    // Two rows deep: as deep again.
    const deep = BUILT_IN_FOOTPRINT_LOOKUP('d-osm-house-small-x2-d2')!;
    expect(deep.extentX).toBeCloseTo(kit.extentX * 2);
    expect(deep.extentZ).toBeCloseTo(kit.extentZ * 2);
  });

  it('names a terrace the way the build does, and one house by its kit id', () => {
    expect(terraceId('d-osm-house-small', 3, 1)).toBe('d-osm-house-small-x3');
    expect(terraceId('d-osm-house-small', 2, 2)).toBe('d-osm-house-small-x2-d2');
    expect(terraceId('d-osm-house-small', 1, 1)).toBe('d-osm-house-small');
    for (const count of [1, 2, 3]) for (const rows of [1, 2]) {
      const id = terraceId('d-osm-house-small', count, rows);
      expect(terraceOf(id) ?? { kit: id, count: 1, rows: 1 }).toEqual({ kit: 'd-osm-house-small', count, rows });
    }
  });

  it('keeps one building where it is about as wide as the model, and picks the count nearest the stretch', () => {
    expect(chooseTerrace(1, 1)).toEqual({ count: 1, rows: 1, turn: false });
    expect(chooseTerrace(1.3, 1)).toEqual({ count: 1, rows: 1, turn: false });
    expect(chooseTerrace(2, 1)).toEqual({ count: 2, rows: 1, turn: false });
    expect(chooseTerrace(3.5, 1)).toEqual({ count: 3, rows: 1, turn: false });
    // Long the other way: the model turns a quarter so the row runs along it.
    expect(chooseTerrace(1, 3)).toEqual({ count: 3, rows: 1, turn: true });
    // Long and deep: a row of three, two rows back to back.
    expect(chooseTerrace(3, 2)).toEqual({ count: 3, rows: 2, turn: false });
    // A repeated kit building may stand four long and three deep.
    expect(chooseTerrace(4, 3, 4, 3)).toEqual({ count: 4, rows: 3, turn: false });
  });

  it('never stretches a building further than the model alone would', () => {
    fc.assert(
      fc.property(fc.double({ min: 0.25, max: 8, noNaN: true }), fc.double({ min: 0.25, max: 8, noNaN: true }), fc.boolean(), (sx, sz, repeated) => {
        const { count, rows, turn } = repeated ? chooseTerrace(sx, sz, 4, 3) : chooseTerrace(sx, sz);
        expect(count).toBeLessThanOrEqual(repeated ? 4 : 3);
        expect(rows).toBeLessThanOrEqual(repeated ? 3 : 2);
        const along = (turn ? sz : sx) / count;
        const across = (turn ? sx : sz) / rows;
        const worst = (a: number, b: number) => Math.max(Math.abs(Math.log(a)), Math.abs(Math.log(b)));
        expect(worst(along, across)).toBeLessThanOrEqual(worst(sx, sz) + 1e-9);
      }),
    );
  });
});

describe('chooseTerrace with the model\'s aspect (terrace-turn-fit)', () => {
  it('stands a 12 m by 8 m shop three times down a 35 m side, not seven', () => {
    // A 44 m by 35 m footprint, the shop at 0.6 of its height: half-extents over the model's.
    const aspect = 6.1 / 4.14;
    const row = chooseTerrace(22.2 / 6.1 / 0.6, 17.7 / 4.14 / 0.6, 7, 5, aspect);
    const along = row.turn ? 17.7 / (6.1 * 0.6 * row.count) : 22.2 / (6.1 * 0.6 * row.count);
    const across = row.turn ? 22.2 / (4.14 * 0.6 * row.rows) : 17.7 / (4.14 * 0.6 * row.rows);
    expect(Math.max(Math.abs(Math.log(along)), Math.abs(Math.log(across)))).toBeLessThan(0.4);
  });

  it('law: the chosen row\'s worse axis, measured truly, is never worse than with a square model', () => {
    const misfit = (s: number): number => Math.abs(Math.log(s));
    const worst = (sx: number, sz: number, k: number, r: { count: number; rows: number; turn: boolean }): number =>
      r.turn ? Math.max(misfit(sz / k / r.count), misfit((sx * k) / r.rows)) : Math.max(misfit(sx / r.count), misfit(sz / r.rows));
    fc.assert(
      fc.property(fc.double({ min: 0.3, max: 8, noNaN: true }), fc.double({ min: 0.3, max: 8, noNaN: true }), fc.double({ min: 0.5, max: 2, noNaN: true }), (sx, sz, k) => {
        expect(worst(sx, sz, k, chooseTerrace(sx, sz, 7, 5, k))).toBeLessThanOrEqual(worst(sx, sz, k, chooseTerrace(sx, sz, 7, 5)) + 1e-9);
      }),
    );
  });
});
