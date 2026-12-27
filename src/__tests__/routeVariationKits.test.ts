/**
 * Tier-r kits on every variation of a real course.
 *
 * The registry stores each kit once per venue as a real-world anchor
 * (`route-placements.json` v3). This walks every recorded rownative course
 * in `fixtures/rownative/` that belongs to a venue with kits, lays the
 * course on its gate chain the way the engine lays a route, composes its
 * placements, and checks each kit lands back on its own lat/lng: so the
 * Weeks footbridge stands in one place whether you row HOCR (61) or the
 * CharlesSkiff (153).
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import type { Coordinate } from '../lib/types/index';
import { composePlacementsForRoute, type ComposedPlacement } from '../lib/scenery/placementsForRoute';
import { parseRoutePlacements } from '../lib/scenery/routePlacements';
import { projectOntoCurve, venueOfCourse, type VenueAnchor } from '../lib/scenery/routeVenues';
import { latLngToMeters } from '../lib/utils/geoUtils';
import { routeCurvePoints } from '../lib/utils/routeWorldCurve';

const ROOT = process.cwd();
const registry = parseRoutePlacements(
  JSON.parse(readFileSync(join(ROOT, 'public/assets/scenery/route-placements.json'), 'utf8')) as unknown,
);
const index = JSON.parse(
  readFileSync(join(ROOT, 'public/assets/rownative/rownative-index.json'), 'utf8'),
) as Array<{ id: string; lat: number; lng: number; distanceMeters: number }>;

interface RownativeCourse {
  id: string;
  distance_m: number;
  polygons: Array<{ order: number; points: Array<{ lat: number; lon: number }> }>;
}

const FIXTURE_DIR = join(ROOT, 'src/__tests__/fixtures/rownative');
const fixtures: RownativeCourse[] = readdirSync(FIXTURE_DIR)
  .filter((f) => /^\d+\.json$/.test(f))
  .map((f) => JSON.parse(readFileSync(join(FIXTURE_DIR, f), 'utf8')) as RownativeCourse)
  .filter((c) => Array.isArray(c.polygons) && c.polygons.length >= 2);

const gateChain = (c: RownativeCourse): Coordinate[] =>
  [...c.polygons]
    .sort((a, b) => a.order - b.order)
    .map((p) => ({
      lat: p.points.reduce((s, q) => s + q.lat, 0) / p.points.length,
      lng: p.points.reduce((s, q) => s + q.lon, 0) / p.points.length,
    }));

/** Where `placeFurniture` would stand a placement, before its shore floor. */
const worldOf = (
  p: ComposedPlacement,
  curve: ReadonlyArray<readonly [number, number, number]>,
): { x: number; z: number } => {
  let total = 0;
  for (let i = 1; i < curve.length; i++) total += Math.hypot(curve[i]![0] - curve[i - 1]![0], curve[i]![2] - curve[i - 1]![2]);
  let target = p.progress * total;
  for (let i = 1; i < curve.length; i++) {
    const a = curve[i - 1]!;
    const b = curve[i]!;
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (target <= len || i === curve.length - 1) {
      const t = len > 0 ? Math.min(1, target / len) : 0;
      const tx = (b[0] - a[0]) / (len || 1);
      const tz = (b[2] - a[2]) / (len || 1);
      const sign = p.bankSide === 'right' ? 1 : p.bankSide === 'left' ? -1 : 0;
      const lateral = p.lateralOffsetMeters ?? 0;
      return { x: a[0] + (b[0] - a[0]) * t - tz * sign * lateral, z: a[2] + (b[2] - a[2]) * t + tx * sign * lateral };
    }
    target -= len;
  }
  return { x: curve[0]![0], z: curve[0]![2] };
};

const venueFixtures = fixtures.filter((c) => (venueOfCourse(registry.venues, String(c.id))?.venue.anchors.length ?? 0) > 0);

