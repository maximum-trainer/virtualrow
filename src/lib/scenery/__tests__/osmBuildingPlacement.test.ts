import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../../adapters/landscapeService';
import type { BuildingSpec } from '../buildingKit';
import { placeOsmBuildings, type OsmBuildingPlacementInput } from '../osmBuildingPlacement';

const COURSE: ScenePoint[] = [[0, 1000], [0, -1000]];
/** Houses in a row 30 m east of the course. */
const HOUSES: BuildingSpec[] = Array.from({ length: 6 }, (_, i) => ({
  x: 30,
  z: -100 + i * 40,
  halfWidth: 4,
  halfDepth: 3,
  height: 5,
  tagKind: 'house',
  id: 9000 + i,
}));

const input = (over: Partial<OsmBuildingPlacementInput> = {}): OsmBuildingPlacementInput => ({
  buildings: HOUSES,
  course: COURSE,
  caps: { maxBuildingsPerKm: 100, maxBuildingsPerSegment: 100, maxRoofForms: 4 },
  climate: 'oceanic',
  options: {},
  footing: () => 1.5,
  halfWidthAt: () => 10,
  ...over,
});

const instanceCount = (groups: ReturnType<typeof placeOsmBuildings>['groups']): number =>
  groups.reduce((n, g) => n + g.instances.length, 0);

const heights = (groups: ReturnType<typeof placeOsmBuildings>['groups']): number[] =>
  groups.flatMap((g) => g.instances.map((i) => i.position[1]));

describe('placeOsmBuildings (#890 FR3)', () => {
  it('places every house as a kit model, without gardens unless asked', () => {
    const placed = placeOsmBuildings(input());
    expect(instanceCount(placed.groups)).toBe(HOUSES.length);
    expect(placed.gardens).toEqual([]);
  });

  it('keeps the visibility cap with a course and the segment cap without one', () => {
    const capped = { maxBuildingsPerKm: 2, maxBuildingsPerSegment: 1, maxRoofForms: 4 };
    expect(instanceCount(placeOsmBuildings(input({ caps: capped })).groups)).toBeLessThan(HOUSES.length);
    expect(instanceCount(placeOsmBuildings(input({ caps: capped, course: null })).groups)).toBeLessThan(HOUSES.length);
  });

  it('stands buildings on the drawn bank only with bank-footing', () => {
    expect(heights(placeOsmBuildings(input()).groups).every((y) => y !== 1.5)).toBe(true);
    expect(heights(placeOsmBuildings(input({ options: { bankFooting: true } })).groups).every((y) => y === 1.5)).toBe(true);
    expect(heights(placeOsmBuildings(input({ options: { bankFooting: true }, footing: null })).groups).every((y) => y !== 1.5)).toBe(true);
  });

  it('plans garden boundaries around homes on the drawn bank, only with a course', () => {
    const gardens = placeOsmBuildings(input({ options: { gardenBoundaries: true } })).gardens;
    expect(gardens.length).toBeGreaterThan(0);
    for (const g of gardens) expect(g.y).toBe(1.5);
    expect(placeOsmBuildings(input({ options: { gardenBoundaries: true }, course: null })).gardens).toEqual([]);
  });
});
