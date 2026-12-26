import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import {
  TOWPATH_LEGACY_QUANTUM_METERS,
  TOWPATH_MAX_OFFSET_METERS,
  TOWPATH_OFFSET_QUANTUM_METERS,
  decodeTowpath,
  encodeTowpath,
  hasTowpath,
  nearestAlongRay,
  towpathAt,
  towpathSegments,
  towpathsAlong,
  type TowpathSample,
} from '../lib/utils/towpaths';
import { localProjection, pointAlong, routeLength } from '../lib/utils/shoreDetection';

// A straight route heading north from (51.5, -0.1), 1 km long.
const LAT0 = 51.5;
const LNG0 = -0.1;
const M_PER_DEG = 111_320;
const lngPerM = 1 / (M_PER_DEG * Math.cos((LAT0 * Math.PI) / 180));
const route = [
  { lat: LAT0, lng: LNG0 },
  { lat: LAT0 + 1000 / M_PER_DEG, lng: LNG0 },
];
/** A way `east` metres east of the route, from `fromM` to `toM` north. */
const way = (highway: string, east: number, fromM = 0, toM = 1000): OverpassElement => ({
  type: 'way',
  tags: { highway },
  geometry: [
    { lat: LAT0 + fromM / M_PER_DEG, lon: LNG0 + east * lngPerM },
    { lat: LAT0 + toM / M_PER_DEG, lon: LNG0 + east * lngPerM },
  ],
});

describe('towpath codes', () => {
  it('Law: decode(encode(x)) is x to within half a quantum, kind kept', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: TOWPATH_MAX_OFFSET_METERS, noNaN: true }), fc.constantFrom<'foot' | 'cycle'>('foot', 'cycle'), (offset, kind) => {
        const back = decodeTowpath(encodeTowpath({ offsetMeters: offset, kind }));
        expect(back?.kind).toBe(kind);
        expect(Math.abs((back?.offsetMeters ?? -99) - offset)).toBeLessThanOrEqual(TOWPATH_OFFSET_QUANTUM_METERS / 2 + 1e-9);
      }),
    );
  });

  it('no path encodes as a dash and decodes as null', () => {
    expect(encodeTowpath(null)).toBe('-');
    expect(decodeTowpath('-')).toBeNull();
    expect(decodeTowpath(undefined)).toBeNull();
    expect(decodeTowpath('?')).toBeNull();
  });
});

describe('towpathsAlong', () => {
  it('Scenario: a footway 20 m east of a north-running route is the right bank towpath', () => {
    const strip = towpathsAlong(route, [way('footway', 20)]);
    expect(strip.left).toMatch(/^-+$/);
    expect(strip.right.length).toBe(strip.left.length);
    const mid = towpathAt(strip, 'right', 500);
    expect(mid?.kind).toBe('foot');
    expect(mid?.offsetMeters).toBeCloseTo(21, -1);
    expect(hasTowpath(strip)).toBe(true);
  });

  it('a cycleway west of the route is the left bank, as a cycle path', () => {
    const strip = towpathsAlong(route, [way('cycleway', -30)]);
    expect(towpathAt(strip, 'left', 400)).toEqual<TowpathSample>({ offsetMeters: 30, kind: 'cycle' });
    expect(towpathAt(strip, 'right', 400)).toBeNull();
  });

  it('Scenario: a wide river rowed down the middle still finds its bank paths (the Charles, 110 m out)', () => {
    const strip = towpathsAlong(route, [way('footway', 110), way('cycleway', -140)]);
    expect(towpathAt(strip, 'right', 500)?.offsetMeters).toBeCloseTo(110, -1);
    expect(towpathAt(strip, 'left', 500)).toEqual<TowpathSample>({ offsetMeters: 138, kind: 'cycle' });
    expect(strip.offsetQuantumMeters).toBe(TOWPATH_OFFSET_QUANTUM_METERS);
  });

  it('a strip baked before the quantum was carried decodes at the legacy 3 m', () => {
    expect(towpathAt({ stepMeters: 25, left: 'k', right: '-' }, 'left', 10)).toEqual<TowpathSample>({
      offsetMeters: 10 * TOWPATH_LEGACY_QUANTUM_METERS,
      kind: 'foot',
    });
  });

  it('a path only along part of the route is only there', () => {
    const strip = towpathsAlong(route, [way('path', 15, 200, 400)]);
    expect(towpathAt(strip, 'right', 300)).not.toBeNull();
    expect(towpathAt(strip, 'right', 700)).toBeNull();
  });

  it('ignores roads, far paths and paths that cross the river', () => {
    const crossing: OverpassElement = {
      type: 'way',
      tags: { highway: 'footway' },
      geometry: [
        { lat: LAT0 + 500 / M_PER_DEG, lon: LNG0 - 50 * lngPerM },
        { lat: LAT0 + 500 / M_PER_DEG, lon: LNG0 + 50 * lngPerM },
      ],
    };
    const strip = towpathsAlong(route, [way('primary', 10), way('footway', 200), crossing]);
    expect(hasTowpath(strip)).toBe(false);
  });

  it('a route too short to walk is an empty strip', () => {
    expect(towpathsAlong(route.slice(0, 1), [way('footway', 10)])).toEqual({ stepMeters: 25, left: '', right: '' });
  });

  it('towpathAt is null without a strip, before the start and past the end', () => {
    const strip = towpathsAlong(route, [way('footway', 20)]);
    expect(towpathAt(undefined, 'right', 10)).toBeNull();
    expect(towpathAt(strip, 'right', -1)).toBeNull();
    expect(towpathAt(strip, 'right', 5000)).toBeNull();
  });
});

