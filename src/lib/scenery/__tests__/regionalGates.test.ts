// `regional-architecture` — the building modules each region builds, and the ones it does not.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { BuildingSpec } from '../buildingKit';
import { placeOsmBuildings, type OsmBuildingOptions, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';
import { isAlpine, isBelgium, isBritain, isGalleryTown, isItaly, isNorthGermanPlain, resolveBuildingRegion, type BuildingRegion } from '../regionalBuildings';
import { regionalGatesFor, type RegionalGates } from '../regionalGates';
import { REGIONAL_ROOF_WEIGHTS, ROOF_FORMS, regionalRoofWeights, roofFormFor } from '../regionalRoofs';
import { GARDEN_BOUNDARY_WEIGHTS, boundaryFor, planGardenBoundaries } from '../gardenBoundaries';
import { HOUSE_PORCH_SHARE, HOUSE_PORCH_SHARE_EUROPE, housePorchId } from '../housePorches';
import { HOUSE_SHUTTER_SHARE, HOUSE_SHUTTER_SHARE_MEDITERRANEAN } from '../houseShutters';
import { STEPPED_BOREAL_SCALE, STEPPED_SHARE, steppedGableId } from '../steppedGables';
import { SHOP_FRONTS, shopFrontId } from '../shopFronts';
import { ONE_STOREY_IDS, ONE_STOREY_IDS_PLAIN, oneStoreyShopId } from '../oneStoreyShops';
import { VERANDA_CLIMATES, VERANDA_CLIMATES_REGIONAL } from '../lowVerandas';
import { treeClimateFor } from '../treeClimate';

/** Representative courses, one midpoint each (synthetic, at the town's centre). */
const PLACES = {
  boston: [42.36, -71.06],
  seattle: [47.6, -122.33],
  austin: [30.27, -97.74],
  sacramento: [38.58, -121.49],
  prague: [50.08, 14.42],
  vienna: [48.21, 16.37],
  munich: [48.14, 11.58],
  berlin: [52.52, 13.4],
  hamburg: [53.59, 9.99],
  london: [51.5, -0.12],
  paris: [48.85, 2.35],
  rouen: [49.44, 1.1],
  amsterdam: [52.37, 4.9],
  liege: [50.63, 5.57],
  glasgow: [55.86, -4.25],
  stockholm: [59.33, 18.07],
  rome: [41.9, 12.5],
  barcelona: [41.39, 2.17],
  turin: [45.07, 7.69],
  cairo: [30.04, 31.24],
  tokyo: [35.68, 139.69],
  sydney: [-33.87, 151.21],
  auckland: [-36.85, 174.76],
  capeTown: [-33.92, 18.42],
  buenosAires: [-34.6, -58.38],
  singapore: [1.35, 103.8],
} as const;
/** More midpoints for the roof forms (not in the gate lists above). */
const MORE = {
  tunis: [36.8, 10.18],
  montevideo: [-34.9, -56.16],
  rosario: [-32.95, -60.65],
  mumbai: [19.07, 72.88],
  athens: [37.98, 23.73],
  seville: [37.39, -5.98],
  valencia: [39.47, -0.38],
} as const;
const regionAt = (place: keyof typeof MORE): BuildingRegion => {
  const c = [{ lat: MORE[place][0], lng: MORE[place][1] }];
  return resolveBuildingRegion(c, treeClimateFor(c));
};
type Place = keyof typeof PLACES;
const PLACE_NAMES = Object.keys(PLACES) as Place[];

const course = (place: Place) => [{ lat: PLACES[place][0], lng: PLACES[place][1] }];
const regionOf = (place: Place): BuildingRegion => resolveBuildingRegion(course(place), treeClimateFor(course(place)));
const gatesOf = (place: Place): RegionalGates => regionalGatesFor(regionOf(place), isNorthGermanPlain(course(place)));
const where = (pick: (g: RegionalGates) => boolean): Place[] => PLACE_NAMES.filter((p) => pick(gatesOf(p)));
const isNa = (place: Place): boolean => regionOf(place).climate.startsWith('na-');

describe('regional-architecture: the places the gates read (regionalBuildings)', () => {
  it('keeps the midpoint on the region, null without a course', () => {
    expect(regionOf('rouen').midpoint).toEqual({ lat: 49.44, lng: 1.1 });
    expect(resolveBuildingRegion(null, 'oceanic').midpoint).toBeNull();
  });

  it('tells Britain from Normandy and Belgium, the Alps, Italy and the gallery towns', () => {
    expect(isBritain({ lat: 51.5, lng: -0.12 })).toBe(true);
    expect(isBritain({ lat: 49.44, lng: 1.1 })).toBe(false); // Rouen
    expect(isBritain({ lat: 48.85, lng: 2.35 })).toBe(false); // Paris
    expect(isBelgium({ lat: 50.63, lng: 5.57 })).toBe(true); // Liège
    expect(isBelgium({ lat: 48.85, lng: 2.35 })).toBe(false);
    expect(isAlpine({ lat: 47.27, lng: 11.39 })).toBe(true); // Innsbruck
    expect(isAlpine({ lat: 50.08, lng: 14.42 })).toBe(false); // Prague
    expect(isItaly({ lat: 41.9, lng: 12.5 })).toBe(true); // Rome
    expect(isItaly({ lat: 41.39, lng: 2.17 })).toBe(false); // Barcelona
    expect(isGalleryTown({ lat: 50.08, lng: 14.42 })).toBe(true); // Prague
    expect(isGalleryTown({ lat: 47.5, lng: 19.04 })).toBe(true); // Budapest
    expect(isGalleryTown({ lat: 52.52, lng: 13.4 })).toBe(false); // Berlin
    expect(isGalleryTown({ lat: 48.14, lng: 11.58 })).toBe(false); // Munich
    for (const test of [isBritain, isBelgium, isAlpine, isItaly, isGalleryTown]) expect(test(null)).toBe(false);
  });
});

describe('regional-architecture: the Euro-American house ornament (gate 1)', () => {
  it('hangs shutters only in central Europe, the Mediterranean, England, France and North America', () => {
    const shuttered = where((g) => g.houseShutters);
    expect(shuttered).toEqual(expect.arrayContaining(['boston', 'seattle', 'prague', 'rome', 'london', 'paris']));
    for (const p of ['stockholm', 'amsterdam', 'glasgow', 'tokyo', 'cairo', 'sydney', 'auckland', 'capeTown', 'buenosAires', 'singapore'] as const) {
      expect(shuttered).not.toContain(p);
    }
    expect(where((g) => g.porchShutters)).toEqual(shuttered);
  });

  it('shutters more of the Mediterranean\'s homes, the Po plain\'s too', () => {
    for (const p of ['rome', 'turin', 'barcelona'] as const) expect(gatesOf(p).shutterShare).toBe(HOUSE_SHUTTER_SHARE_MEDITERRANEAN);
    for (const p of ['boston', 'prague', 'london', 'paris'] as const) expect(gatesOf(p).shutterShare).toBe(HOUSE_SHUTTER_SHARE);
    expect(HOUSE_SHUTTER_SHARE_MEDITERRANEAN).toBeCloseTo(0.6, 5);
  });

  it('builds porches nowhere in east Asia or the arid towns, and fewer in Europe', () => {
    expect(where((g) => !g.housePorches)).toEqual(['cairo', 'tokyo']);
    for (const p of ['london', 'prague', 'stockholm', 'rome', 'amsterdam'] as const) expect(gatesOf(p).porchShare).toBe(HOUSE_PORCH_SHARE_EUROPE);
    for (const p of ['boston', 'sydney', 'auckland', 'capeTown'] as const) expect(gatesOf(p).porchShare).toBe(HOUSE_PORCH_SHARE);
  });

  it('raises Second Empire towers only in North America', () => {
    expect(where((g) => g.mansardTowers)).toEqual(PLACE_NAMES.filter(isNa));
  });

  it('keeps the two-storey bow fronts out of the southern hemisphere, the tropics, east Asia and the arid towns', () => {
    expect(where((g) => !g.lowBowFronts).sort()).toEqual(['auckland', 'buenosAires', 'cairo', 'capeTown', 'singapore', 'sydney', 'tokyo']);
  });
});

describe('regional-architecture: bays, gables and dormers (gate 2)', () => {
  it('draws no oriels, cross-gables, dormers or block bays in east Asia or the arid towns', () => {
    for (const p of ['tokyo', 'cairo'] as const) {
      expect(gatesOf(p)).toMatchObject({ oriels: false, crossGables: false, houseDormers: false, blockOriels: false });
    }
    expect(gatesOf('prague')).toMatchObject({ oriels: true, crossGables: true, houseDormers: true, blockOriels: true });
  });

  it('puts no dormers or cross-gables on the Mediterranean, its oriels kept', () => {
    for (const p of ['rome', 'barcelona', 'turin'] as const) expect(gatesOf(p)).toMatchObject({ houseDormers: false, crossGables: false, oriels: true });
  });
});

describe('regional-architecture: European fronts out of North America (gate 3)', () => {
  it('builds the house arcades only in central Europe and the tropics', () => {
    expect(where((g) => g.houseArcades).sort()).toEqual(['berlin', 'hamburg', 'munich', 'prague', 'singapore', 'vienna']);
  });

  it('hangs no balconies, balcon filant or dormer balconies in North America', () => {
    for (const p of PLACE_NAMES) {
      const g = gatesOf(p);
      expect([g.houseBalconies, g.balconFilant, g.dormerBalconies]).toEqual(isNa(p) ? [false, false, false] : [true, true, true]);
    }
  });
});

describe('regional-architecture: shop fronts (gate 4)', () => {
  it('keeps the false front and the stepped parapet to North America and Australia', () => {
    for (const p of PLACE_NAMES) {
      const frontier = isNa(p) || regionOf(p).climate === 'australia';
      expect(gatesOf(p).shopFronts).toEqual(frontier ? SHOP_FRONTS : ['twin']);
      expect(gatesOf(p).oneStoreyShops).toEqual(frontier ? ONE_STOREY_IDS : ONE_STOREY_IDS_PLAIN);
    }
  });

  it('draws only the fronts it is given, and the default fronts as before', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-commercial-small', 'd-osm-commercial-small-cornice', 'd-osm-commercial-small-awning', 'd-osm-house-small'), fc.integer({ min: 0, max: 2 ** 31 }), (base, id) => {
        expect(shopFrontId(base, id, ['twin'])).not.toContain('false-front');
        expect(shopFrontId(base, id, SHOP_FRONTS)).toBe(shopFrontId(base, id));
        // The twin takes the false front's share: a shop with another front keeps one.
        expect(shopFrontId(base, id, ['twin']) === base).toBe(shopFrontId(base, id) === base);
      }),
    );
  });

  it('draws only the one-storey shops it is given, and the four as before', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 2 ** 31 }), fc.double({ min: 0.5, max: 4.5, noNaN: true }), (id, h) => {
        expect(oneStoreyShopId('d-osm-commercial-small', h, id, ONE_STOREY_IDS)).toBe(oneStoreyShopId('d-osm-commercial-small', h, id));
        const plain = oneStoreyShopId('d-osm-commercial-small', h, id, ONE_STOREY_IDS_PLAIN);
        expect(plain === null || !plain.endsWith('-parapet')).toBe(true);
        expect(plain === null).toBe(oneStoreyShopId('d-osm-commercial-small', h, id) === null);
      }),
    );
  });
});

