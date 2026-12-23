// #1183 (RV2-07) — the course is marked at its ends and every 500 m: an
// orange start line, a blue/green/yellow/red finish line, a gantry and a
// tower on each bank at the finish, a stakeboat each side at the start, a
// bank board plus a white buoy pair at each 500 m. The full-width rows of
// lane buoys every 250 m (#689) are gone.

import { describe, expect, it } from 'vitest';
import { WATER_SURFACE_Y } from '../../renderer/plan/waterStrip';
import {
  STAKEBOAT_STERN_METRES,
  courseFurniture,
  DISTANCE_BUOY_COLOURS,
  DISTANCE_POST_INTERVAL_METERS,
  FINISH_BUOY_COLOURS,
  GANTRY_MAX_SPAN_METRES,
  GANTRY_TILE_METRES,
  LINE_BUOY_SPACING_METRES,
  placeFurniture,
  routeExtras,
  START_BUOY_COLOURS,
  BUOY_LANE_HALF_WIDTH_METRES,
  LANE_BUOY_RED,
  LANE_BUOY_SPACING_METRES,
  LANE_BUOY_WHITE,
  MAX_LANE_BUOYS_PER_LINE,
  raceBoardIntervalM,
  raceCourseFurniture,
} from '../courseFurniture';
import { keepClearHalfWidth } from '../laneClearance';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';

/** A straight 2 km course along −Z. */
const straight = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -2000)], false);

describe('#1183 courseFurniture — start, finish and distance marks', () => {
  it('places a flagpole on each bank at start and finish', () => {
    const items = courseFurniture(2000);
    const startFlags = items.filter((it) => it.id === 'a12-regatta-flagpole' && it.progress === 0);
    const finishFlags = items.filter((it) => it.id === 'a12-regatta-flagpole' && it.progress === 1);
    expect(startFlags.map((it) => it.side).sort()).toEqual(['left', 'right']);
    expect(finishFlags.map((it) => it.side).sort()).toEqual(['left', 'right']);
  });

  it('drops the 250 m full-width buoy rows: buoys only at the ends and with each distance board (FR5)', () => {
    const items = courseFurniture(6000);
    const buoyProgress = new Set(
      items.filter((it) => it.kind === 'buoy' || it.kind === 'buoy-line').map((it) => Number(it.progress.toFixed(6))),
    );
    const boards = items.filter((it) => it.id === 'a07-distance-marker-post').map((it) => Number(it.progress.toFixed(6)));
    expect([...buoyProgress].sort((x, y) => x - y)).toEqual([0, ...boards, 1].sort((x, y) => x - y));
    // 250 m marks are gone.
    expect(buoyProgress.has(Number((250 / 6000).toFixed(6)))).toBe(false);
  });

  it('puts a bank board every 500 m (D4) with a white buoy pair at the lane edge', () => {
    const items = courseFurniture(2000);
    const boards = items.filter((it) => it.id === 'a07-distance-marker-post');
    expect(boards.map((b) => b.progress)).toEqual([0.25, 0.5, 0.75]);
    expect(DISTANCE_POST_INTERVAL_METERS).toBe(500);
    for (const b of boards) {
      const pair = items.filter((it) => it.kind === 'buoy' && it.progress === b.progress);
      expect(pair.map((it) => it.side).sort()).toEqual(['left', 'right']);
      for (const buoy of pair) expect(buoy.colours).toBe(DISTANCE_BUOY_COLOURS);
    }
  });

  it('marks the start with an orange buoy line each side and a stakeboat each side (D3, FR4)', () => {
    const items = courseFurniture(2000);
    const lines = items.filter((it) => it.kind === 'buoy-line' && it.progress === 0);
    expect(lines.map((it) => it.side).sort()).toEqual(['left', 'right']);
    for (const l of lines) expect(l.colours).toBe(START_BUOY_COLOURS);
    const stakeboats = items.filter((it) => it.id === 'a05-stakeboat-platform' && it.progress === 0);
    expect(stakeboats.map((it) => it.side).sort()).toEqual(['left', 'right']);
  });

  it('marks the finish with a blue/green/yellow/red line, the gantry and a tower on each bank (D1, D3)', () => {
    const items = courseFurniture(2000);
    const lines = items.filter((it) => it.kind === 'buoy-line' && it.progress === 1);
    expect(lines.map((it) => it.side).sort()).toEqual(['left', 'right']);
    for (const l of lines) expect(l.colours).toBe(FINISH_BUOY_COLOURS);
    expect(FINISH_BUOY_COLOURS).toHaveLength(4);
    const legs = items.filter((it) => it.id === 'a13-finish-gantry-leg');
    expect(legs.map((it) => it.side).sort()).toEqual(['left', 'right']);
    expect(items.filter((it) => it.id === 'a14-finish-gantry-beam' && it.kind === 'overhead')).toHaveLength(1);
    const towers = items.filter((it) => it.id === 'a06-finish-tower');
    expect(towers.map((it) => it.side).sort()).toEqual(['left', 'right']);
    for (const t of towers) expect(t.progress).toBe(1);
  });

  it('does not place anything on a zero-length route', () => {
    expect(courseFurniture(0)).toEqual([]);
    expect(courseFurniture(-10)).toEqual([]);
    expect(courseFurniture(Number.NaN)).toEqual([]);
  });

  it('keeps an absurdly long course bounded', () => {
    const items = courseFurniture(1_000_000);
    expect(items.filter((it) => it.kind === 'buoy').length).toBeLessThanOrEqual(64);
  });
});

