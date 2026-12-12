/** #1109 FR2 — curve-shape measures scored against Kleshnev's targets. */
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import { KLESHNEV_TARGETS, curveShape, driveSpan } from '../../lib/domain/forceCurveMetrics';

// 11 drive points (10 steps), peak 400 N at index 3, with time-channel zeros either side.
const curve = [0, 0, 100, 250, 350, 400, 380, 300, 250, 150, 80, 20, 0, 0];

describe('curveShape (#1109 FR2)', () => {
  it('trims the drive to force at or above 5 % of the peak', () => {
    expect(driveSpan(curve)).toEqual([2, 11]);
    expect(driveSpan([0, 0, 0])).toBeNull();
  });

  it('measures peak, average, rectangle index, peak position, catch gradient and finish plateau', () => {
    const s = curveShape(curve)!;
    const drive = curve.slice(2, 12);
    const mean = drive.reduce((a, b) => a + b, 0) / drive.length;
    expect(s.peakForce).toBe(400);
    expect(s.averageForce).toBeCloseTo(mean, 9);
    expect(s.rectangleIndex).toBeCloseTo(mean / 400, 9);
    expect(s.peakPosition).toBeCloseTo(3 / 9, 9); // index 3 of 0..9
    expect(s.catchGradient).toBeCloseTo(2 / 9, 9); // 350 ≥ 280 first at index 2
    expect(s.finishPlateau).toBeCloseTo(2 / 9, 9); // 380, 300 stay ≥ 280 after the peak
    expect(s.peakPositionMetres).toBeUndefined();
  });

  it('gives peak position in metres from the point spacing, or from the drive length', () => {
    expect(curveShape(curve, { axis: 'distance', pointMetres: 0.03 })?.peakPositionMetres).toBeCloseTo(0.09, 9);
    expect(curveShape(curve, { axis: 'time', driveLength: 1.5 })?.peakPositionMetres).toBeCloseTo(0.5, 9);
  });

  it('is null for a curve with no force', () => {
    expect(curveShape([])).toBeNull();
    expect(curveShape([0, 0])).toBeNull();
  });

  it('property: every share stays in [0, 1] and the plateau ends inside the drive', () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 2000 }), { minLength: 1, maxLength: 120 }), (raw) => {
        const s = curveShape(raw);
        if (!s) return raw.every((v) => v === 0);
        const shares = [s.rectangleIndex, s.peakPosition, s.catchGradient, s.finishPlateau];
        return shares.every((v) => v >= 0 && v <= 1) && s.peakPosition + s.finishPlateau <= 1 + 1e-9 && s.catchGradient <= s.peakPosition + 1e-9;
      }),
    );
  });

  it('records the published target bands', () => {
    expect(KLESHNEV_TARGETS.rectangleIndex).toEqual({ min: 0.38, max: 0.64 });
    expect(KLESHNEV_TARGETS.finishPlateau).toEqual({ min: 0.28, max: 0.4 });
    expect(KLESHNEV_TARGETS.catchGradient.max).toBe(0.17);
    expect(KLESHNEV_TARGETS.peakPosition).toEqual({ max: 0.4, late: 0.55 });
  });
});
