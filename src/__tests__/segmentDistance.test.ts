import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { distanceToSegment } from '../lib/utils/segmentDistance';

const coord = fc.double({ min: -1e4, max: 1e4, noNaN: true });

describe('distanceToSegment', () => {
  it('measures to the nearest point: inside, past either end, and on a zero-length segment', () => {
    expect(distanceToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(distanceToSegment(-3, 4, 0, 0, 10, 0)).toBe(5);
    expect(distanceToSegment(13, 4, 0, 0, 10, 0)).toBe(5);
    expect(distanceToSegment(3, 4, 0, 0, 0, 0)).toBe(5);
  });

  it('law: never farther than either end, never negative, and symmetric in the ends', () => {
    fc.assert(
      fc.property(coord, coord, coord, coord, coord, coord, (px, pz, ax, az, bx, bz) => {
        const d = distanceToSegment(px, pz, ax, az, bx, bz);
        expect(d).toBeGreaterThanOrEqual(0);
        expect(d).toBeLessThanOrEqual(Math.hypot(px - ax, pz - az) + 1e-6);
        expect(d).toBeLessThanOrEqual(Math.hypot(px - bx, pz - bz) + 1e-6);
        expect(Math.abs(distanceToSegment(px, pz, bx, bz, ax, az) - d)).toBeLessThan(1e-6);
      }),
    );
  });
});
