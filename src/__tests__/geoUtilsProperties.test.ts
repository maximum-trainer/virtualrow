/**
 * Property tests for `latLngToMeters` and the route-curve origin
 * invariants its callers depend on (#891 audit, gap 6 + gap on
 * `routeCurvePoints`).
 *
 * `routeMapProjection.test.ts` and `routeWorldCurve.test.ts` lock the
 * projection on hand-picked points. This file widens the net with
 * fast-check so the invariants hold across the full operating latitude
 * range (polar cases are excluded — no rowing course sits past 70°).
 *
 * Deliberately NOT asserted: antimeridian wraparound. `latLngToMeters`
 * computes `lng - originLng` without wrapping, so a course that
 * straddled lng = ±180° would land on the wrong side. No real-world
 * course ships in this repo that does, and the fix is a separate
 * change to the projection. The behaviour is noted here as a known
 * limitation.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { simplifyCoordinates } from '../lib/utils/coordinateUtils';
import { latLngToMeters } from '../lib/utils/geoUtils';
import {
  DEFAULT_ROUTE_POINT_RESOLUTION_METERS,
  routeCurvePoints,
  upsampleRouteCoordinates,
} from '../lib/utils/routeWorldCurve';

/** No rowing course on record sits above this latitude — keep within where cos(lat) is well-conditioned. */
const MAX_LAT = 70;

/** Small-angle displacement within the operating range. */
const smallDelta = () => fc.double({ min: -0.005, max: 0.005, noNaN: true });
const operatingLat = () => fc.double({ min: -MAX_LAT, max: MAX_LAT, noNaN: true });
const operatingLng = () => fc.double({ min: -170, max: 170, noNaN: true });

