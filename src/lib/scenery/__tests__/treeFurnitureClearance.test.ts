// #1182 FR5 — trees and ground cover keep ≥ 1 m clear of every
// building and furniture footprint.

import { describe, expect, it } from 'vitest';
import {
  filterTreesByFurnitureClearance,
  TREE_FURNITURE_MIN_CLEARANCE_METRES,
} from '../foliagePlan';

const tree = (x: number, z: number) => ({
  position: [x, 0, z] as [number, number, number],
  progress: 0.5,
  species: 0,
  height: 10,
  yaw: 0,
});

describe('#1182 FR5 — filterTreesByFurnitureClearance', () => {
  it('exposes a 1 m minimum clearance constant', () => {
    expect(TREE_FURNITURE_MIN_CLEARANCE_METRES).toBe(1);
  });

  it('keeps every tree when there is no furniture', () => {
    const trees = [tree(0, 0), tree(10, 10), tree(-5, 20)];
    expect(filterTreesByFurnitureClearance(trees, [])).toHaveLength(3);
  });

  it('drops a tree that stands inside a boathouse footprint', () => {
    // A 15 m-radius boathouse at (100, 0); a tree at (100, 0) is wholly
    // inside it and must go.
    const trees = [tree(100, 0), tree(200, 0)];
    const out = filterTreesByFurnitureClearance(trees, [
      { x: 100, z: 0, radius: 15 },
    ]);
    expect(out.map((t) => t.position[0])).toEqual([200]);
  });

  it('drops a tree whose centre is within `radius + 1 m` of a furniture footprint', () => {
    // Furniture radius 5 m at origin: trees at 5.5 m (clash), 5.99 m
    // (clash), 6.0 m (clear) and 10 m (clear).
    const trees = [tree(5.5, 0), tree(5.99, 0), tree(6.0, 0), tree(10, 0)];
    const out = filterTreesByFurnitureClearance(trees, [
      { x: 0, z: 0, radius: 5 },
    ]);
    // Boundary: a tree exactly at radius+1 is kept (strict less-than).
    expect(out.map((t) => t.position[0]).sort((a, b) => a - b)).toEqual([6.0, 10]);
  });

  it('honours an explicit minClearance argument', () => {
    const trees = [tree(5.5, 0), tree(7.5, 0)];
    const out = filterTreesByFurnitureClearance(
      trees,
      [{ x: 0, z: 0, radius: 5 }],
      2,
    );
    // With 2 m clearance, 5.5 (< 7) and 7.5 (>= 7) — keep 7.5.
    expect(out.map((t) => t.position[0])).toEqual([7.5]);
  });

  it('drops a tree that clashes with ANY furniture item', () => {
    const trees = [tree(50, 0), tree(100, 0), tree(200, 0)];
    const out = filterTreesByFurnitureClearance(trees, [
      { x: 48, z: 0, radius: 3 }, // clashes with (50, 0): centre 2 m away, 3 + 1 = 4
      { x: 198, z: 0, radius: 2 }, // clashes with (200, 0): centre 2 m away, 2 + 1 = 3
    ]);
    expect(out.map((t) => t.position[0])).toEqual([100]);
  });

  it('is pure — does not mutate the input array', () => {
    const trees = [tree(5, 0), tree(10, 0)];
    const before = trees.length;
    filterTreesByFurnitureClearance(trees, [{ x: 5, z: 0, radius: 3 }]);
    expect(trees.length).toBe(before);
  });

  it('works for reeds and rocks too (any object shape with position)', () => {
    // The helper is generic on `{ position: [number, number, number] }`, so a
    // reed or rock plan entry fits the same contract.
    const items = [
      { position: [5, 0, 0] as [number, number, number], marker: 'reed' as const },
      { position: [100, 0, 0] as [number, number, number], marker: 'rock' as const },
    ];
    const out = filterTreesByFurnitureClearance(items, [{ x: 5, z: 0, radius: 3 }]);
    expect(out.map((i) => i.marker)).toEqual(['rock']);
  });
});
