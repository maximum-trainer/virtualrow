import { describe, it, expect } from 'vitest';
import { findCrossings, bridgeKindFromTags, bridgeNameFromTags } from '../lib/utils/bridgeCrossings';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

/** A straight run of route points heading north, ~11 m apart. */
const routeNorth = (count = 101) =>
  Array.from({ length: count }, (_, i) => ({ lat: 51.47 + i * 0.0001, lng: -0.24 }));

/** A way whose centroid lands on the given point, spanning east-west across it. */
const bridgeAcross = (lat: number, lng: number, tags: Record<string, string> = {}) =>
  ({
    type: 'way',
    tags: { bridge: 'yes', highway: 'primary', ...tags },
    geometry: [
      { lat, lon: lng - 0.0006 },
      { lat, lon: lng + 0.0006 },
    ],
  }) as OverpassElement;

describe('bridgeKindFromTags', () => {
  it('reads a movable deck ahead of the structure', () => {
    expect(bridgeKindFromTags({ 'bridge:movable': 'bascule', 'bridge:structure': 'arch' }))
      .toBe('bascule');
  });

  it('falls back to what the bridge carries', () => {
    expect(bridgeKindFromTags({ railway: 'rail' })).toBe('rail');
    expect(bridgeKindFromTags({ highway: 'footway' })).toBe('foot');
    expect(bridgeKindFromTags({ highway: 'primary' })).toBe('road');
  });
});

describe('findCrossings — which ways count as a bridge', () => {
  it('ignores a way tagged bridge=no', () => {
    // `!element.tags?.bridge` is false for the string "no", so an explicit
    // denial was read as a bridge and put a Tier C model over the water.
    const route = routeNorth();
    const at = route[50];

    const crossings = findCrossings(route, [bridgeAcross(at!.lat, at!.lng, { bridge: 'no' })]);

    expect(crossings).toEqual([]);
  });

  it('still accepts the ordinary bridge tags', () => {
    const route = routeNorth();
    const at = route[50];

    expect(findCrossings(route, [bridgeAcross(at!.lat, at!.lng)])).toHaveLength(1);
    expect(
      findCrossings(route, [bridgeAcross(at!.lat, at!.lng, { bridge: 'viaduct' })]),
    ).toHaveLength(1);
  });

  it('ignores a viaduct running alongside the water rather than over it', () => {
    // A centroid within 120 m is not enough: a road on an embankment parallel
    // to the river has one, and no part of it crosses the rowed line.
    const route = routeNorth();
    const at = route[50];
    const parallel = {
      type: 'way',
      tags: { bridge: 'yes', highway: 'primary' },
      // Runs north alongside the route, offset ~70 m east.
      geometry: Array.from({ length: 11 }, (_, i) => ({
        lat: at!.lat - 0.0005 + i * 0.0001,
        lon: at!.lng + 0.001,
      })),
    } as OverpassElement;

    expect(findCrossings(route, [parallel])).toEqual([]);
  });

  it('keeps a bridge whose way actually crosses the line', () => {
    const route = routeNorth();
    const at = route[50];

    expect(findCrossings(route, [bridgeAcross(at!.lat, at!.lng)])).toHaveLength(1);
  });
});

describe('findCrossings — separating neighbours', () => {
  it('measures separation from the last bridge it kept, not the one it dropped', () => {
    // 0.500 / 0.508 / 0.516 / 0.524: each is 0.008 from its predecessor, so
    // comparing against the unfiltered predecessor collapsed all four into one
    // — even though the last is 0.024 clear of the survivor.
    // 1001 points, so a progress step is 0.001 and 0.008 is representable.
    const route = routeNorth(1001);
    const elements = [500, 508, 516, 524].map((i) =>
      bridgeAcross(route[i]!.lat, route[i]!.lng),
    );

    const crossings = findCrossings(route, elements);

    expect(crossings.length).toBeGreaterThan(1);
    for (let i = 1; i < crossings.length; i += 1) {
      expect(crossings[i]!.progress - crossings[i - 1]!.progress).toBeGreaterThan(0.01);
    }
  });

  it('still collapses one structure mapped as several ways', () => {
    const route = routeNorth();
    const at = route[50];
    const elements = [0, 0.1, 0.2].map((d) => bridgeAcross(at!.lat + d * 0.0001, at!.lng));

    expect(findCrossings(route, elements)).toHaveLength(1);
  });

  it('returns crossings in route order', () => {
    const route = routeNorth();
    const elements = [80, 20, 50].map((i) => bridgeAcross(51.47 + i * 0.0001, -0.24));

    const progresses = findCrossings(route, elements).map((c) => c.progress);

    expect(progresses).toEqual([...progresses].sort((a, b) => a - b));
  });
});

