import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { clearTreesFromBuildings, insideAnyBuilding, isKitPlant, TREE_WALL_MARGIN_M } from '../treesClearBuildings';

const tree = (x: number, z: number) => ({ position: [x, 0, z] as [number, number, number] });

describe('trees-clear-buildings', () => {
  it('drops a trunk inside a turned block, keeps one beside it and every non-tree', () => {
    // A 40 x 10 m block along the 45° diagonal.
    const block = { x: 100, z: 100, halfWidth: 20, halfDepth: 5, yaw: Math.PI / 4 };
    const along = (t: number, n: number): [number, number] => [100 + t * Math.SQRT1_2 - n * Math.SQRT1_2, 100 + t * Math.SQRT1_2 + n * Math.SQRT1_2];
    const groups = [
      { id: 'e01-london-plane', instances: [tree(...along(15, 0)), tree(...along(0, 8)), tree(...along(25, 0))] },
      { id: 'd-osm-residential-large', instances: [tree(100, 100)] },
    ];
    const { groups: out, removed } = clearTreesFromBuildings(groups, [block], (id) => id === 'e01-london-plane');
    expect(removed).toBe(1);
    expect(out[0]!.instances).toHaveLength(2);
    expect(out[1]).toBe(groups[1]);
  });

  it('takes every regional species, autumn form, woodland block and reed for a plant, and no building', () => {
    for (const id of ['e17-horse-chestnut', 'e24-american-sycamore-autumn', 'e30-woodland-block-broadleaved', 'e11-reed-bed-clump']) expect(isKitPlant(id)).toBe(true);
    for (const id of ['d-osm-residential-large', 'f19-flower-meadow-patch', 'd-osm-roof-plant-a']) expect(isKitPlant(id)).toBe(false);
    // By default the regional species are cleared too.
    const { removed } = clearTreesFromBuildings([{ id: 'e18-lime-linden', instances: [tree(0, 0)] }], [{ x: 0, z: 0, halfWidth: 10, halfDepth: 5 }]);
    expect(removed).toBe(1);
  });

  it('keeps a trunk just outside the wall margin and drops one just inside it', () => {
    const inside = insideAnyBuilding([{ x: 0, z: 0, halfWidth: 10, halfDepth: 4 }]);
    expect(inside(0, 4 + TREE_WALL_MARGIN_M - 0.01)).toBe(true);
    expect(inside(0, 4 + TREE_WALL_MARGIN_M + 0.01)).toBe(false);
  });

  it('agrees with a brute-force box test wherever the grid buckets it', () => {
    const box = fc.record({
      x: fc.double({ min: -300, max: 300, noNaN: true }),
      z: fc.double({ min: -300, max: 300, noNaN: true }),
      halfWidth: fc.double({ min: 1, max: 60, noNaN: true }),
      halfDepth: fc.double({ min: 1, max: 30, noNaN: true }),
      yaw: fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
    });
    fc.assert(
      fc.property(fc.array(box, { maxLength: 12 }), fc.double({ min: -400, max: 400, noNaN: true }), fc.double({ min: -400, max: 400, noNaN: true }), (boxes, x, z) => {
        const brute = boxes.some((b) => {
          const c = Math.cos(b.yaw);
          const s = Math.sin(b.yaw);
          return Math.abs((x - b.x) * c + (z - b.z) * s) <= b.halfWidth + TREE_WALL_MARGIN_M && Math.abs(-(x - b.x) * s + (z - b.z) * c) <= b.halfDepth + TREE_WALL_MARGIN_M;
        });
        expect(insideAnyBuilding(boxes)(x, z)).toBe(brute);
      }),
    );
  });
});
