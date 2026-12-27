import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { buildPolygonWater, signedArea, type Vec2XZ } from '../waterPolygon';
import type { OverpassElement } from '../../../adapters/routeEnrichmentService';
import type { MaskBounds } from '../../../utils/osmWaterMask';
import type { Coordinate } from '../../../types/index';
import { runRouteDetection } from '../../../utils/routeDetection';

/**
 * A lake's islands are holes, each bridged into the outer ring before the
 * ear-clip. The bridge went to the nearest outer vertex with no visibility
 * test; on a long, narrow lake that vertex can sit across a spit of land, the
 * bridge crosses the shore, and the clip gives up on part of the water. Lake
 * Quinsigamond (rownative course 1) lost 48 of its 228 ha: a rower rowed on
 * grass (gfx lab, GFX_ROUTE=1, 2026-12-21).
 */
const meshArea = (polygon: { outer: Vec2XZ[]; holes: Vec2XZ[][] }): number => {
  const m = buildPolygonWater(polygon);
  let area = 0;
  for (let i = 0; i < m.indices.length; i += 3) {
    const p = (j: number): Vec2XZ => ({ x: m.positions[m.indices[j]! * 3]!, z: m.positions[m.indices[j]! * 3 + 2]! });
    const a = p(i);
    const b = p(i + 1);
    const c = p(i + 2);
    area += Math.abs((b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)) / 2;
  }
  return area;
};
const waterArea = (outer: Vec2XZ[], holes: Vec2XZ[][]): number =>
  Math.abs(signedArea(outer)) - holes.reduce((sum, h) => sum + Math.abs(signedArea(h)), 0);
const square = (x: number, z: number, size: number): Vec2XZ[] => [
  { x, z },
  { x: x + size, z },
  { x: x + size, z: z + size },
  { x, z: z + size },
];

describe('buildPolygonWater with islands', () => {
  it('bridges an island to a shore it can see, not the nearer one across a spit of land', () => {
    // Two arms of water split by a thin spit (z 4.8-5.1). The island is in
    // the upper arm; the nearest shore vertex, (6.4, 4.8), is on the lower
    // arm, behind the spit.
    const outer: Vec2XZ[] = [
      { x: 0, z: 0 },
      { x: 10, z: 0 },
      { x: 10, z: 4.9 },
      { x: 6.4, z: 4.8 },
      { x: 1, z: 4.9 },
      { x: 1, z: 5.1 },
      { x: 10, z: 5.1 },
      { x: 10, z: 10 },
      { x: 0, z: 10 },
    ];
    const island = square(6.0, 5.4, 0.4);
    expect(Math.abs(meshArea({ outer, holes: [island] }) - waterArea(outer, [island])) / waterArea(outer, [island])).toBeLessThan(1e-6);
  });

  it('covers the water and nothing else, for any scatter of islands in a round lake', () => {
    const lake: Vec2XZ[] = Array.from({ length: 48 }, (_, i) => ({
      x: 100 * Math.cos((2 * Math.PI * i) / 48),
      z: 100 * Math.sin((2 * Math.PI * i) / 48),
    }));
    // Islands on a grid of cells, one at most a cell, so none overlap.
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.tuple(fc.integer({ min: -5, max: 4 }), fc.integer({ min: -5, max: 4 })), {
          maxLength: 12,
          selector: ([a, b]) => `${a},${b}`,
        }),
        fc.double({ min: 2, max: 10, noNaN: true }),
        (cells, size) => {
          const islands = cells
            .map(([cx, cz]) => square(cx * 14 + 2, cz * 14 + 2, size))
            .filter((h) => h.every((p) => Math.hypot(p.x, p.z) < 95));
          return Math.abs(meshArea({ outer: lake, holes: islands }) - waterArea(lake, islands)) < 1e-6 * waterArea(lake, islands);
        },
      ),
    );
  });

  it('covers the water around five islands in a row of cells (fast-check seed 1526751951)', () => {
    const lake: Vec2XZ[] = Array.from({ length: 48 }, (_, i) => ({
      x: 100 * Math.cos((2 * Math.PI * i) / 48),
      z: 100 * Math.sin((2 * Math.PI * i) / 48),
    }));
    const islands = [[-1, 0], [2, -2], [-1, -2], [-3, -2], [0, -1]].map(([cx, cz]) => square(cx! * 14 + 2, cz! * 14 + 2, 4.700392529798834));
    const want = waterArea(lake, islands);
    expect(Math.abs(meshArea({ outer: lake, holes: islands }) - want) / want).toBeLessThan(1e-6);
  });

  it('covers the water around three small islands on a diagonal (fast-check counterexample)', () => {
    const lake: Vec2XZ[] = Array.from({ length: 48 }, (_, i) => ({
      x: 100 * Math.cos((2 * Math.PI * i) / 48),
      z: 100 * Math.sin((2 * Math.PI * i) / 48),
    }));
    const islands = [[0, 1], [-2, 3], [-3, 4]].map(([cx, cz]) => square(cx! * 14 + 2, cz! * 14 + 2, 2.000000000000004));
    const want = waterArea(lake, islands);
    expect(Math.abs(meshArea({ outer: lake, holes: islands }) - want) / want).toBeLessThan(1e-6);
  });

  it.each([
    ['islands whose top edges share a line', [[-5, 2], [-5, 4], [-3, 2]], 2.876142830650931],
    ['four islands in an L', [[-4, -2], [-4, -1], [-2, 0], [-4, 0]], 2],
  ])('covers the water around %s (fast-check counterexamples, 20 000 runs)', (_name, cells, size) => {
    const lake: Vec2XZ[] = Array.from({ length: 48 }, (_, i) => ({
      x: 100 * Math.cos((2 * Math.PI * i) / 48),
      z: 100 * Math.sin((2 * Math.PI * i) / 48),
    }));
    const islands = cells.map(([cx, cz]) => square(cx! * 14 + 2, cz! * 14 + 2, size));
    const want = waterArea(lake, islands);
    expect(Math.abs(meshArea({ outer: lake, holes: islands }) - want) / want).toBeLessThan(1e-6);
  });

  it('keeps all of Lake Quinsigamond, islands and all (course 1)', () => {
    const fixture = JSON.parse(
      readFileSync(join(process.cwd(), 'src/__tests__/fixtures/osm', '1.json'), 'utf8'),
    ) as { route: Coordinate[]; bounds: MaskBounds; elements: OverpassElement[] };
    const { lakes } = runRouteDetection({ coordinates: fixture.route, elements: fixture.elements, coastlineBounds: fixture.bounds });
    const lake = lakes[0]!;
    const origin = lake.outer[0]!;
    const k = Math.PI / 180;
    const xz = (c: Coordinate): Vec2XZ => ({
      x: (c.lng - origin.lng) * k * 6_371_000 * Math.cos(origin.lat * k),
      z: -(c.lat - origin.lat) * k * 6_371_000,
    });
    const outer = lake.outer.map(xz);
    const holes = lake.inner.map((ring) => ring.map(xz));
    expect(holes.length).toBeGreaterThan(0);
    const want = waterArea(outer, holes);
    expect(Math.abs(meshArea({ outer, holes }) - want) / want).toBeLessThan(1e-6);
  });
});