describe('regional-architecture: industry (gate 5)', () => {
  it('builds brick mills only in Europe\'s north and the north of North America', () => {
    expect(where((g) => g.industrialMills).sort()).toEqual(
      ['amsterdam', 'berlin', 'boston', 'glasgow', 'hamburg', 'liege', 'london', 'munich', 'paris', 'prague', 'rouen', 'seattle', 'stockholm', 'vienna'].sort(),
    );
  });

  it('sets loft water tanks only in North America, and no lofts in east Asia or the arid towns', () => {
    expect(where((g) => g.loftFronts)).toEqual(PLACE_NAMES.filter(isNa));
    expect(where((g) => !g.commercialLofts)).toEqual(['cairo', 'tokyo']);
  });
});

describe('regional-architecture: Europe\'s regional modules (gate 6)', () => {
  it('frames in oak in central Europe, France and Wallonia, not in Britain, the Low Countries or Scotland', () => {
    expect(where((g) => g.halfTimber).sort()).toEqual(['berlin', 'hamburg', 'liege', 'munich', 'paris', 'prague', 'rouen', 'vienna']);
  });

  it('steps the gables on the Baltic plain, in the Low Countries and Belgium, half as often in Scandinavia', () => {
    expect(where((g) => g.steppedGables).sort()).toEqual(['amsterdam', 'hamburg', 'liege', 'stockholm']);
    expect(gatesOf('stockholm').steppedShare).toBe(STEPPED_BOREAL_SCALE);
    expect(gatesOf('hamburg').steppedShare).toBe(1);
    // A Berlin course on the north German plain's list without being a Baltic sub-area: still central Europe's.
    expect(regionalGatesFor(regionOf('berlin'), true).steppedGables).toBe(true);
  });

  it('scales the stepped share by the region, and keeps it at 1', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-residential-narrow', 'd-osm-residential-medium-gable', 'd-osm-house-small'), fc.integer({ min: 0, max: 2 ** 31 }), (base, id) => {
        expect(steppedGableId(base, id, 1)).toBe(steppedGableId(base, id));
        if (steppedGableId(base, id, STEPPED_BOREAL_SCALE) !== base) expect(steppedGableId(base, id)).not.toBe(base);
      }),
    );
    const half = Array.from({ length: 4000 }, (_, id) => steppedGableId('d-osm-residential-narrow', id, STEPPED_BOREAL_SCALE)).filter((v) => v !== 'd-osm-residential-narrow').length / 4000;
    expect(half).toBeCloseTo(STEPPED_SHARE * STEPPED_BOREAL_SCALE, 1);
  });

  it('builds courtyard galleries only from Bohemia to Budapest', () => {
    expect(where((g) => g.courtyardGalleries).sort()).toEqual(['prague', 'vienna']);
  });

  it('gives the Low Countries no rusticated bases', () => {
    expect(where((g) => g.rusticBases)).not.toContain('amsterdam');
    expect(where((g) => g.rusticBases)).toEqual(expect.arrayContaining(['prague', 'london', 'glasgow']));
  });
});

