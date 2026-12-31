import { describe, expect, it } from 'vitest';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import type { ElevationGrid, LandCoverFeature, ScenePoint } from '../../adapters/landscapeService';
import { BROKEN_ROCK, brokenRockInstances, CLIFF_FACE_MODELS, CLIFF_LEAN, CLIFF_MAX_M, cliffFaceInstances, cliffLines, offCliffs, type CliffLine } from '../cliffs';
import { CLIFF_SHORE_M } from '../terrainField';
import { planCourseTerrain, type CourseTerrainInput } from '../courseTerrain';

/** A plateau 30 m up beyond x = 300, level land before it; the map's grid makes a 90 m slope of the step. */
const grid = (height: (x: number) => number): ElevationGrid => {
  const [cols, rows] = [48, 45];
  return {
    originX: -2100, originZ: 1500, stepX: 90, stepZ: -90, spacingM: 90, cols, rows, complete: true,
    heights: Float32Array.from({ length: cols * rows }, (_, i) => height(-2100 + (i % cols) * 90)),
  };
};
const plateau = (x: number): number => (x > 300 ? 30 : 8);
/** Heading south its right hand, the low side as the map has it, is west: towards the river. */
const LINE: ScenePoint[] = [[300, -700], [300, -300]];
const plan = (cliffs: readonly CliffLine[], over: Partial<CourseTerrainInput> = {}) => {
  const terrain = planCourseTerrain({
    grid: grid(plateau),
    curve: new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -1000)], false),
    edgesForProgress: () => ({ left: 20, right: 20 }),
    lakes: [],
    tier: 'high',
    cliffs,
    ...over,
  });
  if (!terrain) throw new Error('no terrain');
  return terrain;
};

describe('cliffLines', () => {
  it('takes the mapped cliffs and their height, and nothing else', () => {
    const features: LandCoverFeature[] = [
      { kind: 'cliff', shape: 'line', points: LINE, heightM: 25 },
      { kind: 'cliff', shape: 'line', points: LINE },
      { kind: 'hedge', shape: 'line', points: LINE },
    ];
    expect(cliffLines(features)).toEqual([{ points: LINE, heightM: 25 }, { points: LINE }]);
    expect(cliffLines(null)).toEqual([]);
  });
});

