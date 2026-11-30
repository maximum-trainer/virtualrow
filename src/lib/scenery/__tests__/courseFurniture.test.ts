// #689 — courseFurniture now places lane buoys every 250 m on both
// sides, inclusive of the start and finish lines. Companion to the
// #688 shadow-caster exemption that keeps the extra buoy meshes out
// of the shadow-depth pass.

import { describe, expect, it } from 'vitest';
import {
  courseFurniture,
  DISTANCE_POST_INTERVAL_METERS,
  LANE_BUOY_INTERVAL_METERS,
  MAX_LANE_BUOY_SLOTS,
  placeFurniture,
  routeExtras,
} from '../courseFurniture';
import type { RouteCurve } from '../../renderer/math/curve';

describe('#689 courseFurniture — 250 m lane-buoy cadence', () => {
  it('exposes the 250 m lane-buoy cadence and the 500-slot safety cap', () => {
    expect(LANE_BUOY_INTERVAL_METERS).toBe(250);
    expect(DISTANCE_POST_INTERVAL_METERS).toBe(500);
    expect(MAX_LANE_BUOY_SLOTS).toBe(500);
  });

  it('places a flagpole on each bank at start and finish', () => {
    const items = courseFurniture(2000);
    const startFlags = items.filter(
      (it) => it.id === 'a12-regatta-flagpole' && it.progress === 0,
    );
    const finishFlags = items.filter(
      (it) => it.id === 'a12-regatta-flagpole' && it.progress === 1,
    );
    expect(startFlags.map((it) => it.side).sort()).toEqual(['left', 'right']);
    expect(finishFlags.map((it) => it.side).sort()).toEqual(['left', 'right']);
  });

  it('places lane buoys every 250 m on both sides, inclusive of start and finish', () => {
    const items = courseFurniture(2000);
    const buoys = items.filter((it) => it.kind === 'buoy');
    // 2000 / 250 = 8 slots → 9 progress points (0, 0.125, 0.25, …, 1.0)
    // × 2 sides = 18 buoys.
    expect(buoys).toHaveLength(18);
    const bySide = new Map<string, number[]>([
      ['left', []],
      ['right', []],
    ]);
    for (const b of buoys) bySide.get(b.side)?.push(b.progress);
    const left = bySide.get('left')!.sort((a, b) => a - b);
    const right = bySide.get('right')!.sort((a, b) => a - b);
    expect(left).toEqual(right);
    const expected = [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1];
    expect(left.map((p) => Number(p.toFixed(6)))).toEqual(expected);
  });

  it('places the right number of buoys on a 6 km route', () => {
    // Willowbrook demo-adjacent: 6 000 / 250 = 24 slots → 25 progress
    // points × 2 sides = 50 buoys. The scene reads as a marked rowing
    // lane for the whole route, not just the two ends.
    const items = courseFurniture(6_000);
    const buoys = items.filter((it) => it.kind === 'buoy');
    expect(buoys).toHaveLength(50);
    // Start and finish still land at the extremes.
    expect(buoys.some((b) => b.progress === 0 && b.side === 'left')).toBe(true);
    expect(buoys.some((b) => b.progress === 1 && b.side === 'right')).toBe(true);
  });

  it('does not place anything on a zero-length route', () => {
    expect(courseFurniture(0)).toEqual([]);
    expect(courseFurniture(-10)).toEqual([]);
    expect(courseFurniture(Number.NaN)).toEqual([]);
  });

  it('keeps the distance-post cadence and the finish tower untouched', () => {
    const items = courseFurniture(2000);
    const posts = items.filter((it) => it.id === 'a07-distance-marker-post');
    expect(posts).toHaveLength(4);
    for (const p of posts) {
      expect(p.side).toBe('left');
      expect(p.kind).toBe('furniture');
    }
    const towers = items.filter((it) => it.id === 'a06-finish-tower');
    expect(towers).toHaveLength(1);
    expect(towers[0].progress).toBe(1);
    expect(towers[0].side).toBe('right');
  });

  it('caps the two-sided buoy count under the pool budget on an absurdly long route', () => {
    // A 1 000 km route at 250 m cadence would be 4 001 slots × 2 sides
    // = 8 002 instances, way past the engine's 1024 pool. The stride-
    // widening keeps the slot count ≤ MAX_LANE_BUOY_SLOTS so each
    // model's instance buffer stays well inside the cap.
    const items = courseFurniture(1_000_000);
    const buoys = items.filter((it) => it.kind === 'buoy');
    expect(buoys.length).toBeLessThanOrEqual(MAX_LANE_BUOY_SLOTS * 2);
    // Start and finish still exist at the extremes even after stride
    // widening.
    expect(buoys.some((b) => b.progress === 0 && b.side === 'left')).toBe(true);
    expect(buoys.some((b) => b.progress === 1 && b.side === 'right')).toBe(true);
  });
});

