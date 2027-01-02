import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { ElevationGrid } from '../../adapters/landscapeService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { basinsForCurve } from '../../renderer/plan/basinFootprint';
import { GRADE_REACH_M, WORK_MAX_M, type LevelGround } from '../gradedGround';
import { linePatches, type Box } from '../groundPatches';
import { gradedTerrainSteps, planTerrain, type Terrain } from '../terrain';
import { finish } from '../terrainField';
import { standingHeight } from '../terrainStanding';
import { courseShore } from '../terrainShore';

const curve = new RouteCurve([[0, 0], [0, -400], [0, -800], [0, -1200]].map(([x, z]) => vec3(x!, 0, z!)), false);
const edgesForProgress = () => ({ left: 20, right: 20 });
const shore = courseShore({ curve, edgesForProgress, reliefForProgress: () => 1, basins: basinsForCurve(curve, { edgesForProgress }) });

/** Land that climbs away from a river along x = 0 by `rise` metres a metre. */
const hillside = (rise: number): Terrain => {
  const [step, cols, rows] = [90, 48, 60];
  const grid: ElevationGrid = {
    originX: -2100, originZ: 2000, stepX: step, stepZ: -step, spacingM: step, cols, rows, complete: true,
    heights: Float32Array.from({ length: cols * rows }, (_, i) => Math.max(0, (Math.abs(-2100 + (i % cols) * step) - 60) * rise)),
  };
  const terrain = planTerrain({ grid, shore, lakes: [], tier: 'high' });
  if (!terrain) throw new Error('no terrain');
  return terrain;
};
const graded = (terrain: Terrain, ground: Partial<LevelGround>, tier: 'basic' | 'high' = 'high'): Terrain =>
  finish(gradedTerrainSteps(terrain, { ways: [], yards: [], ...ground }, tier));
/** A road along the slope, 200 m from the river, and one straight up it. */
const ALONG = linePatches('asphalt', [[200, -300], [200, -420], [205, -540]], 2.6);
const UP = linePatches('asphalt', [[120, -700], [260, -700]], 2.6);
const steep = hillside(0.3);
const YARD: Box = { x: 180, z: -600, yaw: 0.4, halfAlong: 5, halfAcross: 4 };

