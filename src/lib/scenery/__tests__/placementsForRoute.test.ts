import { describe, expect, it } from 'vitest';
import type { Furniture } from '../courseFurniture';
import type { RoutePlacement, RoutePlacementsRegistry } from '../routePlacements';
import {
  composePlacementsForRoute,
  fetchRoutePlacementsRegistry,
  type ComposedPlacement,
} from '../placementsForRoute';

const emptyRegistry: RoutePlacementsRegistry = { $schemaVersion: 2, placements: {} };

const tierR = (
  routeId: string,
  entries: Partial<RoutePlacement>[],
): RoutePlacementsRegistry => ({
  $schemaVersion: 2,
  placements: {
    [routeId]: entries.map((e) => ({
      modelId: 'r-stub-model',
      assetPath: '/assets/scenery/tier-r/r-stub.glb',
      distanceAlongRouteMeters: 0,
      bankSide: 'left' as const,
      lateralOffsetMeters: 0,
      orientationDegrees: 0,
      scale: 1,
      ...e,
    })),
  },
});

const hand = (overrides: Partial<Furniture>[]): Furniture[] =>
  overrides.map((o) => ({
    id: 'a01-buoy-lane-sphere' as const,
    progress: 0.5,
    side: 'left' as const,
    kind: 'buoy' as const,
    ...o,
  }));

describe('#692 composePlacementsForRoute — precedence', () => {
  it('prefers tier-r when it has entries for the route', () => {
    const out = composePlacementsForRoute({
      routeId: 'willowbrook',
      courseId: '901',
      routeMeters: 6_000,
      tierR: tierR('901', [{ distanceAlongRouteMeters: 3_000 }]),
      handAuthored: hand([{ progress: 0.7 }]),
      synthetic: [{ modelId: 'syn', progress: 0.9, bankSide: 'right', scale: 1, source: 'synthetic' }],
    });
    expect(out).toHaveLength(1);
    expect(out[0].source).toBe('tier-r');
    expect(out[0].progress).toBeCloseTo(0.5, 2);
  });

  it('falls through to hand-authored when tier-r is empty for the route', () => {
    // tier-r has entries for *another* route but not this one.
    const out = composePlacementsForRoute({
      routeId: 'willowbrook',
      routeMeters: 6_000,
      tierR: tierR('other-route', [{ distanceAlongRouteMeters: 100 }]),
      handAuthored: hand([{ progress: 0.7 }, { progress: 0.9, side: 'right' }]),
      synthetic: [{ modelId: 'syn', progress: 0.5, bankSide: 'left', scale: 1, source: 'synthetic' }],
    });
    expect(out).toHaveLength(2);
    expect(out.every((p) => p.source === 'hand-authored')).toBe(true);
  });

  it('falls through to synthetic when both tier-r and hand-authored are empty', () => {
    const synthetic: ComposedPlacement[] = [
      { modelId: 'syn1', progress: 0.3, bankSide: 'left', scale: 1, source: 'synthetic' },
      { modelId: 'syn2', progress: 0.6, bankSide: 'right', scale: 1.2, source: 'synthetic' },
    ];
    const out = composePlacementsForRoute({
      routeId: 'willowbrook',
      routeMeters: 6_000,
      tierR: emptyRegistry,
      handAuthored: [],
      synthetic,
    });
    expect(out).toHaveLength(2);
    expect(out.every((p) => p.source === 'synthetic')).toBe(true);
  });

  it('keys tier-r on the rownative course id, never the app route id (#449 AC9)', () => {
    // The Willowbrook demo's app id is '1', and so is rownative course 1
    // (Lake Quinsigamond): the demo keeps its own extras.
    const registry = tierR('1', [{ distanceAlongRouteMeters: 40 }]);
    const demo = composePlacementsForRoute({
      routeId: '1',
      routeMeters: 6_000,
      tierR: registry,
      handAuthored: hand([{ progress: 0.02 }]),
    });
    expect(demo.map((p) => p.source)).toEqual(['hand-authored']);
    const imported = composePlacementsForRoute({
      routeId: '1795854383630',
      courseId: '1',
      routeMeters: 3_000,
      tierR: registry,
    });
    expect(imported.map((p) => p.source)).toEqual(['tier-r']);
  });

  it('returns an empty list when every source is empty', () => {
    expect(
      composePlacementsForRoute({ routeId: 'x', routeMeters: 1_000 }),
    ).toEqual([]);
  });

  it('#909 AC2 — tier-r entries carry the authored distanceAlongRouteMeters through', () => {
    const out = composePlacementsForRoute({
      routeId: 'imported-1',
      courseId: 'course-1',
      routeMeters: 4_000,
      tierR: tierR('course-1', [
        { distanceAlongRouteMeters: 40, lateralOffsetMeters: 160 },
        { distanceAlongRouteMeters: 2_500, lateralOffsetMeters: 20 },
      ]),
    });
    expect(out).toHaveLength(2);
    expect(out[0].distanceAlongRouteMeters).toBe(40);
    expect(out[0].lateralOffsetMeters).toBe(160);
    expect(out[1].distanceAlongRouteMeters).toBe(2_500);
    expect(out[1].lateralOffsetMeters).toBe(20);
  });

  it('#909 AC2 — hand-authored and synthetic placements leave distanceAlongRouteMeters undefined', () => {
    const synthetic: ComposedPlacement[] = [
      { modelId: 'syn', progress: 0.5, bankSide: 'right', scale: 1, source: 'synthetic' },
    ];
    const handOut = composePlacementsForRoute({
      routeId: 'r', routeMeters: 1_000,
      handAuthored: hand([{ progress: 0.3 }]),
    });
    const synOut = composePlacementsForRoute({
      routeId: 'r', routeMeters: 1_000, synthetic,
    });
    expect(handOut[0].distanceAlongRouteMeters).toBeUndefined();
    expect(synOut[0].distanceAlongRouteMeters).toBeUndefined();
  });

  it('respects a tier-r populated route id with no handAuthored or synthetic supplied', () => {
    const out = composePlacementsForRoute({
      routeId: 'r1',
      courseId: 'c1',
      routeMeters: 2_000,
      tierR: tierR('c1', [{ distanceAlongRouteMeters: 500, orientationDegrees: 90, scale: 2 }]),
    });
    expect(out).toHaveLength(1);
    expect(out[0].progress).toBeCloseTo(0.25, 5);
    expect(out[0].scale).toBe(2);
    expect(out[0].rotationY).toBeCloseTo(Math.PI / 2, 5);
  });

  it('carries castsShadow through tier-r → composed', () => {
    const out = composePlacementsForRoute({
      routeId: 'r1',
      courseId: 'c1',
      routeMeters: 1_000,
      tierR: tierR('c1', [
        { distanceAlongRouteMeters: 100, castsShadow: false },
        { distanceAlongRouteMeters: 200 }, // undefined falls through
      ]),
    });
    expect(out[0].castsShadow).toBe(false);
    expect(out[1].castsShadow).toBeUndefined();
  });

  it('passes the authored bank side straight through for hand-authored items', () => {
    const out = composePlacementsForRoute({
      routeId: 'r',
      routeMeters: 1_000,
      handAuthored: [
        { id: 'a01-buoy-lane-sphere', progress: 0.5, side: 'right', kind: 'buoy' },
      ],
    });
    expect(out).toHaveLength(1);
    expect(out[0].bankSide).toBe('right');
    expect(out[0].modelId).toBe('a01-buoy-lane-sphere');
  });
});

