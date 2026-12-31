// 2026-12-31 frozen-rower bug, the owner's pick: a rest segment counts down on
// the wall clock. On Just Row a stopped PM5 holds its elapsed time, so a rest
// timed on the erg's clock never ran out while the rower sat it out.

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

function harness(segments: WorkoutSegment[]) {
  let nowMs = 0;
  const ctl = new WorkoutProgressController(workoutOf(segments), { now: () => nowMs });
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0 });
  const read = (r: RawReading): RowReading => n.next(r);
  return {
    ctl,
    read,
    /** Feed a reading `atSec` seconds of wall time into the row. */
    at: (atSec: number, r: RawReading) => {
      nowMs = atSec * 1000;
      return ctl.update(read(r));
    },
  };
}

const plan = () => [
  seg({ order: 0, duration: 60 }),
  seg({ order: 1, type: 'rest', duration: 60 }),
  seg({ order: 2, duration: 60 }),
];

describe('rest segments count down on the wall clock', () => {
  it('a rest the rower sits out ends after its duration, though the erg clock stood still', () => {
    const { at } = harness(plan());
    at(60, { elapsedTime: 60, distance: 250 });
    let p = at(61, { elapsedTime: 61, distance: 254 });
    expect(p.currentSegment.type).toBe('rest');
    // The rower stops: the PM5 keeps sending the same elapsed time.
    p = at(90, { elapsedTime: 63, distance: 260 });
    expect(p.currentSegment.type).toBe('rest');
    expect(p.restSecondsRemaining).toBeCloseTo(30, 5);
    p = at(122, { elapsedTime: 63, distance: 260 });
    expect(p.currentSegmentIndex).toBe(2);
    // The boundary is stamped on the erg's clock, where the row's laps live.
    expect(p.boundariesCrossed?.[0]?.time).toBe(63);
    expect(p.boundariesCrossed?.[0]?.intensity).toBe('rest');
  });

  it('the next work segment is timed on the erg clock from where the rest ended', () => {
    const { at } = harness(plan());
    at(60, { elapsedTime: 60, distance: 250 });
    at(61, { elapsedTime: 61, distance: 254 });
    at(122, { elapsedTime: 63, distance: 260 });
    let p = at(150, { elapsedTime: 91, distance: 380 });
    expect(p.currentSegmentIndex).toBe(2);
    expect(p.segmentElapsedTime).toBeCloseTo(28, 5);
    p = at(184, { elapsedTime: 123, distance: 520 });
    expect(p.isComplete).toBe(true);
  });

  it('a rest the rower paddles through still ends on the erg clock when that comes first', () => {
    const { at } = harness(plan());
    at(60, { elapsedTime: 60, distance: 250 });
    const p = at(70, { elapsedTime: 125, distance: 500 });
    // Only 10 s of wall time, but 65 s on the erg: the rest ends at erg 120.
    expect(p.currentSegmentIndex).toBe(2);
    expect(p.boundariesCrossed?.[0]?.time).toBe(120);
  });

  it('a work segment never advances on the wall clock', () => {
    const { at } = harness(plan());
    const p = at(500, { elapsedTime: 30, distance: 120 });
    expect(p.currentSegmentIndex).toBe(0);
  });
});
