import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';
import { GROUND_WAY_KINDS, WAYS_MAX_NUMBERS, WAYS_REACH_M, groundWayKind, groundWaysAlong, isHardWay, packWay, packWays, thinLine, unpackWays, wayPoints, waySurface } from '../lib/utils/groundWays';

const M = 1 / 111_320;
/** A course due east along the equator, so a metre is the same both ways. */
const at = (x: number, z: number) => ({ lat: -z * M, lng: x * M });
const route = [at(0, 0), at(500, 0), at(1000, 0)];
const way = (id: number, tags: Record<string, string>, points: [number, number][]): OverpassElement => ({
  type: 'way',
  id,
  tags,
  geometry: points.map(([x, z]) => ({ lat: at(x, z).lat, lon: at(x, z).lng })),
});

describe('groundWayKind', () => {
  it('names what lies on the ground, and nothing on a deck or below it', () => {
    expect(groundWayKind({ highway: 'footway' })).toBe('foot');
    expect(groundWayKind({ highway: 'cycleway' })).toBe('cycle');
    expect(groundWayKind({ highway: 'track' })).toBe('track');
    expect(groundWayKind({ highway: 'residential' })).toBe('lane');
    expect(groundWayKind({ highway: 'primary' })).toBe('road');
    expect(groundWayKind({ amenity: 'parking' })).toBe('parking');
    expect(groundWayKind({ amenity: 'parking', parking: 'underground' })).toBeNull();
    expect(groundWayKind({ highway: 'primary', bridge: 'yes' })).toBeNull();
    expect(groundWayKind({ highway: 'footway', tunnel: 'yes' })).toBeNull();
    expect(groundWayKind({ highway: 'footway', layer: '1' })).toBeNull();
    expect(groundWayKind({ highway: 'footway', footway: 'crossing' })).toBeNull();
    expect(groundWayKind({ highway: 'crossing' })).toBeNull();
    expect(groundWayKind({ building: 'yes' })).toBeNull();
  });

  it('takes the surface from its tag, else from what the kind usually is', () => {
    expect(isHardWay('foot', { highway: 'footway' })).toBe(true);
    expect(isHardWay('foot', { highway: 'path' })).toBe(false);
    expect(isHardWay('foot', { highway: 'path', surface: 'asphalt' })).toBe(true);
    expect(isHardWay('foot', { highway: 'footway', surface: 'gravel' })).toBe(false);
    expect(isHardWay('track')).toBe(false);
    expect(isHardWay('track', { tracktype: 'grade1' })).toBe(true);
  });
});

describe('waySurface', () => {
  it('gathers the map\'s laid surfaces by look, and is silent where the map is', () => {
    expect(waySurface({ surface: 'sett' })).toBe('setts');
    expect(waySurface({ surface: 'cobblestone:flattened' })).toBe('setts');
    expect(waySurface({ surface: 'paving_stones:30' })).toBe('slabs');
    expect(waySurface({ surface: 'bricks' })).toBe('brick');
    expect(waySurface({ surface: 'concrete:plates' })).toBe('concrete');
    expect(waySurface({ surface: 'gravel' })).toBeNull();
    expect(waySurface({})).toBeNull();
  });

  it('goes with the way, as a service way\'s mark does', () => {
    const [sett, alley] = groundWaysAlong(route, [way(1, { highway: 'residential', surface: 'sett' }, [[0, 30], [300, 30]]), way(2, { highway: 'service' }, [[0, 60], [300, 60]])]);
    expect(sett).toMatchObject({ surface: 'setts', hard: true });
    expect(sett?.service).toBeUndefined();
    expect(alley).toMatchObject({ service: true });
    expect(alley?.surface).toBeUndefined();
  });
});

