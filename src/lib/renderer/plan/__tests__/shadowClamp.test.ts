/**
 * #1135 RV-16 FR3 — shadow clamp and grazing fade laws.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  MAX_SHADOW_ON_WATER_METERS,
  SHADOW_GRAZING_N_DOT_L_FULL,
  SHADOW_GRAZING_N_DOT_L_MIN,
  shadowCasterInCascade,
  shadowFitsOnWater,
  shadowOnWaterStrength,
} from '../shadowClamp';

describe('shadowOnWaterStrength', () => {
  it('is zero for a surface facing away from the sun', () => {
    expect(shadowOnWaterStrength(-0.1)).toBe(0);
    expect(shadowOnWaterStrength(0)).toBe(0);
  });

  it('is zero up to and including the grazing threshold', () => {
    expect(shadowOnWaterStrength(SHADOW_GRAZING_N_DOT_L_MIN)).toBe(0);
  });

  it('reaches full strength above the upper threshold', () => {
    expect(shadowOnWaterStrength(SHADOW_GRAZING_N_DOT_L_FULL)).toBe(1);
    expect(shadowOnWaterStrength(0.9)).toBe(1);
  });

  it('is monotonically non-decreasing in nDotL', () => {
    fc.assert(
      fc.property(
        fc.float({ min: 0, max: 1, noNaN: true }),
        fc.float({ min: 0, max: 1, noNaN: true }),
        (a, b) => {
          const lo = Math.min(a, b);
          const hi = Math.max(a, b);
          return shadowOnWaterStrength(lo) <= shadowOnWaterStrength(hi) + 1e-9;
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('shadowCasterInCascade', () => {
  it('drops a caster past the cascade far plane', () => {
    expect(shadowCasterInCascade(80, 50)).toBe(false);
  });

  it('keeps a caster inside the cascade', () => {
    expect(shadowCasterInCascade(40, 50)).toBe(true);
  });

  it('includes the exact edge', () => {
    expect(shadowCasterInCascade(50, 50)).toBe(true);
  });
});

describe('shadowFitsOnWater', () => {
  it('a tall caster at a grazing sun produces a too-long shadow', () => {
    // 2 m caster, sun elevation ~ arcsin(0.05) ≈ 2.87° -> projected length ≈ 40 m (ok)
    expect(shadowFitsOnWater(2, 0.05)).toBe(true);
    // 2 m caster, sun elevation ~ arcsin(0.03) ≈ 1.72° -> projected ≈ 67 m (over)
    expect(shadowFitsOnWater(2, 0.03)).toBe(false);
  });

  it('is vacuously true when the sun is below the horizon', () => {
    expect(shadowFitsOnWater(10, 0)).toBe(true);
    expect(shadowFitsOnWater(10, -0.3)).toBe(true);
  });

  it('a short caster is fine even at a shallow angle', () => {
    expect(shadowFitsOnWater(0.5, 0.05)).toBe(true);
  });

  it('cap value is 60 m', () => {
    expect(MAX_SHADOW_ON_WATER_METERS).toBe(60);
  });
});
