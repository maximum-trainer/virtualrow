import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { ElevationGrid } from '../lib/types/landscape';
import { heightAt } from '../lib/utils/elevationGrid';

/** A grid over x, z in [-3000, 3000], 50 m spacing, height from `f`. */
const grid = (f: (x: number, z: number) => number, spacing = 50): ElevationGrid => {
  const cols = Math.round(6000 / spacing) + 1;
  const rows = cols;
  const heights = new Float32Array(cols * rows);
  for (let r = 0; r < rows; r += 1) {
    for (let c = 0; c < cols; c += 1) heights[r * cols + c] = f(-3000 + c * spacing, 3000 - r * spacing);
  }
  return { originX: -3000, originZ: 3000, stepX: spacing, stepZ: -spacing, spacingM: spacing, cols, rows, heights, complete: true };
};

describe('heightAt (#763 FR1)', () => {
  it('interpolates between grid points and is NaN off the grid', () => {
    const g = grid((x) => x / 10);
    expect(heightAt(g, 25, 0)).toBeCloseTo(2.5, 5);
    expect(heightAt(g, -1234, 777)).toBeCloseTo(-123.4, 3);
    expect(heightAt(g, 5000, 0)).toBeNaN();
  });

  it('law: on a plane it is the plane, anywhere inside the grid', () => {
    const g = grid((x, z) => x / 20 - z / 40 + 3);
    fc.assert(
      fc.property(fc.double({ min: -2900, max: 2900, noNaN: true }), fc.double({ min: -2900, max: 2900, noNaN: true }), (x, z) => {
        expect(heightAt(g, x, z)).toBeCloseTo(x / 20 - z / 40 + 3, 2);
      }),
    );
  });
});
