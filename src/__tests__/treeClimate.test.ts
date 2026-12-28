// `regional-trees` — the kit trees a course plants follow its climate: an
// olive and a stone pine on the Tiber, a live oak and a palm in Texas, a
// birch in Stockholm, where every course used to plant the same English oak
// and eastern white pine.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { TREE_CLIMATES, regionalTreeIds, treeClimateFor, type TreeClimate } from '../lib/scenery/treeClimate';
import { TREE_SPECIES_MODELS } from '../lib/scene/sceneryAssets';
import { LEAF_TYPE_MODELS } from '../lib/scenery/woodlandTreePlan';

const manifest: { models: Record<string, unknown> } = JSON.parse(readFileSync(resolve(__dirname, '../../public/assets/scenery/manifest.json'), 'utf8'));
const kit = new Set(Object.keys(manifest.models));
const at = (lat: number, lng: number): TreeClimate => treeClimateFor([{ lat, lng }]);

describe('treeClimateFor', () => {
  it.each([
    ['London, the Thames', 51.48, -0.22, 'oceanic'],
    ['Amsterdam, the Bosbaan', 52.33, 4.82, 'oceanic'],
    ['Munich, Oberschleissheim', 48.25, 11.53, 'continental'],
    ['Turin, the Po', 45.06, 7.69, 'continental'],
    ['Rome, the Tiber', 41.92, 12.47, 'mediterranean'],
    ['Seville, the Guadalquivir', 37.4, -5.99, 'mediterranean'],
    ['Boston, the Charles', 42.36, -71.08, 'na-east'],
    ['Austin, Lady Bird Lake', 30.26, -97.75, 'na-south'],
    ['Sacramento, Lake Natoma', 38.64, -121.2, 'na-west'],
    ['Seattle, Lake Washington', 47.65, -122.3, 'na-pacific'],
    ['Vancouver, the Fraser', 49.2, -122.9, 'na-pacific'],
    ['Stockholm', 59.33, 18.07, 'boreal'],
    ['Singapore', 1.3, 103.8, 'tropical'],
    ['Sydney, Penrith', -33.75, 150.68, 'australia'],
    ['Melbourne, the Yarra', -37.82, 144.98, 'australia'],
    ['Perth, the Swan', -31.97, 115.86, 'australia'],
    ['Karapiro, New Zealand', -37.93, 175.53, 'other'],
    ['Tokyo, the Toda course', 35.8, 139.67, 'east-asia'],
    ['Pretoria, Roodeplaat Dam', -25.63, 28.35, 'southern-africa'],
    ['Misverstand Dam', -32.79, 18.78, 'southern-africa'],
    ['Harare, Lake Chivero (tropical)', -17.9, 30.8, 'tropical'],
    ['Shanghai, the Huangpu', 31.23, 121.47, 'east-asia'],
    ['Chungju, Tangeum Lake', 36.99, 127.93, 'east-asia'],
    ['Baghdad, the Tigris', 33.31, 44.37, 'arid'],
    ['Dubai Creek', 25.25, 55.33, 'arid'],
    ['Isfahan, the Zayanderud', 32.65, 51.67, 'arid'],
    ['Aswan, the Nile', 24.09, 32.9, 'arid'],
    ['Tigre, the Lujan', -34.42, -58.58, 'south-america'],
    ['Montevideo', -34.9, -56.16, 'south-america'],
    ['Santiago, Laguna Carén', -33.43, -70.84, 'south-america'],
    ['Delhi, the Yamuna', 28.61, 77.23, 'tropical'],
    ['Lucknow, the Gomti', 26.85, 80.95, 'tropical'],
    ['Cairo, the Nile (Mediterranean edge)', 30.04, 31.23, 'mediterranean'],
  ])('%s is %s', (_name, lat, lng, climate) => {
    expect(at(lat, lng)).toBe(climate);
  });

  it('reads the middle of the course, and has no climate without one', () => {
    expect(treeClimateFor([{ lat: 51.5, lng: -0.2 }, { lat: 41.9, lng: 12.5 }, { lat: 41.9, lng: 12.5 }])).toBe('mediterranean');
    expect(treeClimateFor([])).toBe('other');
    expect(treeClimateFor(null)).toBe('other');
    expect(treeClimateFor([{ lat: Number.NaN, lng: 0 }])).toBe('other');
  });
});

