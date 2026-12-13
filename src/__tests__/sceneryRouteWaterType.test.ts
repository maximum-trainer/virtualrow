// #755 VP-31 — the water type and width come from the route itself, with no map data.
import { describe, expect, it } from 'vitest';
import lap115 from './fixtures/rownative/115.json';
import { resolveCourseGeometry, type RownativeCourseGeometryInput } from '../lib/adapters/rownativeGeometry';
import {
  COASTAL_SEA_HALF_WIDTH_METERS,
  LAKE_OPEN_WATER_HALF_WIDTH_METERS,
  SEA_OPEN_WATER_HALF_WIDTH_METERS,
  resolveWaterType,
  waterWidthForType,
} from '../lib/scenery/waterType';
import { toEngineRoute } from '../lib/ui/sceneryRoute';
import { nearestOnPolyline, onWaterByDesign } from '../lib/renderer/engine/sceneryClearance';
import { routeTotalDistanceMeters } from '../lib/utils/geoUtils';
import { placeFurniture } from '../lib/scenery/courseFurniture';
import { demoRouteCoordinates } from '../data/demoRouteCoordinates';
import { DEMO_ROUTE_ID } from '../data/demoRouteCoordinates';
import { createFallbackRouteEnrichment, type RouteEnrichmentData } from '../lib/adapters/routeEnrichmentService';
import type { Coordinate, WaterRoute } from '../lib/types';
import { GROUND_HAZE_END_M } from '../lib/renderer/plan/groundPlane';
import { buildBankStrips } from '../lib/renderer/plan/bankStrip';
import { RouteCurve } from '../lib/renderer/math/curve';
import { vec3 } from '../lib/renderer/math/vec3';

const waterRoute = (id: string, name: string, coordinates: Coordinate[], tags: string[] = []): WaterRoute => ({
  id,
  name,
  description: '',
  distance: routeTotalDistanceMeters(coordinates) / 1000,
  difficulty: 'easy',
  location: '',
  coordinates,
  elevationGain: 0,
  estimatedTime: 0,
  tags,
  createdAt: new Date('2026-01-01'),
});

/** A straight 2 km course heading north. */
const straight = (): Coordinate[] => {
  const pts: Coordinate[] = [];
  for (let n = 0; n <= 2000; n += 50) pts.push({ lat: 52.95 + n / 111_320, lng: 5.92 });
  return pts;
};

const halfWidthsAlong = (route: ReturnType<typeof toEngineRoute>): number[] => {
  const out: number[] = [];
  for (let i = 0; i <= 20; i += 1) {
    const e = route!.waterEdgesForProgress!(i / 20);
    out.push(e.left, e.right);
  }
  return out;
};

describe('resolveWaterType (#755 FR1)', () => {
  it('takes the enrichment when it knows, then the tag, then the name', () => {
    expect(resolveWaterType({ name: 'Lake Street Sprint' }, { waterBodyType: 'river' })).toEqual({
      waterType: 'river',
      typeSource: 'enrichment',
    });
    expect(resolveWaterType({ name: 'Lake Street Sprint', tags: ['canal'] }, { waterBodyType: 'unknown' })).toEqual({
      waterType: 'canal',
      typeSource: 'tag',
    });
    expect(resolveWaterType({ name: '9K Heerenveens Kanaal' })).toEqual({ waterType: 'canal', typeSource: 'name' });
    expect(resolveWaterType({ name: 'Sunday 5K' })).toEqual({ waterType: 'unknown', typeSource: 'default' });
  });

  it('is the one the fallback enrichment uses', () => {
    const r = waterRoute('r', 'Griggs Reservoir', straight());
    expect(createFallbackRouteEnrichment(r).waterBodyType).toBe('reservoir');
  });
});