describe('regional-architecture: verandas (gate 7)', () => {
  it('adds the tropics and southern Africa to the veranda climates, with the flag only', () => {
    expect(where((g) => g.lowVerandas).sort()).toEqual(['auckland', 'austin', 'boston', 'capeTown', 'sacramento', 'seattle', 'singapore', 'sydney']);
    expect(VERANDA_CLIMATES.has('tropical')).toBe(false);
    expect([...VERANDA_CLIMATES].every((c) => VERANDA_CLIMATES_REGIONAL.has(c))).toBe(true);
  });
});

describe('regional-architecture: roof forms (gate 8)', () => {
  it('re-weights the roof forms by region', () => {
    expect(regionalRoofWeights(regionOf('london'))).toEqual({ gable: 5, hip: 3, steep: 1 });
    expect(regionalRoofWeights(regionOf('boston'))).toEqual({ gable: 4, gambrel: 1, hip: 2, steep: 1 });
    expect(regionalRoofWeights(regionOf('seattle'))).toEqual({ gable: 4, low: 2, hip: 2, steep: 1 });
    expect(regionalRoofWeights(regionOf('auckland'))).toEqual({ hip: 4, gable: 3, veranda: 2, low: 1 });
    expect(regionalRoofWeights(regionOf('sydney'))).toBe(REGIONAL_ROOF_WEIGHTS.australia);
    expect(regionalRoofWeights(regionOf('buenosAires'))).toEqual({ flat: 4, low: 2, hip: 1 });
    expect(regionalRoofWeights(regionAt('rosario'))).toEqual({ low: 4, hip: 1 });
    expect(regionalRoofWeights(regionOf('munich'))).toEqual({ low: 4, gable: 3, hip: 2 });
    expect(regionalRoofWeights({ climate: 'continental', subArea: null, style: null, midpoint: { lat: 47.27, lng: 11.39 } })).toEqual({ low: 4, gable: 3, hip: 2 });
    expect(regionalRoofWeights(regionOf('prague'))).toBe(REGIONAL_ROOF_WEIGHTS.continental);
    expect(regionalRoofWeights(regionOf('rome'))).toEqual({ low: 5, hip: 3 });
    expect(regionalRoofWeights(regionOf('turin'))).toEqual({ low: 5, hip: 3 });
    expect(regionalRoofWeights(regionOf('barcelona'))).toBe(REGIONAL_ROOF_WEIGHTS.mediterranean);
    expect(gatesOf('auckland').roofWeights).toEqual(regionalRoofWeights(regionOf('auckland')));
  });

  it('builds flat homes in the arid towns, the River Plate, India and the Mediterranean\'s south', () => {
    expect(regionalRoofWeights(regionOf('cairo'))).toEqual({ flat: 6, low: 1 });
    expect(regionalRoofWeights(regionAt('tunis'))).toEqual({ flat: 6, low: 1 });
    expect(regionalRoofWeights({ climate: 'arid', subArea: null, style: null, midpoint: { lat: 24.47, lng: 54.37 } })).toEqual({ flat: 6, low: 1 });
    expect(regionalRoofWeights(regionAt('montevideo'))).toEqual({ flat: 4, low: 2, hip: 1 });
    expect(regionalRoofWeights(regionAt('mumbai'))).toEqual({ flat: 5, low: 2 });
    expect(regionalRoofWeights(regionOf('singapore'))).toBe(REGIONAL_ROOF_WEIGHTS.tropical);
    for (const p of ['athens', 'seville'] as const) expect(regionalRoofWeights(regionAt(p))).toEqual({ low: 6, hip: 2, flat: 1 });
    expect(regionalRoofWeights(regionAt('valencia'))).toBe(REGIONAL_ROOF_WEIGHTS.mediterranean);
    expect(regionalRoofWeights(regionOf('barcelona'))).toBe(REGIONAL_ROOF_WEIGHTS.mediterranean);
    const flatPlaces = PLACE_NAMES.filter((p) => (regionalRoofWeights(regionOf(p)).flat ?? 0) > 0).sort();
    expect(flatPlaces).toEqual(['buenosAires', 'cairo']);
  });

  it('picks only the forms the weights name, and the climate\'s by default', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PLACE_NAMES), fc.integer({ min: 0, max: 2 ** 31 }), fc.integer({ min: 1, max: 6 }), (place, id, cap) => {
        const region = regionOf(place);
        const weights = regionalRoofWeights(region);
        expect((weights[roofFormFor(region.climate, id, undefined, cap, weights)] ?? 0) > 0).toBe(true);
        expect(roofFormFor(region.climate, id, undefined, cap, REGIONAL_ROOF_WEIGHTS[region.climate])).toBe(roofFormFor(region.climate, id, undefined, cap));
        for (const form of ROOF_FORMS) expect((weights[form] ?? 0) >= 0).toBe(true);
      }),
    );
  });
});