describe('a cliff in the terrain', () => {
  it('keeps the high side high to the edge and the low side low', () => {
    const before = plan([]);
    const t = plan([{ points: LINE }]);
    // Without the line the land climbs over a hundred metres.
    expect(before.groundHeightAt(300, -500)).toBeGreaterThan(before.groundHeightAt(260, -500) + 2);
    const [low, high] = [t.groundHeightAt(296, -500), t.groundHeightAt(350, -500)];
    expect(high - low).toBeGreaterThan(8);
    expect(Math.abs(t.groundHeightAt(270, -500) - low)).toBeLessThan(2);
    // Far off, and past its ends, the land is as it was.
    for (const [x, z] of [[600, -500], [150, -500], [300, -950], [300, -50]] as const) {
      expect(Math.abs(t.groundHeightAt(x, z) - before.groundHeightAt(x, z))).toBeLessThan(1);
    }
  });

  it('leans back as a wall of the hill itself, one line along its edge, and passes into the land at its ends', () => {
    const t = plan([{ points: LINE, heightM: 24 }]);
    const foot = t.groundHeightAt(298, -500);
    // Up some twenty degrees off the upright.
    expect(t.groundHeightAt(300 + CLIFF_LEAN * 12, -500) - foot).toBeGreaterThan(9);
    expect(t.groundHeightAt(300 + CLIFF_LEAN * 12, -500) - foot).toBeLessThan(15);
    expect(t.groundHeightAt(300 + CLIFF_LEAN * 24 + 2, -500) - foot).toBeGreaterThan(22);
    // No spikes: along the edge, and all the way off its end, the land runs on evenly.
    for (const x of [304, 312, 320]) {
      for (let z = -800; z < -200; z += 2) expect(Math.abs(t.groundHeightAt(x, z + 2) - t.groundHeightAt(x, z))).toBeLessThan(2.2);
    }
    // Bare rock on it, by its slope.
    const { positions, normals } = t.mesh;
    let steepest = 1;
    for (let i = 0; i < positions.length; i += 3) if (Math.abs(positions[i]! - 305) < 4 && Math.abs(positions[i + 2]! + 500) < 50) steepest = Math.min(steepest, normals[i + 1]!);
    expect(steepest).toBeLessThan(0.6);
  });

  it('stands the kit’s rock on that wall, facing the low side, its edge under the turf', () => {
    const t = plan([{ points: LINE }]);
    expect(t.cliffs.length).toBeGreaterThan(5);
    for (const f of t.cliffs) {
      // Its front is the model's -Z.
      const middle = f.z < -340 && f.z > -660;
      const front = [-Math.sin(f.yaw), -Math.cos(f.yaw)];
      expect(front[0]).toBeCloseTo(-1);
      const foot = f.x + front[0]! * (f.depth / 2);
      expect(foot).toBeLessThan(300);
      expect(foot).toBeGreaterThan(292);
      expect(f.base).toBeLessThan(t.groundHeightAt(296, f.z) + 0.1);
      const edge = t.groundHeightAt(f.x + f.depth / 2 + 2, f.z);
      if (middle) expect(f.top).toBeLessThan(edge + 0.1);
      if (middle) expect(f.top).toBeGreaterThan(edge - 3);
    }
    const [instance] = cliffFaceInstances(t.cliffs.slice(0, 1));
    expect(instance!.scaleY * 16).toBeCloseTo(t.cliffs[0]!.top - t.cliffs[0]!.base);
    // Stretched as much back as up, so it leans as the wall does.
    expect(instance!.scaleXZ[1]).toBeCloseTo(instance!.scaleY);
  });

  it('stands no two faces of one shape side by side, and uses them all', () => {
    const models = cliffFaceInstances(plan([{ points: LINE }]).cliffs).map((i) => i.model);
    models.slice(1).forEach((model, i) => expect(model).not.toBe(models[i]));
    expect(new Set(models)).toEqual(new Set(CLIFF_FACE_MODELS));
  });

  it('runs the edge on from face to face, down to the land at both ends', () => {
    // Its own x points from the line's end to its start: north, in -z, comes last.
    const edgeAt = (f: (typeof cliffs)[number], z: number): number => f.top + (f.climb ?? 0) * (f.z - z) * Math.sin(f.yaw);
    const { cliffs, groundHeightAt } = plan([{ points: LINE }]);
    for (const [i, f] of cliffs.slice(1).entries()) {
      const before = cliffs[i]!;
      const seam = (f.z + before.z) / 2;
      expect(Math.abs(edgeAt(f, seam) - edgeAt(before, seam))).toBeLessThan(0.3);
    }
    for (const [f, out] of [[cliffs[0]!, -7], [cliffs[cliffs.length - 1]!, 7]] as const) {
      expect(edgeAt(f, f.z + out) - groundHeightAt(296, f.z + out)).toBeLessThan(3);
    }
  });

  it('turns gently along a line that zigzags, and stays by it', () => {
    const zigzag: ScenePoint[] = Array.from({ length: 29 }, (_, i) => [300 + (i % 2) * 12, -700 + i * 14]);
    const { cliffs } = plan([{ points: zigzag, heightM: 20 }]);
    expect(cliffs.length).toBeGreaterThan(15);
    // The line itself turns by some 80 degrees at every point.
    cliffs.slice(1).forEach((f, i) => expect(Math.abs(f.yaw - cliffs[i]!.yaw)).toBeLessThan(Math.PI / 9));
    for (const f of cliffs) expect(Math.abs(f.x - f.depth / 2 - 303)).toBeLessThan(10);
  });

  it('drops blocks to the foot of most faces, on the low ground and in their own shape', () => {
    const t = plan([{ points: LINE }]);
    const fallen = brokenRockInstances(t.cliffs, t.groundHeightAt);
    expect(fallen.length).toBeGreaterThan(t.cliffs.length / 3);
    expect(fallen.length).toBeLessThan(t.cliffs.length);
    for (const { position: [x, y, z], scaleXZ, scaleY } of fallen) {
      // The line runs along x = 300, the low ground at smaller x: they lie against the rock, their front clear of it.
      expect(x - (BROKEN_ROCK.depth / 2) * scaleY).toBeLessThan(300);
      expect(x).toBeLessThan(302);
      expect(x).toBeGreaterThan(292 - BROKEN_ROCK.depth);
      const front = [-3, 0, 3].map((m) => t.groundHeightAt(x - 3, z + m));
      expect(y).toBeLessThan(Math.min(...front) + 0.5);
      expect(y).toBeGreaterThan(Math.min(...front) - 3);
      expect(scaleXZ).toEqual([scaleY, scaleY]);
    }
    expect(brokenRockInstances(t.cliffs, t.groundHeightAt)).toEqual(fallen);
  });

  it('cuts a line of many short legs into even stretches that rise from both ends', () => {
    const jagged: ScenePoint[] = Array.from({ length: 81 }, (_, i) => [300 + (i % 2) * 2, -700 + i * 5]);
    const { cliffs } = plan([{ points: jagged, heightM: 30 }]);
    const heights = cliffs.map((f) => f.top - f.base);
    for (const f of cliffs) expect(f.length).toBeGreaterThan(14);
    const top = heights.indexOf(Math.max(...heights));
    expect(top).toBeGreaterThan(1);
    expect(top).toBeLessThan(heights.length - 2);
    expect(Math.max(...heights.slice(1).map((h, i) => Math.abs(h - heights[i]!)))).toBeLessThan(12);
    expect(heights[0]).toBeLessThan(heights[top]! / 2);
  });

  it('stands on the bank strip where the line runs there, and the land behind is high', () => {
    // 45 m from the water's edge, the low side to the river.
    const line: ScenePoint[] = [[65, -700], [65, -300]];
    const t = plan([{ points: line, heightM: 30 }]);
    const middle = t.cliffs.filter((f) => f.z < -400 && f.z > -600);
    expect(middle.length).toBeGreaterThan(5);
    for (const f of middle) {
      expect(f.x - f.depth / 2).toBeLessThan(65);
      expect(f.top - f.base).toBeGreaterThan(25);
      expect(t.groundHeightAt(58, f.z)).toBeLessThan(f.base + 4);
      expect(t.groundHeightAt(f.x + f.depth / 2 + 3, f.z)).toBeGreaterThan(f.top - 3);
    }
    expect(plan([{ points: [[30, -700], [30, -300]], heightM: 30 }]).cliffs).toEqual([]);
  });

  it('takes the mapped height before the measured one, up to the kit limit', () => {
    const rise = (heightM: number): number => {
      const t = plan([{ points: LINE, heightM }]);
      return Math.max(...t.cliffs.map((f) => f.top - f.base));
    };
    expect(rise(15)).toBeGreaterThan(14);
    expect(rise(15)).toBeLessThan(18);
    expect(rise(400)).toBeLessThan(CLIFF_MAX_M + 3);
  });

  it('draws none where the map shows no step worth one, and none facing uphill', () => {
    expect(plan([{ points: LINE }], { grid: grid((x) => (x > 300 ? 10 : 8)) }).cliffs).toEqual([]);
    expect(plan([{ points: [...LINE].reverse() }]).cliffs).toEqual([]);
  });

  it('keeps every face out of the water and off the shore', () => {
    const across: ScenePoint[] = [[-400, -500], [400, -500]];
    const lake = { outer: [[180, -650], [400, -650], [400, -350], [180, -350]].map(([x, z]) => ({ x: x!, z: z! })), holes: [] };
    const dry = plan([{ points: across, heightM: 20 }]).cliffs;
    expect(dry.length).toBeGreaterThan(0);
    for (const f of dry) expect(Math.abs(f.x) - f.length / 2).toBeGreaterThan(20 + CLIFF_SHORE_M - 5);
    for (const f of plan([{ points: across, heightM: 20 }], { lakes: [lake] }).cliffs) {
      const [x, z] = [f.x - (Math.sin(f.yaw) * f.depth) / 2, f.z - (Math.cos(f.yaw) * f.depth) / 2];
      expect(x > 180 && x < 400 && z > -650 && z < -350).toBe(false);
    }
  });
});

describe('offCliffs', () => {
  it('takes trees and houses off the face and leaves those beside it', () => {
    const faces = plan([{ points: LINE }]).cliffs;
    const at = (x: number) => ({ position: [x, 0, -500] as [number, number, number] });
    const [group] = offCliffs([{ id: 'e01-oak-broad', instances: [at(310), at(297), at(250), at(400)] }], faces, () => 2);
    expect(group!.instances.map((i) => i.position[0])).toEqual([250, 400]);
  });
});
