import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  BUILDING_STYLES,
  BUILDING_STYLES_REGIONAL,
  KIT_AUTHORED,
  LOW_COUNTRIES_STYLE,
  NEW_ZEALAND_STYLE,
  NORTH_GERMAN_STYLE,
  SCOTLAND_STYLE,
  NORTH_ITALY_STYLE,
  buildingStyleFor,
  buildingSubAreaAt,
  colourMultiplier,
  packMultiplier,
  regionalLookFor,
  resolveBuildingRegion,
  type BuildingStyle,
} from '../regionalBuildings';
import { placeOsmBuildings, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';
import { TREE_CLIMATES, treeClimateFor, type TreeClimate } from '../treeClimate';
import type { FacadeMaterial, RoofMaterial } from '../buildingMaterials';

const at = (lat: number, lng: number) => [{ lat, lng }];
const region = (lat: number, lng: number) => resolveBuildingRegion(at(lat, lng), treeClimateFor(at(lat, lng)));

describe('regional-architecture: the buildings-only region (regionalBuildings)', () => {
  it('draws the Low Countries round the Netherlands and Flanders, not the Rhineland', () => {
    expect(region(52.22, 6.89).subArea).toBe('low-countries'); // Twente
    expect(region(52.37, 4.9).subArea).toBe('low-countries'); // Amsterdam
    expect(region(51.05, 3.72).subArea).toBe('low-countries'); // Ghent
    expect(region(53.22, 6.57).subArea).toBe('low-countries'); // Groningen, not the Baltic plain
    expect(region(50.94, 6.96).subArea).toBeNull(); // Cologne
    expect(region(51.23, 6.78).subArea).toBeNull(); // Düsseldorf
    // Twente's tree climate is continental; its buildings are Dutch.
    expect(region(52.22, 6.89).climate).toBe('oceanic');
  });

  it('knows Scotland from England and Ireland', () => {
    expect(region(55.86, -4.25).subArea).toBe('scotland'); // Glasgow
    expect(region(55.95, -3.19).subArea).toBe('scotland'); // Edinburgh
    expect(region(54.97, -1.6).subArea).toBeNull(); // Newcastle
    expect(region(55.86, -4.25).climate).toBe('oceanic');
  });

  it('builds north Italy Mediterranean, not the Alps or Slovenia', () => {
    expect(region(45.07, 7.69)).toMatchObject({ subArea: 'north-italy', climate: 'mediterranean' }); // Turin
    expect(region(45.44, 12.33)).toMatchObject({ subArea: 'north-italy', climate: 'mediterranean' }); // Venice
    expect(region(46.5, 11.35).subArea).toBeNull(); // Bolzano
    expect(region(46.5, 11.35).climate).toBe('continental');
    expect(region(46.05, 14.5).subArea).toBeNull(); // Ljubljana
  });

  it('runs the Baltic brick from the north German plain to Denmark, Skåne and Gdańsk', () => {
    expect(region(55.68, 12.57).subArea).toBe('baltic-brick'); // Copenhagen
    expect(region(54.35, 18.65).subArea).toBe('baltic-brick'); // Gdańsk
    expect(region(55.6, 13.0).subArea).toBe('baltic-brick'); // Malmö
    const hamburg = region(53.59, 9.99);
    expect(hamburg).toMatchObject({ subArea: 'baltic-brick', climate: 'continental' });
    expect(hamburg.style).toBe(NORTH_GERMAN_STYLE);
    expect(region(52.52, 13.4).subArea).toBeNull(); // Berlin
  });

  it('builds the south shore of the Mediterranean arid, not Sicily or Spain', () => {
    expect(region(30.04, 31.24)).toMatchObject({ climate: 'arid' }); // Cairo
    expect(region(36.8, 10.18)).toMatchObject({ climate: 'arid' }); // Tunis
    expect(region(36.75, 3.06)).toMatchObject({ climate: 'arid' }); // Algiers
    expect(region(34.02, -6.83)).toMatchObject({ climate: 'arid' }); // Rabat
    expect(region(33.89, 35.5)).toMatchObject({ climate: 'arid' }); // Beirut
    expect(region(38.1, 13.36).climate).toBe('mediterranean'); // Palermo
    expect(region(38.1, 13.36).subArea).toBeNull();
    expect(region(37.39, -5.98)).toMatchObject({ subArea: null, climate: 'mediterranean' }); // Seville
    expect(region(36.84, -2.46).climate).toBe('mediterranean'); // Almería
    expect(region(35.17, 33.36).climate).toBe('mediterranean'); // Nicosia: Cyprus stays
  });

  it('gives New Zealand its own style under Australia\'s gates', () => {
    const auckland = region(-36.85, 174.76);
    expect(auckland).toMatchObject({ subArea: 'new-zealand', climate: 'australia' });
    expect(auckland.style).toBe(NEW_ZEALAND_STYLE);
    expect(region(-43.53, 172.64).subArea).toBe('new-zealand'); // Christchurch
    expect(region(-33.87, 151.21)).toEqual({ climate: 'australia', subArea: null, style: null, midpoint: { lat: -33.87, lng: 151.21 } }); // Sydney
  });

  it('dresses the sub-areas in their own styles', () => {
    expect(region(52.37, 4.9).style).toBe(LOW_COUNTRIES_STYLE);
    expect(region(55.86, -4.25).style).toBe(SCOTLAND_STYLE);
    expect(region(45.07, 7.69).style).toBe(NORTH_ITALY_STYLE); // Turin
  });

  it('roofs northern Italy in weathered clay and some stone, duller than the coast\'s terracotta', () => {
    const chroma = (hex: string) => {
      const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
      return Math.max(...v) - Math.min(...v);
    };
    const mean = (xs: readonly { colour: string; weight: number }[]) => xs.reduce((m, x) => m + chroma(x.colour) * x.weight, 0) / xs.reduce((m, x) => m + x.weight, 0);
    expect(mean(NORTH_ITALY_STYLE.roofs)).toBeLessThan(mean(BUILDING_STYLES.mediterranean!.roofs) * 0.8);
    expect(NORTH_ITALY_STYLE.roofs.some((r) => chroma(r.colour) < 0.08)).toBe(true);
  });

  it('keeps the tree climate where no sub-area holds the course, and without a course', () => {
    expect(resolveBuildingRegion([], 'other')).toEqual({ climate: 'other', subArea: null, style: null, midpoint: null });
    expect(resolveBuildingRegion(null, 'oceanic')).toEqual({ climate: 'oceanic', subArea: null, style: null, midpoint: null });
    expect(buildingSubAreaAt({ lat: 48.14, lng: 11.58 })).toBeNull(); // Munich
  });
});

describe('regional-architecture: the styles', () => {
  it('leaves today\'s table as it was (flag off)', () => {
    for (const c of TREE_CLIMATES) expect(buildingStyleFor(c)).toBe(BUILDING_STYLES[c]);
    for (const c of ['oceanic', 'continental', 'mediterranean', 'na-west', 'east-asia', 'arid', 'south-america', 'other'] as const) {
      expect(BUILDING_STYLES_REGIONAL[c]).toBe(BUILDING_STYLES[c]);
    }
  });

  it('refines the climates the audit found mis-dressed (flag on)', () => {
    for (const c of TREE_CLIMATES) expect(buildingStyleFor(c, true)).toBe(BUILDING_STYLES_REGIONAL[c]);
    expect(BUILDING_STYLES_REGIONAL.boreal?.flatWalls?.some((c) => c.facade === 'render')).toBe(true);
    expect(BUILDING_STYLES_REGIONAL['na-east']?.flatWalls?.[0]).toEqual({ facade: 'brick', colour: '#b25e48', weight: 4 });
    expect(BUILDING_STYLES_REGIONAL['na-south']?.walls.filter((c) => c.facade === 'render').length).toBe(4);
    expect(BUILDING_STYLES_REGIONAL['na-pacific']?.walls.find((c) => c.colour === '#eeeee8')?.weight).toBe(1);
    expect(BUILDING_STYLES_REGIONAL.tropical?.roofs.find((c) => c.roof === 'tile')?.weight).toBe(2);
    expect(BUILDING_STYLES_REGIONAL.australia?.roofs.some((c) => c.colour === '#a4a8a8')).toBe(true);
    expect(BUILDING_STYLES_REGIONAL['southern-africa']?.roofs.some((c) => c.colour === '#4a4648')).toBe(true);
  });

  const FACADES: ReadonlySet<FacadeMaterial> = new Set(['brick', 'stone', 'render', 'timber', 'concrete']);
  const ROOFS: ReadonlySet<RoofMaterial> = new Set(['tile', 'slate', 'metal-sheet']);
  const allWalls = (s: BuildingStyle) => [...s.walls, ...(s.flatWalls ?? []), ...(s.pitchedWalls ?? [])];

  it('every resolved style has positive weights, hex colours and finishes the kit wears, and dresses every profile', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -60, max: 70, noNaN: true }),
        fc.double({ min: -180, max: 180, noNaN: true }),
        fc.constantFrom(...TREE_CLIMATES),
        fc.integer({ min: 0, max: 2 ** 30 }),
        (lat, lng, tree: TreeClimate, id) => {
          const resolved = resolveBuildingRegion(at(lat, lng), tree);
          const style = resolved.style ?? buildingStyleFor(resolved.climate, true);
          if (style === null) return resolved.climate === 'other';
          for (const c of allWalls(style)) {
            expect(FACADES.has(c.facade)).toBe(true);
            expect(c.colour).toMatch(/^#[0-9a-f]{6}$/);
            expect(c.weight).toBeGreaterThan(0);
          }
          for (const c of style.roofs) {
            expect(ROOFS.has(c.roof)).toBe(true);
            expect(c.colour).toMatch(/^#[0-9a-f]{6}$/);
            expect(c.weight).toBeGreaterThan(0);
          }
          // Each profile the region dresses finds a wall it may wear, pitched or flat.
          for (const profile of ['house', 'residential', 'apartments', 'shop']) {
            for (const pitched of [true, false]) {
              expect(regionalLookFor({ style, profile, id, pitched }).wall).toBeGreaterThan(0);
            }
          }
          return true;
        },
      ),
      { numRuns: 300 },
    );
  });
});

