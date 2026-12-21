import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  StrokeLog,
  WINDOW_STROKES,
  downsample,
  steadinessOf,
  strokeSteadiness,
  strokeValuesOf,
  CURVE_POINTS,
} from '../lib/domain/strokeLog';
import { ReadingNormaliser, type RawReading } from '../lib/domain/rowReading';

// #1607 AC1 — domain unit and property tests for the stroke table (FR1),
// the best stroke and curve band (FR2), and the trends and splits (FR3).

interface StrokeSpec {
  power: number;
  pace: number;
  curve?: number[] | undefined;
  driveLength?: number | undefined;
}

/** Feed one reading per stroke through a fresh normaliser. */
function logOf(strokes: readonly StrokeSpec[], extra: Partial<RawReading> = {}): StrokeLog {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
  const log = new StrokeLog();
  strokes.forEach((s, i) => {
    log.push(
      n.next({
        elapsedTime: (i + 1) * 2,
        distance: (i + 1) * 10,
        strokeCount: i + 1,
        power: s.power,
        pace: s.pace,
        cadence: 30,
        ...(s.curve ? { forceCurve: s.curve } : {}),
        ...(s.driveLength !== undefined ? { driveLength: s.driveLength } : {}),
        ...extra,
      }),
    );
  });
  return log;
}

const mean = (xs: readonly number[]): number => xs.reduce((a, b) => a + b, 0) / xs.length;

const strokeArb = fc.record({
  power: fc.integer({ min: 50, max: 600 }),
  pace: fc.integer({ min: 90, max: 200 }),
});

describe('StrokeLog table (#1607 FR1)', () => {
  it('has a row per metric with this stroke, the last 10 and the workout', () => {
    const log = logOf([
      { power: 100, pace: 120 },
      { power: 200, pace: 110 },
      { power: 300, pace: 100 },
    ]);
    const power = log.table().find((r) => r.metric === 'power');
    expect(power).toEqual({ metric: 'power', stroke: 300, last10: 200, workout: 200 });
  });

  it('leaves out a metric the source never sends, rather than a dash', () => {
    const log = logOf([
      { power: 100, pace: 120 },
      { power: 110, pace: 118 },
    ]);
    const metrics = log.table().map((r) => r.metric);
    expect(metrics).toContain('power');
    expect(metrics).not.toContain('driveLength');
    expect(metrics).not.toContain('peakForce');
    expect(metrics).not.toContain('work');
  });

  it('is empty before the first stroke', () => {
    expect(new StrokeLog().table()).toEqual([]);
  });

  it('keeps one stroke open while its later frames land, then commits it', () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
    const log = new StrokeLog();
    // 0x0035 bumps the count; 0x0036 brings the power a moment later.
    log.push(n.next({ elapsedTime: 2, distance: 10, strokeCount: 1, driveLength: 1.4 }));
    log.push(n.next({ elapsedTime: 2.01, distance: 10, strokeCount: 1, driveLength: 1.4, power: 210 }));
    expect(log.strokes()).toHaveLength(1);
    expect(log.strokes()[0]?.values.power).toBe(210);
    log.push(n.next({ elapsedTime: 4, distance: 20, strokeCount: 2, driveLength: 1.45, power: 210 }));
    expect(log.strokes()).toHaveLength(2);
  });

  it("ignores the PM5's zeroed frame at an interval change", () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
    const log = new StrokeLog();
    log.push(n.next({ elapsedTime: 2, distance: 10, strokeCount: 1, driveLength: 1.4, power: 200 }));
    log.push(n.next({ elapsedTime: 4, distance: 20, strokeCount: 2, driveLength: 1.36, power: 210 }));
    // The next interval starts: the device count drops to 0, mechanics zeroed.
    log.push(n.next({ elapsedTime: 0, distance: 0, strokeCount: 0, driveLength: 0, power: 0 }));
    log.push(n.next({ elapsedTime: 0.1, distance: 0, strokeCount: 0, driveLength: 0, power: 0 }));
    expect(log.strokes().at(-1)?.values).toMatchObject({ driveLength: 1.36, power: 210 });
  });

  it('property: last-10 and workout columns are the plain means', () => {
    fc.assert(
      fc.property(fc.array(strokeArb, { minLength: 1, maxLength: 40 }), (strokes) => {
        const row = logOf(strokes).table().find((r) => r.metric === 'power');
        const powers = strokes.map((s) => s.power);
        expect(row?.stroke).toBe(powers[powers.length - 1]);
        expect(row?.last10).toBeCloseTo(mean(powers.slice(-WINDOW_STROKES)), 9);
        expect(row?.workout).toBeCloseTo(mean(powers), 9);
      }),
    );
  });

  it('derives speed and the drive ratio from what the reading has', () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0 });
    const values = strokeValuesOf(
      n.next({ elapsedTime: 1, distance: 5, pace: 125, driveTime: 0.8, strokeRecoveryTime: 1.6 }),
    );
    expect(values.speed).toBe(4);
    expect(values.ratio).toBe(2);
  });
});