/**
 * A course built from gates is uneven: long straight legs between gates,
 * dense arcs at the corners. On the Head of the Charles (course 61) the
 * crossings stood where the point index put them, not where the bridges are
 * (the Weeks Footbridge ~190 m off its own landmark), a bridge mid-leg was
 * more than the match distance from any point, and River Street's
 * separately mapped sidewalks became three bridges 50 m apart, each with its
 * own 240 m embankments (gfx lab, 2026-12-21).
 */
describe('findCrossings — along an uneven line', () => {
  /** Metres north of 51.47 as latitude. */
  const north = (m: number) => 51.47 + m / 111_320;

  it('puts a crossing at its share of the route length, not of the point count', () => {
    // 100 points over the first 100 m, then 10 over the next 1000 m.
    const route = [
      ...Array.from({ length: 100 }, (_, i) => ({ lat: north(i), lng: -0.24 })),
      ...Array.from({ length: 11 }, (_, i) => ({ lat: north(100 + i * 100), lng: -0.24 })),
    ];
    const [crossing] = findCrossings(route, [bridgeAcross(north(600), -0.24)]);
    expect(crossing).toBeDefined();
    expect(crossing!.progress).toBeCloseTo(600 / 1100, 2);
  });

  it('finds a bridge midway between gate points 300 m apart', () => {
    const route = Array.from({ length: 5 }, (_, i) => ({ lat: north(i * 300), lng: -0.24 }));
    const crossings = findCrossings(route, [bridgeAcross(north(450), -0.24)]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]!.progress).toBeCloseTo(450 / 1200, 2);
  });

  it('takes the sidewalks of one bridge, mapped as their own ways 50 m apart, as one crossing', () => {
    const route = Array.from({ length: 11 }, (_, i) => ({ lat: north(i * 300), lng: -0.24 }));
    const elements = [1500, 1525, 1550].map((m) => bridgeAcross(north(m), -0.24, { highway: 'footway' }));
    expect(findCrossings(route, elements)).toHaveLength(1);
  });

  it('takes a bridge passed out and back as one crossing, at the first pass', () => {
    // Up 3 km along lng -0.24, then back 15 m to the east: the bridge at
    // 1 km spans both legs (CharlesSkiff, course 153, turns at its far gate).
    const east = -0.24 + 15 / (111_320 * Math.cos((51.47 * Math.PI) / 180));
    const out = Array.from({ length: 11 }, (_, i) => ({ lat: north(i * 300), lng: -0.24 }));
    const back = Array.from({ length: 11 }, (_, i) => ({ lat: north(3000 - i * 300), lng: east }));
    // Its deck and sidewalk, mapped as two ways 20 m apart: one is nearer
    // the way out, the other the way back.
    const metreEast = (east + 0.24) / 15;
    const deck = bridgeAcross(north(1000), -0.24 + 3 * metreEast);
    const sidewalk = bridgeAcross(north(1020), -0.24 + 12 * metreEast, { highway: 'footway' });
    const crossings = findCrossings([...out, ...back], [deck, sidewalk]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]!.progress).toBeCloseTo(1000 / 6015, 2);
  });

  it('keeps two bridges 300 m apart on a course that passes both twice', () => {
    const east = -0.24 + 15 / (111_320 * Math.cos((51.47 * Math.PI) / 180));
    const out = Array.from({ length: 11 }, (_, i) => ({ lat: north(i * 300), lng: -0.24 }));
    const back = Array.from({ length: 11 }, (_, i) => ({ lat: north(3000 - i * 300), lng: east }));
    const crossings = findCrossings([...out, ...back], [bridgeAcross(north(1000), -0.24), bridgeAcross(north(1300), east)]);
    expect(crossings).toHaveLength(2);
  });
});

describe('bridge names (#1146 FR6)', () => {
  it('reads bridge:name first, then name, and nothing from a blank', () => {
    expect(bridgeNameFromTags({ 'bridge:name': 'Weeks Footbridge', name: 'Weeks Bridge path' })).toBe('Weeks Footbridge');
    expect(bridgeNameFromTags({ name: 'Anderson Memorial Bridge' })).toBe('Anderson Memorial Bridge');
    expect(bridgeNameFromTags({ name: '  ' })).toBeUndefined();
    expect(bridgeNameFromTags(undefined)).toBeUndefined();
  });

  it('carries the name on the crossing, and keeps it when two ways of one bridge merge', () => {
    const route = routeNorth();
    const at = route[50]!;
    const [named] = findCrossings(route, [bridgeAcross(at.lat, at.lng, { name: 'Weeks Footbridge' })]);
    expect(named?.name).toBe('Weeks Footbridge');
    const merged = findCrossings(route, [
      bridgeAcross(at.lat, at.lng),
      bridgeAcross(at.lat + 0.00002, at.lng, { name: 'Weeks Footbridge' }),
    ]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.name).toBe('Weeks Footbridge');
    expect(findCrossings(route, [bridgeAcross(at.lat, at.lng)])[0]).not.toHaveProperty('name');
  });
});
