// `regional-architecture` — package 4: the region's shares and lists reach
// the placed buildings (porch, stepped-gable and shutter shares, shop fronts,
// one-storey shops, roof weights), and the flat and shuttered low-hip homes.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildingSpecToKitInstance, buildingSpecsToSceneryGlbs, type BuildingKitOptions, type BuildingSpec } from '../buildingKit';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { placeOsmBuildings, type OsmBuildingOptions, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';
import { isNorthGermanPlain, resolveBuildingRegion } from '../regionalBuildings';
import { regionalGatesFor } from '../regionalGates';
import { isFlatHome } from '../regionalRoofs';
import { STEPPED_BLOCK_ID, STEPPED_ID } from '../steppedGables';
import { treeClimateFor } from '../treeClimate';

/** Course midpoints (synthetic, at the town's centre). */
const PLACES = {
  twente: [52.27, 6.89],
  amsterdam: [52.37, 4.9],
  prague: [50.08, 14.42],
  stockholm: [59.33, 18.07],
  boston: [42.36, -71.06],
  cairo: [30.04, 31.24],
  tunis: [36.8, 10.18],
  buenosAires: [-34.6, -58.38],
  montevideo: [-34.9, -56.16],
  mumbai: [19.07, 72.88],
  rome: [41.9, 12.5],
  turin: [45.07, 7.69],
  tokyo: [35.68, 139.69],
  athens: [37.98, 23.73],
} as const;
type Place = keyof typeof PLACES;
const PLACE_NAMES = Object.keys(PLACES) as Place[];
const course = (place: Place) => [{ lat: PLACES[place][0], lng: PLACES[place][1] }];

const OPTIONS: OsmBuildingOptions = {
  osmTerraces: true,
  regionalBuildings: true,
  regionalRoofs: true,
  orielFronts: true,
  houseCrossgables: true,
  houseBalconies: true,
  balconFilant: true,
  dormerBalconies: true,
  lowBowFronts: true,
  oneStoreyShops: true,
  houseArcades: true,
  lowVerandas: true,
  mansardTowers: true,
  steppedGables: true,
  narrowFronts: true,
  porchShutters: true,
  shopFronts: true,
  shopVariants: true,
  housePorches: true,
  houseShutters: true,
  halfTimber: true,
  tripleDeckers: true,
  rusticBases: true,
  houseDormers: true,
  rowDormers: true,
  storeyFit: true,
  eaveHeights: true,
  gardenBoundaries: true,
};

const SHOPS: readonly Omit<BuildingSpec, 'x' | 'z' | 'id'>[] = [
  { tagKind: 'retail', halfWidth: 6, halfDepth: 4, height: 6 },
  { tagKind: 'retail', halfWidth: 6, halfDepth: 4, height: 3.5 },
];
const HOMES: readonly Omit<BuildingSpec, 'x' | 'z' | 'id'>[] = [
  { tagKind: 'house', halfWidth: 4, halfDepth: 3.5, height: 6 },
  { tagKind: 'residential', halfWidth: 4.5, halfDepth: 4, height: 6 },
];
const TOWN: readonly Omit<BuildingSpec, 'x' | 'z' | 'id'>[] = [
  ...HOMES,
  ...SHOPS,
  { tagKind: 'residential', halfWidth: 7, halfDepth: 5, height: 13 },
  { tagKind: 'residential', halfWidth: 3.5, halfDepth: 6, height: 11 },
  { tagKind: 'residential', halfWidth: 30, halfDepth: 6, height: 12 },
];

const input = (place: Place, flag: boolean, kinds = TOWN, count = 600, seed = 0): OsmBuildingPlacementInput => {
  const tree = treeClimateFor(course(place));
  return {
    buildings: Array.from({ length: count }, (_, i) => ({ ...kinds[i % kinds.length]!, x: (i % 40) * 80, z: -70 - Math.floor(i / 40) * 80, id: 41000 + seed * 7919 + i * 13 })),
    course: [[-100, 0], [3300, 0]],
    caps: { maxBuildingsPerKm: 1e5, maxBuildingsPerSegment: 1e5, maxRoofForms: 6 },
    climate: tree,
    northGermanPlain: isNorthGermanPlain(course(place)),
    buildingRegion: resolveBuildingRegion(course(place), tree),
    options: { ...OPTIONS, regionalArchitecture: flag },
    footing: null,
    halfWidthAt: () => 25,
  };
};