describe('#690 routeExtras — hand-authored per-route placements', () => {
  it('returns an empty list for a route with no authored extras', () => {
    expect(routeExtras(undefined)).toEqual([]);
    expect(routeExtras(null)).toEqual([]);
    expect(routeExtras('')).toEqual([]);
    expect(routeExtras('some-unregistered-route')).toEqual([]);
  });

  it('returns the Willowbrook demo extras for route id "1"', () => {
    const extras = routeExtras('1');
    expect(extras.length).toBeGreaterThan(0);
    const ids = new Set(extras.map((e) => e.id));
    // The Willowbrook author plot (see ROUTE_EXTRAS in courseFurniture.ts).
    expect(ids.has('b01-boathouse-new-england')).toBe(true);
    expect(ids.has('a03-pontoon-floating-dock')).toBe(true);
    expect(ids.has('c01-bridge-arch-masonry')).toBe(true);
    expect(ids.has('a09-gazebo-hexagonal')).toBe(true);
    expect(ids.has('b03-clubhouse-modern')).toBe(true);
  });

  it('every Willowbrook extra sits inside [0, 1] progress and uses a bank side', () => {
    const extras = routeExtras('1');
    for (const extra of extras) {
      expect(extra.progress).toBeGreaterThanOrEqual(0);
      expect(extra.progress).toBeLessThanOrEqual(1);
      expect(['left', 'right']).toContain(extra.side);
    }
  });

  it('span furniture (bridges) uses the span kind so the engine centres them', () => {
    const extras = routeExtras('1');
    const bridges = extras.filter((e) => e.id === 'c01-bridge-arch-masonry');
    expect(bridges.length).toBeGreaterThanOrEqual(1);
    for (const bridge of bridges) expect(bridge.kind).toBe('span');
  });

  it('courseFurniture stays generic regardless of routeId after the #685 wire-up', () => {
    // Pre-#685-wire-up, `courseFurniture('1')` folded `ROUTE_EXTRAS['1']`
    // into its output. The engine now composes per-route placements via
    // `composePlacementsForRoute` and passes them as `extras` into
    // `placeFurniture`, so `courseFurniture` returns the same generic
    // items for every routeId. The parameter is kept for backward
    // compatibility with legacy callers (eg
    // `sceneryStructures.computeStructurePlacements`).
    const generic = courseFurniture(6_000);
    const willow = courseFurniture(6_000, '1');
    const unknown = courseFurniture(6_000, 'no-such-route');
    expect(willow).toEqual(generic);
    expect(unknown).toEqual(generic);
  });
});

// #753 FR1 — turn buoys come from the route's stakes (placed by the engine),
// never from the generic courseFurniture cadence.
describe('courseFurniture and turn buoys (#753)', () => {
  it('emits no turn buoy of its own', () => {
    expect(courseFurniture(3000).some((f) => f.id === 'a02-buoy-turn-cylinder')).toBe(false);
  });
});

