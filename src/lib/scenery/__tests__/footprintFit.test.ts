import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { fitFootprint, orientedBox } from '../footprintFit';

const pt = fc.tuple(fc.double({ min: -200, max: 200, noNaN: true }), fc.double({ min: -200, max: 200, noNaN: true }));

/** Old behaviour: the box about the AABB centre, half sizes the farthest point either way. */
const mirroredArea = (points: [number, number][], yaw: number): number => {
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
  const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
  let hw = 0;
  let hd = 0;
  for (const [x, z] of points) {
    hw = Math.max(hw, Math.abs(Math.cos(yaw) * (x - cx) + Math.sin(yaw) * (z - cz)));
    hd = Math.max(hd, Math.abs(-Math.sin(yaw) * (x - cx) + Math.cos(yaw) * (z - cz)));
  }
  return hw * hd;
};

describe('footprintFit (footprint-fit)', () => {
  it('holds every point, touching each side, and is never larger than the mirrored box', () => {
    fc.assert(
      fc.property(fc.array(pt, { minLength: 3, maxLength: 12 }), fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }), (points, yaw) => {
        const b = orientedBox(points, yaw);
        const c = Math.cos(yaw);
        const s = Math.sin(yaw);
        let maxU = 0;
        let maxV = 0;
        for (const [x, z] of points) {
          const u = c * (x - b.x) + s * (z - b.z);
          const v = -s * (x - b.x) + c * (z - b.z);
          expect(Math.abs(u)).toBeLessThanOrEqual(b.halfWidth + 1e-6);
          expect(Math.abs(v)).toBeLessThanOrEqual(b.halfDepth + 1e-6);
          maxU = Math.max(maxU, Math.abs(u));
          maxV = Math.max(maxV, Math.abs(v));
        }
        expect(maxU).toBeCloseTo(b.halfWidth, 6);
        expect(maxV).toBeCloseTo(b.halfDepth, 6);
        expect(b.halfWidth * b.halfDepth).toBeLessThanOrEqual(mirroredArea(points, yaw) + 1e-6);
      }),
    );
  });

  it('recovers a tilted rectangle exactly', () => {
    const yaw = 0.5;
    const corners: [number, number][] = [[-20, -5], [20, -5], [20, 5], [-20, 5]].map(([u, v]) => [10 + Math.cos(yaw) * u! - Math.sin(yaw) * v!, 3 + Math.sin(yaw) * u! + Math.cos(yaw) * v!]);
    const b = orientedBox(corners, yaw);
    expect(b.x).toBeCloseTo(10, 9);
    expect(b.z).toBeCloseTo(3, 9);
    expect(b.halfWidth).toBeCloseTo(20, 9);
    expect(b.halfDepth).toBeCloseTo(5, 9);
  });

  it('finds the turn of a tilted rectangle by itself, long side first', () => {
    const corners: [number, number][] = [[-20, -5], [20, -5], [20, 5], [-20, 5]].map(([u, v]) => [Math.cos(0.5) * u! - Math.sin(0.5) * v!, Math.sin(0.5) * u! + Math.cos(0.5) * v!]);
    const box = fitFootprint(corners);
    expect(box.yaw).toBeCloseTo(0.5, 9);
    expect(box.halfWidth).toBeCloseTo(20, 9);
    expect(box.halfDepth).toBeCloseTo(5, 9);
  });
});
