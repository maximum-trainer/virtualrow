import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import {
  buildPolygonWater,
  polygonRefineTriangleBudget,
  polygonShoreDistances,
  refinePolygonWater,
  POLYGON_REFINE_MAX_TRIANGLES,
  POLYGON_SHORE_CAP_M,
  type Vec2XZ,
} from '../waterPolygon';
import { WATER_SURFACE_Y } from '../waterStrip';

/**
 * #1599 FR2 — lake water carries a per-vertex shore distance. Ear-clipping
 * leaves every vertex on the shore, so the mesh is refined first (no edge
 * longer than a bound) and each vertex is then given its distance to the
 * nearest ring edge, clamped at {@link POLYGON_SHORE_CAP_M}.
 */

const square = (x0: number, z0: number, s: number): Vec2XZ[] => [
  { x: x0, z: z0 },
  { x: x0 + s, z: z0 },
  { x: x0 + s, z: z0 + s },
  { x: x0, z: z0 + s },
];

const edgeLengths = (positions: Float32Array, indices: Uint32Array): number[] => {
  const out: number[] = [];
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e]!;
      const b = indices[t + ((e + 1) % 3)]!;
      out.push(Math.hypot(positions[a * 3]! - positions[b * 3]!, positions[a * 3 + 2]! - positions[b * 3 + 2]!));
    }
  }
  return out;
};

const area = (positions: Float32Array, indices: Uint32Array): number => {
  let sum = 0;
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3;
    const b = indices[t + 1]! * 3;
    const c = indices[t + 2]! * 3;
    sum += Math.abs(
      (positions[b]! - positions[a]!) * (positions[c + 2]! - positions[a + 2]!) -
        (positions[c]! - positions[a]!) * (positions[b + 2]! - positions[a + 2]!),
    ) / 2;
  }
  return sum;
};

/** No vertex sits inside another triangle's edge (a T-junction, which can crack on the GPU). */
const isConforming = (positions: Float32Array, indices: Uint32Array): boolean => {
  const n = positions.length / 3;
  for (let t = 0; t < indices.length; t += 3) {
    for (let e = 0; e < 3; e++) {
      const a = indices[t + e]!;
      const b = indices[t + ((e + 1) % 3)]!;
      const ax = positions[a * 3]!, az = positions[a * 3 + 2]!;
      const bx = positions[b * 3]!, bz = positions[b * 3 + 2]!;
      const len = Math.hypot(bx - ax, bz - az);
      for (let v = 0; v < n; v++) {
        if (v === a || v === b) continue;
        const px = positions[v * 3]!, pz = positions[v * 3 + 2]!;
        const cross = Math.abs((bx - ax) * (pz - az) - (bz - az) * (px - ax)) / len;
        const along = ((px - ax) * (bx - ax) + (pz - az) * (bz - az)) / (len * len);
        if (cross < 1e-4 && along > 1e-4 && along < 1 - 1e-4) return false;
      }
    }
  }
  return true;
};

describe('#1599 refinePolygonWater', () => {
  it('splits until no edge is longer than the bound, keeping the area and the surface height', () => {
    const mesh = buildPolygonWater({ outer: square(0, 0, 100), holes: [] });
    const fine = refinePolygonWater(mesh, 10, 1e6);
    expect(Math.max(...edgeLengths(fine.positions, fine.indices))).toBeLessThanOrEqual(10 + 1e-6);
    expect(area(fine.positions, fine.indices)).toBeCloseTo(100 * 100, 3);
    for (let i = 1; i < fine.positions.length; i += 3) expect(fine.positions[i]).toBe(Math.fround(WATER_SURFACE_Y));
  });

  it('leaves no T-junction', () => {
    const island = [{ x: 20, z: 22 }, { x: 31, z: 20 }, { x: 29, z: 31 }, { x: 21, z: 29 }];
    const mesh = buildPolygonWater({ outer: square(0, 0, 60), holes: [island] });
    const before = area(mesh.positions, mesh.indices);
    expect(before).toBeGreaterThan(3000);
    const fine = refinePolygonWater(mesh, 7, 1e6);
    expect(isConforming(fine.positions, fine.indices)).toBe(true);
    expect(area(fine.positions, fine.indices)).toBeCloseTo(before, 2);
  });

  it('stops refining at the triangle cap', () => {
    const mesh = buildPolygonWater({ outer: square(0, 0, 1000), holes: [] });
    const fine = refinePolygonWater(mesh, 1, 5000);
    expect(fine.indices.length / 3).toBeLessThanOrEqual(5000);
    expect(area(fine.positions, fine.indices)).toBeCloseTo(1000 * 1000, 0);
  });

  it('returns an empty mesh unchanged', () => {
    const empty = { positions: new Float32Array(), indices: new Uint32Array() };
    expect(refinePolygonWater(empty, 5, 100).indices.length).toBe(0);
  });
});

describe('#1599 polygonShoreDistances', () => {
  it('is 0 on the ring and grows inward to the cap', () => {
    const outer = square(0, 0, 100);
    const fine = refinePolygonWater(buildPolygonWater({ outer, holes: [] }), 5, 1e6);
    const d = polygonShoreDistances(fine.positions, [outer]);
    expect(d.length).toBe(fine.positions.length / 3);
    for (let v = 0; v < d.length; v++) {
      const x = fine.positions[v * 3]!;
      const z = fine.positions[v * 3 + 2]!;
      const truth = Math.min(x, z, 100 - x, 100 - z, POLYGON_SHORE_CAP_M);
      expect(d[v]).toBeCloseTo(truth, 4);
    }
    expect(Math.max(...d)).toBeCloseTo(POLYGON_SHORE_CAP_M, 4);
  });

  it('measures to an island ring too', () => {
    const outer = square(0, 0, 200);
    const island = square(90, 90, 20);
    // A point 3 m east of the island and far from the lake edge.
    const d = polygonShoreDistances(new Float32Array([113, 0, 100]), [outer, island]);
    expect(d[0]).toBeCloseTo(3, 5);
  });

  it('never exceeds the cap and is never negative (property)', () => {
    fc.assert(
      fc.property(fc.float({ min: -50, max: 150, noNaN: true }), fc.float({ min: -50, max: 150, noNaN: true }), (x, z) => {
        const [d] = polygonShoreDistances(new Float32Array([x, 0, z]), [square(0, 0, 100)]);
        return d! >= 0 && d! <= POLYGON_SHORE_CAP_M + 1e-9;
      }),
    );
  });
});

describe('#1599 polygonRefineTriangleBudget', () => {
  it('scales with the tier ring-vertex cap and stops at the ceiling', () => {
    expect(polygonRefineTriangleBudget(256)).toBe(10_240);
    expect(polygonRefineTriangleBudget(4096)).toBe(POLYGON_REFINE_MAX_TRIANGLES);
    expect(polygonRefineTriangleBudget(1e6)).toBe(POLYGON_REFINE_MAX_TRIANGLES);
    expect(polygonRefineTriangleBudget(-5)).toBe(0);
  });
});