describe('tier-r kits per route variation (real courses)', () => {
  it('has recorded variations to test on (Boston, Quinsigamond, Seekonk, Cam, Hamburg)', () => {
    expect(venueFixtures.map((c) => String(c.id)).sort()).toEqual(
      expect.arrayContaining(['61', '153', '1', '115', '104', '109', '171', '124']),
    );
  });

  for (const course of venueFixtures) {
    const id = String(course.id);
    describe(`course ${id}`, () => {
      const coords = gateChain(course);
      const curvePoints = routeCurvePoints(coords);
      const routeMeters = course.distance_m;
      const composed = composePlacementsForRoute({
        routeId: `rownative-${id}`,
        courseId: id,
        routeMeters,
        tierR: registry,
        routeGeometry: { origin: coords[0]!, curvePoints },
      });
      const anchors = new Map<string, VenueAnchor>(
        venueOfCourse(registry.venues, id)!.venue.anchors.map((a) => [a.modelId, a]),
      );

      it('draws at least one of its venue\'s kits', () => {
        expect(composed.filter((p) => p.source === 'tier-r').length).toBeGreaterThan(0);
      });

      it('stands every kit on its own real-world coordinates', () => {
        for (const p of composed) {
          const anchor = anchors.get(p.modelId);
          expect(anchor, `${p.modelId} is not one of venue's anchors`).toBeDefined();
          const m = latLngToMeters(anchor!.lat, anchor!.lng, coords[0]!.lat, coords[0]!.lng);
          const at = worldOf(p, curvePoints);
          // A kit up to END_SLACK_M past an end is pinned to that end, so it
          // moves by its overshoot (#1567: course 150 is only 223 m long, and
          // a riprap bank 38 m past its finish stands at the finish).
          const overshoot = Math.abs(projectOntoCurve({ x: m.x, z: -m.y }, curvePoints)?.overshoot ?? 0);
          if (anchor!.kind === 'span') {
            // A bridge sits on the line; its anchor is within the span reach of it.
            expect(Math.hypot(at.x - m.x, at.z + m.y), p.modelId).toBeLessThan(80 + overshoot);
          } else {
            // Exact on a straight stretch; a kit in the outer wedge of a bend
            // projects onto the vertex, which moves it by a share of its
            // distance from the line (8 m for Donahue, 83 m out, on course 99).
            expect(Math.hypot(at.x - m.x, at.z + m.y), p.modelId).toBeLessThan(Math.max(5, 0.15 * anchor!.authoredLateralMeters) + overshoot);
          }
        }
      });
    });
  }
});

describe('Boston: one kit, many variations', () => {
  const byId = new Map(fixtures.map((c) => [String(c.id), c]));
  const resolvedOn = (id: string): readonly ComposedPlacement[] => {
    const course = byId.get(id)!;
    const coords = gateChain(course);
    return composePlacementsForRoute({
      routeId: `rownative-${id}`,
      courseId: id,
      routeMeters: course.distance_m,
      tierR: registry,
      routeGeometry: { origin: coords[0]!, curvePoints: routeCurvePoints(coords) },
    });
  };

  it('files HOCR (61) and the CharlesSkiff (153) under one venue', () => {
    expect(venueOfCourse(registry.venues, '61')?.id).toBe(venueOfCourse(registry.venues, '153')?.id);
  });

  it('gives HOCR (61), which had no kits of its own, the Charles kits', () => {
    const on61 = resolvedOn('61').map((p) => p.modelId);
    expect(registry.placements['61'] ?? []).toEqual([]);
    expect(on61.length).toBeGreaterThan(0);
  });

  it('draws a kit two variations share at the same lat/lng on both', () => {
    const toLatLng = (id: string, p: ComposedPlacement): Coordinate => {
      const course = byId.get(id)!;
      const coords = gateChain(course);
      const at = worldOf(p, routeCurvePoints(coords));
      const o = coords[0]!;
      const R = 6378137;
      return {
        lat: o.lat + (-at.z / R) * (180 / Math.PI),
        lng: o.lng + (at.x / (R * Math.cos((o.lat * Math.PI) / 180))) * (180 / Math.PI),
      };
    };
    const on61 = new Map(resolvedOn('61').map((p) => [p.modelId, p]));
    const shared = resolvedOn('153').filter((p) => on61.has(p.modelId) && p.bankSide !== 'centre');
    expect(shared.length).toBeGreaterThan(0);
    for (const p of shared) {
      const a = toLatLng('153', p);
      const b = toLatLng('61', on61.get(p.modelId)!);
      const dy = (a.lat - b.lat) * 111_320;
      const dx = (a.lng - b.lng) * 111_320 * Math.cos((a.lat * Math.PI) / 180);
      expect(Math.hypot(dx, dy), p.modelId).toBeLessThan(1);
    }
  });
});

describe('venue registry against the rownative index', () => {
  const centres = new Map(index.map((e) => [String(e.id), e]));

  it('files every course that authored kits under a venue that holds them', () => {
    for (const [vid, venue] of Object.entries(registry.venues ?? {})) {
      for (const a of venue.anchors) {
        expect(venue.courses, `${vid}: ${a.modelId} authored on ${a.sourceCourseId}`).toContain(a.sourceCourseId);
      }
    }
  });

  it('puts every anchor within reach of one of its venue\'s courses', () => {
    for (const [vid, venue] of Object.entries(registry.venues ?? {})) {
      for (const a of venue.anchors) {
        const nearest = Math.min(
          ...venue.courses
            .map((c) => centres.get(c))
            .filter((c): c is NonNullable<typeof c> => !!c)
            .map((c) => {
              const m = latLngToMeters(a.lat, a.lng, c.lat, c.lng);
              // Half the course either side of its centre, plus a kilometre of shore.
              return Math.hypot(m.x, m.y) - c.distanceMeters / 2;
            }),
        );
        // A kit snapped to its OpenStreetMap feature stands where the landmark
        // really is, which can be further back from the water (Thermia Palace).
        expect(nearest, `${vid}: ${a.modelId}`).toBeLessThan(a.osm ? 2000 : 1000);
      }
    }
  });

  it('lists each model once across all venues', () => {
    const ids = Object.values(registry.venues ?? {}).flatMap((v) => v.anchors.map((a) => a.modelId));
    expect(new Set(ids).size).toBe(ids.length);
  });
});
