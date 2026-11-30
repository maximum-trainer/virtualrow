import { describe, expect, it } from 'vitest';
import {
  basinTraversalAt,
  cycleLengthMetres,
  type BasinTraversal,
} from '../basinTraversal';
import { BASIN_RADIUS_M } from '../basinFootprint';

const L = 1000; // route length, metres
const R = BASIN_RADIUS_M;
const B = Math.PI * R; // half-arc length
const CYCLE = 2 * (L + B);

describe('basinTraversalAt — #748 FR3 / FR4 (direction wiring)', () => {
  it('cycle length is 2 × (route + basin half-arc)', () => {
    expect(cycleLengthMetres(L, R)).toBeCloseTo(CYCLE);
  });

  it('rows forward along the route in the first leg', () => {
    const t = basinTraversalAt(L * 0.25, L, R);
    expect(t.phase).toBe('route');
    expect(t.direction).toBe(1);
    expect(t.routeProgress).toBeCloseTo(0.25);
    expect(t.basinAngle).toBe(0);
  });

  it('enters the finish basin once distance exceeds route length', () => {
    const t = basinTraversalAt(L + B * 0.25, L, R);
    expect(t.phase).toBe('finish-basin');
    // Quarter of the way round the arc, still travelling with the inbound
    // forward direction (flip registers after ≥180°, D4-a).
    expect(t.direction).toBe(1);
    expect(t.basinAngle).toBeCloseTo(Math.PI * 0.25);
    // Route progress pins at 1 while on the finish arc.
    expect(t.routeProgress).toBe(1);
  });

  it('flips direction at the full half-arc of the finish basin (≥180°, D4-a)', () => {
    const t = basinTraversalAt(L + B, L, R);
    expect(t.phase).toBe('reverse-route');
    expect(t.direction).toBe(-1);
    // Re-entering the route at its own end.
    expect(t.routeProgress).toBeCloseTo(1);
  });

  it('rows back down the route in reverse', () => {
    const t = basinTraversalAt(L + B + L * 0.4, L, R);
    expect(t.phase).toBe('reverse-route');
    expect(t.direction).toBe(-1);
    // 40% of the way back from the finish → routeProgress 0.6.
    expect(t.routeProgress).toBeCloseTo(0.6);
  });

  it('enters the start basin and flips back to forward after its half-arc', () => {
    const atStartBasinMid = basinTraversalAt(2 * L + B + B * 0.5, L, R);
    expect(atStartBasinMid.phase).toBe('start-basin');
    expect(atStartBasinMid.direction).toBe(-1);
    expect(atStartBasinMid.basinAngle).toBeCloseTo(Math.PI * 0.5);
    expect(atStartBasinMid.routeProgress).toBe(0);

    const afterStartBasin = basinTraversalAt(CYCLE, L, R);
    expect(afterStartBasin.phase).toBe('route');
    expect(afterStartBasin.direction).toBe(1);
    expect(afterStartBasin.routeProgress).toBeCloseTo(0);
  });

  it('wraps across whole cycles (continuous rowing)', () => {
    const twoCycles = basinTraversalAt(2 * CYCLE + L * 0.3, L, R);
    expect(twoCycles.phase).toBe('route');
    expect(twoCycles.direction).toBe(1);
    expect(twoCycles.routeProgress).toBeCloseTo(0.3);
  });

  it('is forward-reverse symmetric at mirrored distances (AC5)', () => {
    const forward = basinTraversalAt(L * 0.3, L, R);
    const reverse = basinTraversalAt(L + B + L * 0.7, L, R);
    // At mirrored progresses, the only thing that should differ is the
    // direction sign.
    expect(reverse.routeProgress).toBeCloseTo(forward.routeProgress);
    expect(reverse.direction).toBe(-forward.direction);
  });

  it('holds at progress 0 for negative distance (holdBoat semantics preserved)', () => {
    const t = basinTraversalAt(-50, L, R);
    expect(t.phase).toBe('route');
    expect(t.direction).toBe(1);
    expect(t.routeProgress).toBe(0);
  });

  it('is defensive against a zero-length route', () => {
    const t: BasinTraversal = basinTraversalAt(10, 0, R);
    expect(t.routeProgress).toBe(0);
    expect(t.direction).toBe(1);
  });

  describe('#955 FR4 — reverse starting direction', () => {
    it('holds at the route finish facing backward before the first stroke', () => {
      const t = basinTraversalAt(0, L, R, -1);
      expect(t.phase).toBe('reverse-route');
      expect(t.direction).toBe(-1);
      expect(t.routeProgress).toBe(1);
    });

    it('rows from the finish toward the start in the first leg', () => {
      const t = basinTraversalAt(L * 0.25, L, R, -1);
      expect(t.phase).toBe('reverse-route');
      expect(t.direction).toBe(-1);
      // After 250 m of reverse travel on a 1 km route, progress 1 → 0.75.
      expect(t.routeProgress).toBeCloseTo(0.75);
    });

    it('reaches the start basin at distance L and swings through it', () => {
      const t = basinTraversalAt(L + B * 0.5, L, R, -1);
      expect(t.phase).toBe('start-basin');
      expect(t.direction).toBe(-1);
      expect(t.basinAngle).toBeCloseTo(Math.PI * 0.5);
    });

    it('comes back forward along the route after the start-basin swing', () => {
      const t = basinTraversalAt(L + B + L * 0.1, L, R, -1);
      expect(t.phase).toBe('route');
      expect(t.direction).toBe(1);
      expect(t.routeProgress).toBeCloseTo(0.1);
    });
  });
});