describe('widths by type without map data (#755 FR2/FR3)', () => {
  it('a canal is narrower than a river: half-width 7.5 m', () => {
    const route = toEngineRoute(waterRoute('c', '9K Heerenveens Kanaal', straight()), null);
    expect(route!.waterDetectionSummary).toMatchObject({ waterType: 'canal', typeSource: 'name' });
    for (const w of halfWidthsAlong(route)) expect(w).toBe(7.5);
    expect(waterWidthForType('river')).toBe(55);
  });

  it('#1134 FR3/FR4 — the engine route carries the resolved water type for the body tint and foam gate', () => {
    expect(toEngineRoute(waterRoute('c', '9K Heerenveens Kanaal', straight()), null)!.waterType).toBe('canal');
    expect(toEngineRoute(waterRoute('l', 'Griggs Reservoir', straight()), null)!.waterType).toBe('reservoir');
    expect(toEngineRoute(waterRoute('u', 'Sunday 5K', straight()), null)!.waterType).toBeUndefined();
  });

  it('enrichment still wins', () => {
    const r = waterRoute('s', 'Lake Street Sprint', straight());
    const enrichment = { ...createFallbackRouteEnrichment(r), waterBodyType: 'river' as const, source: 'network' as const };
    expect(toEngineRoute(r, enrichment)!.waterDetectionSummary).toMatchObject({
      waterType: 'river',
      typeSource: 'enrichment',
    });
  });

  it('an unknown course keeps the 20 m channel', () => {
    const route = toEngineRoute(waterRoute('u', 'Sunday 5K', straight()), null);
    expect(route!.waterDetectionSummary).toMatchObject({ waterType: 'unknown', typeSource: 'default' });
    for (const w of halfWidthsAlong(route)) expect(w).toBe(10);
  });

  it('the Charles demo is sized by the same rules as any route with its tags (#1203)', () => {
    const demo = toEngineRoute(
      waterRoute(DEMO_ROUTE_ID, 'Charles River - DeWolfe to Soldiers Field Rev F', demoRouteCoordinates, ['river']),
      null,
    );
    const imported = toEngineRoute(
      waterRoute('rn-142', 'Charles River - DeWolfe to Soldiers Field Rev F', demoRouteCoordinates, ['river']),
      null,
    );
    expect(halfWidthsAlong(demo)).toEqual(halfWidthsAlong(imported));
    expect(demo!.waterDetectionSummary).toEqual(imported!.waterDetectionSummary);
  });
});

describe('a lake course looks like a lake before any map data arrives (#755 FR3/FR5)', () => {
  it('Lake Quinsigamond lap: 300 m of water each side, nothing on the bank inside it', async () => {
    const input = lap115 as unknown as RownativeCourseGeometryInput;
    const resolved = await resolveCourseGeometry(input);
    const route = toEngineRoute(waterRoute('rownative-115', input.name ?? '', resolved.coordinates), null, 'high')!;
    expect(route.waterDetectionSummary).toMatchObject({ waterType: 'lake', typeSource: 'name' });
    for (const w of halfWidthsAlong(route)) expect(w).toBeGreaterThanOrEqual(LAKE_OPEN_WATER_HALF_WIDTH_METERS);

    const line = route.curvePoints!;
    const tooClose: string[] = [];
    const check = (what: string, x: number, z: number) => {
      const d = nearestOnPolyline(line, x, z).distance;
      if (d < LAKE_OPEN_WATER_HALF_WIDTH_METERS) tooClose.push(`${what} ${d.toFixed(0)} m`);
    };
    for (const pool of route.pools) {
      for (let i = 0; i < pool.positions.length; i += 3) check(`${pool.kind}:${pool.speciesIndex}`, pool.positions[i]!, pool.positions[i + 2]!);
    }
    let furniture = 0;
    for (const g of route.sceneryGlbs ?? []) {
      if (onWaterByDesign(g.id)) {
        furniture += g.instances.length;
        continue;
      }
      for (const inst of g.instances) check(g.id, inst.position[0], inst.position[2]);
    }
    expect(tooClose.slice(0, 20), `${tooClose.length} placements inside the lake`).toEqual([]);
    // FR5 — course furniture stays on the course line. Since #1183 the
    // course marks are placed once, by the engine's `placeFurniture`: its
    // start/finish lines and the buoy pair at each 500 m board stay within a
    // few metres of the line even on a lake.
    expect(furniture).toBeGreaterThan(0);
    const metres = routeTotalDistanceMeters(resolved.coordinates);
    const marks = placeFurniture({
      curve: new RouteCurve(line.map(([x, y, z]) => vec3(x, y, z)), !!route.isClosedLoop),
      routeMeters: metres,
      shoreHalfWidth: (t, side) => route.waterEdgesForProgress?.(t)[side] ?? 10,
    });
    const laneBuoys = marks
      .filter((p) => p.id === 'a01-buoy-lane-sphere')
      .filter((p) => nearestOnPolyline(line, p.position[0], p.position[2]).distance < 10);
    expect(laneBuoys.length).toBeGreaterThanOrEqual(2 * Math.floor((metres - 1) / 500));
  });

  // #1002 — on a live rownative-imported lap the route arrives enriched (OSM
  // waterBodyType + width), so the `!enrichment` guard turned the open-water
  // "beyond every leg's shore" filter off and scenery from one bank landed in
  // the water of the return leg. The filter must fire for any lake / open-
  // water course, regardless of whether enrichment is present.
  it('Lake Quinsigamond lap with a real-shaped lake enrichment: nothing on the bank sits in the lake', async () => {
    const input = lap115 as unknown as RownativeCourseGeometryInput;
    const resolved = await resolveCourseGeometry(input);
    const lakeEnrichment: RouteEnrichmentData = {
      routeId: 'rownative-115',
      elevations: [],
      segmentProfiles: [],
      waterBodyType: 'lake',
      waterWidthMeters: 2 * LAKE_OPEN_WATER_HALF_WIDTH_METERS,
      waterColor: '',
      waveIntensity: 0,
      fetchedAt: 0,
      source: 'network',
    };
    const route = toEngineRoute(
      waterRoute('rownative-115', input.name ?? '', resolved.coordinates),
      lakeEnrichment,
      'high',
    )!;
    const line = route.curvePoints!;
    const tooClose: string[] = [];
    const check = (what: string, x: number, z: number): void => {
      const d = nearestOnPolyline(line, x, z).distance;
      if (d < LAKE_OPEN_WATER_HALF_WIDTH_METERS) tooClose.push(`${what} ${d.toFixed(0)} m`);
    };
    for (const pool of route.pools) {
      for (let i = 0; i < pool.positions.length; i += 3) check(`${pool.kind}:${pool.speciesIndex}`, pool.positions[i]!, pool.positions[i + 2]!);
    }
    for (const g of route.sceneryGlbs ?? []) {
      if (onWaterByDesign(g.id)) continue;
      for (const inst of g.instances) check(g.id, inst.position[0], inst.position[2]);
    }
    expect(tooClose.slice(0, 20), `${tooClose.length} placements inside the lake`).toEqual([]);
  });
});