describe('regional-architecture: gardens (gate 9)', () => {
  it('re-weights New England\'s and New Zealand\'s garden boundaries', () => {
    expect(gatesOf('boston').gardenWeights).toEqual({ 'f51-garden-hedge': 4, 'f54-garden-paling': 2, 'f52-garden-picket': 2, 'f53-garden-wall': 1 });
    expect(gatesOf('auckland').gardenWeights).toEqual({ 'f51-garden-hedge': 3, 'f54-garden-paling': 3, 'f52-garden-picket': 2 });
    expect(gatesOf('london').gardenWeights).toBe(GARDEN_BOUNDARY_WEIGHTS.oceanic);
    expect(gatesOf('sydney').gardenWeights).toBe(GARDEN_BOUNDARY_WEIGHTS.australia);
  });

  it('picks from the weights it is given, the climate\'s by default', () => {
    fc.assert(
      fc.property(fc.integer({ min: -(2 ** 30), max: 2 ** 30 }), (key) => {
        const nz = gatesOf('auckland').gardenWeights;
        expect((nz[boundaryFor('australia', key, nz)] ?? 0) > 0).toBe(true);
        expect(boundaryFor('na-east', key, GARDEN_BOUNDARY_WEIGHTS['na-east'])).toBe(boundaryFor('na-east', key));
      }),
    );
  });

  it('plans the boundaries in the given weights', () => {
    const line = [[0, 0], [2000, 0]] as [number, number][];
    const homes = Array.from({ length: 40 }, (_, i) => ({ x: 20 + i * 45, z: 45, reach: 6 }));
    const nz = gatesOf('auckland').gardenWeights;
    const planned = planGardenBoundaries({ homes, course: line, halfWidthAt: () => 20, climate: 'australia', weights: nz });
    expect(planned.length).toBeGreaterThan(0);
    for (const b of planned) expect(nz[b.id] ?? 0).toBeGreaterThan(0);
  });
});