describe('packing', () => {
  it('gives every point back to the decimetre', () => {
    const coordinate = fc.double({ min: -20_000, max: 20_000, noNaN: true });
    fc.assert(fc.property(fc.array(fc.tuple(coordinate, coordinate), { minLength: 2, maxLength: 30 }), (points) => {
      const back = wayPoints({ d: packWay(points) });
      expect(back).toHaveLength(points.length);
      back.forEach(([x, z], i) => {
        expect(Math.abs(x - points[i]![0])).toBeLessThanOrEqual(0.0501);
        expect(Math.abs(z - points[i]![1])).toBeLessThanOrEqual(0.0501);
      });
    }));
  });

  it('thins a line without moving it past the tolerance, and keeps its ends', () => {
    const line: [number, number][] = Array.from({ length: 60 }, (_, i) => [i * 3, Math.sin(i / 6) * 8]);
    const thin = thinLine(line, 0.6);
    expect(thin.length).toBeLessThan(line.length / 2);
    expect(thin[0]).toEqual(line[0]);
    expect(thin[thin.length - 1]).toEqual(line[line.length - 1]);
    for (const [x, z] of line) {
      const near = Math.min(...thin.slice(1).map((b, i) => {
        const a = thin[i]!;
        const t = Math.max(0, Math.min(1, ((x - a[0]) * (b[0] - a[0]) + (z - a[1]) * (b[1] - a[1])) / ((b[0] - a[0]) ** 2 + (b[1] - a[1]) ** 2)));
        return Math.hypot(x - a[0] - t * (b[0] - a[0]), z - a[1] - t * (b[1] - a[1]));
      }));
      expect(near).toBeLessThanOrEqual(0.61);
    }
  });
});

describe('groundWaysAlong', () => {
  it('keeps a two-point path where it runs, in scene metres', () => {
    const [kept] = groundWaysAlong(route, [way(1, { highway: 'footway' }, [[100, 40], [300, 50]])]);
    expect(kept?.kind).toBe('foot');
    const points = wayPoints(kept!);
    expect(points[0]![0]).toBeCloseTo(100, 0);
    expect(points[0]![1]).toBeCloseTo(40, 0);
    expect(points[1]![0]).toBeCloseTo(300, 0);
  });

  it('cuts a road where it leaves the reach, and drops one that never comes near', () => {
    const ways = groundWaysAlong(route, [
      way(1, { highway: 'residential' }, [[500, 30], [500, 900]]),
      way(2, { highway: 'residential' }, [[0, 700], [900, 700]]),
    ], { halfWidthMeters: 20 });
    expect(ways).toHaveLength(1);
    const far = Math.max(...wayPoints(ways[0]!).map(([, z]) => z));
    expect(far).toBeLessThanOrEqual(WAYS_REACH_M + 20 + 1);
    expect(far).toBeGreaterThan(WAYS_REACH_M - 5);
  });

  it('keeps the nearest ways when there are more than a course may hold', () => {
    const many = Array.from({ length: 3000 }, (_, i) => way(i, { highway: 'footway' }, [[(i * 7) % 990, 20 + (i % 100)], [((i * 7) % 990) + 6, 21 + (i % 100)]]));
    const ways = groundWaysAlong(route, many);
    expect(ways.reduce((n, w) => n + w.d.length, 0)).toBeLessThanOrEqual(WAYS_MAX_NUMBERS);
    const nearest = ways.map((w) => wayPoints(w)[0]![1]);
    expect(Math.max(...nearest)).toBeLessThan(100);
  });

  it('keeps the ways after one too long to fit', () => {
    const wiggle = Array.from({ length: WAYS_MAX_NUMBERS / 2 + 100 }, (_, i): [number, number] => [i * 0.2, 25 + (i % 2) * 3]);
    const ways = groundWaysAlong(route, [way(1, { highway: 'footway' }, wiggle), way(2, { highway: 'footway' }, [[100, 60], [300, 60]])]);
    expect(ways).toHaveLength(1);
    expect(wayPoints(ways[0]!)[0]![1]).toBeCloseTo(60, 0);
  });
});

describe('packWays', () => {
  const packed = fc.record({
    kind: fc.constantFrom(...GROUND_WAY_KINDS), hard: fc.boolean(),
    d: fc.array(fc.integer({ min: -30000, max: 30000 }), { minLength: 4, maxLength: 12 }),
  });
  const extras = fc.record({
    surface: fc.constantFrom('asphalt' as const, 'setts' as const, 'slabs' as const, 'brick' as const, 'concrete' as const),
    service: fc.constant(true as const), widthM: fc.constantFrom(0.5, 2, 3.25, 12),
  }, { requiredKeys: [] });

  it('gives back every way it was given', () => {
    fc.assert(fc.property(fc.array(fc.tuple(packed, extras).map(([a, b]) => ({ ...a, ...b })), { maxLength: 8 }), (ways) => {
      expect(unpackWays(packWays(ways))).toEqual(ways);
    }));
  });

  it('leaves out what does not read as a way', () => {
    expect(unpackWays('')).toEqual([]);
    expect(unpackWays('9100:1,2,3,4;0100:1,2;0100:1,x,3,4;0100:1,2,3,4')).toEqual([{ kind: 'foot', hard: true, d: [1, 2, 3, 4] }]);
  });
});