describe('steadiness (#1607 D2)', () => {
  it('scores constant speed 100 and falls as speed varies', () => {
    expect(steadinessOf([4, 4, 4])).toBe(100);
    expect(steadinessOf([4])).toBeNull();
    expect(steadinessOf([3, 5])!).toBeLessThan(100);
    expect(strokeSteadiness(4, 4)).toBe(100);
    expect(strokeSteadiness(3, 4)).toBe(75);
  });

  it('property: always within 0..100', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0.5, max: 8, noNaN: true }), { minLength: 2, maxLength: 30 }), (speeds) => {
        const s = steadinessOf(speeds)!;
        expect(s).toBeGreaterThanOrEqual(0);
        expect(s).toBeLessThanOrEqual(100);
      }),
    );
  });

  it('is a table row once there are two strokes with a split', () => {
    const log = logOf([
      { power: 200, pace: 125 },
      { power: 200, pace: 125 },
    ]);
    expect(log.table().find((r) => r.metric === 'steadiness')).toMatchObject({ stroke: 100, workout: 100 });
  });
});

describe('best stroke and curve band (#1607 FR2)', () => {
  const curve = (peak: number): number[] => [0, peak / 2, peak, peak / 2, 0];

  it('property: the best stroke has the highest power of the strokes with a curve', () => {
    fc.assert(
      fc.property(fc.array(strokeArb, { minLength: 1, maxLength: 30 }), (strokes) => {
        const withCurves = strokes.map((s) => ({ ...s, curve: curve(s.power) }));
        const best = logOf(withCurves).bestStroke('power');
        expect(best?.values.power).toBe(Math.max(...strokes.map((s) => s.power)));
      }),
    );
  });

  it('switches to peak force', () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
    const log = new StrokeLog();
    log.push(n.next({ elapsedTime: 2, distance: 10, strokeCount: 1, power: 300, peakDriveForce: 500, forceCurve: curve(500) }));
    log.push(n.next({ elapsedTime: 4, distance: 20, strokeCount: 2, power: 250, peakDriveForce: 700, forceCurve: curve(700) }));
    expect(log.bestStroke('power')?.count).toBe(1);
    expect(log.bestStroke('peakForce')?.count).toBe(2);
  });

  it('skips strokes without a curve, and a curve repeated from the stroke before', () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0, strokeCount: 0 });
    const log = new StrokeLog();
    const c = curve(400);
    log.push(n.next({ elapsedTime: 2, distance: 10, strokeCount: 1, power: 200, forceCurve: c }));
    // The PM5 snapshot still carries stroke 1's curve when stroke 2 starts.
    log.push(n.next({ elapsedTime: 4, distance: 20, strokeCount: 2, power: 400, forceCurve: c }));
    expect(log.strokes()[1]?.curve).toBeUndefined();
    expect(log.bestStroke('power')?.count).toBe(1);
  });

  it('band: mean of finished strokes with mean ± sd', () => {
    const log = logOf([
      { power: 100, pace: 120, curve: curve(100) },
      { power: 300, pace: 120, curve: curve(300) },
      { power: 200, pace: 120 },
    ]);
    const band = log.curveBand()!;
    expect(band.strokes).toBe(2);
    expect(band.mean).toHaveLength(CURVE_POINTS);
    const mid = Math.round((CURVE_POINTS - 1) / 2);
    expect(Math.max(...band.mean)).toBeCloseTo(200, 0);
    expect(band.hi[mid]! - band.mean[mid]!).toBeGreaterThan(0);
    for (let i = 0; i < CURVE_POINTS; i++) {
      expect(band.lo[i]!).toBeLessThanOrEqual(band.mean[i]!);
      expect(band.hi[i]!).toBeGreaterThanOrEqual(band.mean[i]!);
    }
  });
});

