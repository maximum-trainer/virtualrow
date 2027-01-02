import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  concept2Vo2max,
  estimateVo2max,
  heartRateBlockVo2max,
  rowingOxygenCost,
  vo2ShareFromHrShare,
  VO2MAX_RANGE,
  type Vo2maxInputs,
} from '../lib/domain/vo2max';
import type { WorkBlock } from '../lib/domain/workBlocks';

/** #1761 D1 — Concept2 formula, or heart rate vs power when a strap and max HR allow. */

const block = (seconds: number, extra: Partial<WorkBlock> = {}): WorkBlock => ({
  index: 0,
  seconds,
  meanPower: null,
  meanHeartRate: null,
  heartRateCoverage: 0,
  ...extra,
});

const man: Vo2maxInputs = { weightKg: 80, sex: 'M', trainingLevel: 'high', maxHr: null };

describe('concept2Vo2max (matches concept2.com calculator code)', () => {
  // The calculator computes 1000 × (a − b × minutes) / kg and shows 2 decimals.
  it.each([
    // seconds, kg, sex, level, expected
    [420, 80, 'M', 'high', 65.0], // 7:00, >75 kg: (15.7 − 10.5) × 1000 / 80
    [420, 70, 'M', 'high', 65.71], // ≤75 kg: (15.1 − 10.5) × 1000 / 70
    [480, 60, 'F', 'high', 43.33], // ≤61.36 kg: (14.6 − 12) × 1000 / 60
    [480, 65, 'F', 'high', 44.62], // >61.36 kg: (14.9 − 12)
    [480, 80, 'M', 'low', 43.75], // (10.7 − 7.2) × 1000 / 80
    [540, 65, 'F', 'low', 29.08], // (10.26 − 8.37) × 1000 / 65
  ] as const)('%d s, %d kg, %s, %s → %f', (s, kg, sex, level, expected) => {
    expect(concept2Vo2max(s, kg, sex, level)).toBeCloseTo(expected, 1);
  });

  it('is faster-is-higher and heavier-is-lower', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 330, max: 600 }),
        fc.integer({ min: 1, max: 60 }),
        fc.double({ min: 45, max: 120, noNaN: true }),
        fc.constantFrom('M' as const, 'F' as const),
        fc.constantFrom('high' as const, 'low' as const),
        (s, faster, kg, sex, level) => {
          expect(concept2Vo2max(s - faster, kg, sex, level)).toBeGreaterThan(concept2Vo2max(s, kg, sex, level));
        },
      ),
    );
  });
});

describe('heart-rate method', () => {
  it('uses the rowing oxygen cost and Swain %HRmax relation', () => {
    expect(rowingOxygenCost(200, 'M')).toBeCloseTo(3.3928, 4);
    expect(rowingOxygenCost(200, 'F')).toBeCloseTo(3.2252, 4);
    expect(vo2ShareFromHrShare(1)).toBeCloseTo(0.984375, 6); // (100 − 37) / 0.64 / 100
    // 200 W at 150 of 190 bpm, 80 kg man.
    const v = heartRateBlockVo2max(block(480, { meanPower: 200, meanHeartRate: 150, heartRateCoverage: 1 }), 80, 'M', 190);
    const share = (150 / 190) * 100;
    expect(v).toBeCloseTo((3.3928 * 1000) / 80 / ((share - 37) / 64), 3);
  });

  it('refuses a block with thin HR coverage or HR outside 60–95 % of max', () => {
    const b = { meanPower: 200, meanHeartRate: 150, heartRateCoverage: 1 };
    expect(heartRateBlockVo2max(block(480, { ...b, heartRateCoverage: 0.5 }), 80, 'M', 190)).toBeNull();
    expect(heartRateBlockVo2max(block(480, { ...b, meanHeartRate: 100 }), 80, 'M', 190)).toBeNull();
    expect(heartRateBlockVo2max(block(480, { ...b, meanHeartRate: 185 }), 80, 'M', 190)).toBeNull();
  });

  it('is higher for more power at the same heart rate', () => {
    fc.assert(
      fc.property(fc.integer({ min: 80, max: 400 }), fc.integer({ min: 1, max: 100 }), fc.integer({ min: 125, max: 170 }), (w, more, hr) => {
        const at = (p: number) =>
          heartRateBlockVo2max(block(480, { meanPower: p, meanHeartRate: hr, heartRateCoverage: 1 }), 80, 'M', 185);
        expect(at(w + more)!).toBeGreaterThan(at(w)!);
      }),
    );
  });
});