// #909 — `placeFurniture` honours the tier-r registry's
// `lateralOffsetMeters`, authored `rotationY` and `scale` for bank
// furniture so a generated prop lands where the llm-cad run put it,
// not jammed against the shore.
describe('#909 — placeFurniture honours authored offset, orientation and scale', () => {
  // Minimal straight curve along -Z so the tangent is (0, 0, -1) and
  // the bank-facing perpendiculars are ±X. This keeps the position math
  // easy to assert: the X component equals sideSign × offset.
  const curve = {
    sample: (t: number, out: { position: [number, number, number]; tangent: [number, number, number]; angle: number }) => {
      out.position[0] = 0;
      out.position[1] = 0;
      out.position[2] = -1000 * t;
      out.tangent[0] = 0;
      out.tangent[1] = 0;
      out.tangent[2] = -1;
      out.angle = 0;
      return out;
    },
  };
  it('stands a bank item with lateralOffsetMeters: 160 at 160 m from the centreline on its side', () => {
    const placements = placeFurniture({
      curve: curve as unknown as RouteCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 10,
      extras: [
        {
          id: 'b01-boathouse-new-england',
          progress: 0.5,
          side: 'right',
          kind: 'furniture',
          lateralOffsetMeters: 160,
        },
      ],
    });
    const item = placements.find((p) => p.id === 'b01-boathouse-new-england');
    expect(item).toBeDefined();
    // Right side → +X. 160 m away from the centreline, water-side X ≈ 0.
    expect(item!.position[0]).toBeCloseTo(160, 3);
    expect(item!.position[2]).toBeCloseTo(-500, 3);
  });

  it('keeps the shore-margin floor so a tiny authored offset cannot push the item onto the water', () => {
    const placements = placeFurniture({
      curve: curve as unknown as RouteCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 40, // wide river
      extras: [
        {
          id: 'b01-boathouse-new-england',
          progress: 0.5,
          side: 'left',
          kind: 'furniture',
          lateralOffsetMeters: 5, // << shore
        },
      ],
    });
    const item = placements.find((p) => p.id === 'b01-boathouse-new-england');
    expect(item).toBeDefined();
    // Left side → -X. The default shore-plus-margin puts it well past 5 m.
    expect(item!.position[0]).toBeLessThan(-40);
  });

  it('adds the authored rotationY on top of the bank-facing orientation and passes scale through', () => {
    const placements = placeFurniture({
      curve: curve as unknown as RouteCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 10,
      extras: [
        {
          id: 'b01-boathouse-new-england',
          progress: 0.5,
          side: 'left',
          kind: 'furniture',
          rotationY: Math.PI / 6,
          scale: 1.5,
        },
      ],
    });
    const item = placements.find((p) => p.id === 'b01-boathouse-new-england');
    expect(item).toBeDefined();
    // Straight curve, left side: bank-facing rotation is tangentAngle +
    // sideSign·π/2 = atan2(0, -1) + (-1)·π/2 = π + (-π/2) = π/2. Adding
    // the authored π/6 gives 2π/3.
    expect(item!.rotationY).toBeCloseTo(Math.PI / 2 + Math.PI / 6, 6);
    expect(item!.scale).toBe(1.5);
  });

  it('leaves buoys tracking the tangent — the three registry fields do not apply to lane buoys', () => {
    const placements = placeFurniture({
      curve: curve as unknown as RouteCurve,
      routeMeters: 1000,
      shoreHalfWidth: () => 10,
      extras: [
        {
          id: 'a01-buoy-lane-sphere',
          progress: 0.5,
          side: 'right',
          kind: 'buoy',
          lateralOffsetMeters: 160,
          rotationY: Math.PI / 6,
          scale: 3,
        },
      ],
    });
    // The 250-m cadence also plants buoys; pick the authored one at 0.5.
    const buoys = placements.filter(
      (p) => p.id === 'a01-buoy-lane-sphere' && p.progress === 0.5 && p.side === 'right',
    );
    const buoy = buoys[buoys.length - 1];
    expect(buoy).toBeDefined();
    // Still on the lane, not 160 m out; tangent-aligned; no scale override.
    expect(Math.abs(buoy.position[0])).toBeLessThan(10);
    expect(buoy.rotationY).toBeCloseTo(Math.PI, 6);
    expect(buoy.scale).toBeUndefined();
  });
});