describe('#1183 placeFurniture — lines, gantry and towers on the water', () => {
  const place = (halfWidth: number) =>
    placeFurniture({ curve: straight(), routeMeters: 2000, shoreHalfWidth: () => halfWidth });

  it.each([10, 20, 45])('lays each line from the lane edge to near the bank (half-width %d m)', (h) => {
    const placed = place(h);
    for (const progress of [0, 1]) {
      for (const side of ['left', 'right'] as const) {
        const offsets = placed
          .filter((p) => p.id === 'a01-buoy-lane-sphere' && p.progress === progress && p.side === side)
          .map((p) => Math.abs(p.position[0]))
          .sort((a, b) => a - b);
        expect(offsets.length).toBeGreaterThan(0);
        expect(offsets[0]).toBeCloseTo(Math.min(BUOY_LANE_HALF_WIDTH_METRES, h - 1));
        // The gap for the boat stays open: nothing inside the lane edge.
        expect(offsets[0]).toBeGreaterThanOrEqual(Math.min(BUOY_LANE_HALF_WIDTH_METRES, h - 1) - 1e-6);
        for (const o of offsets) expect(o).toBeLessThan(h);
        for (let k = 1; k < offsets.length; k += 1) {
          expect((offsets[k] ?? 0) - (offsets[k - 1] ?? 0)).toBeCloseTo(LINE_BUOY_SPACING_METRES);
        }
      }
    }
  });

  it('colours the finish line blue, green, yellow, red outward and the start line orange', () => {
    const placed = place(20);
    const finish = placed
      .filter((p) => p.id === 'a01-buoy-lane-sphere' && p.progress === 1 && p.side === 'right')
      .sort((a, b) => a.position[0] - b.position[0]);
    finish.forEach((b, k) => expect(b.tint).toBe(FINISH_BUOY_COLOURS[k % 4]));
    const start = placed.filter((p) => p.id === 'a01-buoy-lane-sphere' && p.progress === 0);
    for (const b of start) expect(b.tint).toBe(START_BUOY_COLOURS[0]);
  });

  it('spans the gantry beam leg to leg over the finish line, outside the racing corridor', () => {
    const placed = place(20);
    const legs = placed.filter((p) => p.id === 'a13-finish-gantry-leg');
    expect(legs).toHaveLength(2);
    for (const leg of legs) {
      // AC "Finish is marked": within 2 m of progress 1.0, outside the corridor.
      expect(Math.abs(leg.position[2] + 2000)).toBeLessThan(2);
      expect(Math.abs(leg.position[0])).toBeGreaterThan(keepClearHalfWidth());
      expect(Math.abs(leg.position[0])).toBeGreaterThan(20);
    }
    const span = Math.abs(legs[0]!.position[0] - legs[1]!.position[0]);
    const tiles = placed.filter((p) => p.id === 'a14-finish-gantry-beam');
    expect(tiles.length).toBe(Math.round(span / GANTRY_TILE_METRES));
    const covered = tiles.reduce((sum, t) => sum + GANTRY_TILE_METRES * (t.scaleX ?? 1), 0);
    expect(covered).toBeCloseTo(span);
    for (const t of tiles) {
      expect(t.kind).toBe('overhead');
      expect(Math.abs(t.position[2] + 2000)).toBeLessThan(1e-3);
    }
  });

  // Course 124 finishes on the Außenalster: the beam tiled bank to bank,
  // hundreds of metres, a red-and-white line across the sky (lab lk2).
  it('builds no gantry where the water is wider than a gantry spans, and keeps the towers', () => {
    const placed = place(GANTRY_MAX_SPAN_METRES / 2 + 20);
    expect(placed.filter((p) => p.id === 'a13-finish-gantry-leg' || p.id === 'a14-finish-gantry-beam')).toEqual([]);
    expect(placed.filter((p) => p.id === 'a06-finish-tower')).toHaveLength(2);
    expect(place(GANTRY_MAX_SPAN_METRES / 2 - 20).filter((p) => p.id === 'a14-finish-gantry-beam').length).toBeGreaterThan(0);
  });

  it('stands each finish tower on the line behind its gantry leg', () => {
    const placed = place(20);
    for (const side of ['left', 'right'] as const) {
      const leg = placed.find((p) => p.id === 'a13-finish-gantry-leg' && p.side === side)!;
      const tower = placed.find((p) => p.id === 'a06-finish-tower' && p.side === side)!;
      expect(Math.abs(tower.position[0])).toBeGreaterThan(Math.abs(leg.position[0]) + 1);
      expect(Math.sign(tower.position[0])).toBe(Math.sign(leg.position[0]));
      expect(Math.abs(tower.position[2] + 2000)).toBeLessThan(2);
    }
  });
});

