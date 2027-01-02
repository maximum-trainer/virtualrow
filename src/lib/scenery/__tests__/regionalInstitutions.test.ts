import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { placeOsmBuildings, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';
import { buildingSpecsToSceneryGlbs, institutionFacade, type BuildingKitOptions, type BuildingSpec } from '../buildingKit';
import { INSTITUTION_TAGS, institutionKind } from '../osmBuildingKit';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { BUILDING_STYLES_REGIONAL, KIT_AUTHORED, SCOTLAND_STYLE, colourMultiplier, packMultiplier, resolveBuildingRegion } from '../regionalBuildings';
import { MATERIAL_ATLAS_TILE, type FacadeMaterial } from '../buildingMaterials';
import { treeClimateFor, type TreeClimate } from '../treeClimate';

const at = (lat: number, lng: number) => [{ lat, lng }];
const boston = at(42.36, -71.1);
const prague = at(50.08, 14.42);

/** Every switch that dresses a house, on: an institution must take none of them. */
const DRESSINGS = {
  regionalBuildings: true,
  regionalRoofs: true,
  osmTerraces: true,
  rowVariety: true,
  buildingVariety: true,
  storeyFit: true,
  eaveHeights: true,
  housePorches: true,
  porchShutters: true,
  houseShutters: true,
  lowVerandas: true,
  tripleDeckers: true,
  houseBalconies: true,
  lowBowFronts: true,
  houseDormers: true,
  halfTimber: true,
  houseShops: true,
  orielFronts: true,
  houseCrossgables: true,
  masonryCommercial: true,
  masonryFronts: true,
  commercialLofts: true,
  loftFronts: true,
  outbuildings: true,
} as const;

const spec = (tagKind: string, i: number, height: number, halfWidth = 7, halfDepth = 5): BuildingSpec => ({
  x: i * 80,
  z: -60,
  halfWidth,
  halfDepth,
  height,
  tagKind,
  id: 72000 + i,
});

const campus = (tags: readonly string[]): BuildingSpec[] =>
  tags.flatMap((tag, t) =>
    [5, 9, 12, 15, 22].map((h, k) => spec(tag, t * 10 + k, h)).concat(
      // A long campus range: under `osm-terraces` a row of the block.
      spec(tag, t * 10 + 7, 14, 40, 9),
    ),
  );

const input = (coordinates: { lat: number; lng: number }[], buildings: BuildingSpec[], regionalArchitecture: boolean): OsmBuildingPlacementInput => ({
  buildings,
  course: null,
  caps: { maxBuildingsPerKm: 10000, maxBuildingsPerSegment: 10000, maxRoofForms: 3 },
  climate: treeClimateFor(coordinates),
  northGermanPlain: false,
  buildingRegion: resolveBuildingRegion(coordinates, treeClimateFor(coordinates)),
  options: { ...DRESSINGS, regionalArchitecture },
  footing: null,
  halfWidthAt: () => 30,
});

const HOUSE_DRESSING = /decker|veranda|porch|shutters|balconies|filant|timber|dormers|-low|cross|oriel|shop|loft|gambrel|hip|steep|mansard|gable/;
const facadeOf = (code: number): FacadeMaterial | undefined =>
  (Object.keys(MATERIAL_ATLAS_TILE) as FacadeMaterial[]).find((f) => MATERIAL_ATLAS_TILE[f] === (code % 32) - 1);

const instancesOf = (placed: ReturnType<typeof placeOsmBuildings>) =>
  placed.groups.flatMap((g) => g.instances.map((i) => ({ id: g.id, ...i })));

describe('regional-architecture: institutions (osmBuildingKit)', () => {
  it('names the campus, civic and boathouse tags', () => {
    for (const tag of ['university', 'college', 'dormitory', 'school', 'kindergarten', 'hospital', 'civic', 'public', 'government', 'townhall', 'library', 'museum']) {
      expect(institutionKind(tag)).toBe('institution');
    }
    expect(institutionKind('boathouse')).toBe('boathouse');
    expect(institutionKind(' University ')).toBe('institution');
    expect(INSTITUTION_TAGS.has('boathouse')).toBe(true);
    for (const tag of [undefined, 'yes', 'house', 'apartments', 'residential', 'retail', 'church', 'garage']) expect(institutionKind(tag)).toBeNull();
  });
});

describe('regional-architecture: institutions on a Boston course (na-east)', () => {
  const buildings = [
    ...campus(['university', 'dormitory', 'school']),
    spec('boathouse', 90, 9, 18, 8),
    spec('boathouse', 91, 4, 2.5, 2),
  ];
  const placed = instancesOf(placeOsmBuildings(input(boston, buildings, true)));
  const blocks = placed.filter((i) => i.id.startsWith('d-osm-commercial'));

  it('draws every campus building as a masonry block, no house dressing', () => {
    const ids = new Set(placed.map((i) => i.id));
    expect([...ids].filter((id) => HOUSE_DRESSING.test(id))).toEqual([]);
    for (const id of ids) expect(id).toMatch(/^(d-osm-commercial-(medium|large)-masonry(-piers|-arched)?|b01-boathouse-new-england|d-osm-outbuilding-shed)$/);
    expect(ids.has('d-osm-commercial-large-masonry')).toBe(true);
    // A campus range repeats the block along its length.
    expect(blocks.length).toBeGreaterThan(buildings.length - 2);
  });

  it('finishes the campus walls in brick, painted the region\'s brick', () => {
    const style = BUILDING_STYLES_REGIONAL['na-east']!;
    const bricks = new Set((style.flatWalls ?? style.walls).filter((c) => c.facade === 'brick').map((c) => packMultiplier(colourMultiplier(c.colour, KIT_AUTHORED['residential']!.wall))));
    expect(blocks.length).toBeGreaterThan(0);
    for (const b of blocks) {
      expect(facadeOf(b.materialCode ?? 0)).toBe('brick');
      expect(bricks.has(b.regionPaint?.[1] ?? -1)).toBe(true);
    }
  });

  it('stands a boathouse as the kit boathouse, a small one as a shed', () => {
    const boat = placed.filter((i) => i.id === 'b01-boathouse-new-england');
    expect(boat).toHaveLength(1);
    expect(boat[0]!.position[0]).toBe(90 * 80);
    expect(placed.filter((i) => i.id === 'd-osm-outbuilding-shed').map((i) => i.position[0])).toEqual([91 * 80]);
  });
});

describe('regional-architecture: institutions on a European course', () => {
  const buildings = [...campus(['school', 'hospital']), spec('boathouse', 90, 9, 14, 7)];
  const placed = instancesOf(placeOsmBuildings(input(prague, buildings, true)));

  it('draws schools and hospitals in render masonry, with no North American dressing', () => {
    const blocks = placed.filter((i) => i.id.startsWith('d-osm-commercial'));
    expect(blocks.length).toBeGreaterThan(buildings.length - 2);
    expect(placed.map((i) => i.id).filter((id) => HOUSE_DRESSING.test(id) || id.includes('new-england'))).toEqual([]);
    for (const b of blocks) expect(facadeOf(b.materialCode ?? 0)).toBe('render');
  });

  it('stands its boathouse as the brick and timber one', () => {
    expect(placed.filter((i) => i.id === 'b02-boathouse-uk-victorian')).toHaveLength(1);
  });
});

describe('regional-architecture: an institution\'s walls (institutionFacade)', () => {
  it('builds North America\'s institutions in brick, elsewhere in the region\'s commonest masonry', () => {
    for (const c of ['na-east', 'na-south', 'na-west', 'na-pacific'] as const) expect(institutionFacade(c, BUILDING_STYLES_REGIONAL[c])).toBe('brick');
    expect(institutionFacade('oceanic', BUILDING_STYLES_REGIONAL.oceanic)).toBe('brick');
    expect(institutionFacade('oceanic', SCOTLAND_STYLE)).toBe('stone');
    expect(institutionFacade('continental', BUILDING_STYLES_REGIONAL.continental)).toBe('render');
    expect(institutionFacade('mediterranean', BUILDING_STYLES_REGIONAL.mediterranean)).toBe('render');
    expect(institutionFacade('other', null)).toBe('stone');
  });
});

describe('regional-architecture: institutions without the flag', () => {
  const buildings = [...campus(['university', 'dormitory', 'school', 'hospital']), spec('boathouse', 90, 9, 18, 8)];

  it('keeps the placement byte for byte', () => {
    const off = input(boston, buildings, false);
    expect(JSON.stringify(placeOsmBuildings(off).groups)).toBe(JSON.stringify(placeOsmBuildings({ ...off, buildingRegion: undefined }).groups));
    // Off, a campus still falls to the residential kit (what the flag mends).
    expect(placeOsmBuildings(off).groups.some((g) => g.id.startsWith('d-osm-residential'))).toBe(true);
    expect(placeOsmBuildings(off).groups.some((g) => g.id.startsWith('b01-'))).toBe(false);
  });

  it('changes no building but an institution (property)', () => {
    const tags = ['yes', 'house', 'residential', 'apartments', 'detached', 'terrace', 'retail', 'commercial', 'office', 'industrial', 'church', 'garage', 'shed', undefined];
    const opts: BuildingKitOptions = { terraces: true, rowVariety: true, storeyFit: true, housePorches: true, houseShutters: true, tripleDeckers: true, lowVerandas: true, masonryCommercial: true, outbuildings: true };
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            tag: fc.constantFrom(...tags),
            x: fc.integer({ min: -2000, max: 2000 }),
            halfWidth: fc.double({ min: 1, max: 60, noNaN: true }),
            halfDepth: fc.double({ min: 1, max: 30, noNaN: true }),
            height: fc.double({ min: 2, max: 40, noNaN: true }),
            id: fc.nat(),
          }),
          { maxLength: 12 },
        ),
        fc.constantFrom<TreeClimate[]>('na-east', 'oceanic', 'continental', 'mediterranean', 'australia', 'other'),
        (rows, climate) => {
          const specs: BuildingSpec[] = rows.map((r) => ({ x: r.x, z: 0, halfWidth: r.halfWidth, halfDepth: r.halfDepth, height: r.height, id: r.id, ...(r.tag ? { tagKind: r.tag } : {}) }));
          const off = buildingSpecsToSceneryGlbs(specs, BUILT_IN_FOOTPRINT_LOOKUP, opts);
          const on = buildingSpecsToSceneryGlbs(specs, BUILT_IN_FOOTPRINT_LOOKUP, { ...opts, institutions: climate });
          expect(JSON.stringify(on)).toBe(JSON.stringify(off));
        },
      ),
      { seed: 20261231, numRuns: 150 },
    );
  });
});
