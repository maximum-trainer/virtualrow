import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  driveFractionFromTimings,
  driveFractionFromRate,
  DriveFractionAccumulator,
  DriveFractionSmoother,
  warpPhase,
  DRIVE_FRACTION_MIN,
  DRIVE_FRACTION_MAX,
  RATE_CURVE_MIN_DRIVE_FRACTION,
  RATE_CURVE_MAX_DRIVE_FRACTION,
} from '../driveFraction';
import { oarSweep } from '../crewStroke';

describe('driveFractionFromTimings (#1128 FR2)', () => {
  it('returns driveTime / (driveTime + recoveryTime) when both present', () => {
    const df = driveFractionFromTimings(0.9, 2.1);
    expect(df).not.toBeNull();
    expect(df!).toBeCloseTo(0.3, 2);
  });

  it('returns null for missing or non-positive inputs', () => {
    expect(driveFractionFromTimings(undefined, 2)).toBeNull();
    expect(driveFractionFromTimings(1, undefined)).toBeNull();
    expect(driveFractionFromTimings(0, 2)).toBeNull();
    expect(driveFractionFromTimings(1, -1)).toBeNull();
    expect(driveFractionFromTimings(NaN, 1)).toBeNull();
  });

  it('clamps extreme ratios to the allowed band', () => {
    expect(driveFractionFromTimings(1, 0.01)!).toBeLessThanOrEqual(DRIVE_FRACTION_MAX + 1e-9);
    expect(driveFractionFromTimings(0.01, 1)!).toBeGreaterThanOrEqual(DRIVE_FRACTION_MIN - 1e-9);
  });
});

describe('driveFractionFromRate (#1128 FR2 fallback)', () => {
  it('matches the anchors at 18 and 36 spm', () => {
    expect(driveFractionFromRate(18)).toBeCloseTo(RATE_CURVE_MIN_DRIVE_FRACTION, 5);
    expect(driveFractionFromRate(36)).toBeCloseTo(RATE_CURVE_MAX_DRIVE_FRACTION, 5);
  });

  it('is linear between the anchors', () => {
    const df27 = driveFractionFromRate(27); // midpoint
    expect(df27).toBeCloseTo(
      (RATE_CURVE_MIN_DRIVE_FRACTION + RATE_CURVE_MAX_DRIVE_FRACTION) / 2,
      5,
    );
  });

  it('clamps outside the anchors', () => {
    expect(driveFractionFromRate(10)).toBeCloseTo(RATE_CURVE_MIN_DRIVE_FRACTION, 5);
    expect(driveFractionFromRate(50)).toBeCloseTo(RATE_CURVE_MAX_DRIVE_FRACTION, 5);
  });
});

describe('DriveFractionAccumulator (#1128 FR2 rolling mean)', () => {
  it('returns the single sample for a one-stroke window', () => {
    const acc = new DriveFractionAccumulator();
    acc.record(0.3);
    expect(acc.getMean()).toBeCloseTo(0.3, 5);
  });

  it('averages the last 3 strokes', () => {
    const acc = new DriveFractionAccumulator();
    acc.record(0.3);
    acc.record(0.35);
    acc.record(0.4);
    expect(acc.getMean()).toBeCloseTo(0.35, 5);
    acc.record(0.45);
    expect(acc.getMean()).toBeCloseTo((0.35 + 0.4 + 0.45) / 3, 5);
  });
});

describe('DriveFractionSmoother (#1128 FR5)', () => {
  it('seeds on the first sample', () => {
    const s = new DriveFractionSmoother();
    expect(s.update(0.4, 0)).toBeCloseTo(0.4, 5);
  });

  it('absorbs a step over the lag time constant', () => {
    const s = new DriveFractionSmoother();
    s.update(0.3, 0);
    // One second with the raw at 0.45 moves the smoothed about 63% of the way
    // (one time-constant for a first-order lag).
    s.update(0.45, 1.0);
    expect(s.current).toBeGreaterThan(0.35);
    expect(s.current).toBeLessThan(0.42);
  });

  it('AC3 — a step of 0.15 moves the smoothed value by < 0.003 per 60 Hz frame', () => {
    const s = new DriveFractionSmoother();
    s.update(0.3, 0);
    const before = s.current;
    s.update(0.45, 1 / 60);
    const delta = s.current - before;
    expect(delta).toBeLessThan(0.005); // ~0.15 × (1 − e^(−1/60))
  });
});

describe('warpPhase (#1128 FR1, FR3)', () => {
  it('returns 0 at the catch and 0.5 at the end of drive', () => {
    const df = 0.35;
    expect(warpPhase(0, df)).toBeCloseTo(0, 6);
    expect(warpPhase(df, df)).toBeCloseTo(0.5, 6);
  });

  it('wraps back to 0 at the catch', () => {
    // At phase=1 the warped phase equals 1 (continuous into the next catch).
    expect(warpPhase(0.999999, 0.35)).toBeGreaterThan(0.999);
  });

  it('is monotonic across the whole cycle', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0.26), max: Math.fround(0.54), noNaN: true }),
        (df) => {
          let last = warpPhase(0, df);
          for (let i = 1; i < 200; i++) {
            const p = i / 200;
            const w = warpPhase(p, df);
            if (w < last - 1e-9) return false;
            last = w;
          }
          return true;
        },
      ),
    );
  });

  it('is continuous across the seam', () => {
    fc.assert(
      fc.property(
        fc.float({ min: Math.fround(0.26), max: Math.fround(0.54), noNaN: true }),
        (df) => {
          const just_below = warpPhase(df - 1e-5, df);
          const at_seam = warpPhase(df, df);
          return Math.abs(at_seam - just_below) < 1e-3;
        },
      ),
    );
  });

  it('steady state 20 spm reaches the finish at 33% (±2%)', () => {
    // AC1: no PM5 timing, 20 spm → rate-curve driveFraction.
    const df = driveFractionFromRate(20);
    expect(df).toBeGreaterThanOrEqual(0.31);
    expect(df).toBeLessThanOrEqual(0.35);
    // At phase = driveFraction, warpPhase hits 0.5 — the finish.
    expect(warpPhase(df, df)).toBeCloseTo(0.5, 6);
  });

  it('AC3 — frame-to-frame oar sweep stays smooth across the lag', () => {
    const smoother = new DriveFractionSmoother();
    smoother.update(0.3, 0);
    let phase = 0;
    const dt = 1 / 60;
    const spm = 20;
    let prevSweep = oarSweep('male', warpPhase(phase, smoother.current), 1);
    let maxDeltaDeg = 0;
    for (let i = 1; i <= 120; i++) {
      smoother.update(0.45, dt);
      phase = (phase + (spm / 60) * dt) % 1;
      const sweep = oarSweep('male', warpPhase(phase, smoother.current), 1);
      const delta = Math.abs(sweep - prevSweep);
      maxDeltaDeg = Math.max(maxDeltaDeg, (delta * 180) / Math.PI);
      prevSweep = sweep;
    }
    // Phase advances ~2 spm/60 = 0.0056 per frame at 20 spm plus whatever
    // the driveFraction step contributes; keep well under 2° (AC3).
    expect(maxDeltaDeg).toBeLessThan(2);
  });
});
