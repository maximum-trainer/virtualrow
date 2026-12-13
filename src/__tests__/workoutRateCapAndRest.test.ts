// #1139 (RV-20) — rate caps on structured workouts and the rest-segment
// behaviours that fall out of them. One file for the AC walk, with
// property-based tests for the laws that hold on every input.

import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import {
  WorkoutProgressController,
  segmentSpeedFactor,
} from '../lib/utils/workoutProgress';
import {
  complianceLabel,
  complianceOf,
  describeTargets,
  dominantMetric,
  formatRateBand,
  isRestSegment,
  segmentHasTarget,
} from '../lib/utils/workoutPlan';
import { restBoatSpeed, REST_DECAY_TIME_CONSTANT_SEC, REST_TARGET_SECONDS } from '../lib/domain/restBoatSpeed';
import { computeWorkAverages } from '../lib/domain/workoutWorkAverages';
import { ReadingNormaliser, type RawReading, type RowReading } from '../lib/domain/rowReading';
import type { IntervalBoundary, StructuredWorkout, WorkoutSegment } from '../lib/types/index';

const segment = (over: Partial<WorkoutSegment> = {}): WorkoutSegment => ({
  id: `s${over.order ?? 0}`,
  order: over.order ?? 0,
  type: 'work',
  ...over,
});

const workoutOf = (segments: WorkoutSegment[]): StructuredWorkout => ({
  id: 'rv20',
  name: 'RV-20 fixture',
  description: '',
  type: 'custom',
  segments,
  totalDuration: segments.reduce((total, s) => total + (s.duration ?? 0), 0),
  targetMetric: 'pace',
  createdAt: new Date(),
});

const makeNormaliser = () => {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0 });
  return n;
};

describe('#1139 FR1 — rate band on a segment', () => {
  it('segmentHasTarget is true when only a rate band is set', () => {
    expect(segmentHasTarget(segment({ targetRateMin: 18, targetRateMax: 20 }))).toBe(true);
  });

  it('formatRateBand reads as rowers write it', () => {
    expect(formatRateBand(18, 20)).toBe('r18–20');
    expect(formatRateBand(20, 20)).toBe('r20');
  });

  it('describeTargets lists the rate band next to other targets', () => {
    const line = describeTargets(
      segment({ targetPower: 210, targetRateMin: 18, targetRateMax: 20 }),
    );
    expect(line).toContain('210 W');
    expect(line).toContain('r18–20');
  });
});

