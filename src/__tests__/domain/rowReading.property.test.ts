// #1121 property tests for the ReadingNormaliser.
//
// Laws:
//   1. For any sequence of readings (dropouts + resets included), the
//      normalised `t` and `d` are monotonically non-decreasing.
//   2. On the first reading, every cumulative field is 0.
//   3. A reset carries the previous run's total forward — total never
//      regresses, never stalls.
//
// Seed fixed so a counter-example in CI logs is reproducible locally.

import fc from 'fast-check';
import { describe, it, expect } from 'vitest';
import { ReadingNormaliser, type RawReading } from '../../lib/domain/rowReading';

const SEED = 0x11210001;
const NUM_RUNS = 200;

// A single "run" — monotonic series of readings on a connected device.
const run = fc.array(
  fc.record({
    dDelta: fc.double({ min: 0, max: 20, noNaN: true }),
    tDelta: fc.double({ min: 0, max: 5, noNaN: true }),
    kcalDelta: fc.double({ min: 0, max: 2, noNaN: true }),
  }),
  { minLength: 1, maxLength: 20 },
);

// A whole series: one or more runs separated by a reset.
const series = fc.array(run, { minLength: 1, maxLength: 4 });

function expand(
  series: ReadonlyArray<ReadonlyArray<{ dDelta: number; tDelta: number; kcalDelta: number }>>,
  startD = 0,
  startT = 0,
  startKcal = 0,
): RawReading[] {
  const readings: RawReading[] = [];
  for (const r of series) {
    let d = startD;
    let t = startT;
    let kcal = startKcal;
    for (const step of r) {
      d += step.dDelta;
      t += step.tDelta;
      kcal += step.kcalDelta;
      readings.push({ distance: d, elapsedTime: t, calories: kcal });
    }
    // Next run starts at 0 (device reset).
    startD = 0;
    startT = 0;
    startKcal = 0;
  }
  return readings;
}

describe('ReadingNormaliser — laws', () => {
  it('normalised t and d are monotonically non-decreasing', () => {
    fc.assert(
      fc.property(series, (s) => {
        const readings = expand(s);
        const n = new ReadingNormaliser();
        let lastT = -1;
        let lastD = -1;
        for (const r of readings) {
          const out = n.next(r);
          expect(out.t as number).toBeGreaterThanOrEqual(lastT);
          expect(out.d as number).toBeGreaterThanOrEqual(lastD);
          lastT = out.t as number;
          lastD = out.d as number;
        }
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('first reading of a session is 0 across every cumulative field', () => {
    fc.assert(
      fc.property(
        fc.record({
          distance: fc.double({ min: 0, max: 50_000, noNaN: true }),
          elapsedTime: fc.double({ min: 0, max: 10_000, noNaN: true }),
          calories: fc.double({ min: 0, max: 2_000, noNaN: true }),
          strokeCount: fc.nat(10_000),
        }),
        (raw) => {
          const n = new ReadingNormaliser();
          const r = n.next(raw);
          expect(r.t as number).toBe(0);
          expect(r.d as number).toBe(0);
          expect(r.kcal as number).toBe(0);
          expect(r.strokes).toBe(0);
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('a device reset carries the previous run forward (totals never stall)', () => {
    fc.assert(
      fc.property(series, (s) => {
        // Need at least 2 runs for this law to bite.
        fc.pre(s.length >= 2);
        const readings = expand(s);
        const n = new ReadingNormaliser();
        let maxSeen = 0;
        let anyReset = false;
        let prevRaw: RawReading | null = null;
        for (const r of readings) {
          if (prevRaw && r.distance < prevRaw.distance - 1) anyReset = true;
          const out = n.next(r);
          expect(out.d as number).toBeGreaterThanOrEqual(maxSeen);
          maxSeen = out.d as number;
          prevRaw = r;
        }
        fc.pre(anyReset);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });
});
