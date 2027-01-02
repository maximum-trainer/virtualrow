import { KIT_INDUSTRIAL_BIT, packKitMaterial } from '../buildingMaterials';
// The OSM-building stage: its route switches reach the kit.
import { describe, expect, it } from 'vitest';
import type { BuildingSpec } from '../buildingKit';
import { placeOsmBuildings, type OsmBuildingOptions } from '../osmBuildingPlacement';
import { facesPoint } from '../buildingKit';

const blocks: BuildingSpec[] = Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -60, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 1000 + i }));

const ids = (options: OsmBuildingOptions): Set<string> =>
  new Set(
    placeOsmBuildings({
      buildings: blocks,
      course: null,
      caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
      climate: 'oceanic',
      options,
      footing: null,
      halfWidthAt: () => 30,
    }).groups.map((g) => g.id),
  );

describe('placeOsmBuildings', () => {
  it('gives some gabled blocks bay windows with `oriel-fronts`, none without', () => {
    expect(ids({ regionalRoofs: true, orielFronts: true })).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-oriel']));
    expect(ids({ regionalRoofs: true })).toEqual(new Set(['d-osm-residential-medium-gable']));
  });

  it('gives some gabled blocks a cross-gable with `house-crossgables`, never an oriel one', () => {
    expect(ids({ regionalRoofs: true, houseCrossgables: true })).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-cross']));
    expect(ids({ regionalRoofs: true, orielFronts: true, houseCrossgables: true })).toEqual(
      new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-oriel', 'd-osm-residential-medium-gable-cross']),
    );
  });

  it('gives some plain gabled blocks balconies with `house-balconies`, never an oriel or cross-gabled one', () => {
    expect(ids({ regionalRoofs: true, houseBalconies: true })).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-balconies']));
    const all = ids({ regionalRoofs: true, orielFronts: true, houseCrossgables: true, houseBalconies: true });
    expect([...all].filter((id) => id.includes('-oriel-') || id.includes('-cross-'))).toEqual([]);
  });

  it('gives the small shops a cornice front or an awning with `shop-variants`', () => {
    const shops: BuildingSpec[] = Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -60, halfWidth: 6, halfDepth: 4, height: 6, tagKind: 'retail', id: 2000 + i }));
    const shopIds = (options: OsmBuildingOptions): Set<string> =>
      new Set(
        placeOsmBuildings({
          buildings: shops,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
          climate: 'oceanic',
          options,
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id).filter((id) => id.startsWith('d-osm-commercial')),
      );
    expect(shopIds({ shopVariants: true })).toEqual(new Set(['d-osm-commercial-small', 'd-osm-commercial-small-cornice', 'd-osm-commercial-small-awning']));
    expect(shopIds({})).toEqual(new Set(['d-osm-commercial-small']));
  });

  it('puts a shop in some plain gabled blocks with `house-shops`, never in a balconied one', () => {
    expect(ids({ regionalRoofs: true, houseShops: true })).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-shop']));
    const all = ids({ regionalRoofs: true, houseBalconies: true, houseShops: true });
    expect([...all].some((id) => id.includes('balconies-shop'))).toBe(false);
  });

  it('turns some small sheds into sawtooth workshops with `industrial-variants`', () => {
    const sheds: BuildingSpec[] = Array.from({ length: 40 }, (_, i) => ({ x: i * 40, z: -60, halfWidth: 7.5, halfDepth: 5, height: 5, tagKind: 'industrial', id: 7000 + i }));
    const shedIds = (options: OsmBuildingOptions): string[] =>
      placeOsmBuildings({
        buildings: sheds,
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options,
        footing: null,
        halfWidthAt: () => 30,
      }).groups.map((g) => g.id);
    expect(shedIds({ industrialVariants: true }).some((id) => id.endsWith('-sawtooth'))).toBe(true);
    expect(shedIds({}).some((id) => id.endsWith('-sawtooth'))).toBe(false);
  });

  it('clads a warehouse in brick under slate, not in the works cladding', () => {
    const halls: BuildingSpec[] = Array.from({ length: 40 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 15, halfDepth: 7.5, height: 12, tagKind: 'industrial', id: 9000 + i }));
    const groups = placeOsmBuildings({
      buildings: halls,
      course: null,
      caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
      climate: 'oceanic',
      options: { industrialVariants: true },
      footing: null,
      halfWidthAt: () => 30,
    }).groups;
    const codes = (id: string): number[] => groups.filter((g) => g.id === id).flatMap((g) => g.instances.map((i) => i.materialCode ?? 0));
    const warehouses = codes('d-osm-industrial-medium-warehouse');
    expect(warehouses.length).toBeGreaterThan(0);
    for (const c of warehouses) {
      expect(c & KIT_INDUSTRIAL_BIT).toBe(0);
      expect(c).toBe(packKitMaterial({ facade: 'brick', roof: 'slate' }));
    }
    for (const c of codes('d-osm-industrial-medium')) expect(c & KIT_INDUSTRIAL_BIT).toBe(KIT_INDUSTRIAL_BIT);
  });

  it('frames some gabled blocks with `half-timber`, only in central and north-west Europe', () => {
    const timbered = (climate: 'continental' | 'mediterranean'): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 30, z: -60, halfWidth: 7, halfDepth: 5, height: 14, tagKind: 'residential', roofShape: 'gabled', id: 12000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate,
        options: { regionalRoofs: true, halfTimber: true },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-timber'));
    expect(timbered('continental')).toBe(true);
    expect(timbered('mediterranean')).toBe(false);
  });

  it('stacks porches on some blocks with `triple-deckers`, only in New England', () => {
    const deckers = (climate: 'na-east' | 'continental'): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 30, z: -60, halfWidth: 7, halfDepth: 5, height: 14, tagKind: 'residential', id: 15000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate,
        options: { tripleDeckers: true },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-decker'));
    expect(deckers('na-east')).toBe(true);
    expect(deckers('continental')).toBe(false);
  });

  it('hangs `courtyard-galleries` on the pitched town houses in central Europe only', () => {
    const galleries = (on: boolean, climate: 'continental' | 'na-east'): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', roofShape: 'hipped', id: 27000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate,
        options: { regionalRoofs: true, courtyardGalleries: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.find((g) => g.id === 'd-osm-pavlac-medium')?.instances.length ?? 0;
    expect(galleries(false, 'continental')).toBe(0);
    expect(galleries(true, 'continental')).toBeGreaterThan(10);
    expect(galleries(true, 'na-east')).toBe(0);
  });

  it('hangs `fire-escapes` on the flat blocks in New England only', () => {
    const escapes = (on: boolean, climate: 'continental' | 'na-east'): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 9, halfDepth: 7, height: 25, tagKind: 'residential', id: 24000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate,
        options: { fireEscapes: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.find((g) => g.id === 'd-osm-fire-escape')?.instances.length ?? 0;
    expect(escapes(false, 'na-east')).toBe(0);
    expect(escapes(true, 'na-east')).toBeGreaterThan(20);
    expect(escapes(true, 'continental')).toBe(0);
  });

  it('passes `rusticated-bases` on to the kit in central Europe only', () => {
    const rustic = (on: boolean, climate: 'continental' | 'na-east'): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', roofShape: 'mansard', id: 21000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate,
        options: { regionalRoofs: true, rusticBases: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-rustic'));
    expect(rustic(false, 'continental')).toBe(false);
    expect(rustic(true, 'continental')).toBe(true);
    expect(rustic(true, 'na-east')).toBe(false);
  });

  it('passes `iron-balconies` on to the kit', () => {
    const ironwork = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 9, halfDepth: 7, height: 28, tagKind: 'residential', roofShape: 'hipped', id: 21000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'continental',
        options: { regionalRoofs: true, ironBalconies: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-ironwork'));
    expect(ironwork(false)).toBe(false);
    expect(ironwork(true)).toBe(true);
  });

  it('passes `block-shops` on to the kit', () => {
    const shops = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 9, halfDepth: 7, height: 24, tagKind: 'residential', id: 35000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { regionalRoofs: true, blockBalconies: true, blockShops: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.startsWith('d-osm-residential-large') && g.id.endsWith('-shop'));
    expect(shops(false)).toBe(false);
    expect(shops(true)).toBe(true);
  });

  it('passes `shop-fronts` on to the kit', () => {
    const fronts = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 6, halfDepth: 4, height: 6, tagKind: 'commercial', id: 33000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'na-east',
        options: { shopVariants: true, shopFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id === 'd-osm-commercial-small-twin' || g.id === 'd-osm-commercial-small-false-front');
    expect(fronts(false)).toBe(false);
    expect(fronts(true)).toBe(true);
  });

  it('passes `porch-shutters` on to the kit', () => {
    const both = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 160 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 4, halfDepth: 3.5, height: 6, tagKind: 'residential', id: 31000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'na-east',
        options: { regionalRoofs: true, housePorches: true, porchShutters: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-porch-shutters'));
    expect(both(false)).toBe(false);
    expect(both(true)).toBe(true);
  });

  it('passes `low-bow-fronts` on to the kit', () => {
    const bows = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 7, halfDepth: 5, height: 9, tagKind: 'residential', id: 29000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'continental',
        options: { regionalRoofs: true, storeyFit: true, lowBowFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-low-oriel'));
    expect(bows(false)).toBe(false);
    expect(bows(true)).toBe(true);
  });

  it('passes `mansard-towers` on to the kit', () => {
    const towers = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 120 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 8, tagKind: 'residential', id: 54000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { regionalRoofs: true, storeyFit: true, mansardTowers: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-tower'));
    expect(towers(false)).toBe(false);
    expect(towers(true)).toBe(true);
  });

  it('passes `wide-aprons` on to the kit', () => {
    const apronX = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -120, halfWidth: 10, halfDepth: 7, height: 14, tagKind: 'commercial', id: 56000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { townAprons: true, wideAprons: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.find((g) => g.id === 'd-osm-apron')?.instances[0]?.scaleXZ?.[0] ?? 0;
    expect(apronX(true)).toBeGreaterThan(apronX(false));
  });

  it('passes `loft-fronts` on to the kit', () => {
    const fronts = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 10, halfDepth: 7, height: 14, tagKind: 'commercial', id: 55000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { commercialLofts: true, loftFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => /-loft-(tank|sign)$/.test(g.id));
    expect(fronts(false)).toBe(false);
    expect(fronts(true)).toBe(true);
  });

  it('passes `masonry-fronts` on to the kit', () => {
    const fronts = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 10, halfDepth: 7, height: 14, tagKind: 'commercial', id: 53000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { masonryCommercial: true, masonryFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => /-masonry-(piers|arched)$/.test(g.id));
    expect(fronts(false)).toBe(false);
    expect(fronts(true)).toBe(true);
  });

  it('passes `low-verandas` on to the kit in North America only', () => {
    const verandas = (on: boolean, climate: 'na-east' | 'oceanic'): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 8, tagKind: 'residential', id: 52000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate,
        options: { regionalRoofs: true, storeyFit: true, lowVerandas: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-veranda'));
    expect(verandas(false, 'na-east')).toBe(false);
    expect(verandas(true, 'oceanic')).toBe(false);
    expect(verandas(true, 'na-east')).toBe(true);
  });

  it('passes `stepped-gables` on to the kit in northern Europe only', () => {
    const stepped = (on: boolean, climate: 'oceanic' | 'mediterranean'): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 200 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 3.6, halfDepth: 5.2, height: 13, tagKind: 'residential', id: 59000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate,
        options: { narrowFronts: true, steppedGables: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id === 'd-osm-residential-narrow-stepped');
    expect(stepped(false, 'oceanic')).toBe(false);
    expect(stepped(true, 'oceanic')).toBe(true);
    expect(stepped(true, 'mediterranean')).toBe(false);
  });

  it('steps the gabled blocks under `stepped-gables` too', () => {
    const stepped = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 120 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', roofShape: 'gabled', id: 61000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { regionalRoofs: true, steppedGables: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id === 'd-osm-residential-medium-gable-stepped');
    expect(stepped(false)).toBe(false);
    expect(stepped(true)).toBe(true);
  });

  it('tiles a stretched built row under `terrace-tiling`', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 30, halfDepth: 14, height: 6, tagKind: 'residential', id: 62001 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { osmTerraces: true, terraceTiling: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.includes('-x')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(false)).toBe(1);
    expect(copies(true)).toBeGreaterThan(1);
  });

  it('tiles a row on a block-sized footprint round its edge under `tiling-reach`', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 70, halfDepth: 50, height: 6, tagKind: 'residential', id: 62002 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { osmTerraces: true, terraceTiling: true, tilingReach: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.includes('-x')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(false)).toBeLessThanOrEqual(9);
    expect(copies(true)).toBeGreaterThan(9);
  });

  it('drops the apron of a lone town building under `lone-aprons`, keeps it in a street', () => {
    const aprons = (on: boolean, spacing: number): number =>
      placeOsmBuildings({
        buildings: [0, 1].map((i) => ({ x: i * spacing, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 63000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { townAprons: true, loneAprons: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.find((g) => g.id === 'd-osm-apron')?.instances.length ?? 0;
    expect(aprons(false, 200)).toBe(2);
    expect(aprons(true, 200)).toBe(0);
    expect(aprons(true, 20)).toBe(2);
  });

  it('keeps a repeated block\'s copies to 500 m from the course with `repeat-far`', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 500, z: -400, halfWidth: 40, halfDepth: 8, height: 12, tagKind: 'residential', id: 68000 }],
        course: [[0, 0], [1000, 0]],
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { osmTerraces: true, terracesNear: true, repeatFar: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.startsWith('d-osm') && !/apron|roof/.test(g.id)).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(false)).toBe(1);
    expect(copies(true)).toBeGreaterThan(1);
  });

  it('counts a turned shop row against the shop\'s own width with `terrace-turn-fit`', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 22.2, halfDepth: 17.7, height: 3, tagKind: 'retail', id: 69000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { osmTerraces: true, smallPerimeter: true, terraceTurnFit: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.startsWith('d-osm-commercial')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(true)).toBeLessThan(copies(false));
  });

  it('passes `mansard-gables` on to the kit', () => {
    const gabled = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 80, z: -80, halfWidth: 9, halfDepth: 7, height: 25, tagKind: 'residential', id: 70000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { regionalRoofs: true, mansardGables: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-gable'));
    expect(gabled(false)).toBe(false);
    expect(gabled(true)).toBe(true);
  });

  it('stands more copies round a very large footprint with `perimeter-reach`', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 63.7, halfDepth: 45.6, height: 12, tagKind: 'residential', id: 71000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { osmTerraces: true, smallPerimeter: true, largePerimeter: true, perimeterReach: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.startsWith('d-osm-residential')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(true)).toBeGreaterThan(copies(false));
  });

  it('draws a small home lot as a garage or a shed with `outbuildings`, near its own height', () => {
    const place = (on: boolean) =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 3, halfDepth: 1.8, height: 6, tagKind: 'residential', id: 72000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { outbuildings: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.startsWith('d-osm'));
    expect(place(false).some((g) => g.id.includes('outbuilding'))).toBe(false);
    const out = place(true).find((g) => g.id.includes('outbuilding'));
    expect(out?.instances[0]?.scaleY).toBeLessThanOrEqual(1.25);
  });

  it('passes `industrial-mills` on to the kit', () => {
    const mills = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 20 }, (_, i) => ({ x: i * 200, z: -120, halfWidth: 25, halfDepth: 12.5, height: 22, tagKind: 'industrial', id: 73000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { industrialMills: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-mill'));
    expect(mills(false)).toBe(false);
    expect(mills(true)).toBe(true);
  });

  it('passes `cornice-fronts` on to the kit', () => {
    const cornices = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 74000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { regionalRoofs: true, corniceFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-cornice'));
    expect(cornices(false)).toBe(false);
    expect(cornices(true)).toBe(true);
  });

  it('stands a one-storey cottage near its own size under `eave-heights`', () => {
    const scaleY = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 4, halfDepth: 3.5, height: 3, heightTagged: true, tagKind: 'house', id: 75001 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { eaveHeights: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.flatMap((g) => g.instances)[0]!.scaleY ?? 1;
    expect(scaleY(true)).toBeGreaterThan(scaleY(false) * 1.4);
  });

  it('leaves a small shop at its own height under `eave-heights`', () => {
    const scaleY = (on: boolean): number =>
      placeOsmBuildings({
        buildings: [{ x: 0, z: -80, halfWidth: 5, halfDepth: 4, height: 3, heightTagged: true, tagKind: 'retail', id: 75002 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { eaveHeights: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.flatMap((g) => g.instances)[0]!.scaleY ?? 1;
    expect(scaleY(true)).toBe(scaleY(false));
  });

  it('stands mansard rows as narrow row houses in north-eastern North America under `narrow-rows`', () => {
    const narrow = (on: boolean, climate: 'na-east' | 'continental'): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 40 }, (_, i) => ({ x: i * 120, z: -80, halfWidth: 21, halfDepth: 5, height: 13, heightTagged: true, roofShape: 'mansard', tagKind: 'residential', id: 76000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate,
        options: { osmTerraces: true, regionalRoofs: true, narrowRows: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.includes('-narrow-')).reduce((n, g) => n + g.instances.length, 0);
    expect(narrow(false, 'na-east')).toBe(0);
    expect(narrow(true, 'continental')).toBe(0);
    expect(narrow(true, 'na-east')).toBeGreaterThan(0);
  });

  it('paints central Europe\'s walls in more colours under `pastel-fronts`', () => {
    const colours = (on: boolean): number =>
      new Set(
        placeOsmBuildings({
          buildings: Array.from({ length: 200 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 77000 + i })),
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'continental',
          options: { regionalBuildings: true, pastelFronts: on },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.flatMap((g) => g.instances.map((i) => i.regionPaint?.[1] ?? 0)),
      ).size;
    expect(colours(true)).toBeGreaterThan(colours(false));
  });

  it('paints a row of small shops in the region\'s walls under `shop-walls`', () => {
    const colours = (on: boolean): number =>
      new Set(
        placeOsmBuildings({
          buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 6, halfDepth: 4, height: 4.5, tagKind: 'retail', id: 78000 + i })),
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'na-east',
          options: { regionalBuildings: true, shopWalls: on },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.flatMap((g) => g.instances.map((i) => i.regionPaint?.[1] ?? 0)),
      ).size;
    expect(colours(false)).toBe(1);
    expect(colours(true)).toBeGreaterThan(2);
  });

  it('stops a row\'s neighbouring copies drawing the same variant under `row-unique`', () => {
    const repeats = (on: boolean): number => {
      const groups = placeOsmBuildings({
        buildings: Array.from({ length: 30 }, (_, i) => ({ x: i * 200, z: -80, halfWidth: 40, halfDepth: 6, height: 14, tagKind: 'residential', id: 79000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { osmTerraces: true, rowVariety: true, rowUnique: on, houseBalconies: true, houseDormers: true, houseShops: true },
        footing: null,
        halfWidthAt: () => 30,
      }).groups;
      const inst = groups.flatMap((g) => g.instances.map((i) => ({ v: g.id, x: i.position[0], z: i.position[2] })));
      let n = 0;
      for (let a = 0; a < inst.length; a += 1)
        for (let b = a + 1; b < inst.length; b += 1)
          if (inst[a]!.v === inst[b]!.v && Math.hypot(inst[a]!.x - inst[b]!.x, inst[a]!.z - inst[b]!.z) < 25) n += 1;
      return n;
    };
    expect(repeats(true)).toBeLessThan(repeats(false));
  });

  it('dormers more of the rows, some with shed dormers, under `more-dormers`', () => {
    const groups = (on: boolean) =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 80, z: -80, halfWidth: 12, halfDepth: 3.6, height: 6, tagKind: 'residential', id: 66500 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { osmTerraces: true, rowDormers: true, moreDormers: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups;
    const count = (on: boolean, end: string): number => groups(on).filter((g) => g.id.endsWith(end)).reduce((n, g) => n + g.instances.length, 0);
    expect(count(false, '-sheds')).toBe(0);
    expect(count(true, '-sheds')).toBeGreaterThan(0);
    expect(count(true, '-sheds') + count(true, '-dormers')).toBeGreaterThan(count(false, '-dormers'));
  });

  it('keeps a two-by-two block\'s turrets under `turret-corners`, every copy a corner', () => {
    const turrets = (on: boolean): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 30 }, (_, i) => ({ x: i * 600, z: -80, halfWidth: 140, halfDepth: 8, height: 22, roofShape: 'mansard', tagKind: 'residential', id: 81000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { osmTerraces: true, terraceTiling: true, tilingReach: true, perimeterReach: true, rowVariety: true, regionalRoofs: true, cornerTurrets: true, turretCorners: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.endsWith('-turret')).reduce((n, g) => n + g.instances.length, 0);
    expect(turrets(false)).toBeGreaterThan(0);
    expect(turrets(true)).toBe(turrets(false));
  });

  it('brings some pitched blocks\' middles forward under `block-risalit`', () => {
    const risalits = (on: boolean): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 40 }, (_, i) => ({ x: i * 300, z: -80, halfWidth: 9, halfDepth: 7, height: 26, roofShape: 'mansard', tagKind: 'residential', id: 82000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { regionalRoofs: true, blockRisalit: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => g.id.endsWith('-risalit')).reduce((n, g) => n + g.instances.length, 0);
    expect(risalits(false)).toBe(0);
    expect(risalits(true)).toBeGreaterThan(0);
  });

  it('turns every building near the course to face it under `fronts-to-water`', () => {
    const facing = (on: boolean): number => {
      const groups = placeOsmBuildings({
        buildings: Array.from({ length: 30 }, (_, i) => ({ x: i * 40 - 600, z: i % 2 === 0 ? -60 : 60, halfWidth: 7, halfDepth: 5, height: 10, tagKind: 'residential', id: 83000 + i })),
        course: [
          [-1000, 0],
          [1000, 0],
        ],
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { buildingVariety: true, frontsToWater: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups;
      const all = groups.filter((g) => g.id.startsWith('d-osm-') && !g.id.includes('apron')).flatMap((g) => g.instances);
      return all.filter((i) => facesPoint(i.rotationY ?? 0, i.position[0], i.position[2], [i.position[0], 0])).length / all.length;
    };
    expect(facing(true)).toBe(1);
    expect(facing(false)).toBeLessThan(0.9);
  });

  it('pitches more of central Europe\'s blocks under `pitched-blocks`', () => {
    const pitched = (on: boolean): number =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 300, z: -80, halfWidth: 9, halfDepth: 7, height: 20, tagKind: 'residential', id: 84000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'continental',
        options: { regionalRoofs: true, pitchedBlocks: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => /residential-large-(mansard|hip)/.test(g.id)).reduce((n, g) => n + g.instances.length, 0);
    expect(pitched(true)).toBeGreaterThan(pitched(false));
  });

  it('passes `row-dormers` on to the kit', () => {
    const dormered = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 40 }, (_, i) => ({ x: i * 80, z: -80, halfWidth: 12, halfDepth: 3.6, height: 6, tagKind: 'residential', id: 66000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { osmTerraces: true, rowDormers: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-dormers'));
    expect(dormered(false)).toBe(false);
    expect(dormered(true)).toBe(true);
  });

  it('gives a tiled row\'s copies their own roofs with `tiled-roofs`', () => {
    const forms = (on: boolean): number => {
      const ids = new Set<string>();
      for (let i = 0; i < 16; i += 1) {
        for (const g of placeOsmBuildings({
          buildings: [{ x: i * 300, z: -80, halfWidth: 30, halfDepth: 14, height: 6, tagKind: 'residential', id: 67000 + i }],
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'na-east',
          options: { osmTerraces: true, terraceTiling: true, regionalRoofs: true, rowVariety: true, tiledRoofs: on },
          footing: null,
          halfWidthAt: () => 30,
        }).groups) {
          if (/-x\d/.test(g.id)) ids.add(`${i}:${g.id.match(/-(hip|gambrel|steep)/)?.[1] ?? 'gable'}`);
        }
      }
      return ids.size;
    };
    expect(forms(true)).toBeGreaterThan(forms(false));
  });

  it('passes `apartment-variants` on to the kit', () => {
    const varied = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 40 }, (_, i) => ({ x: i * 80, z: -80, halfWidth: 15, halfDepth: 7.5, height: 28, tagKind: 'apartments', roofShape: 'flat', id: 65000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { apartmentVariants: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.startsWith('d-osm-apartments-large-'));
    expect(varied(false)).toBe(false);
    expect(varied(true)).toBe(true);
  });

  it('passes `house-turrets` on to the kit', () => {
    const turrets = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 120 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 58000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { regionalRoofs: true, houseTurrets: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-turret'));
    expect(turrets(false)).toBe(false);
    expect(turrets(true)).toBe(true);
  });

  it('passes `house-arcades` on to the kit', () => {
    const arcades = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 7, halfDepth: 5, height: 13, tagKind: 'residential', id: 51000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'oceanic',
        options: { regionalRoofs: true, houseArcades: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-arcade'));
    expect(arcades(false)).toBe(false);
    expect(arcades(true)).toBe(true);
  });

  it('passes `block-facades` on to the kit', () => {
    const fronts = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 60, z: -80, halfWidth: 9, halfDepth: 7, height: 24, tagKind: 'residential', id: 47000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { regionalRoofs: true, blockFacades: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => /-(pilasters|loggias|arcade)$/.test(g.id));
    expect(fronts(false)).toBe(false);
    expect(fronts(true)).toBe(true);
  });

  it('passes `one-storey-shops` on to the kit', () => {
    const one = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 20 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 6, halfDepth: 4, height: 3, tagKind: 'retail', id: 43000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options: { oneStoreyShops: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.startsWith('d-osm-commercial-small-one'));
    expect(one(false)).toBe(false);
    expect(one(true)).toBe(true);
  });

  it('passes `small-perimeter` on to the kit', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        // An 80 x 50 m one-storey shop: four by three stretched, or a ring of more.
        buildings: [{ x: 0, z: -200, halfWidth: 40, halfDepth: 25, height: 5, tagKind: 'retail', id: 48000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options: { osmTerraces: true, smallPerimeter: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => !g.id.includes('apron')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(false)).toBeLessThanOrEqual(12);
    expect(copies(true)).toBeGreaterThan(copies(false));
    expect(copies(true)).toBeLessThanOrEqual(20);
  });

  it('passes `large-perimeter` on to the kit', () => {
    const copies = (on: boolean): number =>
      placeOsmBuildings({
        // A 72 m square seven-storey block: two by two stretched, or a ring of twelve.
        buildings: [{ x: 0, z: -200, halfWidth: 36, halfDepth: 36, height: 24, tagKind: 'apartments', id: 41000 }],
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options: { osmTerraces: true, largePerimeter: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.filter((g) => !g.id.includes('apron')).reduce((n, g) => n + g.instances.length, 0);
    expect(copies(false)).toBeLessThanOrEqual(4);
    expect(copies(true)).toBeGreaterThan(4);
    expect(copies(true)).toBeLessThanOrEqual(12);
  });

  it('passes `narrow-fronts` on to the kit', () => {
    const narrow = (on: boolean): boolean =>
      placeOsmBuildings({
        // Seven-metre plots ten deep, three storeys: the 14 m block at half its width.
        buildings: Array.from({ length: 20 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 3.4, halfDepth: 5, height: 13, tagKind: 'residential', id: 31000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options: { narrowFronts: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.startsWith('d-osm-residential-narrow'));
    expect(narrow(false)).toBe(false);
    expect(narrow(true)).toBe(true);
  });

  it('passes `dormer-balconies` on to the kit', () => {
    const both = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 160 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 7, halfDepth: 5, height: 12, tagKind: 'residential', roofShape: 'gabled', id: 27000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'continental',
        options: { regionalRoofs: true, houseDormers: true, dormerBalconies: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-dormers-balconies'));
    expect(both(false)).toBe(false);
    expect(both(true)).toBe(true);
  });

  it('passes `balcon-filant` on to the kit', () => {
    const filant = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 120 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 7, halfDepth: 5, height: 12, tagKind: 'residential', roofShape: 'gabled', id: 25000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'continental',
        options: { regionalRoofs: true, houseBalconies: true, balconFilant: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-filant'));
    expect(filant(false)).toBe(false);
    expect(filant(true)).toBe(true);
  });

  it('passes `roof-gardens` on to the kit', () => {
    const gardens = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 80 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 9, halfDepth: 7, height: 25, tagKind: 'residential', id: 23000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'na-east',
        options: { regionalRoofs: true, blockSetbacks: true, roofGardens: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-setback-garden'));
    expect(gardens(false)).toBe(false);
    expect(gardens(true)).toBe(true);
  });

  it('passes `corner-turrets` on to the kit', () => {
    const turrets = (on: boolean): boolean =>
      placeOsmBuildings({
        buildings: Array.from({ length: 60 }, (_, i) => ({ x: i * 40, z: -80, halfWidth: 9, halfDepth: 7, height: 28, tagKind: 'residential', roofShape: 'hipped', id: 18000 + i })),
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'continental',
        options: { regionalRoofs: true, cornerTurrets: on },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.some((g) => g.id.endsWith('-turret'));
    expect(turrets(false)).toBe(false);
    expect(turrets(true)).toBe(true);
  });

  it('gives some small homes a porch with `house-porches`', () => {
    const homes: BuildingSpec[] = Array.from({ length: 60 }, (_, i) => ({ x: i * 30, z: -60, halfWidth: 4, halfDepth: 3.5, height: 6, tagKind: 'house', id: 4000 + i }));
    const homeIds = (options: OsmBuildingOptions): string[] =>
      placeOsmBuildings({
        buildings: homes,
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
        climate: 'oceanic',
        options,
        footing: null,
        halfWidthAt: () => 30,
      }).groups.map((g) => g.id);
    expect(homeIds({ housePorches: true }).some((id) => id.endsWith('-porch'))).toBe(true);
    expect(homeIds({}).some((id) => id.endsWith('-porch'))).toBe(false);
    const both = homeIds({ housePorches: true, houseShutters: true });
    expect(both.some((id) => id.endsWith('-shutters'))).toBe(true);
    expect(both.some((id) => id.endsWith('-porch-shutters'))).toBe(false);
  });

  it('turns some glass-band commercial blocks into brick lofts with `commercial-lofts`', () => {
    const offices: BuildingSpec[] = Array.from({ length: 60 }, (_, i) => ({ x: i * 50, z: -60, halfWidth: 10, halfDepth: 7, height: 14, tagKind: 'commercial', id: 3000 + i }));
    const officeIds = (options: OsmBuildingOptions): Set<string> =>
      new Set(
        placeOsmBuildings({
          buildings: offices,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
          climate: 'oceanic',
          options,
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id).filter((id) => id.startsWith('d-osm-commercial-medium')),
      );
    expect(officeIds({ commercialLofts: true })).toEqual(new Set(['d-osm-commercial-medium', 'd-osm-commercial-medium-loft']));
    expect(officeIds({})).toEqual(new Set(['d-osm-commercial-medium']));
  });

  it('gives some plain gabled houses dormers with `house-dormers`, never a balconied one', () => {
    expect(ids({ regionalRoofs: true, houseDormers: true })).toEqual(new Set(['d-osm-residential-medium-gable', 'd-osm-residential-medium-gable-dormers']));
    const all = ids({ regionalRoofs: true, houseBalconies: true, houseDormers: true });
    expect(all.has('d-osm-residential-medium-gable-balconies') && all.has('d-osm-residential-medium-gable-dormers')).toBe(true);
    expect([...all].some((id) => id.includes('balconies-dormers'))).toBe(false);
  });

  it('draws low single homes two storeys high with `storey-fit`, none without', () => {
    const low = (options: OsmBuildingOptions): Set<string> =>
      new Set(
        placeOsmBuildings({
          buildings: blocks.map((b) => ({ ...b, height: 9 })),
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
          climate: 'oceanic',
          options,
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id),
      );
    expect(low({ regionalRoofs: true, storeyFit: true })).toEqual(new Set(['d-osm-residential-medium-gable-low']));
    expect(low({ regionalRoofs: true })).toEqual(new Set(['d-osm-residential-medium-gable']));
  });

  it('gives some pitched large blocks bay windows with `block-oriels`, none without', () => {
    const tall: BuildingSpec[] = blocks.map((b) => ({ ...b, halfWidth: 9, halfDepth: 7, height: 26 }));
    const tallIds = (options: OsmBuildingOptions): Set<string> =>
      new Set(
        placeOsmBuildings({
          buildings: tall,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'oceanic',
          options,
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id),
      );
    expect([...tallIds({ regionalRoofs: true, blockOriels: true })].some((id) => id.startsWith('d-osm-residential-large-') && id.endsWith('-oriel'))).toBe(true);
    expect([...tallIds({ regionalRoofs: true })].some((id) => id.endsWith('-oriel'))).toBe(false);
  });

  it('builds some commercial blocks in masonry with `masonry-commercial`, none without', () => {
    const shops = blocks.map((b) => ({ ...b, tagKind: 'commercial', halfWidth: 10, halfDepth: 7, height: 14 }));
    const placed = (masonryCommercial: boolean) =>
      new Set(
        placeOsmBuildings({
          buildings: shops,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 1 },
          climate: 'oceanic',
          options: { masonryCommercial },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id),
      );
    expect(placed(true)).toEqual(new Set(['d-osm-commercial-medium', 'd-osm-commercial-medium-masonry']));
    expect(placed(false)).toEqual(new Set(['d-osm-commercial-medium']));
  });

  it('steps back the top storey of some flat large blocks with `block-setbacks`, never a pitched one', () => {
    const large = blocks.map((b) => ({ ...b, halfWidth: 9, halfDepth: 7, height: 24 }));
    const placed = (climate: 'na-east' | 'continental', blockSetbacks: boolean) =>
      new Set(
        placeOsmBuildings({
          buildings: large,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate,
          options: { regionalRoofs: true, blockSetbacks },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id),
      );
    expect(placed('na-east', true)).toEqual(new Set(['d-osm-residential-large', 'd-osm-residential-large-setback']));
    expect(placed('na-east', false)).toEqual(new Set(['d-osm-residential-large']));
    expect([...placed('continental', true)].filter((id) => id.endsWith('-setback') && id !== 'd-osm-residential-large-setback')).toEqual([]);
  });

  it('gives some plain flat large blocks balconies with `block-balconies`, never a set-back one', () => {
    const large = blocks.map((b) => ({ ...b, halfWidth: 9, halfDepth: 7, height: 24 }));
    const placed = (blockSetbacks: boolean) =>
      new Set(
        placeOsmBuildings({
          buildings: large,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'na-east',
          options: { regionalRoofs: true, blockSetbacks, blockBalconies: true },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.map((g) => g.id),
      );
    expect(placed(false)).toEqual(new Set(['d-osm-residential-large', 'd-osm-residential-large-balconies']));
    expect(placed(true)).toEqual(new Set(['d-osm-residential-large', 'd-osm-residential-large-setback', 'd-osm-residential-large-balconies']));
  });

  it('turns some plain flat large blocks into ribbon slabs with `block-ribbons`, never a balcony one', () => {
    const large = blocks.map((b) => ({ ...b, halfWidth: 9, halfDepth: 7, height: 24 }));
    const ids = (blockBalconies: boolean) =>
      placeOsmBuildings({
        buildings: large,
        course: null,
        caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
        climate: 'na-east',
        options: { regionalRoofs: true, blockBalconies, blockRibbons: true },
        footing: null,
        halfWidthAt: () => 30,
      }).groups.map((g) => g.id);
    expect(new Set(ids(false))).toEqual(new Set(['d-osm-residential-large', 'd-osm-residential-large-ribbons']));
    expect(new Set(ids(true))).toEqual(new Set(['d-osm-residential-large', 'd-osm-residential-large-balconies', 'd-osm-residential-large-ribbons']));
  });

  it('stands a roof piece on the footing of its building plus its deck with `roof-clutter`', () => {
    const flat = blocks.map((b) => ({ ...b, halfWidth: 12, halfDepth: 8, height: 26, roofShape: 'flat' }));
    const placed = placeOsmBuildings({
      buildings: flat,
      course: null,
      caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
      climate: 'na-east',
      options: { roofClutter: true, bankFooting: true },
      // Ground rising 1 m per 10 m east: the piece takes its building's, not its own spot's.
      footing: (x) => x / 10,
      halfWidthAt: () => 30,
    });
    const pieces = placed.groups.filter((g) => g.id.startsWith('d-osm-roof-plant-')).flatMap((g) => g.instances);
    expect(pieces.length).toBeGreaterThan(0);
    const bases = placed.groups.filter((g) => !g.id.startsWith('d-osm-roof-plant-')).flatMap((g) => g.instances);
    for (const p of pieces) {
      const base = bases.reduce((a, b) => (Math.hypot(b.position[0] - p.position[0], b.position[2] - p.position[2]) < Math.hypot(a.position[0] - p.position[0], a.position[2] - p.position[2]) ? b : a));
      expect(p.position[1] - base.position[1]).toBeGreaterThan(15);
      expect(p.position[1] - base.position[1]).toBeLessThan(40);
    }
  });

  it('lays a paved apron on the footing of its building with `town-aprons`', () => {
    const shops = blocks.map((b) => ({ ...b, halfWidth: 10, halfDepth: 6, height: 12, tagKind: 'commercial' }));
    const placed = placeOsmBuildings({
      buildings: shops,
      course: null,
      caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
      climate: 'na-east',
      options: { townAprons: true, bankFooting: true },
      footing: (x) => x / 10,
      halfWidthAt: () => 30,
    });
    const aprons = placed.groups.find((g) => g.id === 'd-osm-apron')?.instances ?? [];
    expect(aprons).toHaveLength(shops.length);
    // Each carries its building's centre and reach, for clearance.
    for (const a of aprons) {
      expect(a.anchorAt).toBeDefined();
      expect(a.anchorAt![0]).toBeCloseTo(a.position[0], 9);
      expect(a.anchorAt![2]).toBeGreaterThan(0);
    }
    for (const a of aprons) {
      const lift = a.position[1] - a.position[0] / 10;
      expect(lift).toBeGreaterThanOrEqual(0.02 - 1e-6);
      expect(lift).toBeLessThanOrEqual(0.06 + 1e-6);
    }
  });

  it('gives the copies of a repeated row their own heights with `row-variety`', () => {
    const rows = blocks.map((b) => ({ ...b, halfWidth: 30, halfDepth: 3, height: 12, tagKind: 'commercial' }));
    const heights = (rowVariety: boolean) =>
      new Set(
        placeOsmBuildings({
          buildings: rows,
          course: null,
          caps: { maxBuildingsPerKm: 1000, maxBuildingsPerSegment: 1000, maxRoofForms: 3 },
          climate: 'na-east',
          options: { osmTerraces: true, rowVariety },
          footing: null,
          halfWidthAt: () => 30,
        }).groups.flatMap((g) => g.instances.map((i) => i.scaleY ?? 1)),
      ).size;
    expect(heights(true)).toBeGreaterThan(heights(false));
  });
});
