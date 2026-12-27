// `water-fine-ripples` — the noise ripples' CPU twin and its WGSL.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  RIPPLE_CELL_M,
  RIPPLE_OCTAVES,
  RIPPLE_OCTAVE_SHRINK,
  RIPPLE_FADE,
  RIPPLE_SLOPE,
  WATER_RIPPLES_WGSL,
  rippleNear,
  rippleNoise,
  rippleNoiseGrad,
  rippleHash,
  rippleHeight,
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
    expect(WATER_RIPPLES_WGSL).toContain('var og = rippleNoiseGrad(q);');
    expect(WATER_RIPPLES_WGSL).toContain('g = g + (transpose(rot) * og) * fade;');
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

// `water-crest-ripples` — value-noise slopes are round, so near water read as
// soft blobs (roadmap: soft near water, probed). Ridged noise, 0.5 − |n − 0.5|
// per octave, has a crease along every n = 0.5 line: sharp crests between
// broad troughs, the slope flipping sign across them.
describe('rippleSlope with crests', () => {
  const footprint = fc.double({ min: 0, max: 0.2, noNaN: true });
  const time = fc.double({ min: 0, max: 100, noNaN: true });
  const h = 1e-6;
  const matchesHeight = (crest: boolean) => (x: number, z: number, t: number, fp: number) => {
    const [gx, gz] = rippleSlope(x, z, t, fp, 1, crest);
    // Each octave's height is scaled by its cell, so its gradient is the
    // cell-relative slope rippleSlope sums. A crest is a crease: where one
    // falls between the two samples the slope is one-sided, so a forward or
    // backward difference may match where the central one cannot (a seed
    // missed by 1e-11, 2026-12-23).
    const close = (g: number, at: (d: number) => number): boolean => {
      const c = at(0);
      return [(at(h) - at(-h)) / (2 * h), (at(h) - c) / h, (c - at(-h)) / h].some((d) => Math.abs(g - d) < 1e-3 * (1 + Math.abs(d)));
    };
    expect(close(gx, (d) => rippleHeight(x + d, z, t, fp, crest))).toBe(true);
    expect(close(gz, (d) => rippleHeight(x, z + d, t, fp, crest))).toBe(true);
  };

  it('is the gradient of the height, round or crested', () => {
    fc.assert(fc.property(coord, coord, time, footprint, matchesHeight(false)), { numRuns: 200 });
    fc.assert(fc.property(coord, coord, time, footprint, matchesHeight(true)), { numRuns: 200 });
  });

  it('keeps the round slope when crests are off (the default)', () => {
    expect(rippleSlope(1.3, 2.7, 4, 0.01, 1)).toEqual(rippleSlope(1.3, 2.7, 4, 0.01, 1, false));
  });

  it('crests: the height peaks in a crease, the slope flips across it', () => {
    // Walk along x at one z: the crested height has local maxima where the
    // slope jumps from rising to falling by more than a smooth curve could.
    let jumps = 0;
    const step = 0.002;
    for (let x = 0; x < 4; x += step) {
      const a = rippleSlope(x, 0.5, 0, 0, 1, true)[0];
      const b = rippleSlope(x + step, 0.5, 0, 0, 1, true)[0];
      if (a > 0.5 && b < -0.5) jumps += 1;
    }
    expect(jumps).toBeGreaterThan(5);
    let roundJumps = 0;
    for (let x = 0; x < 4; x += step) {
      const a = rippleSlope(x, 0.5, 0, 0, 1)[0];
      const b = rippleSlope(x + step, 0.5, 0, 0, 1)[0];
      if (a > 0.5 && b < -0.5) roundJumps += 1;
    }
    expect(roundJumps).toBe(0);
  });

  it('the WGSL twin turns each octave by the same sign when WATER_CREST_RIPPLES is on', () => {
    expect(WATER_RIPPLES_WGSL).toContain('fn rippleNoiseValue(p: vec2<f32>) -> f32');
    expect(WATER_RIPPLES_WGSL).toContain('if (WATER_CREST_RIPPLES) {');
    expect(WATER_RIPPLES_WGSL).toContain('og = og * -sign(rippleNoiseValue(q) - 0.5);');
  });
});

// The sine hash breaks down at large arguments: a GPU's f32 sin of a few
// million turns correlated along lines, and out at the course (cells near
// 7,000) the crests showed straight streaks and sawtooth edges (hs1). The
// cell is wrapped to [0, 289) before it is hashed.
describe('rippleHash wraps the cell', () => {
  const cell = fc.integer({ min: -100_000, max: 100_000 });
  it('repeats every 289 cells, so the sine never sees a large argument', () => {
    fc.assert(fc.property(cell, cell, (x, y) => {
      expect(rippleHash(x + 289, y)).toBe(rippleHash(x, y));
      expect(rippleHash(x, y - 289)).toBe(rippleHash(x, y));
    }));
  });

  it('the WGSL twin wraps the same way', () => {
    expect(WATER_RIPPLES_WGSL).toContain('let w = c - 289.0 * floor(c / 289.0);');
    expect(WATER_RIPPLES_WGSL).toContain('return fract(sin(dot(w, vec2<f32>(127.1, 311.7))) * 43758.5453);');
  });
});

describe('waterRippleNoise early-outs (phone cost)', () => {
  const smooth = (a: number, b: number, x: number) => {
    const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const fadeAt = (octave: number, footprint: number) => {
    const cell = RIPPLE_CELL_M * RIPPLE_OCTAVE_SHRINK ** octave;
    return 1 - smooth(cell / 4, cell / 1.5, footprint);
  };

  it('fades each octave no less than the one before, so a zero fade ends the loop exactly', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 2, noNaN: true }), (footprint) => {
        for (let i = 1; i < RIPPLE_OCTAVES; i += 1) expect(fadeAt(i, footprint)).toBeLessThanOrEqual(fadeAt(i - 1, footprint) + 1e-12);
      }),
    );
  });

  it('skips the noise where it adds nothing: no scale, or an octave faded out', () => {
    expect(WATER_RIPPLES_WGSL).toContain('if (scale <= 0.0) {\n    return vec2<f32>(0.0, 0.0);\n  }');
    const loop = WATER_RIPPLES_WGSL.slice(WATER_RIPPLES_WGSL.indexOf('for (var i = 0;'));
    expect(loop.indexOf('if (fade <= 0.0) {\n      break;\n    }')).toBeGreaterThan(0);
    expect(loop.indexOf('if (fade <= 0.0)')).toBeLessThan(loop.indexOf('rippleNoiseGrad(q)'));
  });
});