describe('nearestAlongRay', () => {
  it('Law: of two parallel paths on one side, the nearer wins', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 30, noNaN: true }), fc.double({ min: 31, max: 70, noNaN: true }), (near, far) => {
        const seg = (x: number) => ({ a: { x, y: -50 }, b: { x, y: 50 }, kind: 'foot' as const });
        const hit = nearestAlongRay({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 }, [seg(far), seg(near)]);
        expect(hit?.offsetMeters).toBeCloseTo(near, 6);
      }),
    );
  });
});

// The ride start on dev (2026-12-22): every 25 m step cast two rays against
// every path segment of the course, ~30 ms on the demo route. The rays now
// test only the segments in the grid cells within their reach; the strip must
// be exactly what the brute force gives.
describe('towpathsAlong with a segment grid', () => {
  /** A wandering way near the course, from a seed. */
  const wander = (seed: number, highway: string): OverpassElement => {
    const pts: { lat: number; lon: number }[] = [];
    let east = ((seed * 37) % 300) - 150;
    let north = (seed * 53) % 900;
    for (let i = 0; i < 12; i += 1) {
      pts.push({ lat: LAT0 + north / M_PER_DEG, lon: LNG0 + east * lngPerM });
      east += ((seed * (i + 3)) % 41) - 20;
      north += ((seed * (i + 7)) % 61) - 10;
    }
    return { type: 'way', tags: { highway }, geometry: pts };
  };
  /** The strip from every segment, as before the grid. */
  const brute = (elements: OverpassElement[]) => {
    const step = 25;
    const { toMetres } = localProjection(route[0]!);
    const segments = towpathSegments(elements, toMetres);
    const points = route.map(toMetres);
    const length = routeLength(points);
    let left = '';
    let right = '';
    for (let d = 0; d <= length + 1e-6; d += step) {
      const { position, heading } = pointAlong(points, Math.min(length, d + step / 2));
      left += encodeTowpath(segments.length ? nearestAlongRay(position, { x: -heading.y, y: heading.x }, heading, segments) : null);
      right += encodeTowpath(segments.length ? nearestAlongRay(position, { x: heading.y, y: -heading.x }, heading, segments) : null);
    }
    return { stepMeters: step, offsetQuantumMeters: TOWPATH_OFFSET_QUANTUM_METERS, left, right };
  };

  it('law: the same strip as testing every segment', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 1, max: 5000 }), { minLength: 1, maxLength: 25 }), (seeds) => {
        const elements = seeds.map((s, i) => wander(s, i % 3 === 0 ? 'cycleway' : 'footway'));
        expect(towpathsAlong(route, elements, { stepMeters: 25 })).toEqual(brute(elements));
      }),
      { numRuns: 60 },
    );
  });

  it('the wandering ways do reach the rays (the law above is not vacuous)', () => {
    const strip = brute([1, 2, 3, 4, 5, 6, 7, 8].map((s) => wander(s * 97, 'footway')));
    expect(hasTowpath(strip)).toBe(true);
  });

  it('is quick with thousands of path segments along a long course', () => {
    const long = [
      { lat: LAT0, lng: LNG0 },
      { lat: LAT0 + 10000 / M_PER_DEG, lng: LNG0 },
    ];
    const elements = Array.from({ length: 400 }, (_, i) => ({
      type: 'way' as const,
      tags: { highway: 'footway' },
      geometry: Array.from({ length: 11 }, (_, k) => ({ lat: LAT0 + (i * 25 + k * 2) / M_PER_DEG, lon: LNG0 + (k % 2 ? 40 : -40) * lngPerM })),
    }));
    // Best of five: the grid is what keeps this quick; one run on a loaded
    // machine (the full suite in parallel) measured 58 ms.
    const best = Math.min(...Array.from({ length: 5 }, () => {
      const started = performance.now();
      towpathsAlong(long, elements);
      return performance.now() - started;
    }));
    expect(best).toBeLessThan(40);
  });
});