/** Instances placed per kit id. */
const counts = (i: OsmBuildingPlacementInput): Map<string, number> =>
  new Map(placeOsmBuildings(i).groups.map((g) => [g.id, g.instances.length] as const));
const ids = (i: OsmBuildingPlacementInput): string[] => [...counts(i)].filter(([, n]) => n > 0).map(([id]) => id);
const sum = (c: Map<string, number>, pick: (id: string) => boolean): number => [...c].reduce((s, [id, n]) => s + (pick(id) ? n : 0), 0);
const SMALL_HOME = /^d-osm-(house|residential)-small(-|$)/;

describe('regional-architecture wiring: the shares and lists reach the placed buildings', () => {
  it('raises no false fronts or stepped parapets in the Low Countries, where the flag-off kit does', () => {
    for (const place of ['twente', 'amsterdam'] as const) {
      const on = ids(input(place, true, SHOPS));
      expect(on.filter((id) => id.includes('false-front') || id.endsWith('-parapet'))).toEqual([]);
      expect(on.some((id) => id.startsWith('d-osm-commercial-small'))).toBe(true);
      expect(ids(input(place, false, SHOPS)).some((id) => id.includes('false-front') || id.endsWith('-parapet'))).toBe(true);
    }
  });

  it('porches about 0.15 of Europe\'s small homes with the flag, 0.4 without', () => {
    const share = (flag: boolean): number => {
      const c = counts(input('prague', flag, HOMES, 1200));
      return sum(c, (id) => SMALL_HOME.test(id) && id.includes('-porch')) / sum(c, (id) => SMALL_HOME.test(id));
    };
    expect(share(true)).toBeGreaterThan(0.09);
    expect(share(true)).toBeLessThan(0.21);
    expect(share(false)).toBeGreaterThan(0.3);
  });

  it('halves Scandinavia\'s stepped gables', () => {
    const stepped = (flag: boolean): number => sum(counts(input('stockholm', flag, TOWN, 1400)), (id) => id === STEPPED_ID || id === STEPPED_BLOCK_ID);
    const off = stepped(false);
    expect(off).toBeGreaterThan(20);
    expect(stepped(true) / off).toBeGreaterThan(0.3);
    expect(stepped(true) / off).toBeLessThan(0.7);
  });

  it('builds fewer gambrels in New England with the flag', () => {
    const gambrels = (flag: boolean): number => sum(counts(input('boston', flag, HOMES, 1200)), (id) => SMALL_HOME.test(id) && id.includes('-gambrel'));
    expect(gambrels(true)).toBeLessThan(gambrels(false) * 0.75);
  });
});