describe('a coastal course has land on one side (#755 FR4)', () => {
  const coast = waterRoute('rownative-177', 'CCRC - Catterline to Stonehaven', straight(), ['open_water', 'coastal']);
  const route = toEngineRoute(coast, null, 'high')!;
  const line = route.curvePoints!;
  /** Signed offset from the course line: negative is the rower's left. */
  const signedOffset = (x: number, z: number): number => {
    let best = Infinity;
    let sign = 0;
    for (let i = 0; i + 1 < line.length; i += 1) {
      const [ax, , az] = line[i]!;
      const [bx, , bz] = line[i + 1]!;
      const dx = bx - ax;
      const dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)));
      const px = x - (ax + dx * t);
      const pz = z - (az + dz * t);
      const d = Math.hypot(px, pz);
      if (d < best) {
        best = d;
        // perp = tangent × up = (−tz, 0, tx)
        sign = Math.sign(px * -dz + pz * dx);
      }
    }
    return sign * best;
  };

  it('is open water on the sea side out past the land haze', () => {
    expect(route.landSide).toBe('left');
    expect(COASTAL_SEA_HALF_WIDTH_METERS).toBeGreaterThan(GROUND_HAZE_END_M);
    for (let i = 0; i <= 10; i += 1) {
      const e = route.waterEdgesForProgress!(i / 10);
      expect(e.right).toBe(COASTAL_SEA_HALF_WIDTH_METERS);
      expect(e.left).toBe(SEA_OPEN_WATER_HALF_WIDTH_METERS);
    }
  });

  it('places scenery on the land side only, and draws one bank strip', () => {
    const seaSide: string[] = [];
    let placed = 0;
    const check = (what: string, x: number, z: number) => {
      placed += 1;
      if (signedOffset(x, z) > 0) seaSide.push(what);
    };
    for (const pool of route.pools) {
      for (let i = 0; i < pool.positions.length; i += 3) check(pool.kind, pool.positions[i]!, pool.positions[i + 2]!);
    }
    for (const g of route.sceneryGlbs ?? []) {
      if (onWaterByDesign(g.id)) continue;
      for (const inst of g.instances) check(g.id, inst.position[0], inst.position[2]);
    }
    expect(placed).toBeGreaterThan(0);
    expect(seaSide.slice(0, 10), `${seaSide.length} on the sea side`).toEqual([]);

    const curve = new RouteCurve(line.map(([x, y, z]) => vec3(x, y, z)), false);
    const bank = buildBankStrips({ curve, edgesForProgress: route.waterEdgesForProgress, landSide: route.landSide, footprint: null });
    const signs = new Set<number>();
    for (const i of bank.indices) signs.add(bank.sides[i * 2]!);
    expect([...signs]).toEqual([-1]);
  });

  it('a sea course without the tag keeps both shores', () => {
    const r = toEngineRoute(waterRoute('sea', 'CCRC - Catterline to Stonehaven', straight(), ['open_water']), null)!;
    expect(r.landSide).toBeUndefined();
  });
});
