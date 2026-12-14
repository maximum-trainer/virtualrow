import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { BRIDGE_MODELS, bridgeModelFor } from '../lib/scene/sceneryCrossings';
import { BRIDGE_SPANS } from '../lib/scenery/bridgeSpans.generated';
import {
  bridgeKindFromTags,
  CABLE_STAYED_FROM_METRES,
  deckUseFromTags,
  findCrossings,
  pierCountFor,
  SUSPENSION_FROM_METRES,
  type BridgeKind,
} from '../lib/utils/bridgeCrossings';
import type { OverpassElement } from '../lib/adapters/routeEnrichmentService';

/** A straight 1 km reach, north-south. */
const route = Array.from({ length: 21 }, (_, i) => ({ lat: 51.5 + i * 0.0001, lng: -0.9 }));

const bridgeAt = (lat: number, tags: Record<string, string>): OverpassElement => ({
  type: 'way',
  tags: { bridge: 'yes', ...tags },
  geometry: [
    { lat, lon: -0.9008 },
    { lat, lon: -0.8992 },
  ],
});

describe('bridgeKindFromTags', () => {
  it.each<[string, Record<string, string>, BridgeKind]>([
    ['a railway crossing', { railway: 'rail' }, 'rail'],
    ['a footbridge', { highway: 'footway' }, 'foot'],
    ['a masonry arch', { 'bridge:structure': 'arch' }, 'arch'],
    ['a steel truss', { 'bridge:structure': 'truss' }, 'truss'],
    ['a cantilever', { 'bridge:structure': 'cantilever' }, 'cantilever'],
    ['a bascule', { 'bridge:movable': 'bascule' }, 'bascule'],
    ['a Dutch lift bridge', { 'bridge:movable': 'lift' }, 'lift'],
    ['anything else carrying traffic', { highway: 'primary' }, 'road'],
  ])('reads %s', (_label, tags, expected) => {
    expect(bridgeKindFromTags(tags)).toBe(expected);
  });

  it('prefers the movable type over the structure', () => {
    expect(bridgeKindFromTags({ 'bridge:movable': 'bascule', 'bridge:structure': 'truss' })).toBe(
      'bascule',
    );
  });
});

describe('span chooser (#1194 FR2, test case 1)', () => {
  it.each<[string, Record<string, string>, number, BridgeKind]>([
    ['a tagged suspension road bridge', { 'bridge:structure': 'suspension', highway: 'primary' }, 300, 'suspension'],
    ['a tagged suspension footbridge', { 'bridge:structure': 'suspension', highway: 'footway' }, 80, 'foot'],
    ['a cable-stayed bridge', { 'bridge:structure': 'cable-stayed', highway: 'primary' }, 120, 'cable-stayed'],
    ['a beam rail bridge', { 'bridge:structure': 'beam', railway: 'rail' }, 60, 'rail'],
    ['a beam road bridge', { 'bridge:structure': 'beam', highway: 'secondary' }, 60, 'road'],
    ['an untagged stone bridge', { 'bridge:material': 'stone', highway: 'residential' }, 70, 'arch'],
    ['an untagged short road bridge', { highway: 'primary' }, 90, 'road'],
    ['an untagged long road bridge', { highway: 'primary' }, CABLE_STAYED_FROM_METRES, 'cable-stayed'],
    ['an untagged very long road bridge', { highway: 'trunk' }, SUSPENSION_FROM_METRES, 'suspension'],
    ['an untagged long footbridge', { highway: 'footway' }, 500, 'foot'],
  ])('reads %s', (_label, tags, span, expected) => {
    expect(bridgeKindFromTags(tags, span)).toBe(expected);
  });

  it('a suspension bridge is not drawn as masonry arches (AC)', () => {
    expect(bridgeModelFor(bridgeKindFromTags({ 'bridge:structure': 'suspension', highway: 'primary' }, 200))).toBe(
      'c09-bridge-suspension-road',
    );
  });

  it('reads the deck use: rail beats road beats foot, a disused railway is not rail', () => {
    expect(deckUseFromTags({ railway: 'rail', highway: 'footway' })).toBe('rail');
    expect(deckUseFromTags({ railway: 'abandoned', highway: 'footway' })).toBe('foot');
    expect(deckUseFromTags({})).toBe('road');
  });

  it('estimates piers from length and kind', () => {
    expect(pierCountFor('arch', 70)).toBe(2);
    expect(pierCountFor('road', 30)).toBe(0);
    expect(pierCountFor('suspension', 600)).toBe(1);
    expect(pierCountFor('road', 0)).toBe(0);
  });

  it('gives the long-span models a main opening a scull passes under (bridgeSpans.generated)', () => {
    for (const id of ['c09-bridge-suspension-road', 'c10-bridge-cable-stayed']) {
      const main = Math.max(...(BRIDGE_SPANS[id]?.openings ?? []).map((o) => o.width));
      expect(main, id).toBeGreaterThan(60);
      for (const o of BRIDGE_SPANS[id]!.openings) expect(o.underside, id).toBeGreaterThan(8);
    }
  });

  it('carries span length and piers on each crossing', () => {
    const [crossing] = findCrossings(route, [bridgeAt(51.501, { highway: 'primary' })]);
    // 0.0016° of longitude at 51.5° N is about 111 m.
    expect(crossing!.spanMetres).toBeGreaterThan(100);
    expect(crossing!.spanMetres).toBeLessThan(120);
    expect(crossing!.kind).toBe('road');
    expect(crossing!.piers).toBe(2);
  });
});

