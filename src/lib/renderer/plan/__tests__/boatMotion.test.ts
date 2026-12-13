import { describe, it, expect } from 'vitest';
import {
  surgeSpeedFraction,
  surgePositionOffset,
  boatPitchRadians,
  boatBalanceRollRadians,
  boatYawRadians,
  boatTrimRadians,
  SURGE_PEAK_FRACTION,
  SURGE_TROUGH_FRACTION,
  BOAT_PITCH_MAX_RAD,
  BOAT_BALANCE_ROLL_MAX_RAD,
  BOAT_YAW_MAX_RAD,
  BOAT_MAX_ROLL_RAD,
} from '../boatMotion';

describe('surgeSpeedFraction (#1130 FR1)', () => {
  it('is 0 when amplitude is 0 (boat at rest)', () => {
    for (let p = 0; p < 1; p += 0.1) {
      expect(surgeSpeedFraction(p, 0)).toBeCloseTo(0, 10);
    }
  });

  it('AC — max/min ratio of the speed is between 1.3 and 1.6 over a stroke', () => {
    // At steady 1.0 m/s mean, instantaneous speed is 1 + surge. The ratio
    // (1 + max surge) / (1 + min surge) sits between 1.3 and 1.6 for the
    // ±15 / −20 % defaults.
    let maxFrac = -Infinity;
    let minFrac = Infinity;
    for (let i = 0; i < 1000; i++) {
      const f = surgeSpeedFraction(i / 1000, 1);
      if (f > maxFrac) maxFrac = f;
      if (f < minFrac) minFrac = f;
    }
    const ratio = (1 + maxFrac) / (1 + minFrac);
    expect(ratio).toBeGreaterThanOrEqual(1.3);
    expect(ratio).toBeLessThanOrEqual(1.6);
  });

  it('dips at the catch (phase 0) and peaks after the finish', () => {
    // Trough near phase 0 (catch).
    expect(surgeSpeedFraction(0, 1)).toBeLessThan(0);
    // Peak somewhere in [0.4, 0.6] (after the finish, early recovery).
    const atHalf = surgeSpeedFraction(0.5, 1);
    expect(atHalf).toBeGreaterThan(0);
  });

  it('respects the ±peak/trough fractions', () => {
    let maxFrac = -Infinity;
    let minFrac = Infinity;
    for (let i = 0; i < 1000; i++) {
      const f = surgeSpeedFraction(i / 1000, 1);
      if (f > maxFrac) maxFrac = f;
      if (f < minFrac) minFrac = f;
    }
    // The mixed-harmonic shape peaks slightly above the single-cosine
    // amplitude; keep the test loose enough to not care about the exact
    // overshoot while still bounding it from both sides.
    expect(maxFrac).toBeLessThanOrEqual(SURGE_PEAK_FRACTION + 0.06);
    expect(minFrac).toBeGreaterThanOrEqual(-SURGE_TROUGH_FRACTION - 0.06);
  });
});

describe('surgePositionOffset (#1130 FR1, AC1)', () => {
  it('AC — averages to 0 (±0.05) over 10 whole strokes', () => {
    // Sample 10 whole cycles; the mean should be 0 to within the AC
    // tolerance.
    let sum = 0;
    const N = 10_000;
    for (let i = 0; i < N; i++) {
      const phase = (i / N) * 10 - Math.floor((i / N) * 10);
      sum += surgePositionOffset(phase, 1);
    }
    const mean = sum / N;
    expect(Math.abs(mean)).toBeLessThan(0.05);
  });

  it('is 0 when amplitude is 0', () => {
    expect(surgePositionOffset(0.3, 0)).toBe(0);
  });
});

describe('boatPitchRadians (#1130 FR3)', () => {
  it('stays within ±BOAT_PITCH_MAX_RAD', () => {
    for (let p = 0; p < 1; p += 0.01) {
      const pitch = boatPitchRadians(p, 1);
      expect(Math.abs(pitch)).toBeLessThanOrEqual(BOAT_PITCH_MAX_RAD + 1e-9);
    }
  });

  it('is in phase with the surge (dip at the catch, lift at the finish)', () => {
    expect(boatPitchRadians(0, 1)).toBeLessThan(0);
    expect(boatPitchRadians(0.5, 1)).toBeGreaterThan(0);
  });
});

describe('boatBalanceRollRadians (#1130 FR4)', () => {
  it('stays within ±BOAT_BALANCE_ROLL_MAX_RAD', () => {
    for (let p = 0; p < 1; p += 0.01) {
      const r = boatBalanceRollRadians(p, 1);
      expect(Math.abs(r)).toBeLessThanOrEqual(BOAT_BALANCE_ROLL_MAX_RAD + 1e-9);
    }
  });

  it('is deterministic (same phase → same value)', () => {
    expect(boatBalanceRollRadians(0.3, 1)).toBe(boatBalanceRollRadians(0.3, 1));
  });

  it('is zero-mean over the stroke', () => {
    let sum = 0;
    const N = 1000;
    for (let i = 0; i < N; i++) sum += boatBalanceRollRadians(i / N, 1);
    expect(Math.abs(sum / N)).toBeLessThan(1e-9);
  });
});

describe('boatYawRadians (#1130 FR6, AC4)', () => {
  it('AC — yaw within ±0.3° at curvature 0.01 rad/m', () => {
    const yaw = boatYawRadians(0.01, 1);
    expect(Math.abs(yaw)).toBeLessThanOrEqual(BOAT_YAW_MAX_RAD + 1e-9);
    expect(yaw).not.toBe(0);
  });

  it('is 0 on a straight course', () => {
    expect(boatYawRadians(0, 1)).toBe(0);
  });

  it('signs with curvature', () => {
    expect(Math.sign(boatYawRadians(0.01, 1))).toBe(Math.sign(0.01));
    expect(Math.sign(boatYawRadians(-0.01, 1))).toBe(Math.sign(-0.01));
  });

  it('caps at ±BOAT_YAW_MAX_RAD for a sharp bend', () => {
    expect(Math.abs(boatYawRadians(1, 1))).toBeCloseTo(BOAT_YAW_MAX_RAD, 6);
  });

  it('BOAT_MAX_ROLL_RAD caps turn-induced roll to 2° (#1130 FR4)', () => {
    expect(BOAT_MAX_ROLL_RAD).toBeCloseTo((2 * Math.PI) / 180, 9);
  });
});

describe('boatTrimRadians (#1130 FR7)', () => {
  it('is 0 at rest', () => {
    expect(boatTrimRadians(0.3, 0)).toBeCloseTo(0, 10);
  });

  it('peaks near the catch (frontstops) and troughs on the drive', () => {
    expect(boatTrimRadians(0, 1)).toBeGreaterThan(0);
    expect(boatTrimRadians(0.5, 1)).toBeLessThan(0);
  });
});