describe('regional-architecture: the placement', () => {
  const twente = at(52.22, 6.89);
  const input = (regionalArchitecture: boolean): OsmBuildingPlacementInput => ({
    buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 30, z: -60, halfWidth: 5, halfDepth: 4, height: 9, tagKind: 'house', id: 61000 + i })),
    course: null,
    caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
    climate: treeClimateFor(twente),
    northGermanPlain: false,
    buildingRegion: resolveBuildingRegion(twente, treeClimateFor(twente)),
    options: { regionalBuildings: true, pastelFronts: true, northGermanFronts: true, regionalArchitecture },
    footing: null,
    halfWidthAt: () => 30,
  });
  const wallFacades = (placed: ReturnType<typeof placeOsmBuildings>): (FacadeMaterial | undefined)[] => {
    const byPacked = new Map<number, FacadeMaterial>();
    for (const authored of Object.values(KIT_AUTHORED)) {
      for (const c of [...LOW_COUNTRIES_STYLE.walls]) byPacked.set(packMultiplier(colourMultiplier(c.colour, authored.wall)), c.facade);
    }
    return placed.groups.flatMap((g) => g.instances.map((i) => ('regionPaint' in i && Array.isArray(i.regionPaint) ? byPacked.get(Number(i.regionPaint[1])) : undefined)));
  };

  it('dresses a Twente course in Dutch brick with the flag', () => {
    const facades = wallFacades(placeOsmBuildings(input(true)));
    expect(facades.length).toBeGreaterThan(40);
    expect(facades.filter((f) => f === 'brick').length / facades.length).toBeGreaterThan(0.6);
  });

  it('leaves the placement as it was without the flag', () => {
    const withoutRegion: OsmBuildingPlacementInput = { ...input(false), buildingRegion: undefined };
    expect(JSON.stringify(placeOsmBuildings(input(false)).groups)).toBe(JSON.stringify(placeOsmBuildings(withoutRegion).groups));
    // Without the flag Twente keeps central Europe's pastels: next to no Dutch brick.
    const facades = wallFacades(placeOsmBuildings(input(false)));
    expect(facades.filter((f) => f === 'brick').length / facades.length).toBeLessThan(0.3);
  });
});