describe('ground worked level', () => {
  it('lays a road level across a hillside', () => {
    const t = graded(steep, { ways: ALONG });
    const tilt = (g: Terrain, z: number): number => Math.abs(g.groundHeightAt(202, z) - g.groundHeightAt(198, z)) / 4;
    for (let z = -410; z <= -310; z += 7) {
      expect(tilt(steep, z)).toBeGreaterThan(0.2);
      expect(tilt(t, z)).toBeLessThan(0.03);
    }
  });

  it('needs no even grid of triangles for it', () => {
    const t = graded(steep, { ways: ALONG });
    // Some 250 m of road with its banks: a strip 16 to 32 m wide of 2 m squares, two triangles each.
    const spent = (t.mesh.indices.length - steep.mesh.indices.length) / 3;
    expect(spent).toBeGreaterThan(100);
    expect(spent).toBeLessThan(2500);
  });

  it('lets a road up the slope climb as the hill does, level across', () => {
    const t = graded(steep, { ways: UP });
    for (let x = 140; x <= 240; x += 9) {
      expect(Math.abs(t.groundHeightAt(x, -698) - t.groundHeightAt(x, -702))).toBeLessThan(0.1);
      expect(Math.abs(t.groundHeightAt(x, -700) - steep.groundHeightAt(x, -700))).toBeLessThan(0.6);
    }
  });

  it('makes a yard level at the height of its house, which stands on it unsunk', () => {
    const t = graded(steep, { yards: [{ x: YARD.x, z: YARD.z, house: YARD, boxes: [YARD] }] });
    const floor = steep.groundHeightAt(YARD.x, YARD.z);
    const [c, s] = [Math.cos(YARD.yaw), Math.sin(YARD.yaw)];
    for (const u of [-1, 0, 1]) for (const v of [-1, 0, 1]) {
      const [a, b] = [u * YARD.halfAlong * 0.95, v * YARD.halfAcross * 0.95];
      expect(t.groundHeightAt(YARD.x + a * c - b * s, YARD.z + a * s + b * c)).toBeCloseTo(floor, 0);
    }
    expect(Math.abs(standingHeight(t, YARD.x, YARD.z, 7) - floor)).toBeLessThan(0.3);
    expect(standingHeight(steep, YARD.x, YARD.z, 7)).toBeLessThan(floor - 0.4);
  });

  it('gives each house of a row on a slope its own level, though their yards overlap', () => {
    const row = [0, 1, 2].map((k): Box => ({ x: 160 + k * 14.5, z: -600, yaw: 0, halfAlong: 7, halfAcross: 6 }));
    const t = graded(steep, { yards: row.map((h) => ({ x: h.x, z: h.z, house: h, boxes: [{ ...h, halfAlong: 10, halfAcross: 9 }] })) });
    for (const h of row) {
      const floor = steep.groundHeightAt(h.x, h.z);
      for (const u of [-0.7, 0, 0.7]) expect(Math.abs(t.groundHeightAt(h.x + u * h.halfAlong, h.z) - floor)).toBeLessThan(0.9);
    }
  });

  it('leaves a small house at its own height where the outline of a large hall up the hill overlaps it', () => {
    const home: Box = { x: 170, z: -600, yaw: 0, halfAlong: 5, halfAcross: 4 };
    const hall: Box = { x: 215, z: -600, yaw: 0, halfAlong: 48, halfAcross: 30 };
    const t = graded(steep, { yards: [home, hall].map((h) => ({ x: h.x, z: h.z, house: h, boxes: [h] })) });
    expect(Math.abs(t.groundHeightAt(home.x, home.z) - steep.groundHeightAt(home.x, home.z))).toBeLessThan(0.5);
  });

  it('keeps a garden’s hedge level with its house, and turf on the bank below it', () => {
    const edge: Box = { x: 180 - 8, z: -600, yaw: Math.PI / 2, halfAlong: 3, halfAcross: 0.3 };
    const t = graded(steep, { yards: [{ x: YARD.x, z: YARD.z, house: YARD, boxes: [YARD] }], edges: [edge] });
    const floor = steep.groundHeightAt(YARD.x, YARD.z);
    for (const d of [-2.5, 0, 2.5]) expect(Math.abs(t.groundHeightAt(edge.x, edge.z + d) - floor)).toBeLessThan(0.4);
    const { normals } = t.mesh;
    for (let i = 1; i < normals.length; i += 3) expect(Math.sqrt(1 - normals[i]! ** 2) / normals[i]!).toBeLessThan(0.8);
  });

  it('digs and fills no deeper than people do: a hall on a steep hill keeps its foundation', () => {
    const hall: Box = { x: 190, z: -600, yaw: 0, halfAlong: 30, halfAcross: 25 };
    const t = graded(steep, { yards: [{ x: hall.x, z: hall.z, house: hall, boxes: [hall] }] });
    let most = 0;
    for (let x = 140; x <= 240; x += 1.5) for (let z = -640; z <= -560; z += 4) most = Math.max(most, Math.abs(t.groundHeightAt(x, z) - steep.groundHeightAt(x, z)));
    expect(most).toBeGreaterThan(WORK_MAX_M / 2);
    expect(most).toBeLessThan(WORK_MAX_M + 0.4);
    expect(t.onYard?.(hall.x, hall.z)).toBe(false);
  });

  it('meets the hill again a bank away, with no step anywhere', () => {
    const t = graded(steep, { ways: ALONG, yards: [{ x: YARD.x, z: YARD.z, house: YARD, boxes: [YARD] }] });
    for (const [x, z] of [[200, -250], [230, -360], [170, -360], [300, -600]] as const) expect(t.groundHeightAt(x, z)).toBeCloseTo(steep.groundHeightAt(x, z), 1);
    let before = t.groundHeightAt(150, -360);
    for (let x = 150.5; x < 240; x += 0.5) {
      const y = t.groundHeightAt(x, -360);
      expect(Math.abs(y - before)).toBeLessThan(1);
      before = y;
    }
  });

  it('leaves flat land, the bank and what lies far off as they were, to the triangle', () => {
    const flat = hillside(0);
    expect(graded(flat, { ways: ALONG, yards: [{ x: YARD.x, z: YARD.z, house: YARD, boxes: [YARD] }] })).toBe(flat);
    const far = GRADE_REACH_M.high + 200;
    expect(graded(steep, { ways: linePatches('road', [[far, -300], [far, -400]], 3) })).toBe(steep);
    expect(graded(steep, { ways: linePatches('road', [[50, -300], [50, -400]], 3) })).toBe(steep);
    expect(graded(steep, {})).toBe(steep);
  });

  it('spends fewer triangles on the light tiers', () => {
    const triangles = (t: Terrain): number => t.mesh.indices.length - steep.mesh.indices.length;
    // By the bank strip, where the steps of the higher tiers are short.
    const near = { ways: linePatches('asphalt', [[97, -300], [97, -540]], 2.6) };
    expect(triangles(graded(steep, near, 'basic'))).toBeGreaterThan(0);
    expect(triangles(graded(steep, near, 'basic'))).toBeLessThan(triangles(graded(steep, near)) / 2);
  });

  it('law: where ways cross, on any slope, the ground is one surface', () => {
    fc.assert(fc.property(fc.double({ min: 0.1, max: 0.5, noNaN: true }), fc.double({ min: 0, max: 3, noNaN: true }), (rise, turn) => {
      const land = hillside(rise);
      const at = (d: number): [number, number] => [200 + d * Math.cos(turn), -400 + d * Math.sin(turn)];
      const t = graded(land, { ways: [...linePatches('asphalt', [[200, -300], [200, -500]], 2.6), ...linePatches('path', [at(-60), at(60)], 1.2)] });
      let worst = 0;
      for (let k = 0; k < 60; k += 1) {
        const [x, z] = [200 + 12 * Math.cos(k), -400 + 12 * Math.sin(k * 1.7)];
        worst = Math.max(worst, Math.abs(t.groundHeightAt(x, z) - t.groundHeightAt(x + 0.05, z + 0.05)));
      }
      expect(worst).toBeLessThan(0.2);
    }), { numRuns: 6 });
  }, 30_000);
});
