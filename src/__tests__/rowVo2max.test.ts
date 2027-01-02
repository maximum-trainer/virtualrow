import { describe, it, expect } from 'vitest';
import { rowVo2max, vo2maxInputs, vo2maxActivityEstimate, VO2MAX_FIELD } from '../lib/domain/rowVo2max';
import { EMPTY_HEART_RATE_PROFILE } from '../lib/domain/heartRateZones';
import type { ActivitySample } from '../lib/types/index';

/** #1761 — a row's VO2max end to end in the domain (D1, D3, D5). */

const steadyRow = (metres: number, secondsPer2k: number, extra: Partial<ActivitySample> = {}) => {
  const mps = 2000 / secondsPer2k;
  const duration = Math.round(metres / mps);
  const samples = Array.from({ length: duration + 1 }, (_, t) => ({ t, distance: Math.min(metres, t * mps), ...extra }));
  return { distance: metres, duration, samples };
};

const profile = { ...EMPTY_HEART_RATE_PROFILE, weightKg: 80, sex: 'M' as const, trainingLevel: 'high' as const };

describe('vo2maxInputs (D3)', () => {
  it('prefers the intervals.icu weight and falls back to the profile', () => {
    expect(vo2maxInputs(profile, 78.5).weightKg).toBe(78.5);
    expect(vo2maxInputs(profile, null).weightKg).toBe(80);
    expect(vo2maxInputs({ maxHr: null, zones: null }, null)).toEqual({ weightKg: null, sex: null, trainingLevel: 'low', maxHr: null });
  });

  it("takes max HR from intervals.icu's zones when the profile has none (fix 2027-01-02)", () => {
    expect(vo2maxInputs({ maxHr: null, zones: [110, 127, 145, 165, 171, 176, 184] }, null).maxHr).toBe(184);
  });
});

describe('rowVo2max', () => {
  it('refuses a row under 2,000 m (AC2)', () => {
    expect(rowVo2max(steadyRow(1999, 420), vo2maxInputs(profile, null))).toEqual({ kind: 'ineligible' });
  });

  it('gives a 7:00 2k at 80 kg, highly trained, 65 ml/kg/min by the Concept2 formula', () => {
    const r = rowVo2max(steadyRow(2000, 420), vo2maxInputs(profile, null));
    expect(r.kind).toBe('estimate');
    if (r.kind !== 'estimate') return;
    expect(r.estimate.method).toBe('concept2');
    expect(r.estimate.vo2max).toBeCloseTo(65, 1);
  });

  it('averages the two full blocks of a 5 km row and ignores the last 1 km (D5)', () => {
    const r = rowVo2max(steadyRow(5000, 420), vo2maxInputs(profile, null));
    if (r.kind !== 'estimate') throw new Error(r.kind);
    expect(r.estimate.blocks).toHaveLength(2);
  });

  it('says what is missing', () => {
    expect(rowVo2max(steadyRow(2000, 420), vo2maxInputs({ maxHr: null, zones: null }, null))).toEqual({
      kind: 'unavailable',
      reason: 'missing-weight',
    });
  });

  it('switches to heart rate with a strap and max HR (D1)', () => {
    const row = steadyRow(4000, 480, { power: 200, heartRate: 150 });
    const r = rowVo2max(row, vo2maxInputs({ ...profile, maxHr: 190 }, null));
    expect(r.kind === 'estimate' && r.estimate.method).toBe('heart-rate');
  });
});

describe('vo2maxActivityEstimate (D2)', () => {
  it('names the intervals.icu field, unit and method', () => {
    expect(vo2maxActivityEstimate({ vo2max: 52.34, method: 'concept2', blocks: [52.34] })).toEqual({
      field: VO2MAX_FIELD,
      label: 'VO2max',
      value: 52.34,
      unit: 'ml/kg/min',
      decimals: 1,
      method: 'Concept2 formula',
    });
  });
});