describe('#692 fetchRoutePlacementsRegistry', () => {
  it('resolves to an empty registry on a 404', async () => {
    const res = { ok: false, status: 404, json: async () => ({}) } as Response;
    const fakeFetch = (async () => res) as unknown as typeof fetch;
    const out = await fetchRoutePlacementsRegistry('/base', { fetch: fakeFetch });
    expect(out.placements).toEqual({});
  });

  it('resolves to an empty registry on a parse failure', async () => {
    const res = {
      ok: true,
      status: 200,
      json: async () => ({ not: 'a registry' }),
    } as unknown as Response;
    const fakeFetch = (async () => res) as unknown as typeof fetch;
    const out = await fetchRoutePlacementsRegistry('/base', { fetch: fakeFetch });
    expect(out.placements).toEqual({});
  });

  it('resolves to an empty registry when the fetch itself throws', async () => {
    const fakeFetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const out = await fetchRoutePlacementsRegistry('/base', { fetch: fakeFetch });
    expect(out.placements).toEqual({});
  });

  it('parses a valid v2 payload', async () => {
    const body = {
      $schemaVersion: 2,
      placements: {
        willow: [
          {
            modelId: 'r-foo',
            assetPath: '/assets/scenery/tier-r/r-foo.glb',
            distanceAlongRouteMeters: 42,
            bankSide: 'right',
            lateralOffsetMeters: 1.5,
            orientationDegrees: 10,
            scale: 1,
            castsShadow: false,
          },
        ],
      },
    };
    const res = { ok: true, status: 200, json: async () => body } as unknown as Response;
    const fakeFetch = (async () => res) as unknown as typeof fetch;
    const out = await fetchRoutePlacementsRegistry('/base', { fetch: fakeFetch });
    expect(out.placements.willow).toHaveLength(1);
    expect(out.placements.willow[0].castsShadow).toBe(false);
  });
});