describe('regional-architecture: porches (module)', () => {
  it('takes a share override, and the constant by default', () => {
    fc.assert(
      fc.property(fc.constantFrom('d-osm-house-small', 'd-osm-residential-small-hip', 'd-osm-house-small-x2', 'd-osm-commercial-small'), fc.integer({ min: 0, max: 2 ** 31 }), (base, id) => {
        expect(housePorchId(base, id, HOUSE_PORCH_SHARE)).toBe(housePorchId(base, id));
        if (housePorchId(base, id, HOUSE_PORCH_SHARE_EUROPE) !== base) expect(housePorchId(base, id)).not.toBe(base);
      }),
    );
  });
});

// --- The placement: the gates reach the kit, and leave it alone without the flag.

const KINDS: readonly Omit<BuildingSpec, 'x' | 'z' | 'id'>[] = [
  { tagKind: 'house', halfWidth: 5, halfDepth: 4, height: 6 },
  { tagKind: 'residential', halfWidth: 5, halfDepth: 4, height: 6 },
  { tagKind: 'residential', halfWidth: 7, halfDepth: 5, height: 13 },
  { tagKind: 'residential', halfWidth: 7, halfDepth: 5, height: 7 },
  { tagKind: 'residential', halfWidth: 3.5, halfDepth: 6, height: 11 },
  { tagKind: 'apartments', halfWidth: 14, halfDepth: 9, height: 22 },
  { tagKind: 'residential', halfWidth: 14, halfDepth: 9, height: 22 },
  { tagKind: 'residential', halfWidth: 30, halfDepth: 6, height: 12 },
  { tagKind: 'retail', halfWidth: 6, halfDepth: 4, height: 6 },
  { tagKind: 'retail', halfWidth: 6, halfDepth: 4, height: 3.5 },
  { tagKind: 'commercial', halfWidth: 12, halfDepth: 9, height: 14 },
  { tagKind: 'industrial', halfWidth: 25, halfDepth: 15, height: 10 },
];

