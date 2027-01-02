/**
 * Reading a landscape's elevation grid. Pure; shared by the scene and the
 * bakes (scripts may import utils under the #1764 dependency rule).
 */
import type { ElevationGrid } from '../types/landscape';

/** The grid's height at world (x, z), bilinear; NaN off the grid or where unknown. */
export const heightAt = (grid: ElevationGrid, x: number, z: number): number => {
  const fc = (x - grid.originX) / grid.stepX;
  const fr = (z - grid.originZ) / grid.stepZ;
  const c0 = Math.floor(fc);
  const r0 = Math.floor(fr);
  if (c0 < 0 || r0 < 0 || c0 >= grid.cols - 1 || r0 >= grid.rows - 1) return NaN;
  const tc = fc - c0;
  const tr = fr - r0;
  const at = (c: number, r: number) => grid.heights[r * grid.cols + c];
  const top = at(c0, r0)! * (1 - tc) + at(c0 + 1, r0)! * tc;
  const bottom = at(c0, r0 + 1)! * (1 - tc) + at(c0 + 1, r0 + 1)! * tc;
  return top * (1 - tr) + bottom * tr;
};
