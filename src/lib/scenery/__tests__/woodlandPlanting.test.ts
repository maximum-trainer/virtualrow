import { describe, expect, it } from 'vitest';
import type { ElevationGrid, LandCoverFeature, ScenePoint } from '../../adapters/landscapeService';
import { buildTerrainProfile } from '../../adapters/routeEnrichmentService';
import { planWoodlandTrees } from '../woodlandTreePlan';
import { plantWoodland, type WoodlandPlantingInput } from '../woodlandPlanting';

const COURSE: ScenePoint[] = [[0, 2000], [0, -2000]];
const rect = (x0: number, x1: number, z0: number, z1: number): ScenePoint[] => [[x0, z0], [x1, z0], [x1, z1], [x0, z1], [x0, z0]];
const WOOD: LandCoverFeature = { kind: 'wood', shape: 'polygon', points: rect(100, 300, -200, 200) };

/** A flat grid `height` metres up over the whole wood. */
const flatGrid = (height: number): ElevationGrid => ({
  originX: -1000,
  originZ: -3000,
  stepX: 50,
  stepZ: 50,
  spacingM: 50,
  cols: 41,
  rows: 121,
  heights: new Float32Array(41 * 121).fill(height),
  complete: true,
});

const input = (over: Partial<WoodlandPlantingInput> = {}): WoodlandPlantingInput => ({
  features: [WOOD],
  course: COURSE,
  density: 0.5,
  regionTrees: ['e04-english-oak'],
  tier: 'high',
  routeId: 'wood-test',
  climate: undefined,
  woodlandStands: false,
  grid: null,
  reliefPlacements: [],
  drawnTerrain: null,
  ...over,
});

describe('plantWoodland (#764 FR5)', () => {
  it('plants the trees the woodland plan picks, and counts them', () => {
    const planted = plantWoodland(input());
    const planned = planWoodlandTrees({ features: [WOOD], course: COURSE, density: 0.5, regionTrees: ['e04-english-oak'], max: 10_000, routeId: 'wood-test' });
    expect(planted.trees).toBe(planned.length);
    expect(planted.trees).toBeGreaterThan(0);
    expect(planted.placements.length).toBe(planted.trees + planted.blocks);
  });

  it('plants nothing at zero density', () => {
    expect(plantWoodland(input({ density: 0 }))).toEqual({ placements: [], trees: 0, blocks: 0 });
  });

  it('stands trees on the real ground, and on 0 where the map has none', () => {
    for (const p of plantWoodland(input()).placements) expect(p.y).toBe(0);
    for (const p of plantWoodland(input({ grid: flatGrid(12) })).placements) expect(p.y).toBeCloseTo(12, 5);
  });

  it('with terrain-heightmap, stands them on the terrain whatever the map or the hills say', () => {
    const planted = plantWoodland(input({ grid: flatGrid(500), groundHeightAt: (x) => x / 10 }));
    for (const p of planted.placements) expect(p.y).toBeCloseTo(p.x / 10, 5);
  });

  it('with wood-drawn-ground, stands them on the drawn bank instead of the map', () => {
    const drawnTerrain = buildTerrainProfile([0, 0, 0], 4000);
    const low = plantWoodland(input({ grid: flatGrid(12), drawnTerrain }));
    const high = plantWoodland(input({ grid: flatGrid(500), drawnTerrain }));
    expect(low.placements.map((p) => p.y)).toEqual(high.placements.map((p) => p.y));
    for (const p of low.placements) expect(p.y).toBeLessThan(12);
  });
});