describe('#690 routeExtras — hand-authored per-route placements', () => {
  it('returns an empty list for a route with no authored extras', () => {
    expect(routeExtras(undefined)).toEqual([]);
    expect(routeExtras(null)).toEqual([]);
    expect(routeExtras('')).toEqual([]);
    expect(routeExtras('some-unregistered-route')).toEqual([]);
  });

  it('returns the Charles demo extras for route id "1"', () => {
    const extras = routeExtras('1');
    expect(extras.length).toBeGreaterThan(0);
    const ids = new Set(extras.map((e) => e.id));
    // The Charles author plot (see ROUTE_EXTRAS in courseFurniture.ts).
    expect(ids.has('b01-boathouse-new-england')).toBe(true);
    expect(ids.has('a03-pontoon-floating-dock')).toBe(true);
    expect(ids.has('c01-bridge-arch-masonry')).toBe(true);
    expect(ids.has('a09-gazebo-hexagonal')).toBe(true);
    expect(ids.has('b03-clubhouse-modern')).toBe(true);
  });

  it('every Charles extra sits inside [0, 1] progress and uses a bank side', () => {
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
    // The 500 m board's buoy pair also lands at 0.5; pick the authored one.
    const buoys = placements.filter(
      (p) => p.id === 'a01-buoy-lane-sphere' && p.progress === 0.5 && p.side === 'right',
    );
    const buoy = buoys[buoys.length - 1];
    expect(buoy).toBeDefined();
    // Still on the lane, not 160 m out; tangent-aligned; no scale override.
    expect(Math.abs(buoy!.position[0])).toBeLessThan(10);
    expect(buoy!.rotationY).toBeCloseTo(Math.PI, 6);
    expect(buoy!.scale).toBeUndefined();
  });
});

