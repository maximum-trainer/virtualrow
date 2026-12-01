import { describe, it, expect } from 'vitest';
import PM5 from '../lib/vendor/pm5-base.js';

/**
 * Parsers for the two PM5 characteristics #999 FR1 adds: stroke-data
 * (0x0035) and additional-status2 (0x0033). The tests build the exact byte
 * sequences the spec (Concept2 BT Interface rev 1.33) describes and check
 * that the extracted fields come out in SI units.
 */

function makeEvent(bytes: number[]): { target: { value: DataView } } {
  const buf = new Uint8Array(bytes).buffer;
  return { target: { value: new DataView(buf) } };
}

function makePm5(): PM5 {
  return new PM5(
    () => {},
    () => {},
    () => {},
    () => {},
  );
}

describe('PM5 stroke-data (0x0035)', () => {
  it('decodes drive length, drive time, recovery, forces, work and stroke count', () => {
    // elapsed = 12.34 s → 1234 = 0xD2 0x04 0x00
    // distance = 100.0 m → 1000 = 0xE8 0x03 0x00
    // drive length = 0.52 m → 52
    // drive time = 1.20 s → 120
    // recovery = 2.50 s → 250 = 0xFA 0x00
    // stroke distance = 8.75 m → 875 = 0x6B 0x03
    // peak force = 200.0 lbf → 2000 (0.1 lbf) = 0xD0 0x07
    // avg force = 150.0 lbf → 1500 = 0xDC 0x05
    // work per stroke = 500.0 J → 5000 = 0x88 0x13
    // stroke count = 42 = 0x2A 0x00
    const bytes = [
      0xd2, 0x04, 0x00,
      0xe8, 0x03, 0x00,
      52,
      120,
      0xfa, 0x00,
      0x6b, 0x03,
      0xd0, 0x07,
      0xdc, 0x05,
      0x88, 0x13,
      0x2a, 0x00,
    ];
    const pm5 = makePm5();
    const data = pm5._extractStrokeData(makeEvent(bytes));
    expect(data.elapsedTime).toBeCloseTo(12.34, 5);
    expect(data.distance).toBeCloseTo(100.0, 5);
    expect(data.driveLength).toBeCloseTo(0.52, 5);
    expect(data.driveTime).toBeCloseTo(1.2, 5);
    expect(data.strokeRecoveryTime).toBeCloseTo(2.5, 5);
    expect(data.strokeDistance).toBeCloseTo(8.75, 5);
    // 200 lbf × 4.4482216 ≈ 889.6443 N
    expect(data.peakDriveForce).toBeCloseTo(889.6443, 3);
    // 150 lbf × 4.4482216 ≈ 667.2332 N
    expect(data.averageDriveForce).toBeCloseTo(667.2332, 3);
    expect(data.workPerStroke).toBeCloseTo(500.0, 5);
    expect(data.strokeCount).toBe(42);
  });

  it('decodes zeros and single-byte drive length / drive time without underflow', () => {
    const bytes = new Array(20).fill(0);
    const pm5 = makePm5();
    const data = pm5._extractStrokeData(makeEvent(bytes));
    expect(data.driveLength).toBe(0);
    expect(data.driveTime).toBe(0);
    expect(data.peakDriveForce).toBe(0);
  });
});

describe('PM5 end-of-workout-summary (0x0039)', () => {
  it('decodes the drag factor average at byte 15', () => {
    // 20 bytes, matching the Concept2 BT Interface rev 1.33 layout.
    //   bytes 0-1  log entry date      = arbitrary
    //   bytes 2-3  log entry time      = arbitrary
    //   bytes 4-6  elapsed time 123.45 s → 12345  = 0x39 0x30 0x00
    //   bytes 7-9  distance 2000.0 m   → 20000    = 0x20 0x4E 0x00
    //   byte 10    avg stroke rate     = 28
    //   byte 11    ending HR           = 150
    //   byte 12    avg HR              = 145
    //   byte 13    min HR              = 110
    //   byte 14    max HR              = 170
    //   byte 15    drag factor average = 134    ← the field we need
    //   byte 16    recovery HR         = 120
    //   byte 17    workout type        = 0
    //   bytes 18-19 average pace       = 125
    const bytes = [
      0x01, 0x00,
      0x02, 0x00,
      0x39, 0x30, 0x00,
      0x20, 0x4e, 0x00,
      28,
      150,
      145,
      110,
      170,
      134,
      120,
      0,
      0x7d, 0x00,
    ];
    const pm5 = makePm5();
    const data = pm5._extractEndOfWorkoutSummary(makeEvent(bytes));
    expect(data.elapsedTime).toBeCloseTo(123.45, 5);
    expect(data.distance).toBeCloseTo(2000.0, 5);
    expect(data['avgStrokeRate']).toBe(28);
    expect(data['averageHeartRate']).toBe(145);
    expect(data.dragFactor).toBe(134);
    expect(data['recoveryHeartRate']).toBe(120);
  });

  it('decodes a zero payload without underflow', () => {
    const bytes = new Array(20).fill(0);
    const pm5 = makePm5();
    const data = pm5._extractEndOfWorkoutSummary(makeEvent(bytes));
    expect(data.dragFactor).toBe(0);
    expect(data.elapsedTime).toBe(0);
    expect(data.distance).toBe(0);
  });
});

describe('PM5 additional-status2 (0x0033)', () => {
  it('decodes average power, total calories, interval count and split averages', () => {
    // elapsed = 60.00 s → 6000 = 0x70 0x17 0x00
    // interval count = 3
    // avg power = 245 W = 0xF5 0x00
    // total calories = 123 = 0x7B 0x00
    // split pace = 1.95 s → 195 = 0xC3 0x00
    // split power = 240 = 0xF0 0x00
    // split cals = 60 = 0x3C 0x00
    const bytes = [
      0x70, 0x17, 0x00,
      3,
      0xf5, 0x00,
      0x7b, 0x00,
      0xc3, 0x00,
      0xf0, 0x00,
      0x3c, 0x00,
      0, 0, 0,
    ];
    const pm5 = makePm5();
    const data = pm5._extractAdditionalStatus2(makeEvent(bytes));
    expect(data.elapsedTime).toBeCloseTo(60.0, 5);
    expect(data.intervalCount).toBe(3);
    expect(data.averagePower).toBe(245);
    expect(data.totalCalories).toBe(123);
    expect(data.splitIntervalAvgPace).toBeCloseTo(1.95, 5);
    expect(data.splitIntervalAvgPower).toBe(240);
    expect(data.splitIntervalAvgCalories).toBe(60);
  });
});