describe('#1139 FR2 — rate compliance over a 4-stroke rolling mean', () => {
  const start = (segments: WorkoutSegment[]): {
    c: WorkoutProgressController;
    reading: (t: number, m: number, extra?: Partial<RawReading>) => RowReading;
  } => {
    const normaliser = makeNormaliser();
    const c = new WorkoutProgressController(workoutOf(segments));
    const reading = (t: number, m: number, extra: Partial<RawReading> = {}) =>
      normaliser.next({ elapsedTime: t, distance: m, ...extra });
    return { c, reading };
  };

  it('"4 strokes at 22 spm vs r18–20" is too-fast with label "Rate down"', () => {
    const seg = segment({ targetRateMin: 18, targetRateMax: 20, duration: 600 });
    const { c, reading } = start([seg]);
    for (let i = 1; i <= 4; i++) {
      c.update(reading(i * 2, i * 6, { cadence: 22, strokeCount: i }));
    }
    const p = c.getProgress();
    expect(p.isOnTarget).toBe(false);
    expect(p.deviations?.rate).toBeGreaterThan(0);
    const state = complianceOf(p, seg);
    expect(state).toBe('too-fast');
    expect(complianceLabel(state, p)).toBe('Rate down');
  });

  it('4 strokes at 16 spm vs r18–20 is too-slow with label "Rate up"', () => {
    const seg = segment({ targetRateMin: 18, targetRateMax: 20, duration: 600 });
    const { c, reading } = start([seg]);
    for (let i = 1; i <= 4; i++) {
      c.update(reading(i * 3, i * 5, { cadence: 16, strokeCount: i }));
    }
    const p = c.getProgress();
    expect(complianceLabel(complianceOf(p, seg), p)).toBe('Rate up');
  });

  it('inside the ±1 spm tolerance reads as on-target', () => {
    // r18–20 with a tolerance of 1 spm means 17–21 is fine.
    const seg = segment({ targetRateMin: 18, targetRateMax: 20, duration: 600 });
    const { c, reading } = start([seg]);
    for (let i = 1; i <= 4; i++) {
      c.update(reading(i * 2, i * 6, { cadence: 21, strokeCount: i }));
    }
    expect(c.getProgress().deviations?.rate).toBe(0);
  });

  it('a single stroke does not fill the window — the mean waits for 4', () => {
    const seg = segment({ targetRateMin: 18, targetRateMax: 20, duration: 600 });
    const { c, reading } = start([seg]);
    c.update(reading(2, 10, { cadence: 30, strokeCount: 1 }));
    // Window has one entry (30 spm), mean is 30, well above the band.
    expect(c.getProgress().deviations?.rate).toBeGreaterThan(0);
    // Three strokes at 20 drag the mean back inside (30 + 20*3)/4 = 22.5,
    // still above the tolerated 21.
    for (let i = 2; i <= 4; i++) {
      c.update(reading(i * 2, i * 6, { cadence: 20, strokeCount: i }));
    }
    expect(c.getProgress().deviations?.rate).toBeGreaterThan(0);
  });

  it('dominantMetric picks the biggest-magnitude deviation', () => {
    expect(dominantMetric({ rate: 10, pace: 2 })).toBe('rate');
    expect(dominantMetric({ rate: -0.5, pace: 4 })).toBe('pace');
    expect(dominantMetric({})).toBeUndefined();
    expect(dominantMetric(undefined)).toBeUndefined();
  });
});

describe('#1139 FR3 — rest segments drift to a stop and clamp speed to zero', () => {
  it('segmentSpeedFactor is 0 on a rest segment regardless of intensity', () => {
    expect(segmentSpeedFactor(segment({ type: 'rest' }))).toBe(0);
    expect(segmentSpeedFactor(segment({ type: 'rest', intensity: 'zone2' }))).toBe(0);
  });

  it('isRestSegment is true only for type "rest"', () => {
    expect(isRestSegment(segment({ type: 'rest' }))).toBe(true);
    expect(isRestSegment(segment({ type: 'work' }))).toBe(false);
    expect(isRestSegment(undefined)).toBe(false);
  });

  it('restBoatSpeed is the start speed at t=0', () => {
    expect(restBoatSpeed(5.2, 0)).toBeCloseTo(5.2, 10);
  });

  it('restBoatSpeed decays to under 1% of start within REST_TARGET_SECONDS', () => {
    expect(restBoatSpeed(5.2, REST_TARGET_SECONDS)).toBeLessThan(5.2 * 0.01);
    expect(restBoatSpeed(5.2, REST_TARGET_SECONDS)).toBeGreaterThan(0);
  });

  it('restBoatSpeed is monotone non-increasing in time (law)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 0, max: 10, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        fc.double({ min: 0, max: 60, noNaN: true, noDefaultInfinity: true }),
        (start, a, b) => {
          const [t1, t2] = a <= b ? [a, b] : [b, a];
          const s1 = restBoatSpeed(start, t1);
          const s2 = restBoatSpeed(start, t2);
          expect(s2).toBeLessThanOrEqual(s1 + 1e-9);
        },
      ),
      { numRuns: 60 },
    );
  });

  it('REST_DECAY_TIME_CONSTANT_SEC is positive and finite', () => {
    expect(REST_DECAY_TIME_CONSTANT_SEC).toBeGreaterThan(0);
    expect(Number.isFinite(REST_DECAY_TIME_CONSTANT_SEC)).toBe(true);
  });

  it('WorkoutProgress sets a rest countdown on a rest segment', () => {
    const c = new WorkoutProgressController(
      workoutOf([
        segment({ order: 0, type: 'work', duration: 10 }),
        segment({ order: 1, type: 'rest', duration: 60 }),
      ]),
    );
    const n = makeNormaliser();
    const next = (t: number, m: number) => n.next({ elapsedTime: t, distance: m });
    c.update(next(10, 40));
    const inRest = c.update(next(25, 42));
    expect(inRest.currentSegment.type).toBe('rest');
    expect(inRest.restSecondsRemaining).toBeGreaterThan(0);
    expect(inRest.restSecondsRemaining).toBeLessThan(60);
  });

  it('WorkoutProgress leaves rest countdown at zero on an active segment', () => {
    const c = new WorkoutProgressController(
      workoutOf([segment({ order: 0, type: 'work', duration: 60 })]),
    );
    const n = makeNormaliser();
    const p = c.update(n.next({ elapsedTime: 10, distance: 40 }));
    expect(p.restSecondsRemaining).toBe(0);
  });
});

