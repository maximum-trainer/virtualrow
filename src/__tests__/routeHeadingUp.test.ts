// #1476 D1 (maintainer, 15 Dec: heading-up) — the in-row map turns so the way the
// rower is going points up the screen.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { headingUpView, travelAngleRad } from '../lib/ui/routeHeadingUp';

// An L: 1 km east, then 1 km north (metres, y north).
const L = [
  { x: 0, y: 0 },
  { x: 500, y: 0 },
  { x: 1000, y: 0 },
  { x: 1000, y: 500 },
  { x: 1000, y: 1000 },
];

const up = (v: { x: number; y: number }) => Math.atan2(v.x, v.y); // 0 when v points north (screen up)

describe('routeHeadingUp (#1476)', () => {
  it('measures the way of travel at the rower over a chord, not a single kink', () => {
    expect(travelAngleRad(L, 0.1)).toBeCloseTo(0, 6); // heading east
    expect(travelAngleRad(L, 0.9)).toBeCloseTo(Math.PI / 2, 6); // heading north
  });

  it('turns the map so the way of travel points up', () => {
    for (const progress of [0.1, 0.9]) {
      const view = headingUpView(L, progress);
      const a = view.rotate(L[0]!);
      const b = view.rotate(L[1]!);
      const c = view.rotate(L[3]!);
      const d = view.rotate(L[4]!);
      const leg = progress < 0.5 ? { x: b.x - a.x, y: b.y - a.y } : { x: d.x - c.x, y: d.y - c.y };
      expect(up(leg)).toBeCloseTo(0, 6);
    }
  });

  it('keeps one scale whatever the heading: square bounds that hold the route at any turn', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), (p) => {
        const view = headingUpView(L, p);
        expect(view.bounds.width).toBeCloseTo(view.bounds.height, 9);
        expect(view.bounds.width).toBeCloseTo(headingUpView(L, 0).bounds.width, 9);
        for (const pt of L.map(view.rotate)) {
          expect(pt.x).toBeGreaterThanOrEqual(view.bounds.minX - 1e-6);
          expect(pt.x).toBeLessThanOrEqual(view.bounds.maxX + 1e-6);
          expect(pt.y).toBeGreaterThanOrEqual(view.bounds.minY - 1e-6);
          expect(pt.y).toBeLessThanOrEqual(view.bounds.maxY + 1e-6);
        }
      }),
    );
  });
});
