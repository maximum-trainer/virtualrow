import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { TREE_CLIMATES } from '../treeClimate';
import {
  GARDEN_BOUNDARY_IDS,
  GARDEN_TILE_M,
  boundaryFor,
  isGardenHome,
  planGardenBoundaries,
  type GardenHome,
} from '../gardenBoundaries';

// A straight course along +x; the water 20 m wide either side of it.
const course: [number, number][] = [[0, 0], [1000, 0]];
const halfWidthAt = (): number => 20;
const home = (x: number, z: number, reach = 5): GardenHome => ({ x, z, reach });

describe('isGardenHome', () => {
  it('takes the single small homes and their roof variants, not rows, blocks or sheds', () => {
    expect(isGardenHome('d-osm-house-small')).toBe(true);
    expect(isGardenHome('d-osm-residential-small-veranda')).toBe(true);
    expect(isGardenHome('d-osm-house-small-gambrel')).toBe(true);
    // `regional-architecture` — the flat homes keep a yard too.
    expect(isGardenHome('d-osm-house-small-flat')).toBe(true);
    expect(isGardenHome('d-osm-residential-small-flat')).toBe(true);
    expect(isGardenHome('d-osm-residential-medium')).toBe(false);
    expect(isGardenHome('d-osm-house-small-x4')).toBe(false);
    expect(isGardenHome('d-osm-shed-small')).toBe(false);
  });
});

describe('boundaryFor', () => {
  it('gives every climate a boundary from the kit, and a region its own mix', () => {
    for (const climate of TREE_CLIMATES) {
      for (let k = 0; k < 50; k += 1) expect(GARDEN_BOUNDARY_IDS).toContain(boundaryFor(climate, k * 7919));
    }
    const mix = (climate: (typeof TREE_CLIMATES)[number]) => {
      const n = new Map<string, number>();
      for (let k = 0; k < 400; k += 1) n.set(boundaryFor(climate, k * 2654435761), (n.get(boundaryFor(climate, k * 2654435761)) ?? 0) + 1);
      return [...n.entries()].sort((a, b) => b[1] - a[1])[0]![0];
    };
    expect(mix('oceanic')).toBe('f51-garden-hedge');
    expect(mix('na-east')).toBe('f52-garden-picket');
    expect(mix('mediterranean')).toBe('f53-garden-wall');
    expect(mix('australia')).toBe('f54-garden-paling');
  });
});

describe('planGardenBoundaries', () => {
  it('stands a boundary between a riverside home and the water, along the bank', () => {
    const out = planGardenBoundaries({ homes: [home(500, 45)], course, halfWidthAt, climate: 'oceanic' });
    expect(out.length).toBeGreaterThan(0);
    for (const b of out) {
      // On land, back from the water's edge, in front of the house.
      expect(b.z).toBeGreaterThan(20);
      expect(b.z).toBeLessThan(45 - 5);
      // Its length runs along the course: local +X is (cos yaw, -sin yaw).
      expect(Math.abs(Math.sin(b.yaw))).toBeLessThan(1e-9);
      expect(b.scaleX).toBeGreaterThan(0.7);
      expect(b.scaleX).toBeLessThan(1.4);
    }
    const span = Math.max(...out.map((b) => b.x)) - Math.min(...out.map((b) => b.x)) + GARDEN_TILE_M * out[0]!.scaleX;
    expect(span).toBeGreaterThanOrEqual(2 * 5);
  });

  it('works on the other bank too', () => {
    const out = planGardenBoundaries({ homes: [home(500, -45)], course, halfWidthAt, climate: 'oceanic' });
    expect(out.length).toBeGreaterThan(0);
    for (const b of out) expect(b.z).toBeLessThan(-20);
  });

  it('leaves out a home too near the water for a garden, and one far from it', () => {
    expect(planGardenBoundaries({ homes: [home(500, 27)], course, halfWidthAt, climate: 'oceanic' })).toEqual([]);
    expect(planGardenBoundaries({ homes: [home(500, 400)], course, halfWidthAt, climate: 'oceanic' })).toEqual([]);
  });

  it('does not stand two boundaries over each other for neighbouring homes', () => {
    const out = planGardenBoundaries({ homes: [home(500, 45), home(502, 46)], course, halfWidthAt, climate: 'oceanic' });
    const single = planGardenBoundaries({ homes: [home(500, 45)], course, halfWidthAt, climate: 'oceanic' });
    expect(out.length).toBe(single.length);
  });

  it('turns the corners and runs back beside the house when enclosing, with a gate open in front', () => {
    const [open, closed] = [false, true].map((enclose) => planGardenBoundaries({ homes: [home(500, 45)], course, halfWidthAt, climate: 'oceanic', enclose }));
    expect(closed!.length).toBeGreaterThan(open!.length);
    const front = closed!.filter((b) => Math.abs(Math.sin(b.yaw)) < 0.1);
    const sides = closed!.filter((b) => Math.abs(Math.sin(b.yaw)) > 0.9);
    expect(sides.some((b) => b.x < 495) && sides.some((b) => b.x > 505)).toBe(true);
    // Away from the water, never past the front.
    for (const b of sides) expect(b.z).toBeGreaterThan(front[0]!.z);
    const covered = front.reduce((sum, b) => sum + b.scaleX * GARDEN_TILE_M, 0);
    expect(covered).toBeLessThan(12);
    expect(covered).toBeGreaterThan(6);
  });

  it('never stands a boundary on the water (property)', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ x: fc.double({ min: 0, max: 1000, noNaN: true }), z: fc.double({ min: -200, max: 200, noNaN: true }), reach: fc.double({ min: 3, max: 9, noNaN: true }) }), { maxLength: 30 }),
        fc.constantFrom(...TREE_CLIMATES),
        (homes, climate) => {
          for (const b of planGardenBoundaries({ homes, course, halfWidthAt, climate })) {
            expect(Math.abs(b.z)).toBeGreaterThan(20);
            expect(GARDEN_BOUNDARY_IDS).toContain(b.id);
          }
        },
      ),
    );
  });
});
