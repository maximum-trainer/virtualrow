import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { interpolateCoordinateAtDistance } from '../lib/adapters/routeEnrichmentService';
import { distanceBetweenLatLng } from '../lib/utils/geoUtils';

/** The walk from the start the enrichment used for every segment end (quadratic over a course). */
const walk = (coordinates: { lat: number; lng: number }[], distanceMeters: number) => {
  if (coordinates.length === 0) return { lat: 0, lng: 0 };
  if (coordinates.length === 1 || distanceMeters <= 0) return coordinates[0]!;
  let travelled = 0;
  for (let index = 1; index < coordinates.length; index++) {
    const start = coordinates[index - 1]!;
    const end = coordinates[index]!;
    const segmentDistance = distanceBetweenLatLng(start.lat, start.lng, end.lat, end.lng);
    if (travelled + segmentDistance >= distanceMeters && segmentDistance > 0) {
      const t = (distanceMeters - travelled) / segmentDistance;
      return { lat: start.lat + (end.lat - start.lat) * t, lng: start.lng + (end.lng - start.lng) * t };
    }
    travelled += segmentDistance;
  }
  return coordinates[coordinates.length - 1]!;
};

// #729 FR6 — the ride start's long task spent ~44 ms walking the course
// from its start once per segment end. With the distances summed once,
// the answer must stay the walk's, bit for bit.
describe('interpolateCoordinateAtDistance', () => {
  const point = fc.record({ lat: fc.double({ min: 42.3, max: 42.4, noNaN: true }), lng: fc.double({ min: -71.2, max: -71.1, noNaN: true }) });

  it('gives the walk from the start exactly, repeats and zero-length legs included', () => {
    fc.assert(
      fc.property(
        fc.array(point, { minLength: 0, maxLength: 40 }).chain((pts) =>
          fc.tuple(fc.constant(pts.flatMap((p, i) => (i % 5 === 2 ? [p, p] : [p]))), fc.array(fc.double({ min: -100, max: 20000, noNaN: true }), { minLength: 1, maxLength: 12 })),
        ),
        ([coords, distances]) => {
          for (const d of distances) expect(interpolateCoordinateAtDistance(coords, d)).toEqual(walk(coords, d));
          expect(interpolateCoordinateAtDistance(coords, Infinity)).toEqual(walk(coords, Infinity));
        },
      ),
      { numRuns: 300 },
    );
  });

  it('sums a course once however often it is asked', () => {
    const coords = Array.from({ length: 2000 }, (_, i) => ({ lat: 42.35 + i * 1e-5, lng: -71.1 + Math.sin(i / 50) * 1e-4 }));
    const t0 = performance.now();
    for (let i = 0; i < 2000; i += 1) interpolateCoordinateAtDistance(coords, i * 1.1);
    expect(performance.now() - t0).toBeLessThan(150);
  });
});
