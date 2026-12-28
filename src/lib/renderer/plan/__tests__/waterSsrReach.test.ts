import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { SSR_STEPS, SSR_REACH_FADE_FROM, WATER_SSR_WGSL, ssrStepWeight } from '../waterSsr';

// `water-ssr-reach` — the march's hit weight fell linearly over all its
// steps, so a bank or a bridge pillar, which the reflected ray reaches only
// after many growing steps, mirrored at a third to a half of its strength
// and the sky's streaks showed through (reports/gfx/rf1-rf3). The fade only
// has to hide the march running out: full weight until its last quarter.
describe('ssrStepWeight (water-ssr-reach)', () => {
  it('is the old linear fade without the flag', () => {
    for (let i = 0; i < SSR_STEPS; i += 1) expect(ssrStepWeight(i, false)).toBeCloseTo(1 - i / SSR_STEPS, 12);
  });

  it('keeps full weight through the first three quarters of the march with it', () => {
    expect(SSR_REACH_FADE_FROM).toBe(0.75);
    for (let i = 0; i + 1 <= SSR_STEPS * SSR_REACH_FADE_FROM; i += 1) expect(ssrStepWeight(i, true)).toBe(1);
  });

  it('fades to nothing at the last step, so a march running out leaves no edge', () => {
    expect(ssrStepWeight(SSR_STEPS - 1, true)).toBe(0);
  });

  it('never weighs a hit less than the linear fade did, and never rises along the march', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: SSR_STEPS - 2 }), (i) => {
        expect(ssrStepWeight(i, true)).toBeGreaterThanOrEqual(ssrStepWeight(i, false) - 1e-12);
        expect(ssrStepWeight(i + 1, true)).toBeLessThanOrEqual(ssrStepWeight(i, true));
      }),
    );
  });

  it('uses the same weight in the tight shader twin, behind the flag', () => {
    expect(WATER_SSR_WGSL).toContain(
      'let w = clamp(edge, 0.0, 1.0) * select(1.0 - f32(i) / f32(SSR_STEPS), 1.0 - smoothstep(SSR_REACH_FADE_FROM, 1.0, f32(i + 1u) / f32(SSR_STEPS)), WATER_SSR_REACH);',
    );
  });
});

describe('the water-ssr-reach flag', () => {
  it('compiles into the water pass, off when omitted', async () => {
    const { waterFeatureWgsl } = await import('../../passes/water');
    const { DEFAULT_GRAPHICS_FEATURES, applyGraphicsFeatureSpec } = await import('../../../scene/graphicsFeatures');
    expect(waterFeatureWgsl(undefined)).toContain('const WATER_SSR_REACH: bool = false;\n');
    expect(waterFeatureWgsl(applyGraphicsFeatureSpec(DEFAULT_GRAPHICS_FEATURES, 'water-ssr-reach').flags)).toContain(
      'const WATER_SSR_REACH: bool = true;\n',
    );
  });
});
