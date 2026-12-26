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
  hullContactOverMirror,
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

  // The fine ends rise clear of the water and hide no sky: a full-strength
  // round cap past the stern read as a dark blob from the chase camera on
  // a phone (reports/gfx/sh5), where no hull reflection lifts it.
  it('fades out toward the bow and stern: nothing past the ends, full amidships', () => {
    expect(hullContactShade(HULL_HALF_LENGTH_M + 0.1, 0)).toBeGreaterThan(0.97);
    expect(hullContactShade(HULL_HALF_LENGTH_M, 0)).toBeGreaterThan(0.97);
    expect(hullContactShade(HULL_HALF_LENGTH_M * 0.5, HULL_HALF_BEAM_M * Math.sqrt(0.75))).toBeCloseTo(1 - HULL_CONTACT_DARK, 6);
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

// side-bank-overcast (reports/gfx/hr2): the white hull's own reflection lies
// in the contact band, and the shade darkened it into the grey water. The
// shade is the sky the hull hides; where the reflection found the hull
// (or anything else on screen) nothing is hidden, so the shade gives way.
describe('hull-contact: the shade gives way to a mirrored hull', () => {
  it('is the full shade over sky and none over a mirror hit', () => {
    expect(hullContactOverMirror(0.55, 0)).toBeCloseTo(0.55, 9);
    expect(hullContactOverMirror(0.55, 1)).toBe(1);
  });

  it('law: between the shade and 1, rising with the mirror cover', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 1 - HULL_CONTACT_DARK, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        fc.double({ min: 0, max: 1, noNaN: true }),
        (shade, a, b) => {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          const s = hullContactOverMirror(shade, lo);
          expect(s).toBeGreaterThanOrEqual(shade - 1e-9);
          expect(s).toBeLessThanOrEqual(1 + 1e-9);
          expect(hullContactOverMirror(shade, hi)).toBeGreaterThanOrEqual(s - 1e-9);
        },
      ),
    );
  });

  it('is the same function in the shader', () => {
    expect(HULL_CONTACT_WGSL).toContain('fn hullContactOverMirror(shade: f32, mirrored: f32) -> f32 {');
    expect(HULL_CONTACT_WGSL).toContain('return mix(shade, 1.0, clamp(mirrored, 0.0, 1.0));');
  });
});