describe('regional-architecture wiring: flat homes', () => {
  const flatHomes = (place: Place, flag: boolean): number => sum(counts(input(place, flag, HOMES, 800)), isFlatHome);

  it('builds them on the arid coast, the River Plate and in India, with the flag only', () => {
    for (const place of ['cairo', 'tunis', 'buenosAires', 'montevideo', 'mumbai'] as const) {
      expect(flatHomes(place, true), place).toBeGreaterThan(80);
      expect(flatHomes(place, false), place).toBe(0);
    }
    // Most of an arid town's homes are flat.
    const cairo = counts(input('cairo', true, HOMES, 800));
    expect(sum(cairo, isFlatHome) / sum(cairo, (id) => SMALL_HOME.test(id))).toBeGreaterThan(0.6);
  });

  it('builds none in Boston, Prague, Rome or Tokyo', () => {
    for (const place of ['boston', 'prague', 'rome', 'tokyo'] as const) expect(flatHomes(place, true), place).toBe(0);
  });

  it('never dresses a flat home with a porch, shutters, dormers or a veranda', () => {
    fc.assert(
      fc.property(fc.constantFrom(...PLACE_NAMES), fc.integer({ min: 0, max: 5000 }), (place, seed) => {
        for (const id of ids(input(place, true, TOWN, 160, seed))) {
          if (/^d-osm-(house|residential)-small-flat/.test(id)) expect(isFlatHome(id), id).toBe(true);
        }
      }),
      { numRuns: 30 },
    );
  });

  it('stands a flat home at its own height, its deck untinted like the flat blocks\' roofs', () => {
    const gates = regionalGatesFor(resolveBuildingRegion(course('cairo'), 'arid'), false);
    const kit: BuildingKitOptions = { roofs: 'arid', regional: gates, eaveHeights: true, style: { walls: [{ facade: 'render', colour: '#e8dcc0', weight: 1 }], roofs: [{ roof: 'tile', colour: '#a04a30', weight: 1 }] } };
    let seen = 0;
    for (let id = 1; id < 200; id += 1) {
      const spec: BuildingSpec = { tagKind: 'house', x: 0, z: 0, halfWidth: 3.5, halfDepth: 3, height: 3.4, id };
      const { assetId, instance } = buildingSpecToKitInstance(spec, BUILT_IN_FOOTPRINT_LOOKUP, kit);
      if (assetId !== 'd-osm-house-small-flat') continue;
      seen += 1;
      // 3.4 m of a 3.36 m model: about its own size, not squashed against the 5.5 m pitched cottage.
      expect(instance.scaleY).toBeGreaterThan(0.95);
      expect(instance.scaleY).toBeLessThan(1.1);
      expect(instance.regionPaint?.[0] ?? 0).toBe(0);
    }
    expect(seen).toBeGreaterThan(100);
  });

  it('only with the regional weights: the kit options alone never name a flat home', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 2 ** 30 }), (id) => {
        const spec: BuildingSpec = { tagKind: 'house', x: 0, z: 0, halfWidth: 3.5, halfDepth: 3, height: 5, id };
        expect(isFlatHome(buildingSpecToKitInstance(spec, BUILT_IN_FOOTPRINT_LOOKUP, { roofs: 'arid' }).assetId)).toBe(false);
      }),
    );
  });
});

describe('regional-architecture wiring: the low hip\'s shutters', () => {
  const lowShutters = (place: Place, flag: boolean): number => sum(counts(input(place, flag, HOMES, 800)), (id) => id.endsWith('-small-low-shutters'));

  it('hangs them in Rome and Turin with the flag, not in Japan, and nowhere without it', () => {
    for (const place of ['rome', 'turin'] as const) {
      expect(lowShutters(place, true), place).toBeGreaterThan(60);
      expect(lowShutters(place, false), place).toBe(0);
    }
    expect(lowShutters('tokyo', true)).toBe(0);
  });

  it('shutters about 0.6 of Rome\'s low homes', () => {
    const c = counts(input('rome', true, HOMES, 1200));
    const low = sum(c, (id) => /^d-osm-(house|residential)-small-low(-shutters)?$/.test(id));
    expect(sum(c, (id) => id.endsWith('-small-low-shutters')) / low).toBeGreaterThan(0.5);
    expect(sum(c, (id) => id.endsWith('-small-low-shutters')) / low).toBeLessThan(0.7);
  });
});

describe('regional-architecture wiring: flag off', () => {
  it('draws the same kit with `regional` absent or null', () => {
    const specs: BuildingSpec[] = Array.from({ length: 300 }, (_, i) => ({ ...TOWN[i % TOWN.length]!, x: i * 40, z: 50, id: 7000 + i * 3 }));
    const base: BuildingKitOptions = { terraces: true, roofs: 'mediterranean', housePorches: true, houseShutters: true, shopFronts: true, oneStoreyShops: true, steppedGables: true };
    expect(JSON.stringify(buildingSpecsToSceneryGlbs(specs, BUILT_IN_FOOTPRINT_LOOKUP, { ...base, regional: null }))).toBe(
      JSON.stringify(buildingSpecsToSceneryGlbs(specs, BUILT_IN_FOOTPRINT_LOOKUP, base)),
    );
  });
});
