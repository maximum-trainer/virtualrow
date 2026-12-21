// `water-fine-ripples` — the noise ripples' CPU twin and its WGSL.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  RIPPLE_CELL_M,
  RIPPLE_FADE,
  RIPPLE_SLOPE,
  WATER_RIPPLES_WGSL,
  rippleNear,
  rippleNoise,
  rippleNoiseGrad,
  rippleSlope,
} from '../waterRipples';

// Millimetres, offset off the integer seams: no subnormal doubles.
const coord = fc.integer({ min: -500_000, max: 500_000 }).map((mm) => mm / 1000 + 0.00037);

describe('rippleNoise', () => {
  it('stays in [0, 1]', () => {
    fc.assert(fc.property(coord, coord, (x, y) => {
      const n = rippleNoise(x, y);
      expect(n).toBeGreaterThanOrEqual(0);
      expect(n).toBeLessThanOrEqual(1);
    }));
  });

  it('has the closed-form gradient: it matches finite differences', () => {
    const h = 1e-5;
    fc.assert(fc.property(coord, coord, (x, y) => {
      // Stay off the cell seams, where a one-sided difference straddles two cells.
      fc.pre(Math.abs(x - Math.round(x)) > 1e-3 && Math.abs(y - Math.round(y)) > 1e-3);
      const [gx, gy] = rippleNoiseGrad(x, y);
      expect(gx).toBeCloseTo((rippleNoise(x + h, y) - rippleNoise(x - h, y)) / (2 * h), 4);
      expect(gy).toBeCloseTo((rippleNoise(x, y + h) - rippleNoise(x, y - h)) / (2 * h), 4);
    }));
  });

  it('is continuous across a cell seam (no steps in the water)', () => {
    fc.assert(fc.property(fc.integer({ min: -100, max: 100 }), coord, (cx, y) => {
      expect(rippleNoise(cx - 1e-9, y)).toBeCloseTo(rippleNoise(cx + 1e-9, y), 6);
    }));
  });
});

describe('rippleSlope', () => {
  it('is bounded by the octaves at full strength', () => {
    fc.assert(fc.property(coord, coord, fc.double({ min: 0, max: 100, noNaN: true }), (x, z, t) => {
      // |∇n| ≤ 1.5·√2 per octave (smoothstep slope 1.5, unit corner span).
      expect(Math.hypot(...rippleSlope(x, z, t, 0, 1))).toBeLessThanOrEqual(3 * 1.5 * Math.SQRT2 + 1e-9);
    }));
  });

  it('fades every octave out once a pixel spans the largest cell', () => {
    expect(rippleSlope(3.1, 7.4, 2, RIPPLE_CELL_M, 1)).toEqual([0, 0]);
  });

  it('is not a lattice: it does not repeat over a ripple cell or a few', () => {
    const at = (x: number): number => rippleSlope(x, 0.37, 0, 0, 1)[0];
    for (const period of [RIPPLE_CELL_M, 2 * RIPPLE_CELL_M, 0.075, 0.105, 0.145]) {
      const diffs = Array.from({ length: 200 }, (_, i) => Math.abs(at(i * 0.0137) - at(i * 0.0137 + period)));
      expect(diffs.reduce((a, b) => a + b, 0) / diffs.length).toBeGreaterThan(0.05);
    }
  });

  it('drifts with time', () => {
    expect(rippleSlope(1.3, 2.7, 0, 0, 1)).not.toEqual(rippleSlope(1.3, 2.7, 4, 0, 1));
  });
});

describe('rippleNear', () => {
  it('is whole close in and gone past the fade', () => {
    expect(rippleNear(RIPPLE_FADE.near)).toBe(1);
    expect(rippleNear(RIPPLE_FADE.far)).toBe(0);
    expect(rippleNear((RIPPLE_FADE.near + RIPPLE_FADE.far) / 2)).toBeCloseTo(0.5, 9);
  });
});

describe('WATER_RIPPLES_WGSL', () => {
  it('writes the same constants and gradient the CPU twin uses', () => {
    expect(WATER_RIPPLES_WGSL).toContain('fn waterRippleNoise(p: vec2<f32>, t: f32, footprint: f32, scale: f32) -> vec2<f32>');
    expect(WATER_RIPPLES_WGSL).toContain(`var cell = ${RIPPLE_CELL_M.toFixed(6)};`);
    expect(WATER_RIPPLES_WGSL).toContain(`const WATER_RIPPLE_SLOPE: f32 = ${RIPPLE_SLOPE.toFixed(6)};`);
    expect(WATER_RIPPLES_WGSL).toContain('return vec2<f32>(du.x * ((b - a) + k * u.y), du.y * ((d - a) + k * u.x));');
    expect(WATER_RIPPLES_WGSL).toContain('g = g + (transpose(rot) * rippleNoiseGrad(q)) * fade;');
  });

  it('names nothing the water module already declares', async () => {
    const { readFileSync } = await import('node:fs');
    const water = readFileSync('src/lib/renderer/passes/water.wgsl', 'utf8');
    for (const name of WATER_RIPPLES_WGSL.matchAll(/fn (\w+)\(|const (\w+):/g)) {
      const id = name[1] ?? name[2]!;
      expect(water).not.toMatch(new RegExp(`(fn|const) ${id}\\b`));
    }
  });
});