describe('#1410 (RR-13) raceCourseFurniture — the race distance is marked, not the route end', () => {
  const sixK = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -6000)], false);

  it('Scenario: 2000 m regatta on a 6 km route — the finish gantry, towers and line sit at 2000 m', () => {
    const items = raceCourseFurniture(6000, { distanceM: 2000, kind: 'regatta', laneCentresM: [-8, 0, 8] });
    const at = (id: string) => items.filter((f) => f.id === id).map((f) => f.progress);
    expect(at('a13-finish-gantry-leg')).toEqual([2000 / 6000, 2000 / 6000]);
    expect(at('a06-finish-tower')).toEqual([2000 / 6000, 2000 / 6000]);
    expect(items.filter((f) => f.kind === 'buoy-line' && f.colours === FINISH_BUOY_COLOURS).map((f) => f.progress)).toEqual([2000 / 6000, 2000 / 6000]);
    // Two afloat beside the start, and (#1411 FR6) one behind each lane.
    expect(at('a05-stakeboat-platform')).toEqual([0, 0, 0, 0, 0]);
    // Boards every 500 m of the race, none on the finish line.
    expect(at('a07-distance-marker-post').map((p) => Math.round(p * 6000))).toEqual([500, 1000, 1500]);
    const placed = placeFurniture({ curve: sixK(), routeMeters: 6000, shoreHalfWidth: () => 30, course: items });
    const gantry = placed.filter((p) => p.id === 'a13-finish-gantry-leg');
    expect(gantry.every((p) => Math.abs(p.position[2] + 2000) < 1e-6)).toBe(true);
  });

  it('FR2 — a race of 1,000 m or less has a board every 250 m', () => {
    expect(raceBoardIntervalM(1000)).toBe(250);
    expect(raceBoardIntervalM(1001)).toBe(500);
    const posts = raceCourseFurniture(6000, { distanceM: 1000, kind: 'head' }).filter((f) => f.id === 'a07-distance-marker-post');
    expect(posts.map((f) => Math.round(f.progress * 6000))).toEqual([250, 500, 750]);
  });

  it('FR3 — buoys between neighbouring lanes every 12.5 m, red over the first and last 250 m, white between', () => {
    const items = raceCourseFurniture(6000, { distanceM: 2000, kind: 'regatta', laneCentresM: [8, -8, 0] });
    const lane = items.filter((f) => f.kind === 'buoy' && f.laneBuoyOffsetMeters === 4);
    expect(lane).toHaveLength(2 * (2000 / LANE_BUOY_SPACING_METRES + 1));
    expect(new Set(lane.map((f) => f.side))).toEqual(new Set(['left', 'right']));
    const colourAt = (m: number) => lane.find((f) => f.side === 'left' && Math.abs(f.progress * 6000 - m) < 1e-6)!.colours![0];
    expect(colourAt(0)).toBe(LANE_BUOY_RED);
    expect(colourAt(237.5)).toBe(LANE_BUOY_RED);
    expect(colourAt(250)).toBe(LANE_BUOY_WHITE);
    expect(colourAt(1750)).toBe(LANE_BUOY_WHITE);
    expect(colourAt(1762.5)).toBe(LANE_BUOY_RED);
    // Placed on the water between the lanes, on the side the edge lies.
    const placed = placeFurniture({ curve: sixK(), routeMeters: 6000, shoreHalfWidth: () => 30, course: lane });
    expect(new Set(placed.map((p) => Math.round(Math.abs(p.position[0]) * 1000) / 1000))).toEqual(new Set([4]));
  });

  it('FR3 — a long regatta spaces its lane buoys out, never more than 200 a line', () => {
    const items = raceCourseFurniture(42_195, { distanceM: 42_195, kind: 'regatta', laneCentresM: [-4, 4] });
    expect(items.filter((f) => f.kind === 'buoy' && f.laneBuoyOffsetMeters === 0).length).toBeLessThanOrEqual(MAX_LANE_BUOYS_PER_LINE + 1);
  });

  it('FR6 — a head race has no lane buoys, only start, finish and boards', () => {
    const items = raceCourseFurniture(6000, { distanceM: 2000, kind: 'head', laneCentresM: [-8, 8] });
    expect(items.filter((f) => f.kind === 'buoy' && f.colours?.[0] === LANE_BUOY_RED)).toEqual([]);
    expect(items.some((f) => f.id === 'a13-finish-gantry-leg')).toBe(true);
  });

  it('caps the course at the route and marks nothing for a broken input', () => {
    expect(raceCourseFurniture(0, { distanceM: 2000, kind: 'head' })).toEqual([]);
    expect(raceCourseFurniture(1500, { distanceM: 2000, kind: 'head' }).find((f) => f.id === 'a13-finish-gantry-leg')!.progress).toBe(1);
  });
});