describe('estimateVo2max', () => {
  it('averages the blocks (D5): 7:00 then 7:20 at 80 kg, high', () => {
    const r = estimateVo2max([block(420), block(440)], man);
    expect(r).toMatchObject({ method: 'concept2' });
    if (typeof r === 'string') throw new Error(r);
    expect(r.blocks[0]).toBeCloseTo(65, 6);
    expect(r.blocks[1]).toBeCloseTo(((15.7 - 1.5 * (440 / 60)) * 1000) / 80, 6);
    expect(r.vo2max).toBeCloseTo((r.blocks[0]! + r.blocks[1]!) / 2, 9);
  });

  it('uses heart rate on the blocks that qualify when max HR is known (D1, fix 2027-01-02)', () => {
    const hr = { meanPower: 200, meanHeartRate: 150, heartRateCoverage: 1 };
    expect(estimateVo2max([block(480, hr), block(480, hr)], { ...man, maxHr: 190 })).toMatchObject({ method: 'heart-rate' });
    const partial = estimateVo2max([block(480, hr), block(480)], { ...man, maxHr: 190 });
    expect(partial).toMatchObject({ method: 'heart-rate' });
    if (typeof partial === 'string') throw new Error(partial);
    expect(partial.blocks).toHaveLength(1);
    expect(estimateVo2max([block(480, hr)], man)).toMatchObject({ method: 'concept2' });
  });

  it('keeps a warm-up block under 60 % of max HR from sinking the heart-rate method', () => {
    const warmUp = block(685, { meanPower: 70, meanHeartRate: 107, heartRateCoverage: 1 });
    const steady = block(665, { meanPower: 76, meanHeartRate: 120, heartRateCoverage: 1 });
    const r = estimateVo2max([warmUp, steady], { ...man, trainingLevel: 'low', weightKg: 80.9, maxHr: 184 });
    expect(r).toMatchObject({ method: 'heart-rate' });
    if (typeof r === 'string') throw new Error(r);
    expect(r.vo2max).toBeGreaterThan(40);
  });

  it('gives no number, not the Concept2 floor, when heart rate shows an easy row', () => {
    const easy = block(700, { meanPower: 70, meanHeartRate: 100, heartRateCoverage: 1 });
    expect(estimateVo2max([easy, easy], { ...man, maxHr: 184 })).toBe('easy-effort');
  });

  it('falls back to Concept2 when every block is above the heart-rate range (a flat-out piece)', () => {
    const flatOut = block(420, { meanPower: 380, meanHeartRate: 182, heartRateCoverage: 1 });
    expect(estimateVo2max([flatOut], { ...man, maxHr: 185 })).toMatchObject({ method: 'concept2' });
  });

  it('says why there is no estimate', () => {
    expect(estimateVo2max([], man)).toBe('no-full-block');
    expect(estimateVo2max([block(420)], { ...man, weightKg: null })).toBe('missing-weight');
    expect(estimateVo2max([block(420)], { ...man, sex: null })).toBe('missing-sex');
  });

  it('always lands inside the physiological range, never NaN', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 1, max: 5000, noNaN: true }), { minLength: 1, maxLength: 10 }),
        fc.double({ min: 25, max: 250, noNaN: true }),
        (secs, kg) => {
          const r = estimateVo2max(secs.map((s) => block(s)), { ...man, weightKg: kg });
          if (typeof r === 'string') throw new Error(r);
          expect(r.vo2max).toBeGreaterThanOrEqual(VO2MAX_RANGE.min);
          expect(r.vo2max).toBeLessThanOrEqual(VO2MAX_RANGE.max);
        },
      ),
    );
  });
});