/** Every building option the gates touch, and the ones that shape what they act on. */
const ALL_ON: OsmBuildingOptions = {
  osmTerraces: true,
  regionalBuildings: true,
  regionalRoofs: true,
  orielFronts: true,
  houseCrossgables: true,
  masonryCommercial: true,
  houseBalconies: true,
  balconFilant: true,
  dormerBalconies: true,
  lowBowFronts: true,
  oneStoreyShops: true,
  houseArcades: true,
  lowVerandas: true,
  masonryFronts: true,
  mansardTowers: true,
  loftFronts: true,
  steppedGables: true,
  industrialMills: true,
  narrowRows: true,
  narrowFronts: true,
  porchShutters: true,
  shopFronts: true,
  shopVariants: true,
  commercialLofts: true,
  housePorches: true,
  houseShutters: true,
  halfTimber: true,
  tripleDeckers: true,
  rusticBases: true,
  fireEscapes: true,
  courtyardGalleries: true,
  blockOriels: true,
  houseDormers: true,
  storeyFit: true,
  roofClutter: true,
  gardenBoundaries: true,
};

const LINE: [number, number][] = [[-100, 0], [3300, 0]];

const placementInput = (place: Place, regionalArchitecture: boolean, seed = 0, count = 240): OsmBuildingPlacementInput => {
  const tree = treeClimateFor(course(place));
  return {
    buildings: Array.from({ length: count }, (_, i) => ({ ...KINDS[i % KINDS.length]!, x: (i % 40) * 80, z: -70 - Math.floor(i / 40) * 80, id: 90000 + seed * 9973 + i * 7 })),
    course: LINE,
    caps: { maxBuildingsPerKm: 1e4, maxBuildingsPerSegment: 1e4, maxRoofForms: 6 },
    climate: tree,
    northGermanPlain: isNorthGermanPlain(course(place)),
    buildingRegion: resolveBuildingRegion(course(place), tree),
    options: { ...ALL_ON, regionalArchitecture },
    footing: null,
    halfWidthAt: () => 25,
  };
};

