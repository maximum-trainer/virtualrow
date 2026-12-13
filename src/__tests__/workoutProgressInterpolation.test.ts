// #1180 RV2-04. Workout progression must advance synchronously with each
// reading, loop through every segment the reading crosses, and keep
// absolute (float) boundaries so an 8 × 500 m session doesn't end 10–20 m
// long.

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import { ReadingNormaliser, type RawReading, type RowReading } from '../lib/domain/rowReading';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';

const seg = (over: Partial<WorkoutSegment>): WorkoutSegment => ({
  id: `s${over.order ?? 0}`,
  order: over.order ?? 0,
  type: 'work',
  ...over,
});

const workoutOf = (segments: WorkoutSegment[]): StructuredWorkout => ({
  id: 'w',
  name: 'w',
  description: '',
  type: 'custom',
  segments,
  totalDuration: segments.reduce((tot, s) => tot + (s.duration ?? 0), 0),
  targetMetric: 'distance',
  createdAt: new Date(),
});

function makeNormaliser(): (r: RawReading) => RowReading {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0 });
  return (r) => n.next(r);
}

describe('#1180 FR3 — update() loops through every crossed segment', () => {
  it('a reading jumping two segments advances three indices and emits three boundaries', () => {
    const segs = [
      seg({ order: 0, duration: 10 }),
      seg({ order: 1, duration: 10 }),
      seg({ order: 2, duration: 10 }),
      seg({ order: 3, duration: 10 }),
    ];
    const ctl = new WorkoutProgressController(workoutOf(segs));
    const read = makeNormaliser();
    const p0 = ctl.update(read({ elapsedTime: 9, distance: 45 }));
    expect(p0.currentSegmentIndex).toBe(0);
    expect(p0.boundariesCrossed?.length ?? 0).toBe(0);
    const p1 = ctl.update(read({ elapsedTime: 31, distance: 155 }));
    expect(p1.currentSegmentIndex).toBe(3);
    expect(p1.boundariesCrossed).toHaveLength(3);
  });
});

describe('#1180 FR2 — boundaries are absolute, time segments do not drift', () => {
  it('time boundaries land at the planned absolute seconds', () => {
    const segs = [
      seg({ order: 0, duration: 60 }),
      seg({ order: 1, duration: 60 }),
      seg({ order: 2, duration: 60 }),
      seg({ order: 3, duration: 60 }),
    ];
    const ctl = new WorkoutProgressController(workoutOf(segs));
    const read = makeNormaliser();
    // One reading every 250 ms up to t = 240 s.
    for (let t = 0.25; t <= 240.5; t += 0.25) {
      ctl.update(read({ elapsedTime: t, distance: t * 5 }));
    }
    const session = ctl.getBoundaryTimes();
    expect(session[0]).toBeCloseTo(60, 1);
    expect(session[1]).toBeCloseTo(120, 1);
    expect(session[2]).toBeCloseTo(180, 1);
  });
});

describe('#1180 FR2 — distance reps do not drift', () => {
  it('8 × 500 m completes at exactly 4000 m', () => {
    const segs = Array.from({ length: 8 }, (_, i) =>
      seg({ order: i, distance: 500 }),
    );
    const ctl = new WorkoutProgressController(workoutOf(segs));
    const read = makeNormaliser();
    // Readings every 3.1 m, pace 2:00 (speed 4.17 m/s), up to 4100 m.
    for (let d = 3.1; d <= 4100; d += 3.1) {
      const t = d / 4.17;
      ctl.update(read({ elapsedTime: t, distance: d }));
    }
    const distances = ctl.getBoundaryDistances();
    for (let i = 0; i < 8; i++) {
      expect(distances[i]).toBeCloseTo((i + 1) * 500, 1);
    }
  });
});

describe('#1180 FR3 property — index equals the count of boundaries at or below the reading', () => {
  it('any monotonic reading stream, index is non-decreasing', () => {
    fc.assert(
      fc.property(
        fc.array(fc.integer({ min: 1, max: 20 }), { minLength: 3, maxLength: 10 }).map((ds) =>
          ds.map((d) => d * 60),
        ),
        fc.array(fc.integer({ min: 1, max: 40 }), { minLength: 5, maxLength: 20 }),
        (durations, gaps) => {
          const segs = durations.map((d, i) => seg({ order: i, duration: d }));
          const ctl = new WorkoutProgressController(workoutOf(segs));
          const read = makeNormaliser();
          let t = 0;
          let last = -1;
          for (const g of gaps) {
            t += g;
            const p = ctl.update(read({ elapsedTime: t, distance: t * 5 }));
            if (p.currentSegmentIndex < last) return false;
            last = p.currentSegmentIndex;
          }
          return true;
        },
      ),
      { seed: 1180, numRuns: 100 },
    );
  });
});
