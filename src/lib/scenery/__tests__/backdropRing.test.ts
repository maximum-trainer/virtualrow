// #725 VP-07 FR4 — the far-backdrop ring: from anywhere on the demo route
// no wide stretch of horizon is bare sky over flat grass.
import { describe, expect, it } from 'vitest';
import { toEngineRoute } from '../../ui/sceneryRoute';
import { DEMO_ROUTE_ID } from '../../../data/demoRouteCoordinates';
import { RouteService } from '../../adapters/routeService';
import { createFallbackRouteEnrichment } from '../../adapters/routeEnrichmentService';
import { RouteCurve } from '../../renderer/math/curve';
import { vec3 } from '../../renderer/math/vec3';
import { ASSET_SCALE, RING_IDS, RING_NEAR_METRES, RING_RIDGE_ID, RING_SKYLINE_ID, RING_TOWNSCAPE_ID, ringSkylineIdFor } from '../sceneryPlacement';
import { BUILT_IN_FOOTPRINT_LOOKUP } from '../sceneryFootprints';
import { BACKDROP_DRAW_METRES, sceneryCastsShadowFor } from '../../renderer/plan/sceneryDrawDistance';

// The demo route as any other route renders it before its map data lands
// (#1203: no authored track): the seeded fallback biomes.
const demoRoute = new RouteService().getRouteById(DEMO_ROUTE_ID)!;
const demoEnrichment = createFallbackRouteEnrichment(demoRoute);

/** Models that put something on the horizon. */
const HORIZON = /^f(10|11|12|13|45|46|47)-/;
/** How far the backdrop strips are drawn. */
const SEEN_TO_METRES = BACKDROP_DRAW_METRES;
/** Half the demo river's width, metres. */
const WATER_HALF_METRES = 22;

type Piece = { x: number; z: number; ax: number; az: number; half: number };

const widestBareDegrees = (eye: [number, number], pieces: Piece[], water: [number, number][]): number => {
  const spans: [number, number][] = [];
  // Looking along the river the horizon is water, not bank: those bearings
  // are not bare grass.
  for (const [wx, wz] of water) {
    const d = Math.hypot(wx - eye[0], wz - eye[1]);
    if (d < 1 || d > SEEN_TO_METRES) continue;
    const c = Math.atan2(wz - eye[1], wx - eye[0]);
    const w = Math.max(Math.atan2(WATER_HALF_METRES, d), (1 * Math.PI) / 180);
    spans.push([c - w, c + w]);
    if (c + w > Math.PI) spans.push([c - w - 2 * Math.PI, c + w - 2 * Math.PI]);
    if (c - w < -Math.PI) spans.push([c - w + 2 * Math.PI, c + w + 2 * Math.PI]);
  }
  for (const p of pieces) {
    if (Math.hypot(p.x - eye[0], p.z - eye[1]) > SEEN_TO_METRES) continue;
    const a = Math.atan2(p.z + p.az * p.half - eye[1], p.x + p.ax * p.half - eye[0]);
    const b = Math.atan2(p.z - p.az * p.half - eye[1], p.x - p.ax * p.half - eye[0]);
    let lo = Math.min(a, b);
    let hi = Math.max(a, b);
    if (hi - lo > Math.PI) [lo, hi] = [hi, lo + 2 * Math.PI];
    spans.push([lo, hi]);
    if (hi > Math.PI) spans.push([lo - 2 * Math.PI, hi - 2 * Math.PI]);
  }
  if (spans.length === 0) return 360;
  spans.sort((u, v) => u[0] - v[0]);
  let widest = 0;
  let reach = spans[0]![1];
  for (const [lo, hi] of spans) {
    if (lo > reach) widest = Math.max(widest, lo - reach);
    reach = Math.max(reach, hi);
  }
  // Wrap-around gap from the last span back to the first.
  widest = Math.max(widest, spans[0]![0] + 2 * Math.PI - reach);
  return (widest * 180) / Math.PI;
};

