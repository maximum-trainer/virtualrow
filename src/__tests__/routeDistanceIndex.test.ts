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

/**
 * Under Stryker the module is instrumented (it defines `__stryker__`), and
 * this hot loop runs ~200x slower: 150 runs took 37 s and timed the
 * scheduled mutation run out. Twenty runs still kill the mutants.
 */
const PROPERTY_RUNS = '__stryker__' in globalThis ? 20 : 150;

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
    const origin = fc.constantFrom([42.36, -71.1], [57.3, -4.4], [-33.9, 151.2], [0, 0]);
    const spread = fc.double({ min: 0.0005, max: 0.2, noNaN: true });
    const scene = fc.tuple(origin, spread).chain(([[lat0, lng0], sp]) =>
      fc.tuple(
        fc.array(coord(lat0!, lng0!, sp), { minLength: 1, maxLength: 120 }),
        fc.array(coord(lat0!, lng0!, sp * 1.5), { minLength: 1, maxLength: 30 }),
      ),
    );
    fc.assert(
      fc.property(scene, ([route, vertices]) => {
        expect(createRouteDistanceIndex(route).distanceTo(vertices)).toBeCloseTo(brute(route, vertices), 6);
      }),
      { numRuns: PROPERTY_RUNS },
    );
    // Coverage instrumentation on CI makes this several times slower than locally.
  }, 30_000);

  it('is 0 for an empty route or empty vertex list, as before', () => {
    expect(createRouteDistanceIndex([]).distanceTo([{ lat: 1, lng: 1 }])).toBe(0);
    expect(createRouteDistanceIndex([{ lat: 1, lng: 1 }]).distanceTo([])).toBe(0);
  });

  it('ranks thousands of vertices against a long route with a fraction of the brute-force work', () => {
    const route: C[] = Array.from({ length: 5000 }, (_, i) => ({ lat: 42.36 + i * 1e-5, lng: -71.1 + Math.sin(i / 300) * 0.01 }));
    const buildings: C[][] = Array.from({ length: 800 }, (_, b) =>
      Array.from({ length: 12 }, (_, k) => ({ lat: 42.36 + (b % 40) * 0.001 + k * 1e-5, lng: -71.12 + Math.floor(b / 40) * 0.002 })),
    );
    const index = createRouteDistanceIndex(route);
    for (const footprint of buildings) index.distanceTo(footprint);
    // Work, not wall time (which flakes under the parallel pre-push suite):
    // the brute force compares every vertex with every route point.
    const bruteComparisons = buildings.length * 12 * route.length;
    expect(index.comparisons).toBeLessThan(bruteComparisons / 10);
    // Stryker's per-test coverage instrumentation runs this far slower than
    // plain vitest (it timed out at the 5 s default in mutation.yml).
  }, 30_000);
});