describe('#1139 FR4 — session work averages exclude rest segments', () => {
  it('a 4 × 500 m / 1:00 rest row reports work pace from the work pieces only', () => {
    // 4 work laps, each 500 m in 120 s (2:00 /500m). Between them, 60 s
    // rests in which the boat drifted a nominal 20 m before stopping.
    // So session: distance = 4*500 + 4*20 = 2080, duration = 4*120 + 4*60 = 720.
    const boundaries: IntervalBoundary[] = [];
    let t = 0;
    let d = 0;
    for (let i = 0; i < 4; i++) {
      t += 120;
      d += 500;
      boundaries.push({ time: t, distance: d, intensity: 'active' });
      t += 60;
      d += 20;
      boundaries.push({ time: t, distance: d, intensity: 'rest' });
    }
    const work = computeWorkAverages({
      distance: 2080,
      duration: 720,
      intervalBoundaries: boundaries,
    });
    expect(work.distance).toBe(2000);
    expect(work.duration).toBe(480);
    expect(work.averagePace).toBeCloseTo(120, 0); // 480 / (2000/500)
    expect(work.restDistance).toBe(80);
    expect(work.restDuration).toBe(240);
  });

  it('a row with no boundaries reports the overall numbers as work', () => {
    const work = computeWorkAverages({ distance: 1000, duration: 240 });
    expect(work.distance).toBe(1000);
    expect(work.duration).toBe(240);
    expect(work.averagePace).toBeCloseTo(120, 5);
    expect(work.restDistance).toBe(0);
    expect(work.restDuration).toBe(0);
  });

  it('a tail past the last boundary is kept as active (FR2 of #1125)', () => {
    const work = computeWorkAverages({
      distance: 600,
      duration: 180,
      intervalBoundaries: [
        { time: 120, distance: 500, intensity: 'active' },
      ],
    });
    expect(work.distance).toBe(600);
    expect(work.duration).toBe(180);
    expect(work.restDistance).toBe(0);
  });

  it('active duration + rest duration ≤ total duration (law)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            dt: fc.integer({ min: 1, max: 300 }),
            dd: fc.integer({ min: 0, max: 1000 }),
            intensity: fc.constantFrom('active' as const, 'rest' as const),
          }),
          { minLength: 0, maxLength: 20 },
        ),
        (segs) => {
          let t = 0;
          let d = 0;
          const boundaries: IntervalBoundary[] = segs.map((s) => {
            t += s.dt;
            d += s.dd;
            return { time: t, distance: d, intensity: s.intensity };
          });
          // Add a tail so the total ≥ boundaries' span.
          const tailT = 30;
          const tailD = 50;
          const work = computeWorkAverages({
            distance: d + tailD,
            duration: t + tailT,
            intervalBoundaries: boundaries,
          });
          expect(work.duration + work.restDuration).toBeLessThanOrEqual(t + tailT + 1e-9);
          expect(work.distance + work.restDistance).toBeLessThanOrEqual(d + tailD + 1e-9);
        },
      ),
      { numRuns: 40 },
    );
  });
});
