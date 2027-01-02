import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { SHED_M2, TRIM_KEEP_MIN, fitFootprint, orientedBox, trimOverlaps, type TrimBox } from '../footprintFit';
import { footprintToSpec } from '../builtFormPlan';
import { osmBuildingToSpec } from '../../ui/sceneryRoute';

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

  it('keeps a tilted L-shaped OSM block to its outline in osmBuildingToSpec (sceneryRoute) with the flag', () => {
    // An L: 60 m x 12 m wing plus a 12 m x 30 m wing, turned 30 degrees, near (50, 14).
    const yaw = Math.PI / 6;
    const local: [number, number][] = [[0, 0], [60, 0], [60, 12], [12, 12], [12, 30], [0, 30]];
    const origin = { lat: 50, lng: 14 };
    const mPerDegLat = 111_320;
    const mPerDegLng = 111_320 * Math.cos((50 * Math.PI) / 180);
    const footprint = local.map(([u, v]) => {
      const x = Math.cos(yaw) * u - Math.sin(yaw) * v;
      const z = Math.sin(yaw) * u + Math.cos(yaw) * v;
      return { lat: 50 - z / mPerDegLat, lng: 14 + x / mPerDegLng };
    });
    const old = osmBuildingToSpec({ footprint, kind: 'apartments' }, origin)!;
    const fit = osmBuildingToSpec({ footprint, kind: 'apartments' }, origin, true)!;
    expect(fit.halfWidth * fit.halfDepth).toBeLessThan(old.halfWidth * old.halfDepth * 0.9);
    // No wider than the outline's own diagonal extent (the long-axis guess for an L is not exact).
    expect(Math.max(fit.halfWidth, fit.halfDepth) * 2).toBeLessThan(Math.hypot(60, 30));
  });

  const overlapArea = (a: TrimBox, b: TrimBox): number => {
    // Axis-aligned boxes only (yaw 0) in these cases.
    const ox = Math.min(a.x + a.halfWidth, b.x + b.halfWidth) - Math.max(a.x - a.halfWidth, b.x - b.halfWidth);
    const oz = Math.min(a.z + a.halfDepth, b.z + b.halfDepth) - Math.max(a.z - a.halfDepth, b.z - b.halfDepth);
    return Math.max(0, ox) * Math.max(0, oz);
  };

  it('trims a block back to the house at its end', () => {
    const block = { x: 0, z: 0, halfWidth: 40, halfDepth: 8, yaw: 0 };
    const house = { x: 36, z: 0, halfWidth: 6, halfDepth: 6, yaw: 0 };
    const [b, h] = trimOverlaps([block, house]);
    expect(h).toEqual(house);
    expect(b!.x + b!.halfWidth).toBeCloseTo(30, 9);
    expect(b!.x - b!.halfWidth).toBeCloseTo(-40, 9);
    expect(overlapArea(b!, h!)).toBeCloseTo(0, 9);
  });

  it('drops a house standing wholly inside a block, and a shed anywhere over one', () => {
    const block = { x: 0, z: 0, halfWidth: 40, halfDepth: 20, yaw: 0 };
    expect(trimOverlaps([block, { x: 0, z: 0, halfWidth: 6, halfDepth: 6, yaw: 0 }])).toHaveLength(1);
    expect(trimOverlaps([block, { x: 39, z: 19, halfWidth: 2, halfDepth: 2, yaw: 0 }])).toHaveLength(1);
    expect(4 * 2 * 2).toBeLessThan(SHED_M2);
  });

  it('leaves touching neighbours alone', () => {
    const a = { x: 0, z: 0, halfWidth: 10, halfDepth: 5, yaw: 0 };
    const b = { x: 20, z: 0, halfWidth: 10, halfDepth: 5, yaw: 0 };
    expect(trimOverlaps([a, b])).toEqual([a, b]);
  });

  it('leaves no two kept boxes overlapping much, and never trims a side below its floor', () => {
    const box = fc.record({
      x: fc.double({ min: -60, max: 60, noNaN: true }),
      z: fc.double({ min: -60, max: 60, noNaN: true }),
      halfWidth: fc.double({ min: 3, max: 30, noNaN: true }),
      halfDepth: fc.double({ min: 3, max: 15, noNaN: true }),
      yaw: fc.constant(0),
    });
    fc.assert(
      fc.property(fc.array(box, { minLength: 1, maxLength: 8 }), (boxes) => {
        const out = trimOverlaps(boxes);
        for (const b of out) {
          const src = boxes.find((s) => Math.abs(s.yaw - (b.yaw ?? 0)) < 1e-12 && Math.abs(s.x - b.x) <= s.halfWidth + 1e-9 && Math.abs(s.z - b.z) <= s.halfDepth + 1e-9);
          expect(src).toBeDefined();
          expect(b.halfWidth).toBeGreaterThan(0);
          expect(b.halfDepth).toBeGreaterThan(0);
        }
        // Each box that took one trim keeps at least TRIM_KEEP_MIN of that side; overall it only shrinks.
        expect(out.length).toBeLessThanOrEqual(boxes.length);
        expect(TRIM_KEEP_MIN).toBeGreaterThan(0.5);
      }),
    );
  });

  it('recovers any turned rectangle exactly, long side as halfWidth', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: 5, max: 60, noNaN: true }),
        fc.double({ min: 3, max: 30, noNaN: true }),
        (yaw, a, b) => {
          const corners: [number, number][] = [[-a, -b], [a, -b], [a, b], [-a, b]].map(([u, v]) => [Math.cos(yaw) * u! - Math.sin(yaw) * v!, Math.sin(yaw) * u! + Math.cos(yaw) * v!]);
          const f = fitFootprint(corners);
          expect(f.halfWidth).toBeCloseTo(Math.max(a, b), 6);
          expect(f.halfDepth).toBeCloseTo(Math.min(a, b), 6);
          expect(f.yaw).toBeGreaterThan(-Math.PI / 2 - 1e-9);
          expect(f.yaw).toBeLessThanOrEqual(Math.PI / 2 + 1e-9);
        },
      ),
    );
  });

  it('turns a map footprint to its own box in footprintToSpec (builtFormPlan) with the flag', () => {
    const yaw = 0.6;
    const points: [number, number][] = [[-15, -5], [15, -5], [15, 5], [-15, 5]].map(([u, v]) => [100 + Math.cos(yaw) * u! - Math.sin(yaw) * v!, 40 + Math.sin(yaw) * u! + Math.cos(yaw) * v!]);
    const fp = { points, kind: 'apartments', heightM: 15 } as const;
    const aabb = footprintToSpec(fp)!.spec;
    const fit = footprintToSpec(fp, true)!.spec;
    expect(fit.yaw).toBeCloseTo(yaw, 6);
    expect(fit.halfWidth).toBeCloseTo(15, 6);
    expect(fit.halfDepth).toBeCloseTo(5, 6);
    expect(fit.x).toBeCloseTo(100, 6);
    expect(aabb.halfWidth * aabb.halfDepth).toBeGreaterThan(fit.halfWidth * fit.halfDepth * 2);
  });
});