describe('far-backdrop ring (#725 FR4)', () => {
  const route = toEngineRoute(demoRoute, demoEnrichment, 'medium')!;
  const pieces = (route.sceneryGlbs ?? [])
    .filter((g) => HORIZON.test(g.id))
    .flatMap((g) => {
      const half = (BUILT_IN_FOOTPRINT_LOOKUP(g.id)?.extentX ?? 0) / 2;
      return g.instances.map((i) => ({
        x: i.position[0],
        z: i.position[2],
        // The model's long (X) axis after its yaw.
        ax: Math.cos(i.rotationY),
        az: -Math.sin(i.rotationY),
        half: half * (i.scale / ASSET_SCALE),
      }));
    });

  it('ridges line both banks, and the ring casts no shadows', () => {
    const ids = new Set((route.sceneryGlbs ?? []).map((g) => g.id));
    expect(ids.has(RING_RIDGE_ID)).toBe(true);
    expect(ids.has(RING_SKYLINE_ID)).toBe(true);
    expect(sceneryCastsShadowFor(RING_RIDGE_ID)).toBe(false);
    expect(sceneryCastsShadowFor(RING_SKYLINE_ID)).toBe(false);
  });

  it('from every 250 m of the route no more than 15 degrees of horizon is bare', () => {
    const curve = new RouteCurve(route.curvePoints!.map(([x, y, z]) => vec3(x, y, z)), route.isClosedLoop ?? false);
    const length = curve.lengthMeters;
    const s = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    // The water: the route, and the river running on past both ends.
    const water: [number, number][] = [];
    for (let m = 0; m <= length; m += 10) {
      curve.sample(Math.min(0.999, m / length), s);
      water.push([s.position[0]!, s.position[2]!]);
    }
    for (const [t, dir] of [[0, -1], [0.999, 1]] as const) {
      curve.sample(t, s);
      for (let m = 10; m <= SEEN_TO_METRES; m += 10) water.push([s.position[0]! + dir * s.tangent[0]! * m, s.position[2]! + dir * s.tangent[2]! * m]);
    }
    const gaps: string[] = [];
    let widest = 0;
    for (let m = 0; m <= length; m += 250) {
      curve.sample(Math.min(0.999, m / length), s);
      const g = widestBareDegrees([s.position[0]!, s.position[2]!], pieces, water);
      widest = Math.max(widest, g);
      gaps.push(`${m} m: ${g.toFixed(0)}`);
    }
    expect(widest, gaps.join(', ')).toBeLessThan(15);
  });

  // #1323 follow-up — the pale "dome" by the Charles demo's second bridge was
  // a far ridge thrown 300 m off one station that landed ~150 m from the
  // river where it bends back. A ring piece keeps its distance from the
  // whole course, not only from the station that placed it.
  it('no ring piece stands nearer the course than the ring allows, even on a bend', () => {
    const curve = new RouteCurve(route.curvePoints!.map(([x, y, z]) => vec3(x, y, z)), route.isClosedLoop ?? false);
    const length = curve.lengthMeters;
    const s = { position: vec3(), tangent: vec3(0, 0, -1), angle: 0 };
    const course: [number, number][] = [];
    for (let m = 0; m <= length; m += 10) {
      curve.sample(Math.min(0.999, m / length), s);
      course.push([s.position[0]!, s.position[2]!]);
    }
    const tooNear: string[] = [];
    for (const g of route.sceneryGlbs ?? []) {
      if (!RING_IDS.has(g.id)) continue;
      for (const i of g.instances) {
        const d = Math.min(...course.map(([x, z]) => Math.hypot(i.position[0] - x, i.position[2] - z)));
        if (d < RING_NEAR_METRES - 40) tooNear.push(`${g.id} ${d.toFixed(0)} m`);
      }
    }
    expect(tooNear).toEqual([]);
  });
});

// `ring-townscape` — the ring put the f47 high-rise skyline (12-35 m grey
// blocks) behind every built-up shore, even the cabins and boat depot of a
// wooded reservoir (Brno Prygl, course 13: 41 strips, all on a 'commercial'
// shore). Only a city front keeps the towers.
describe('ring-townscape', () => {
  it('gives every built-up shore but a city front the low town', () => {
    for (const profile of ['residential', 'village', 'town', 'commercial'] as const) {
      expect(ringSkylineIdFor(profile, true)).toBe(RING_TOWNSCAPE_ID);
    }
    expect(ringSkylineIdFor('small-city', true)).toBe(RING_SKYLINE_ID);
    expect(ringSkylineIdFor('residential', false)).toBe(RING_SKYLINE_ID);
  });

  it('takes the skyline\'s slots on the demo route, no more, and casts no shadow', () => {
    const count = (r: ReturnType<typeof toEngineRoute>, id: string) =>
      (r?.sceneryGlbs ?? []).filter((g) => g.id === id).reduce((n, g) => n + g.instances.length, 0);
    const off = toEngineRoute(demoRoute, demoEnrichment, 'medium')!;
    const on = toEngineRoute(demoRoute, demoEnrichment, 'medium', null, { townscapeRing: true })!;
    expect(count(off, RING_TOWNSCAPE_ID)).toBe(0);
    expect(count(on, RING_TOWNSCAPE_ID)).toBeGreaterThan(0);
    expect(count(on, RING_TOWNSCAPE_ID) + count(on, RING_SKYLINE_ID)).toBe(count(off, RING_SKYLINE_ID));
    expect(RING_IDS.has(RING_TOWNSCAPE_ID)).toBe(true);
    expect(sceneryCastsShadowFor(RING_TOWNSCAPE_ID)).toBe(false);
  });
});