describe('trends and splits (#1607 FR3)', () => {
  it('property: splits sum to the time at the last 500 m line, one per 500 m', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 0.5, max: 12, noNaN: true }), { minLength: 1, maxLength: 400 }), (steps) => {
        const n = new ReadingNormaliser();
        n.next({ elapsedTime: 0, distance: 0 });
        const log = new StrokeLog();
        log.push(n.next({ elapsedTime: 0, distance: 0 }));
        let d = 0;
        steps.forEach((step, i) => {
          d += step;
          log.push(n.next({ elapsedTime: i + 1, distance: d }));
        });
        const { done, current } = log.splits();
        expect(done).toHaveLength(Math.floor(d / 500));
        // At 1 s per reading, a split's seconds are its metres ÷ the mean step.
        const total = done.reduce((a, s) => a + s.seconds, 0) + (current?.seconds ?? 0);
        expect(total).toBeCloseTo(steps.length, 6);
        expect(current!.metres).toBeCloseTo(d - done.length * 500, 6);
      }),
    );
  });

  it('times a split by interpolating the reading that crosses it', () => {
    const n = new ReadingNormaliser();
    n.next({ elapsedTime: 0, distance: 0 });
    const log = new StrokeLog();
    log.push(n.next({ elapsedTime: 0, distance: 0 }));
    log.push(n.next({ elapsedTime: 100, distance: 400 }));
    log.push(n.next({ elapsedTime: 120, distance: 600 }));
    expect(log.splits().done).toEqual([{ index: 1, seconds: 110 }]);
  });

  it('keeps the last 2 minutes, or the whole row', () => {
    const strokes = Array.from({ length: 100 }, (_, i) => ({ power: 100 + i, pace: 120 }));
    const log = logOf(strokes); // one stroke every 2 s: 200 s of rowing
    const short = log.trend(120);
    expect(short.from).toBe(80);
    expect(short.series.power.every((p) => p.t >= 80)).toBe(true);
    expect(log.trend(null).series.power[0]?.t).toBe(2);
    expect(short.series.hr).toEqual([]);
  });

  it('property: downsampling keeps every bucket inside the data range', () => {
    fc.assert(
      fc.property(
        fc.array(fc.double({ min: 0, max: 1000, noNaN: true }), { minLength: 1, maxLength: 500 }),
        fc.integer({ min: 1, max: 60 }),
        (vs, max) => {
          const points = vs.map((v, i) => ({ t: i, v }));
          const out = downsample(points, max);
          expect(out.length).toBeLessThanOrEqual(Math.max(max, Math.min(points.length, max)));
          const lo = Math.min(...vs);
          const hi = Math.max(...vs);
          for (const p of out) {
            expect(p.v).toBeGreaterThanOrEqual(lo - 1e-9);
            expect(p.v).toBeLessThanOrEqual(hi + 1e-9);
          }
        },
      ),
    );
  });
});