describe('latLngToMeters — property tests', () => {
  it('(lat, lng) at its own origin is the local (0, 0)', () => {
    fc.assert(
      fc.property(operatingLat(), operatingLng(), (lat, lng) => {
        const { x, y } = latLngToMeters(lat, lng, lat, lng);
        expect(Math.hypot(x, y)).toBeLessThan(1e-6);
      }),
      { numRuns: 200 },
    );
  });

  it('a positive lat delta goes north (+y); a positive lng delta goes east (+x)', () => {
    fc.assert(
      fc.property(
        operatingLat(),
        operatingLng(),
        fc.double({ min: 1e-5, max: 0.001, noNaN: true }),
        (lat, lng, delta) => {
          const north = latLngToMeters(lat + delta, lng, lat, lng);
          const east = latLngToMeters(lat, lng + delta, lat, lng);
          expect(north.y).toBeGreaterThan(0);
          expect(east.x).toBeGreaterThan(0);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('y displacement is ~111 319 m per degree of latitude (equatorial radius)', () => {
    // The projection uses the WGS-84 equatorial radius (6_378_137 m) for
    // both axes, so dy per degree of latitude is constant:
    //   π × 6_378_137 / 180 ≈ 111_319.49 m. Within a hair of that.
    const METERS_PER_DEG_LAT = (Math.PI * 6_378_137) / 180;
    fc.assert(
      fc.property(operatingLat(), operatingLng(), smallDelta(), (lat, lng, dLat) => {
        const { y } = latLngToMeters(lat + dLat, lng, lat, lng);
        const expected = dLat * METERS_PER_DEG_LAT;
        expect(Math.abs(y - expected)).toBeLessThan(1e-6);
      }),
      { numRuns: 200 },
    );
  });

  it('x displacement scales with cos(originLat) (equatorial radius)', () => {
    const METERS_PER_DEG_LAT = (Math.PI * 6_378_137) / 180;
    fc.assert(
      fc.property(operatingLat(), operatingLng(), smallDelta(), (lat, lng, dLng) => {
        const { x } = latLngToMeters(lat, lng + dLng, lat, lng);
        const expected = dLng * METERS_PER_DEG_LAT * Math.cos((lat * Math.PI) / 180);
        expect(Math.abs(x - expected)).toBeLessThan(1e-6);
      }),
      { numRuns: 200 },
    );
  });

  it('is linear in displacement: 2× dLat/dLng gives 2× (y, x)', () => {
    fc.assert(
      fc.property(
        operatingLat(),
        operatingLng(),
        fc.double({ min: 1e-6, max: 0.001, noNaN: true }),
        fc.double({ min: 1e-6, max: 0.001, noNaN: true }),
        (lat, lng, dLat, dLng) => {
          const a = latLngToMeters(lat + dLat, lng + dLng, lat, lng);
          const b = latLngToMeters(lat + 2 * dLat, lng + 2 * dLng, lat, lng);
          expect(b.x).toBeCloseTo(a.x * 2, 6);
          expect(b.y).toBeCloseTo(a.y * 2, 6);
        },
      ),
      { numRuns: 200 },
    );
  });

  it('is deterministic — the same inputs always give the same output', () => {
    fc.assert(
      fc.property(operatingLat(), operatingLng(), operatingLat(), operatingLng(), (lat, lng, oLat, oLng) => {
        const a = latLngToMeters(lat, lng, oLat, oLng);
        const b = latLngToMeters(lat, lng, oLat, oLng);
        expect(a).toEqual(b);
      }),
      { numRuns: 100 },
    );
  });
});

describe('route curve origin invariant', () => {
  // The scene layout path trusts that the simplified+densified curve
  // starts at the route's first coordinate: `routeCurvePoints` rebases
  // its projection origin on `dense[0]`, and the landscape adapters use
  // `coordinates[0]`. If the simplifier ever dropped the first point,
  // the two frames would drift apart by the simplifier's tolerance.
  // Pin the invariant here.

  it('simplifyCoordinates always keeps the first and last coordinate', () => {
    fc.assert(
      fc.property(
        operatingLat(),
        operatingLng(),
        fc.integer({ min: 2, max: 50 }),
        (originLat, originLng, n) => {
          const coords = Array.from({ length: n }, (_, i) => ({
            lat: originLat + i * 0.00009,
            lng: originLng + i * 0.00013,
          }));
          const simplified = simplifyCoordinates(coords, 2);
          expect(simplified[0]).toEqual(coords[0]);
          expect(simplified[simplified.length - 1]).toEqual(coords[coords.length - 1]);
        },
      ),
      { numRuns: 100 },
    );
  });

  it('upsampleRouteCoordinates keeps the first coordinate at index 0', () => {
    fc.assert(
      fc.property(
        operatingLat(),
        operatingLng(),
        fc.integer({ min: 2, max: 30 }),
        (originLat, originLng, n) => {
          const coords = Array.from({ length: n }, (_, i) => ({
            lat: originLat + i * 0.0001,
            lng: originLng + i * 0.0001,
          }));
          const dense = upsampleRouteCoordinates(coords, DEFAULT_ROUTE_POINT_RESOLUTION_METERS);
          expect(dense[0]).toEqual(coords[0]);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('routeCurvePoints puts the route origin at scene (0, 0, 0) for a real course', () => {
    // Doubles as the origin-mismatch guard: `routeCurvePoints` and the
    // landscape adapters both use `coordinates[0]` as their frame
    // origin (one via `dense[0]`, which is `coordinates[0]` because
    // the simplifier preserves it). Any change that lands the first
    // dense point somewhere other than the scene origin would misalign
    // the two frames.
    fc.assert(
      fc.property(operatingLat(), operatingLng(), (lat, lng) => {
        const coords = [
          { lat, lng },
          { lat: lat + 0.0005, lng: lng + 0.0005 },
          { lat: lat + 0.001, lng: lng + 0.001 },
          { lat: lat + 0.0015, lng: lng + 0.0015 },
        ];
        const points = routeCurvePoints(coords);
        expect(points.length).toBeGreaterThan(0);
        const first = points[0]!;
        expect(first[0]).toBeCloseTo(0, 6);
        expect(first[1]).toBe(0);
        expect(first[2]).toBeCloseTo(0, 6);
      }),
      { numRuns: 80 },
    );
  });
});
