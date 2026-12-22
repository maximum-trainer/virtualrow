import { describe, it, expect } from 'vitest';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';
import { ReadingNormaliser, type RawReading, type RowReading } from '../lib/domain/rowReading';

/**
 * #1127 FR4 / FR5 — compliance reads a rolling window of the last 4 strokes
 * (pace, power) or 5 s (HR), and reports a per-metric `deviations` object
 * so the panel can colour by the worst offender.
 */

const makeNormaliser = () => {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0 });
  return n;
};

const workoutOf = (segments: WorkoutSegment[]): StructuredWorkout => ({
  id: 'w1',
  name: 'compliance fixture',
  description: '',
  type: 'custom',
  segments,
  totalDuration: segments.reduce((total, s) => total + (s.duration ?? 0), 0) || 600,
  targetMetric: 'pace',
  createdAt: new Date('2026-12-01'),
});

const seg = (over: Partial<WorkoutSegment> = {}): WorkoutSegment => ({
  id: `s${over.order ?? 0}`,
  order: over.order ?? 0,
  type: 'work',
  duration: 600,
  intensity: 'zone2',
  ...over,
});

describe('WorkoutProgressController compliance window (#1127)', () => {
  it('ignores one fast stroke inside a window of on-target strokes', () => {
    const n = makeNormaliser();
    const ctl = new WorkoutProgressController(
      workoutOf([seg({ targetPaceMin: 135, targetPaceMax: 145 })]),
    );
    const feed = (t: number, d: number, pace: number, strokes: number): RowReading =>
      n.next({ elapsedTime: t, distance: d, pace, strokeCount: strokes } as RawReading);

    // Four strokes: three on target at 140, one fast at 128. Rolling mean
    // is (140 + 140 + 140 + 128) / 4 = 137 — inside the 135–145 band.
    ctl.update(feed(1, 5, 140, 1));
    ctl.update(feed(3, 10, 140, 2));
    ctl.update(feed(5, 15, 140, 3));
    const progress = ctl.update(feed(7, 20, 128, 4));
    expect(progress.isOnTarget).toBe(true);
    expect(progress.deviations?.pace).toBe(0);
  });

  it('exposes the rolling pace mean the split-tile gap reads (#1606 FR1)', () => {
    const n = makeNormaliser();
    const ctl = new WorkoutProgressController(
      workoutOf([seg({ targetPaceMin: 135, targetPaceMax: 145 })]),
    );
    const feed = (t: number, d: number, pace: number, strokes: number): RowReading =>
      n.next({ elapsedTime: t, distance: d, pace, strokeCount: strokes } as RawReading);
    ctl.update(feed(1, 5, 140, 1));
    ctl.update(feed(3, 10, 140, 2));
    ctl.update(feed(5, 15, 140, 3));
    const progress = ctl.update(feed(7, 20, 128, 4));
    expect(progress.paceWindowMean).toBe(137);
  });

  it('flags a persistent out-of-band pace', () => {
    const n = makeNormaliser();
    const ctl = new WorkoutProgressController(
      workoutOf([seg({ targetPaceMin: 135, targetPaceMax: 145 })]),
    );
    for (let i = 1; i <= 4; i++) {
      ctl.update(
        n.next({ elapsedTime: i * 2, distance: i * 5, pace: 128, strokeCount: i } as RawReading),
      );
    }
    const progress = ctl.getProgress();
    expect(progress.isOnTarget).toBe(false);
    expect(progress.deviations?.pace).toBeGreaterThan(0);
  });

  it('reports a per-metric deviations breakdown (FR5)', () => {
    const n = makeNormaliser();
    const ctl = new WorkoutProgressController(
      workoutOf([
        seg({
          targetPaceMin: 135,
          targetPaceMax: 145,
          targetPower: 200,
          targetHeartRateMin: 130,
          targetHeartRateMax: 150,
        }),
      ]),
    );
    for (let i = 1; i <= 4; i++) {
      ctl.update(
        n.next({
          elapsedTime: i,
          distance: i * 5,
          pace: 140, // on target
          power: 260, // too high
          heartRate: 155, // slightly too high
          strokeCount: i,
        } as RawReading),
      );
    }
    const progress = ctl.getProgress();
    expect(progress.deviations).toBeDefined();
    expect(progress.deviations?.pace).toBe(0);
    expect(progress.deviations?.power).toBeGreaterThan(0);
    expect(progress.deviations?.hr).toBeGreaterThan(0);
    expect(Math.abs(progress.deviationPercent ?? 0)).toBeGreaterThan(0);
    expect(progress.isOnTarget).toBe(false);
  });

  it('resets the window on a segment boundary', () => {
    const n = makeNormaliser();
    const ctl = new WorkoutProgressController(
      workoutOf([
        seg({
          order: 0,
          duration: 10,
          intensity: 'zone5',
          targetPaceMin: 100,
          targetPaceMax: 110,
        }),
        seg({
          order: 1,
          type: 'rest',
          duration: 10,
          intensity: 'zone1',
          targetPaceMin: 160,
          targetPaceMax: 180,
        }),
      ]),
    );
    for (let i = 1; i <= 4; i++) {
      ctl.update(
        n.next({
          elapsedTime: i * 2,
          distance: i * 10,
          pace: 105,
          strokeCount: i,
        } as RawReading),
      );
    }
    const after = ctl.update(
      n.next({ elapsedTime: 11, distance: 50, pace: 170, strokeCount: 5 } as RawReading),
    );
    expect(after.currentSegmentIndex).toBe(1);
    expect(after.isOnTarget).toBe(true);
    expect(after.deviations?.pace).toBe(0);
  });
});
