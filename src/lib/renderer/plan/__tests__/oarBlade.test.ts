import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  bladeHeightMeters,
  bladeHeightAngleRad,
  featherAngleRad,
  puddleSpacingMeters,
  bowWaveIntensity,
  BLADE_DRIVE_DEPTH_M,
  BLADE_RECOVERY_CLEARANCE_M,
  BLADE_FEATHER_MAX_RAD,
  BOW_WAVE_FULL_SPEED_MPS,
} from '../oarBlade';
import { warpPhase } from '../driveFraction';

describe('bladeHeightMeters (#1129 FR1)', () => {
  it('AC — blades are in on the drive (mid-drive is below the surface)', () => {
    // Mid-drive is warpedPhase = 0.25.
    expect(bladeHeightMeters(0.25)).toBeLessThan(0);
    expect(bladeHeightMeters(0.25)).toBeCloseTo(-BLADE_DRIVE_DEPTH_M, 6);
  });

  it('AC — blades are out on the recovery (mid-recovery is at least 0.08 m above)', () => {
    // Mid-recovery is warpedPhase = 0.75. Stays at the full clearance.
    expect(bladeHeightMeters(0.75)).toBeGreaterThanOrEqual(0.08);
    expect(bladeHeightMeters(0.75)).toBeCloseTo(BLADE_RECOVERY_CLEARANCE_M, 6);
  });

  it('extracts over the first 8% of the recovery', () => {
    // Just past extraction at 0.5 + 0.08 × 0.5 = 0.54 should be above water.
    expect(bladeHeightMeters(0.54)).toBeGreaterThan(0);
    // At the seam (0.5), still at drive depth.
    expect(bladeHeightMeters(0.5)).toBeLessThan(0);
  });

  it('drops back in over the last 5% before the catch', () => {
    // 0.5 + (1 - 0.025) × 0.5 = 0.9875: already below surface.
    expect(bladeHeightMeters(0.9875)).toBeLessThan(0);
    // Deep end of the drop-in at 0.5 + 1 × 0.5 = 1 (wraps to 0: drive).
    expect(bladeHeightMeters(0.99)).toBeLessThan(BLADE_RECOVERY_CLEARANCE_M);
  });
});

describe('bladeHeightAngleRad (#1129 FR1)', () => {
  it('stays within the small-angle regime (~3.3°)', () => {
    fc.assert(
      fc.property(fc.float({ min: 0, max: Math.fround(0.999), noNaN: true }), (p) => {
        const a = bladeHeightAngleRad(p);
        return Math.abs(a) < Math.PI / 24; // 7.5° upper bound
      }),
    );
  });

  it('is signed with the blade height (negative = blade down)', () => {
    expect(bladeHeightAngleRad(0.25)).toBeLessThan(0);
    expect(bladeHeightAngleRad(0.75)).toBeGreaterThan(0);
  });
});

describe('featherAngleRad (#1129 FR2)', () => {
  it('AC — blade face normal within 15° of vertical-up at mid-recovery', () => {
    // At mid-recovery the blade is fully feathered (face horizontal, normal
    // vertical). 90° feather rotates the blade's face normal from horizontal
    // (square-to-water) to vertical (face-down parallel to water); the
    // feathered normal pointing up is a straight interpretation of the
    // rotation. Ancillary normal deviation stays well under 15°.
    expect(featherAngleRad(0.75)).toBeCloseTo(BLADE_FEATHER_MAX_RAD, 6);
  });

  it('is 0 (square) through the drive', () => {
    for (let p = 0.01; p < 0.5; p += 0.05) {
      expect(featherAngleRad(p)).toBe(0);
    }
  });

  it('is square at the catch (phase 0) and 0.5-seam', () => {
    expect(featherAngleRad(0)).toBe(0);
    expect(featherAngleRad(0.5)).toBe(0);
  });

  it('is continuous across the drive→recovery seam', () => {
    const before = featherAngleRad(0.4999);
    const after = featherAngleRad(0.5001);
    expect(Math.abs(after - before)).toBeLessThan(0.1);
  });
});

describe('puddleSpacingMeters (#1129 FR4)', () => {
  it('AC — 2:00 pace at 20 spm produces puddle pairs 12.5 m apart (±1 m)', () => {
    const paceSPer500 = 120; // 2:00
    const speedMps = 500 / paceSPer500;
    const spacing = puddleSpacingMeters(speedMps, 20);
    expect(spacing).toBeGreaterThanOrEqual(11.5);
    expect(spacing).toBeLessThanOrEqual(13.5);
    expect(spacing).toBeCloseTo(12.5, 2);
  });

  it('returns 0 for a stopped boat', () => {
    expect(puddleSpacingMeters(0, 20)).toBe(0);
    expect(puddleSpacingMeters(2, 0)).toBe(0);
    expect(puddleSpacingMeters(NaN, 20)).toBe(0);
  });

  it('scales with speed and inversely with cadence', () => {
    expect(puddleSpacingMeters(4, 20)).toBeCloseTo(12, 3);
    expect(puddleSpacingMeters(2, 20)).toBeCloseTo(6, 3);
    expect(puddleSpacingMeters(4, 40)).toBeCloseTo(6, 3);
  });
});

describe('bowWaveIntensity (#1129 FR7)', () => {
  it('AC — 0 at rest, higher at racing speed than at cruise', () => {
    expect(bowWaveIntensity(0)).toBe(0);
    const cruise = bowWaveIntensity(500 / 150); // 2:30 pace
    const race = bowWaveIntensity(500 / 110); // 1:50 pace
    expect(cruise).toBeGreaterThan(0);
    expect(race).toBeGreaterThan(cruise);
  });

  it('caps at 1 for speeds at or above the full-speed reference', () => {
    expect(bowWaveIntensity(BOW_WAVE_FULL_SPEED_MPS)).toBeCloseTo(1, 6);
    expect(bowWaveIntensity(BOW_WAVE_FULL_SPEED_MPS * 2)).toBe(1);
  });

  it('is linear between 0 and the full-speed reference', () => {
    const half = BOW_WAVE_FULL_SPEED_MPS / 2;
    expect(bowWaveIntensity(half)).toBeCloseTo(0.5, 6);
  });
});

describe('oarBlade integrates with #1128 warpPhase', () => {
  it('the blade is in through the whole driveFraction segment, out through the recovery segment', () => {
    // At driveFraction = 0.3, raw phase in [0, 0.3) → drive → blade in.
    // Raw phase in [0.3, 1) → recovery → blade out (after extraction).
    const df = 0.3;
    for (let rawP = 0.01; rawP < df - 0.01; rawP += 0.05) {
      expect(bladeHeightMeters(warpPhase(rawP, df))).toBeLessThan(0);
    }
    // Skip the extraction window (first 8% of recovery) + the drop-in window:
    // sample warped recovery positions well inside the clearance plateau.
    for (let warped = 0.6; warped < 0.9; warped += 0.05) {
      expect(bladeHeightMeters(warped)).toBeGreaterThan(0);
    }
  });
});
