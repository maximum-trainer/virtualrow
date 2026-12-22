// The ride start on dev (2026-12-22) spent ~60 ms in the towpath and shore
// strips: each step asked `pointAlong` for a point and it walked the route
// from its start every time. It now finds the segment from cached running
// lengths; it must answer exactly as the walk did, edge cases included.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { pointAlong, type Metres } from '../lib/utils/shoreDetection';

/** The walk `pointAlong` replaced. */
const walked = (points: Metres[], distance: number): { position: Metres; heading: Metres } => {
  let travelled = 0;
  for (let index = 1; index < points.length; index++) {
    const a = points[index - 1]!;
    const b = points[index]!;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const heading = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    if (travelled + length >= distance || index === points.length - 1) {
      const t = Math.min(1, Math.max(0, (distance - travelled) / length));
      return { position: { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }, heading };
    }
    travelled += length;
  }
  return { position: points[0]!, heading: { x: 0, y: 1 } };
};

const point = fc.record({ x: fc.integer({ min: -50, max: 50 }), y: fc.integer({ min: -50, max: 50 }) });

describe('pointAlong from running lengths', () => {
  it('law: the same position and heading as walking the route, repeats and zero-length legs included', () => {
    fc.assert(
      fc.property(
        fc.array(point, { minLength: 1, maxLength: 12 }).chain((pts) =>
          fc.tuple(fc.constant(pts), fc.array(fc.double({ min: -20, max: 800, noNaN: true }), { minLength: 1, maxLength: 8 })),
        ),
        ([pts, distances]) => {
          for (const d of distances) expect(pointAlong(pts, d)).toEqual(walked(pts, d));
        },
      ),
      { numRuns: 400 },
    );
  });

  it('answers a long route sampled every few metres quickly', () => {
    const pts: Metres[] = Array.from({ length: 4000 }, (_, i) => ({ x: i * 5, y: Math.sin(i / 30) * 40 }));
    const started = performance.now();
    for (let d = 0; d < 20000; d += 5) pointAlong(pts, d);
    expect(performance.now() - started).toBeLessThan(40);
  });
});
