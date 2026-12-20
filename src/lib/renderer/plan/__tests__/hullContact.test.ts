// `hull-contact` (docs/graphics-roadmap.md) — the water darkens along the
// hull's waterline: the wet line and the sky the hull hides.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  HULL_CONTACT_M,
  HULL_CONTACT_DARK,
  HULL_HALF_LENGTH_M,
  HULL_HALF_BEAM_M,
  HULL_CONTACT_WGSL,
  hullContactShade,
  hullWaterlineDistance,
} from '../hullContact';

describe('hull-contact: the shade along the waterline', () => {
  it("is darkest at the hull's side and gone past the contact width", () => {
    expect(hullContactShade(0, HULL_HALF_BEAM_M)).toBeCloseTo(1 - HULL_CONTACT_DARK, 6);
    expect(hullContactShade(0, HULL_HALF_BEAM_M + HULL_CONTACT_M)).toBe(1);
    expect(hullContactShade(0, 5)).toBe(1);
    expect(hullContactShade(HULL_HALF_LENGTH_M + HULL_CONTACT_M + 0.01, 0)).toBe(1);
  });

  it('tapers to the bow and stern: the waterline is narrower at the ends', () => {
    expect(hullWaterlineDistance(0, HULL_HALF_BEAM_M)).toBeCloseTo(0, 6);
    expect(hullWaterlineDistance(HULL_HALF_LENGTH_M * 0.9, HULL_HALF_BEAM_M)).toBeGreaterThan(0.05);
    expect(hullWaterlineDistance(HULL_HALF_LENGTH_M + 1, 0)).toBeCloseTo(1, 6);
  });

  it('law: symmetric about the keel and the beam, never brighter, monotone outward', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -6, max: 6, noNaN: true }),
        fc.double({ min: -2, max: 2, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (a, b, step) => {
          const s = hullContactShade(a, b);
          expect(s).toBeLessThanOrEqual(1);
          expect(s).toBeGreaterThanOrEqual(1 - HULL_CONTACT_DARK - 1e-9);
          expect(hullContactShade(-a, b)).toBeCloseTo(s, 9);
          expect(hullContactShade(a, -b)).toBeCloseTo(s, 9);
          const outward = Math.sign(b || 1) * (Math.abs(b) + step);
          expect(hullContactShade(a, outward)).toBeGreaterThanOrEqual(s - 1e-9);
        },
      ),
    );
  });

  it('has a WGSL twin built from the same numbers', () => {
    expect(HULL_CONTACT_WGSL).toContain('fn hullContactShade(along: f32, side: f32) -> f32 {');
    expect(HULL_CONTACT_WGSL).toContain(`const HULL_CONTACT_M = ${HULL_CONTACT_M.toFixed(4)};`);
    expect(HULL_CONTACT_WGSL).toContain(`const HULL_HALF_LENGTH_M = ${HULL_HALF_LENGTH_M.toFixed(4)};`);
  });
});