describe('regionalTreeIds', () => {
  const generic = [...new Set([...Object.values(TREE_SPECIES_MODELS).flat(), ...Object.values(LEAF_TYPE_MODELS).flat()])];

  it('plants only trees the kit has, never none, and the same every time', () => {
    fc.assert(
      fc.property(fc.constantFrom(...TREE_CLIMATES), fc.subarray(generic, { minLength: 1 }), (climate, ids) => {
        const out = regionalTreeIds(ids, climate);
        expect(out.length).toBeGreaterThan(0);
        for (const id of out) expect(kit.has(id), id).toBe(true);
        expect(new Set(out).size).toBe(out.length);
        expect(regionalTreeIds(ids, climate)).toEqual(out);
      }),
    );
  });

  it('leaves a climate it has no trees for, and an empty list, as they are', () => {
    expect(regionalTreeIds(['e04-english-oak', 'e08-scots-pine'], 'other')).toEqual(['e04-english-oak', 'e08-scots-pine']);
    expect(regionalTreeIds([], 'mediterranean')).toEqual([]);
    expect(regionalTreeIds(['f45-treeline-strip'], 'tropical')).toEqual(['f45-treeline-strip']);
  });

  it('plants the trees of the place', () => {
    expect(regionalTreeIds(['e04-english-oak'], 'mediterranean')).toContain('e29-olive');
    expect(regionalTreeIds(['e08-scots-pine', 'e07-eastern-white-pine'], 'mediterranean')).toEqual(['e28-mediterranean-stone-pine']);
    expect(regionalTreeIds(['e04-english-oak'], 'na-south')).toContain('e27-live-oak');
    expect(regionalTreeIds(['e01-london-plane'], 'na-south')).toContain('e15-palm');
    expect(regionalTreeIds(['e08-scots-pine'], 'na-east')).toEqual(['e07-eastern-white-pine']);
    expect(regionalTreeIds(['e07-eastern-white-pine'], 'oceanic')).toEqual(['e08-scots-pine']);
    expect(regionalTreeIds(['e04-english-oak'], 'boreal')).toContain('e19-silver-birch');
    expect(regionalTreeIds(['e04-english-oak'], 'tropical')).toContain('e15-palm');
    const pampa = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech'], 'south-america');
    expect(pampa).toContain('e34-river-red-gum');
    expect(pampa).not.toContain('e04-english-oak');
    const arid = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple'], 'arid');
    expect(arid).toContain('e15-palm');
    expect(arid).toContain('e29-olive');
    for (const temperate of ['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple']) expect(arid).not.toContain(temperate);
  });

  it('gives the tropics a broadleaf of their own, the rain tree, before the live oak', () => {
    const tropical = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple'], 'tropical');
    expect(tropical[0]).toBe('e32-rain-tree');
    expect(tropical).toContain('e15-palm');
    // No temperate broadleaf is left standing on the equator.
    for (const temperate of ['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple']) expect(tropical).not.toContain(temperate);
    // Nowhere else gets it.
    for (const c of TREE_CLIMATES.filter((x) => x !== 'tropical')) {
      expect(regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech'], c)).not.toContain('e32-rain-tree');
    }
  });
});

describe('the Pacific Northwest (na-pacific)', () => {
  // Seattle's four rownative courses fell in no box and drew the generic
  // English oak and London plane. A Northwest riverbank is Douglas fir with
  // bigleaf maple (the field maple stands in, yellow in autumn too).
  it('lines its banks with Douglas fir and maple', () => {
    const pacific = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e08-scots-pine', 'e07-eastern-white-pine'], 'na-pacific');
    expect(pacific[0]).toBe('e33-douglas-fir');
    expect(pacific).toContain('e20-field-maple');
    for (const european of ['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e08-scots-pine']) expect(pacific).not.toContain(european);
  });

  it('is the only climate with the fir', () => {
    for (const c of TREE_CLIMATES.filter((x) => x !== 'na-pacific')) {
      expect(regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e08-scots-pine', 'e07-eastern-white-pine'], c)).not.toContain('e33-douglas-fir');
    }
  });
});

// Australia's rivers are lined with eucalypts: the river red gum (e34),
// a pale trunk under an open grey-green crown, where every course drew the
// English oak and the London plane. The willows stay (they line the
// Yarra and the Nepean too), and so do the pines (radiata plantations).
describe('australia', () => {
  it('lines its banks with the river red gum', () => {
    const aus = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e17-horse-chestnut', 'e02-weeping-willow'], 'australia');
    expect(aus[0]).toBe('e34-river-red-gum');
    expect(aus).toContain('e02-weeping-willow');
    for (const european of ['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e17-horse-chestnut']) expect(aus).not.toContain(european);
  });

  it('is the only climate with the gum, but for southern Africa and the Rio de la Plata, which planted it', () => {
    for (const c of TREE_CLIMATES.filter((x) => x !== 'australia' && x !== 'southern-africa' && x !== 'south-america')) {
      expect(regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple', 'e18-lime-linden'], c)).not.toContain('e34-river-red-gum');
    }
  });
});

// Japan, Korea and eastern China line rivers and avenues with zelkova
// (e35, keyaki): a vase of upswept limbs where the European domes stood.
describe('east-asia', () => {
  it('lines its banks with the zelkova', () => {
    const ea = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e02-weeping-willow'], 'east-asia');
    expect(ea[0]).toBe('e35-japanese-zelkova');
    expect(ea).toContain('e02-weeping-willow');
    for (const european of ['e04-english-oak', 'e16-european-beech']) expect(ea).not.toContain(european);
  });

  it('is the only climate with the zelkova', () => {
    for (const c of TREE_CLIMATES.filter((x) => x !== 'east-asia')) {
      expect(regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple', 'e18-lime-linden'], c)).not.toContain('e35-japanese-zelkova');
    }
  });
});

// South Africa's dams and rivers: the umbrella thorn (e36), flat-topped and
// low, with the gums (e34) planted all over the country for height.
describe('southern-africa', () => {
  it('lines its banks with the umbrella thorn and the gum', () => {
    const sa = regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e02-weeping-willow'], 'southern-africa');
    expect(sa[0]).toBe('e36-umbrella-thorn');
    expect(sa).toContain('e34-river-red-gum');
    expect(sa).toContain('e02-weeping-willow');
    for (const european of ['e04-english-oak', 'e16-european-beech']) expect(sa).not.toContain(european);
  });

  it('shares the thorn only with the dry belt (Acacia tortilis grows in Arabia and the Sinai too)', () => {
    for (const c of TREE_CLIMATES.filter((x) => x !== 'southern-africa' && x !== 'arid')) {
      expect(regionalTreeIds(['e04-english-oak', 'e01-london-plane', 'e16-european-beech', 'e05-red-maple', 'e18-lime-linden'], c)).not.toContain('e36-umbrella-thorn');
    }
  });
});

// The lab's GFX_CLIMATE (`__ROWER3D_CLIMATE`): ride a recorded course as
// another climate, for the regions no recorded course is in. A test seam:
// nothing without `__PLAYWRIGHT_TESTING`, and only a climate it knows.
describe('climateOverride', () => {
  it('reads a known climate from the test seam, and nothing otherwise', async () => {
    const { climateOverride } = await import('../lib/scenery/treeClimate');
    expect(climateOverride({ __PLAYWRIGHT_TESTING: true, __ROWER3D_CLIMATE: 'australia' })).toBe('australia');
    expect(climateOverride({ __ROWER3D_CLIMATE: 'australia' })).toBeUndefined();
    expect(climateOverride({ __PLAYWRIGHT_TESTING: true, __ROWER3D_CLIMATE: 'atlantis' })).toBeUndefined();
    expect(climateOverride({ __PLAYWRIGHT_TESTING: true })).toBeUndefined();
    expect(climateOverride(undefined)).toBeUndefined();
  });
});

describe('the spruce and the bald cypress', () => {
  const generic = ['e04-english-oak', 'e01-london-plane', 'e03-lombardy-poplar', 'e08-scots-pine', 'e07-eastern-white-pine'];

  it('puts Norway spruce on boreal banks, among the birch and pine', () => {
    const boreal = regionalTreeIds(generic, 'boreal');
    expect(boreal).toContain('e37-norway-spruce');
    expect(boreal).toContain('e19-silver-birch');
    expect(boreal).toContain('e08-scots-pine');
    expect(boreal).not.toContain('e04-english-oak');
  });

  it('makes spruce one of central Europe\'s conifers', () => {
    const continental = regionalTreeIds(generic, 'continental');
    expect(continental).toContain('e37-norway-spruce');
    expect(continental).toContain('e08-scots-pine');
  });

  it('lines the US South\'s rivers with bald cypress beside the live oak', () => {
    const south = regionalTreeIds(generic, 'na-south');
    expect(south).toContain('e38-bald-cypress');
    expect(south).toContain('e27-live-oak');
    expect(south).not.toContain('e03-lombardy-poplar');
  });

  it('keeps each where it grows', () => {
    for (const c of TREE_CLIMATES) {
      const ids = regionalTreeIds(generic, c);
      expect(ids.includes('e37-norway-spruce')).toBe(c === 'boreal' || c === 'continental');
      expect(ids.includes('e38-bald-cypress')).toBe(c === 'na-south');
    }
  });
});

// The Italian cypress (the `cypress` and `palm` species' model) is a
// Mediterranean tree: in Quebec, Britain, central Europe or Scandinavia it
// stood out (LaSalle, 16 of them). Where it is neither native nor commonly
// planted, it becomes the region's own columnar or evergreen tree.
describe('the Italian cypress by climate', () => {
  const kept = new Set(['mediterranean', 'na-west', 'australia', 'southern-africa', 'arid', 'south-america', 'other']);
  it('is swapped where it does not grow, and kept where it does', () => {
    for (const climate of TREE_CLIMATES) {
      const ids = regionalTreeIds(['e10-italian-cypress'], climate);
      if (kept.has(climate)) expect(ids).toContain('e10-italian-cypress');
      else expect(ids).not.toContain('e10-italian-cypress');
    }
  });

  it('becomes a Quebec, a British and a Nordic tree', () => {
    expect(regionalTreeIds(['e10-italian-cypress'], 'na-east')).toEqual(['e07-eastern-white-pine']);
    expect(regionalTreeIds(['e10-italian-cypress'], 'oceanic')).toEqual(['e03-lombardy-poplar']);
    expect(regionalTreeIds(['e10-italian-cypress'], 'boreal')).toEqual(['e37-norway-spruce']);
  });
});

// Pollarding willows is a European practice: outside Europe a riverside
// willow grows unpruned (the weeping willow stands in), and in the tropics,
// Australia and the dry climates the river's own tree takes its place.
describe('the pollarded willow by climate', () => {
  const europe = new Set(['oceanic', 'continental', 'boreal', 'mediterranean', 'other']);
  it('stays in Europe only', () => {
    for (const climate of TREE_CLIMATES) {
      const ids = regionalTreeIds(['e12-pollarded-willow'], climate);
      if (europe.has(climate)) expect(ids).toEqual(['e12-pollarded-willow']);
      else expect(ids).not.toContain('e12-pollarded-willow');
    }
  });

  it('is an unpruned willow in North America and the river\'s tree in Australia', () => {
    expect(regionalTreeIds(['e12-pollarded-willow'], 'na-east')).toEqual(['e02-weeping-willow']);
    expect(regionalTreeIds(['e12-pollarded-willow'], 'australia')).toEqual(['e34-river-red-gum']);
  });
});