describe('#1411 (RR-14) FR6 — a stake-boat at every regatta lane\'s stern', () => {
  it('sits on each lane centre, STAKEBOAT_STERN_METRES behind the start line, facing down the course', () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -2000)], false);
    const course = raceCourseFurniture(2000, { distanceM: 1000, kind: 'regatta', laneCentresM: [-6, 0, 6] });
    const placed = placeFurniture({ curve, routeMeters: 2000, course }).filter((p) => p.id === 'a05-stakeboat-platform' && p.kind === 'buoy');
    expect(placed).toHaveLength(3);
    const xs = placed.map((p) => Math.abs(p.position[0])).sort((a, b) => a - b);
    expect(xs[0]).toBeCloseTo(0, 6);
    expect(xs[1]).toBeCloseTo(6, 6);
    expect(xs[2]).toBeCloseTo(6, 6);
    // The route runs to -z: behind the start is +z.
    for (const p of placed) expect(p.position[2]).toBeCloseTo(STAKEBOAT_STERN_METRES, 6);
  });

  // #1458 — the kit platform is centred on its deck (deck 0.1 m thick,
  // floats hanging 0.4 m below it). At y = 0 the deck stood 5 cm over the
  // water (WATER_SURFACE_Y = -0.1) and the float tops were coplanar with
  // it, so the water notched the platform at a distance. Lifted, the floats
  // ride in the water and the whole deck stands clear of it.
  it('floats the platform: the deck clear of the water, the floats through its surface (#1458)', () => {
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -2000)], false);
    const course = raceCourseFurniture(2000, { distanceM: 1000, kind: 'regatta', laneCentresM: [-6, 0, 6] });
    const placed = placeFurniture({ curve, routeMeters: 2000, course }).filter((p) => p.id === 'a05-stakeboat-platform');
    expect(placed.length).toBeGreaterThanOrEqual(3);
    for (const p of placed) {
      const y = p.position[1];
      expect(y - 0.05 - WATER_SURFACE_Y, 'deck underside above the water').toBeGreaterThanOrEqual(0.15);
      expect(y - 0.4, 'float bottoms under the water').toBeLessThan(WATER_SURFACE_Y - 0.05);
      expect(y - 0.1, 'float tops above the water').toBeGreaterThan(WATER_SURFACE_Y + 0.05);
    }
  });

  it('a head race has no lane stake-boats', () => {
    const course = raceCourseFurniture(2000, { distanceM: 1000, kind: 'head' });
    expect(course.filter((f) => f.id === 'a05-stakeboat-platform' && f.kind === 'buoy')).toEqual([]);
  });
});
