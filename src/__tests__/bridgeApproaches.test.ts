import { describe, it, expect } from 'vitest';
import { approachesFor, carriageFromTags } from '../lib/utils/bridgeApproaches';
import { findCrossings } from '../lib/utils/bridgeCrossings';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

/** Route heading north at lng -0.24, ~11 m between points. */
const routeNorth = (count = 101) =>
  Array.from({ length: count }, (_, i) => ({ lat: 51.47 + i * 0.0001, lng: -0.24 }));

const M_LAT = 1 / 111_320;
const M_LNG = 1 / (111_320 * Math.cos((51.475 * Math.PI) / 180));

/** A deck crossing the route east-west, nodes 1 (west end) and 2 (east end). */
const deck = (tags: Record<string, string> = {}): OverpassElement => ({
  type: 'way',
  id: 100,
  nodes: [1, 2],
  tags: { bridge: 'yes', highway: 'primary', layer: '1', ...tags },
  geometry: [
    { lat: 51.475, lon: -0.24 - 40 * M_LNG },
    { lat: 51.475, lon: -0.24 + 40 * M_LNG },
  ],
});

/** A way leaving `fromNode` at `from`, heading `bearingDeg` (clockwise from north) for `metres`. */
const approach = (
  id: number,
  fromNode: number,
  from: { lat: number; lon: number },
  bearingDeg: number,
  metres: number,
  tags: Record<string, string> = { highway: 'primary', embankment: 'yes' },
): OverpassElement => {
  const b = (bearingDeg * Math.PI) / 180;
  return {
    type: 'way',
    id,
    nodes: [fromNode, 1000 + id],
    tags,
    geometry: [
      from,
      { lat: from.lat + Math.cos(b) * metres * M_LAT, lon: from.lon + Math.sin(b) * metres * M_LNG },
    ],
  };
};

describe('#1323 carriageFromTags', () => {
  it('reads rail, foot and road from what the deck carries', () => {
    expect(carriageFromTags({ railway: 'rail' })).toBe('rail');
    expect(carriageFromTags({ highway: 'footway' })).toBe('foot');
    expect(carriageFromTags({ highway: 'cycleway' })).toBe('foot');
    expect(carriageFromTags({ highway: 'steps' })).toBe('foot');
    expect(carriageFromTags({ highway: 'primary' })).toBe('road');
    expect(carriageFromTags({})).toBe('road');
  });
});

describe('#1323 approachesFor', () => {
  const route = routeNorth();
  const index = 50;

  it('finds a straight embankment approach on each bank, with its side and length', () => {
    const d = deck();
    const west = d.geometry![0]!;
    const east = d.geometry![1]!;
    const elements = [d, approach(1, 1, west, 270, 120), approach(2, 2, east, 90, 80)];
    const found = approachesFor(d, elements, route, index);
    expect(found).toHaveLength(2);
    const left = found.find((a) => a.side === 'left')!;
    const right = found.find((a) => a.side === 'right')!;
    // Heading north, west is on the left.
    expect(left.kind).toBe('embankment');
    expect(left.lengthMetres).toBeCloseTo(120, 0);
    expect(Math.abs(left.turnDegrees)).toBeLessThan(1);
    expect(right.lengthMetres).toBeCloseTo(80, 0);
  });

  it('signs the turn toward the route forward direction as positive', () => {
    const d = deck();
    const west = d.geometry![0]!;
    // West end, approach bends 30° north (toward the route's forward direction).
    const found = approachesFor(d, [d, approach(1, 1, west, 300, 100)], route, index);
    expect(found[0]!.turnDegrees).toBeCloseTo(30, 0);
    // Bending south is negative.
    const back = approachesFor(d, [d, approach(1, 1, west, 240, 100)], route, index);
    expect(back[0]!.turnDegrees).toBeCloseTo(-30, 0);
  });

  it('follows a chain of same-class ways for the length', () => {
    const d = deck();
    const west = d.geometry![0]!;
    const first = approach(1, 1, west, 270, 60);
    const next = approach(2, 1001, first.geometry![1]!, 270, 70);
    const found = approachesFor(d, [d, first, next], route, index);
    expect(found[0]!.lengthMetres).toBeCloseTo(130, 0);
  });

  it('reads steps and an elevated approach', () => {
    const foot = deck({ highway: 'footway' });
    const west = foot.geometry![0]!;
    const east = foot.geometry![1]!;
    const found = approachesFor(foot, [
      foot,
      approach(1, 1, west, 270, 12, { highway: 'steps' }),
      approach(2, 2, east, 90, 90, { highway: 'footway', bridge: 'viaduct', layer: '1' }),
    ], route, index);
    expect(found.find((a) => a.side === 'left')!.kind).toBe('steps');
    expect(found.find((a) => a.side === 'right')!.kind).toBe('viaduct');
  });

  it('ignores ways of another class and ways that miss the end nodes', () => {
    const d = deck();
    const west = d.geometry![0]!;
    const stray = { ...approach(1, 1, west, 270, 50), nodes: [77, 78] };
    const river = approach(2, 1, west, 270, 50, { waterway: 'river' });
    expect(approachesFor(d, [d, stray, river], route, index)).toEqual([]);
  });

  it('returns nothing when the elements carry no node ids (cached before #1323)', () => {
    const d = deck();
    delete d.nodes;
    expect(approachesFor(d, [d], route, index)).toEqual([]);
  });
});

describe('#1323 findCrossings keeps the ramp data', () => {
  it('adds carriage and approaches to a crossing', () => {
    const route = routeNorth();
    const d = deck({ railway: 'rail' });
    d.tags = { bridge: 'yes', railway: 'rail' };
    const west = d.geometry![0]!;
    const crossings = findCrossings(route, [d, approach(1, 1, west, 270, 100, { railway: 'rail' })]);
    expect(crossings).toHaveLength(1);
    expect(crossings[0]!.carriage).toBe('rail');
    expect(crossings[0]!.approaches?.[0]?.side).toBe('left');
  });

  it('leaves approaches out when none are mapped', () => {
    const crossings = findCrossings(routeNorth(), [deck()]);
    expect(crossings[0]!.carriage).toBe('road');
    expect(crossings[0]!.approaches).toBeUndefined();
  });
});