describe('BRIDGE_MODELS', () => {
  it('maps every kind to a Tier C model that exists', () => {
    const missing = Object.values(BRIDGE_MODELS).filter(
      (id) => !fs.existsSync(path.join(process.cwd(), 'public/assets/scenery/tier-c', `${id}.glb`)),
    );

    expect(missing).toEqual([]);
  });

  it('uses the whole Tier C kit rather than one bridge for everything', () => {
    expect(new Set(Object.values(BRIDGE_MODELS)).size).toBe(Object.keys(BRIDGE_MODELS).length);
  });
});

describe('bridgeModelFor', () => {
  it('returns the model for the kind', () => {
    expect(bridgeModelFor('rail')).toBe(BRIDGE_MODELS.rail);
  });
});

describe('findCrossings', () => {
  it('locates a bridge along the route by progress', () => {
    const crossings = findCrossings(route, [bridgeAt(51.501, { railway: 'rail' })]);

    expect(crossings).toHaveLength(1);
    expect(crossings[0]!.kind).toBe('rail');
    expect(crossings[0]!.progress).toBeCloseTo(0.5, 1);
  });

  it('ignores bridges that are in the bounding box but not over this water', () => {
    const faraway = bridgeAt(51.6, { highway: 'primary' });

    expect(findCrossings(route, [faraway])).toEqual([]);
  });

  it('ignores ways that are not bridges', () => {
    const road: OverpassElement = {
      type: 'way',
      tags: { highway: 'primary' },
      geometry: [{ lat: 51.501, lon: -0.9 }],
    };

    expect(findCrossings(route, [road])).toEqual([]);
  });

  it('collapses bridges that land on the same stretch of water', () => {
    const crossings = findCrossings(route, [
      bridgeAt(51.5010, { railway: 'rail' }),
      bridgeAt(51.50101, { railway: 'rail' }),
    ]);

    expect(crossings).toHaveLength(1);
  });

  it('returns crossings in route order', () => {
    const crossings = findCrossings(route, [
      bridgeAt(51.5016, { highway: 'primary' }),
      bridgeAt(51.5004, { highway: 'footway' }),
    ]);

    expect(crossings.map((c) => c.kind)).toEqual(['foot', 'road']);
  });

  it('copes with a route or element list that has nothing usable', () => {
    expect(findCrossings([], [bridgeAt(51.5, {})])).toEqual([]);
    expect(findCrossings(route, [])).toEqual([]);
    expect(findCrossings(route, [{ type: 'way', tags: { bridge: 'yes' } }])).toEqual([]);
  });
});
