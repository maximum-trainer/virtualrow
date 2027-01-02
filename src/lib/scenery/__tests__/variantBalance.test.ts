// `variant-balance` — the three-storey block's variants, applied in the
// kit's order, each end near an equal share, so none outnumbers the rest.
import { describe, expect, it } from 'vitest';
import { orielVariantId } from '../orielFronts';
import { crossGableId } from '../houseCrossgables';
import { houseBalconyId } from '../houseBalconies';
import { filantId } from '../balconFilant';
import { houseDormerId } from '../houseDormers';
import { houseShopId } from '../houseShops';
import { blockOrielId } from '../blockOriels';
import { turretId } from '../cornerTurrets';
import { ironworkId } from '../ironBalconies';
import { masonryCommercialId } from '../masonryCommercial';
import { commercialLoftId } from '../commercialLofts';

const chain = (base: string, id: number): string => houseShopId(houseDormerId(filantId(houseBalconyId(crossGableId(orielVariantId(base, id), id), id), id), id), id);

describe('variant-balance', () => {
  it.each(['d-osm-residential-medium-gable', 'd-osm-residential-medium-mansard', 'd-osm-residential-medium'])('keeps every variant of %s within a tenth of an even split', (base) => {
    const counts = new Map<string, number>();
    const n = 6000;
    for (let id = 0; id < n; id += 1) {
      const v = chain(base, id);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    const even = 1 / counts.size;
    for (const c of counts.values()) expect(Math.abs(c / n - even)).toBeLessThan(0.1);
    expect(Math.max(...counts.values()) / n).toBeLessThan(0.3);
    // `balcon-filant` splits the balconies two ways: one form more.
    expect(counts.has(`${base}-filant`)).toBe(true);
  });

  it.each(['d-osm-residential-large-hip', 'd-osm-residential-large-mansard'])('splits %s over oriels with and without balconies, iron balconies, shops, turrets and plain, none above 26 %%', (base) => {
    const counts = new Map<string, number>();
    for (let id = 0; id < 6000; id += 1) {
      const v = turretId(houseShopId(ironworkId(blockOrielId(base, id), id), id), id);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    for (const c of counts.values()) expect(c / 6000).toBeGreaterThan(0.07);
    expect(Math.max(...counts.values()) / 6000).toBeLessThan(0.26);
  });

  it('splits the four-storey commercial block about a third each over masonry, lofts and plain', () => {
    const counts = new Map<string, number>();
    for (let id = 0; id < 6000; id += 1) {
      const v = commercialLoftId(masonryCommercialId('d-osm-commercial-medium', id), id);
      counts.set(v, (counts.get(v) ?? 0) + 1);
    }
    expect(counts.size).toBe(3);
    for (const c of counts.values()) expect(Math.abs(c / 6000 - 1 / 3)).toBeLessThan(0.06);
  });
});
