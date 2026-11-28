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
    expect(DENSITY_FLOOR['extra-high']).toEqual({ treeEveryM: 8, bankEveryM: 6, billboardTrees: false });
    expect(DENSITY_FLOOR.high).toEqual({ treeEveryM: 12, bankEveryM: 10, billboardTrees: false });
    expect(DENSITY_FLOOR.medium).toEqual({ treeEveryM: 20, bankEveryM: 16, billboardTrees: false });
    expect(DENSITY_FLOOR.low).toEqual({ treeEveryM: 40, bankEveryM: null, billboardTrees: true });
    expect(DENSITY_FLOOR.basic).toEqual({ treeEveryM: 40, bankEveryM: null, billboardTrees: true });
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
