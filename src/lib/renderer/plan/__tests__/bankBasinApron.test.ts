import { describe, expect, it } from 'vitest';
import { buildBankStrips } from '../bankStrip';
import { BASIN_RADIUS_M } from '../basinFootprint';
import { RouteCurve } from '../../math/curve';
import { vec3 } from '../../math/vec3';

const at = (a: ArrayLike<number>, i: number): number => a[i] ?? Number.NaN;

const straight = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -100), vec3(0, 0, -200)], false);

/** Land triangles whose centre lies within `r` of `(x, z)` and beyond the terminus line. */
const landBeyond = (geom: ReturnType<typeof buildBankStrips>, x: number, z: number, outward: 1 | -1, r: number): number => {
  const p = geom.positions;
  let n = 0;
  for (let k = 0; k < geom.indices.length; k += 3) {
    let cx = 0;
    let cz = 0;
    for (let j = 0; j < 3; j += 1) {
      const v = at(geom.indices, k + j);
      cx += at(p, v * 3) / 3;
      cz += at(p, v * 3 + 2) / 3;
    }
    const along = (cz - z) * -outward;
    if (along > 0 && Math.hypot(cx - x, cz - z) < r) n += 1;
  }
  return n;
};

describe('bank land round the turning basins', () => {
  it('carries the ground on past both ends of the course', () => {
    const without = buildBankStrips({ curve: straight(), footprint: null });
    const withApron = buildBankStrips({ curve: straight(), footprint: null, basinRadius: BASIN_RADIUS_M });
    // Before the start (+Z) and past the finish (−Z), out to the bank's width.
    expect(landBeyond(without, 0, 0, -1, 80)).toBe(0);
    expect(landBeyond(without, 0, -200, 1, 80)).toBe(0);
    expect(landBeyond(withApron, 0, 0, -1, 80)).toBeGreaterThan(0);
    expect(landBeyond(withApron, 0, -200, 1, 80)).toBeGreaterThan(0);
  });

  it('leaves the half-disc itself as water', () => {
    const geom = buildBankStrips({ curve: straight(), footprint: null, basinRadius: BASIN_RADIUS_M });
    const p = geom.positions;
    for (let k = 0; k < geom.indices.length; k += 3) {
      let cx = 0;
      let cz = 0;
      for (let j = 0; j < 3; j += 1) {
        const v = at(geom.indices, k + j);
        cx += at(p, v * 3) / 3;
        cz += at(p, v * 3 + 2) / 3;
      }
      expect(Math.hypot(cx, cz)).toBeGreaterThan(BASIN_RADIUS_M * 0.95);
      expect(Math.hypot(cx, cz + 200)).toBeGreaterThan(BASIN_RADIUS_M * 0.95);
    }
  });

  it('meets the bank strips without a gap where the ring ends', () => {
    const geom = buildBankStrips({ curve: straight(), footprint: null, basinRadius: BASIN_RADIUS_M });
    const p = geom.positions;
    const has = (x: number, z: number): number => {
      let count = 0;
      for (let v = 0; v < p.length / 3; v += 1) {
        if (Math.abs(at(p, v * 3) - x) < 1e-3 && Math.abs(at(p, v * 3 + 2) - z) < 1e-3) count += 1;
      }
      return count;
    };
    // The strip's last row and the ring's two ends share these points.
    for (const x of [-20, -80, 20, 80]) {
      expect(has(x, -200)).toBeGreaterThanOrEqual(2);
      expect(has(x, 0)).toBeGreaterThanOrEqual(2);
    }
  });

  it('adds none on a closed loop or a one-sided coast', () => {
    const loop = new RouteCurve([vec3(0, 0, 0), vec3(100, 0, 0), vec3(100, 0, -100), vec3(0, 0, -100)], true);
    const plain = buildBankStrips({ curve: loop, footprint: null });
    const withApron = buildBankStrips({ curve: loop, footprint: null, basinRadius: BASIN_RADIUS_M });
    expect(withApron.positions.length).toBe(plain.positions.length);
    const coastPlain = buildBankStrips({ curve: straight(), footprint: null, landSide: 'left' });
    const coast = buildBankStrips({ curve: straight(), footprint: null, landSide: 'left', basinRadius: BASIN_RADIUS_M });
    expect(coast.positions.length).toBe(coastPlain.positions.length);
  });
});