const placedIds = (input: OsmBuildingPlacementInput): Set<string> => new Set(placeOsmBuildings(input).groups.filter((g) => g.instances.length > 0).map((g) => g.id));

/** Modules North America builds and nobody else. */
const NA_ONLY: readonly RegExp[] = [/-decker$/, /^d-osm-fire-escape$/, /^d-osm-residential-narrow-(mansard|cornice)(-bow)?$/, /-mansard-low-tower$/, /-loft-tank$/];
/** Modules Europe builds and North America does not (the arcades too in the tropics). */
const EUROPE_ONLY: readonly RegExp[] = [/-timber$/, /-stepped$/, /^d-osm-pavlac-/, /^d-osm-residential-medium(-gable|-mansard)?-arcade$/];

describe('regional-architecture: the placement', () => {
  it('leaves every course as it was without the flag', () => {
    for (const place of ['london', 'boston', 'prague', 'amsterdam', 'auckland', 'tokyo', 'cairo', 'buenosAires', 'rome', 'turin', 'stockholm', 'singapore'] as const) {
      const off = placementInput(place, false);
      const before = placeOsmBuildings({ ...off, buildingRegion: undefined });
      const after = placeOsmBuildings(off);
      expect(JSON.stringify(after.groups)).toBe(JSON.stringify(before.groups));
      expect(JSON.stringify(after.gardens)).toBe(JSON.stringify(before.gardens));
    }
  });

  it('builds North America\'s modules in Boston and Europe\'s in its towns (the fixtures reach them)', () => {
    const boston = placedIds(placementInput('boston', true));
    for (const pattern of NA_ONLY) expect([...boston].some((id) => pattern.test(id))).toBe(true);
    const europe = new Set([...placedIds(placementInput('prague', true)), ...placedIds(placementInput('amsterdam', true))]);
    for (const pattern of EUROPE_ONLY) expect([...europe].some((id) => pattern.test(id))).toBe(true);
  });

  it('turns the gates on the kit with the flag', () => {
    expect([...placedIds(placementInput('tokyo', true))].some((id) => id.endsWith('-shutters'))).toBe(false);
    expect([...placedIds(placementInput('tokyo', false))].some((id) => id.endsWith('-shutters'))).toBe(true);
    expect([...placedIds(placementInput('hamburg', true))].some((id) => id.startsWith('d-osm-pavlac'))).toBe(false);
    expect([...placedIds(placementInput('amsterdam', true))].some((id) => id.endsWith('-rustic'))).toBe(false);
    expect([...placedIds(placementInput('singapore', true))].some((id) => id.endsWith('-veranda'))).toBe(true);
    expect([...placedIds(placementInput('boston', true))].some((id) => id.endsWith('-balconies') || id.endsWith('-filant'))).toBe(false);
  });

  it('fences New England\'s gardens in its own mix with the flag', () => {
    const gardens = placeOsmBuildings(placementInput('boston', true, 0, 480)).gardens;
    expect(gardens.length).toBeGreaterThan(0);
    const weights = gatesOf('boston').gardenWeights;
    for (const b of gardens) expect(weights[b.id] ?? 0).toBeGreaterThan(0);
  });

  it('never builds a North American module outside North America, nor a European one in it', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PLACE_NAMES), fc.integer({ min: 0, max: 5000 }), (place, seed) => {
        const ids = [...placedIds(placementInput(place, true, seed, 120))];
        const climate = regionOf(place).climate;
        if (!climate.startsWith('na-')) for (const pattern of NA_ONLY) expect(ids.filter((id) => pattern.test(id))).toEqual([]);
        else for (const pattern of EUROPE_ONLY) expect(ids.filter((id) => pattern.test(id))).toEqual([]);
        if (climate !== 'continental' && climate !== 'tropical') expect(ids.filter((id) => EUROPE_ONLY[3]!.test(id))).toEqual([]);
      }),
      { numRuns: 40 },
    );
  });
});
