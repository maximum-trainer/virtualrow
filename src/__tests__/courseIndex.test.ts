/**
 * The route layout asked "which course segment is nearest?" for every
 * building, tree, skyline and ridge point by scanning every segment: on the
 * Charles demo that was ~135 ms of the 450 ms main-thread task a ride
 * start makes (webgpu-ride-start-jank, #729 FR6; CPU profile 2026-12-22).
 * `visitNearSegments` lets a caller visit only the segments near a point
 * and stop once no unvisited one can be nearer. The law: a caller that
 * keeps the first strict minimum, as the scans did, gets exactly the
 * scan's answer, index and all.
 */
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ScenePoint } from '../lib/adapters/landscapeService';
import { visitNearSegments } from '../lib/scenery/courseIndex';

/** Distance from (x, z) to segment k of `course` (k = n - 1 is the last point). */
const segmentDistance = (course: readonly ScenePoint[], k: number, x: number, z: number): number => {
  const a = course[k]!;
  const b = course[Math.min(k + 1, course.length - 1)]!;
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  const t = len2 > 0 ? Math.min(1, Math.max(0, ((x - a[0]) * dx + (z - a[1]) * dz) / len2)) : 0;
  return Math.hypot(x - a[0] - t * dx, z - a[1] - t * dz);
};

const scan = (course: readonly ScenePoint[], x: number, z: number) => {
  let best = { k: -1, d: Infinity };
  for (let k = 0; k < course.length; k += 1) {
    const d = segmentDistance(course, k, x, z);
    if (d < best.d) best = { k, d };
  }
  return best;
};

const indexed = (course: readonly ScenePoint[], x: number, z: number) => {
  let best = { k: -1, d: Infinity };
  visitNearSegments(course, x, z, (k) => {
    const d = segmentDistance(course, k, x, z);
    if (d < best.d || (d === best.d && k < best.k)) best = { k, d };
    return best.d;
  });
  return best;
};

// Course coordinates are metres within a few km, to the millimetre.
const metres = fc.integer({ min: -3_000_000, max: 3_000_000 }).map((mm) => mm / 1000);
const point = fc.tuple(metres, metres);

describe('visitNearSegments', () => {
  it('finds exactly the segment a full scan finds, for any course and point', () => {
    fc.assert(
      fc.property(fc.array(point, { minLength: 1, maxLength: 80 }), point, (raw, [x, z]) => {
        const course = raw.map(([a, b]) => [a, b] as ScenePoint);
        expect(indexed(course, x, z)).toEqual(scan(course, x, z));
      }),
      { numRuns: 400 },
    );
  });

  it('agrees on a long winding river and points far off it, as the horizon ridges are', () => {
    const course: ScenePoint[] = Array.from({ length: 1500 }, (_, i) => [i * 4, Math.sin(i / 40) * 300] as ScenePoint);
    for (const [x, z] of [
      [10, 5],
      [3000, -250],
      [-4000, 9000],
      [6100, 1],
      [2999.5, 120],
    ] as const) {
      expect(indexed(course, x, z)).toEqual(scan(course, x, z));
    }
  });

  it('keeps the first of two equally near segments, as the scan does', () => {
    // The point is equidistant from segment 0 and segment 2.
    const course: ScenePoint[] = [
      [0, 0],
      [10, 0],
      [10, 20],
      [0, 20],
    ];
    expect(indexed(course, 5, 10)).toEqual(scan(course, 5, 10));
  });

  it('visits far fewer segments than a scan on a long course', () => {
    const course: ScenePoint[] = Array.from({ length: 2000 }, (_, i) => [i * 5, Math.cos(i / 60) * 200] as ScenePoint);
    let visits = 0;
    visitNearSegments(course, 5000, 150, (k) => {
      visits += 1;
      return segmentDistance(course, k, 5000, 150);
    });
    expect(visits).toBeLessThan(course.length / 10);
  });
});
