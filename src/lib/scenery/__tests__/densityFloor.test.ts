import { describe, expect, it } from 'vitest';
import {
  DENSITY_FLOOR,
  FLOOR_WINDOW_M,
  SHORE_FILL_IDS,
  fillProgress,
  floorDeficits,
  floorHash,
  floorTarget,
  floorWindows,
  windowOf,
} from '../densityFloor';
import { SHORE_BIOMES } from '../biomeMap';

describe('DENSITY_FLOOR (#725 FR8)', () => {
  it('holds the realism-pass floors per tier', () => {
    expect(DENSITY_FLOOR['extra-high']).toEqual({ treeEveryM: 8, bankEveryM: 6 });
    expect(DENSITY_FLOOR.high).toEqual({ treeEveryM: 12, bankEveryM: 10 });
    expect(DENSITY_FLOOR.medium).toEqual({ treeEveryM: 20, bankEveryM: 16 });
    expect(DENSITY_FLOOR.low).toEqual({ treeEveryM: 40, bankEveryM: null });
    expect(DENSITY_FLOOR.basic).toEqual({ treeEveryM: 40, bankEveryM: null });
  });

  it('#957 FR4 — no tier falls back to billboard trees for the floor', () => {
    // The floor is kit trees on every tier now; the `billboardTrees` escape
    // hatch on low/basic is deleted along with the sprite pass branch in
    // `sceneryRoute.ts`.
    for (const mode of ['extra-high', 'high', 'medium', 'low', 'basic'] as const) {
      expect(DENSITY_FLOOR[mode]).not.toHaveProperty('billboardTrees');
    }
  });

  it('asks each 100 m window for its share, the last window pro rata', () => {
    expect(floorWindows(1050)).toBe(11);
    expect(floorTarget(0, 1050, 8)).toBe(Math.ceil(FLOOR_WINDOW_M / 8));
    expect(floorTarget(10, 1050, 8)).toBe(Math.ceil(50 / 8));
    expect(windowOf(0.5, 1000)).toBe(5);
    expect(windowOf(1, 1000)).toBe(9);
  });

  it('never dilutes what is already there: fill = max(0, floor - real)', () => {
    expect(floorDeficits([0, 5, 20], 300, 20)).toEqual([5, 0, 0]);
    expect(floorDeficits([], 200, 40)).toEqual([3, 3]);
  });

  it('places fill by a hash of route, side, window and item, inside its window', () => {
    expect(floorHash('a|left|tree|3|1')).toBe(floorHash('a|left|tree|3|1'));
    expect(floorHash('a|left|tree|3|1')).not.toBe(floorHash('b|left|tree|3|1'));
    for (let k = 0; k < 20; k += 1) {
      const t = fillProgress('r', 'left', 'tree', 4, k, 1000);
      expect(t * 1000).toBeGreaterThanOrEqual(400);
      expect(t * 1000).toBeLessThan(500);
    }
  });

  it('has bank objects for every shoreline biome', () => {
    for (const b of SHORE_BIOMES) expect(SHORE_FILL_IDS[b].length).toBeGreaterThan(0);
  });
});

describe('placeAtProgress (#725 FR8)', () => {
  it('places one tree by the station rules, and keeps it past minOffset', async () => {
    const { placeAtProgress } = await import('../sceneryPlacement');
    const { RouteCurve } = await import('../../renderer/math/curve');
    const { vec3 } = await import('../../renderer/math/vec3');
    const { FILL_TREE_MIN_OFFSET_M } = await import('../densityFloor');
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -1000)], false);
    const resolvedByProfile = new Map([['fallback', { trees: ['e04-english-oak'], bankEdge: [], scatter: [] }]]) as never;
    for (let seed = 1; seed < 30; seed += 1) {
      const p = placeAtProgress({ curve, resolvedByProfile, side: 'left', cat: 'trees', t: 0.5, seed, minOffset: FILL_TREE_MIN_OFFSET_M })!;
      expect(p.id).toBe('e04-english-oak');
      expect(p.category).toBe('trees');
      expect(Math.abs(p.position[0])).toBeGreaterThanOrEqual(FILL_TREE_MIN_OFFSET_M - 1e-6);
    }
    expect(placeAtProgress({ curve, resolvedByProfile, side: 'left', cat: 'scatter', t: 0.5, seed: 1 })).toBeNull();
  });
});
