import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { SceneryProfile } from '../../adapters/routeEnrichmentService';
import {
  TOWN_BENCH_ID,
  TOWN_BIN_ID,
  TOWN_LAMP_ID,
  TOWN_LAMP_SPACING_M,
  isTownProfile,
  townFurnitureItems,
} from '../townFurniture';

const PROFILES: readonly SceneryProfile[] = ['forest', 'residential', 'commercial', 'farmland', 'beach', 'wetland', 'fallback'];

/** A bank of reaches: each `[length, profile]` in turn. */
const reaches = (parts: ReadonlyArray<readonly [number, SceneryProfile]>) => {
  const length = parts.reduce((a, [l]) => a + l, 0);
  const profileAt = (along: number): SceneryProfile => {
    let end = 0;
    for (const [l, p] of parts) {
      end += l;
      if (along < end) return p;
    }
    return parts[parts.length - 1]![1];
  };
  return { length, profileAt };
};

const arbBank = fc.array(fc.tuple(fc.integer({ min: 20, max: 600 }), fc.constantFrom(...PROFILES)), { minLength: 1, maxLength: 8 });

describe('townFurnitureItems (town-furniture)', () => {
  it('furnishes only a town reach: residential or commercial', () => {
    expect(isTownProfile('residential')).toBe(true);
    expect(isTownProfile('commercial')).toBe(true);
    for (const p of ['forest', 'farmland', 'beach', 'wetland', 'fallback'] as const) expect(isTownProfile(p)).toBe(false);
    fc.assert(
      fc.property(arbBank, fc.integer(), (parts, seed) => {
        const { length, profileAt } = reaches(parts);
        for (const item of townFurnitureItems(length, profileAt, seed)) {
          expect(isTownProfile(profileAt(item.alongMetres))).toBe(true);
          expect(item.alongMetres).toBeGreaterThanOrEqual(0);
          expect(item.alongMetres).toBeLessThanOrEqual(length);
        }
      }),
    );
  });

  it('puts nothing on a wild bank', () => {
    const { length, profileAt } = reaches([[2000, 'forest'], [1000, 'farmland']]);
    expect(townFurnitureItems(length, profileAt, 3)).toEqual([]);
  });

  it('lights a town reach with a lamp every 30 m or so, never closer than 27 m', () => {
    const { length, profileAt } = reaches([[1200, 'residential']]);
    const lamps = townFurnitureItems(length, profileAt, 5).filter((i) => i.id === TOWN_LAMP_ID).map((i) => i.alongMetres);
    expect(lamps.length).toBeGreaterThanOrEqual(Math.floor(1200 / TOWN_LAMP_SPACING_M) - 2);
    fc.assert(
      fc.property(arbBank, fc.integer(), (parts, seed) => {
        const { length: l, profileAt: at } = reaches(parts);
        const along = townFurnitureItems(l, at, seed).filter((i) => i.id === TOWN_LAMP_ID).map((i) => i.alongMetres);
        for (let k = 1; k < along.length; k++) expect(along[k]! - along[k - 1]!).toBeGreaterThanOrEqual(27);
      }),
    );
  });

  it('sets a bench between every third pair of lamps, and a bin beside every other bench', () => {
    const { length, profileAt } = reaches([[1800, 'commercial']]);
    const items = townFurnitureItems(length, profileAt, 9);
    const lamps = items.filter((i) => i.id === TOWN_LAMP_ID).length;
    const benches = items.filter((i) => i.id === TOWN_BENCH_ID);
    const bins = items.filter((i) => i.id === TOWN_BIN_ID);
    expect(benches.length).toBeGreaterThanOrEqual(Math.floor((lamps - 1) / 3) - 1);
    expect(benches.length).toBeLessThanOrEqual(Math.ceil((lamps - 1) / 3));
    expect(bins.length).toBe(Math.ceil(benches.length / 2));
    // A bin stands just along from its bench, not on it.
    for (const bin of bins) {
      const near = Math.min(...benches.map((b) => Math.abs(b.alongMetres - bin.alongMetres)));
      expect(near).toBeGreaterThan(1);
      expect(near).toBeLessThan(2);
    }
  });

  it('turns the bench to the water and leaves lamps and bins square to the bank', () => {
    const { length, profileAt } = reaches([[900, 'residential']]);
    for (const item of townFurnitureItems(length, profileAt, 1)) {
      expect(item.facesWater).toBe(item.id === TOWN_BENCH_ID);
    }
  });

  it('stands the lamps nearest the water, the benches behind them and the bins behind those', () => {
    const { length, profileAt } = reaches([[900, 'residential']]);
    const inset = (id: string) => townFurnitureItems(length, profileAt, 1).find((i) => i.id === id)!.insetMetres;
    expect(inset(TOWN_LAMP_ID)).toBeLessThan(inset(TOWN_BENCH_ID));
    expect(inset(TOWN_BENCH_ID)).toBeLessThan(inset(TOWN_BIN_ID));
  });

  it('is the same bank for the same seed', () => {
    fc.assert(
      fc.property(arbBank, fc.integer(), (parts, seed) => {
        const { length, profileAt } = reaches(parts);
        expect(townFurnitureItems(length, profileAt, seed)).toEqual(townFurnitureItems(length, profileAt, seed));
      }),
    );
  });
});
