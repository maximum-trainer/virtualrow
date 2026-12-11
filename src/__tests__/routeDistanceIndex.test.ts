import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createRouteDistanceIndex } from '../lib/domain/routeDistanceIndex';

/**
 * #1149 — the route-enrichment cache trim ranked every building and lake by
 * comparing each vertex with every route point (O(V·R) through spread
 * Math.min); on the Charles demo that was two-thirds of a 4x-throttled boot.
 * The index must give the SAME distance as the brute force, only faster.
 */

type C = { lat: number; lng: number };

const metres = (a: C, b: C) =>
  Math.hypot((a.lat - b.lat) * 110_574, (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180));
const brute = (route: C[], vertices: C[]) => {
  if (route.length === 0 || vertices.length === 0) return 0;
  let best = Infinity;
  for (const v of vertices) for (const p of route) best = Math.min(best, metres(v, p));
  return best;
};

const coord = (lat0: number, lng0: number, spread: number) =>
  fc.record({
    lat: fc.double({ min: lat0 - spread, max: lat0 + spread, noNaN: true }),
    lng: fc.double({ min: lng0 - spread, max: lng0 + spread, noNaN: true }),
  });

describe('createRouteDistanceIndex (#1149 boot trim)', () => {
  it('matches the brute-force nearest distance', () => {
    fc.assert(
      fc.property(
        fc.constantFrom([42.36, -71.1], [57.3, -4.4], [-33.9, 151.2], [0, 0]),
        fc.double({ min: 0.0005, max: 0.2, noNaN: true }),
        fc.integer({ min: 1, max: 4 }),
        (origin, spread, seed) => {
          const [lat0, lng0] = origin as [number, number];
          const route = fc.sample(fc.array(coord(lat0, lng0, spread), { minLength: 1, maxLength: 120 }), { numRuns: 1, seed })[0]!;
          const vertices = fc.sample(fc.array(coord(lat0, lng0, spread * 1.5), { minLength: 1, maxLength: 30 }), { numRuns: 1, seed: seed + 7 })[0]!;
          const index = createRouteDistanceIndex(route);
          expect(index.distanceTo(vertices)).toBeCloseTo(brute(route, vertices), 6);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is 0 for an empty route or empty vertex list, as before', () => {
    expect(createRouteDistanceIndex([]).distanceTo([{ lat: 1, lng: 1 }])).toBe(0);
    expect(createRouteDistanceIndex([{ lat: 1, lng: 1 }]).distanceTo([])).toBe(0);
  });

  it('ranks thousands of vertices against a long route quickly', () => {
    const route: C[] = Array.from({ length: 5000 }, (_, i) => ({ lat: 42.36 + i * 1e-5, lng: -71.1 + Math.sin(i / 300) * 0.01 }));
    const buildings: C[][] = Array.from({ length: 800 }, (_, b) =>
      Array.from({ length: 12 }, (_, k) => ({ lat: 42.36 + (b % 40) * 0.001 + k * 1e-5, lng: -71.12 + Math.floor(b / 40) * 0.002 })),
    );
    let t0 = performance.now();
    const index = createRouteDistanceIndex(route);
    for (const footprint of buildings) index.distanceTo(footprint);
    const indexed = performance.now() - t0;
    // Relative, so a loaded machine slows both sides alike: the index ranks
    // ALL buildings faster than the brute force ranks a TENTH of them
    // (measured ~20x apart on a quiet machine).
    t0 = performance.now();
    for (const footprint of buildings.slice(0, buildings.length / 10)) brute(route, footprint);
    const bruteTenth = performance.now() - t0;
    expect(indexed).toBeLessThan(bruteTenth);
  });
});
