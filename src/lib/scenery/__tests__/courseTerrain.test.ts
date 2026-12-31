import { describe, expect, it } from 'vitest';
import type { ElevationGrid } from '../../adapters/landscapeService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { WATER_SURFACE_Y } from '../../renderer/plan/waterStrip';
import { courseTerrainSteps, planCourseTerrain, type CourseTerrainInput } from '../courseTerrain';
import { finish, terrainFieldSteps } from '../terrainField';
import { LandCoverClass, type LandCoverMask } from '../landCoverMask';

const grid = (over: Partial<ElevationGrid> = {}): ElevationGrid => ({
  originX: -2100, originZ: 1500, stepX: 90, stepZ: -90, spacingM: 90, cols: 48, rows: 45, heights: new Float32Array(48 * 45).fill(30), complete: true, ...over,
});
const input = (over: Partial<CourseTerrainInput> = {}): CourseTerrainInput => ({
  grid: grid(),
  curve: new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -900)], false),
  edgesForProgress: () => ({ left: 20, right: 20 }),
  lakes: [],
  tier: 'high',
  ...over,
});
const plan = (over: Partial<CourseTerrainInput> = {}) => planCourseTerrain(input(over));

describe('planCourseTerrain', () => {
  it('has none without a line or whole elevation data', () => {
    expect(plan({ grid: null })).toBeNull();
    expect(plan({ grid: grid({ complete: false }) })).toBeNull();
  });

  it('cuts the dear passes over the raster into many small steps', () => {
    const points: [number, number][] = [[0, 0], [0, -900]];
    const shore = { points, halfWidths: points.map(() => 20), at: (x: number) => ({ shoreM: Math.abs(x) - 20, progress: 0, side: 'left' as const, relief: 0 }) };
    expect([...terrainFieldSteps({ grid: grid(), shore, lakes: [], tier: 'high' })].length).toBeGreaterThan(8);
  });

  it('hands its work out in steps that come to the same terrain', () => {
    const steps = courseTerrainSteps(input());
    let count = 0;
    let next = steps.next();
    for (; next.done !== true; next = steps.next()) count += 1;
    expect(count).toBeGreaterThanOrEqual(4);
    expect(next.value!.mesh.positions).toEqual(finish(courseTerrainSteps(input()))!.mesh.positions);
  });

  it('takes each grid and the course itself in a step of its own', () => {
    const count = (over: Partial<ElevationGrid>): number => [...courseTerrainSteps(input({ grid: grid(over) }))].length;
    const near = { ...grid(), stepX: 30, stepZ: -30, spacingM: 30, originX: -700, originZ: 200 };
    expect(count({ near })).toBeGreaterThanOrEqual(count({}) + 2);
  });

  it('raises the land beyond the bank and leaves the course and its lakes under water', () => {
    const lake = { outer: [[800, -200], [1200, -200], [1200, -600], [800, -600]].map(([x, z]) => ({ x: x!, z: z! })), holes: [] };
    const t = plan({ lakes: [lake] })!;
    expect(t.groundHeightAt(500, -400)).toBeGreaterThan(25);
    expect(t.meshHeightAt(1000, -400)!).toBeLessThan(WATER_SURFACE_Y);
    expect(t.meshHeightAt(0, -400)!).toBeLessThan(WATER_SURFACE_Y);
  });

  it('reaches as far as an outer grid knows the land, and sinks what lies at the level of the sea out there', () => {
    // 60 m more to the east for every kilometre; the west is sea.
    const outer = grid({ originX: -5250, originZ: 5000, stepX: 250, stepZ: -250, spacingM: 250, cols: 43, rows: 45, heights: Float32Array.from({ length: 43 * 45 }, (_, i) => Math.max(0, -5250 + (i % 43) * 250) * 0.06) });
    const near = plan({ grid: grid() })!;
    const far = plan({ grid: grid({ outer }) })!;
    expect(near.meshHeightAt(4500, -400)).toBeNull();
    expect(near.mesh.reachM).toBeLessThan(far.mesh.reachM);
    expect(far.mesh.reachM).toBe(5000);
    expect(far.meshHeightAt(4500, -400)!).toBeCloseTo(270, -1);
    // Within 2 km it is still the finer grid's 30 m.
    expect(far.meshHeightAt(900, -400)!).toBeCloseTo(30, 0);
    expect(far.meshHeightAt(-4000, -400)!).toBeLessThan(WATER_SURFACE_Y);
  });

  it('knows where trees stop over this water', () => {
    expect(plan({ latitude: 57.3, elevations: [16, 15, 17] })!.mesh.treelineY).toBeCloseTo(plan({ latitude: 57.3 })!.mesh.treelineY - 16);
  });

  it('keeps the open sea of the land cover under water', () => {
    const [width, height] = [100, 100];
    const mask = {
      originX: -2000, originZ: -2400, texelM: 40, width, height,
      data: Uint8Array.from({ length: width * height }, (_, i) => (i % width < 25 ? LandCoverClass.sea : 0)),
      classesPresent: [LandCoverClass.sea],
    } as unknown as LandCoverMask;
    const t = plan({ mask })!;
    expect(t.meshHeightAt(-1500, -400)!).toBeLessThan(WATER_SURFACE_Y);
    expect(t.meshHeightAt(1500, -400)!).toBeGreaterThan(25);
  });
});
