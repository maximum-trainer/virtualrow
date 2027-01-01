import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../lib/adapters/workoutService';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import type { PM5Data, WorkoutProgress, WorkoutSession } from '../lib/types/index';
import { Decoder, Stream } from '@garmin/fitsdk';

/**
 * #1125 — FIT laps: interpolate split times, keep the partial last lap, and
 * export one lap per structured-workout interval. Checked end-to-end by
 * decoding the FIT that `fitEncoderService` produces.
 */

function row(data: Array<PM5Data>): WorkoutSession {
  const svc = new WorkoutService();
  svc.startSession('r', 'R');
  for (const d of data) svc.updateSessionWithPM5Data(d);
  const ended = svc.endSession();
  if (!ended) throw new Error('session did not end');
  return ended;
}

function decode(bytes: Uint8Array): { laps: Array<Record<string, unknown>> } {
  const stream = Stream.fromByteArray(bytes);
  const decoder = new Decoder(stream);
  const { messages, errors } = decoder.read();
  if (errors.length > 0) throw new Error(`decode errors: ${errors.join(', ')}`);
  const laps = (messages.lapMesgs ?? []) as unknown as Array<Record<string, unknown>>;
  return { laps };
}

function fitBytes(session: WorkoutSession): Uint8Array {
  return encodeSession(session);
}

describe('FIT laps (#1125)', () => {
  it('FR2: a 2 230 m row keeps the 230 m tail as a fifth lap', () => {
    // One reading per 100 m at a steady 4 m/s so splits land cleanly.
    const readings: PM5Data[] = [];
    for (let d = 0; d <= 2230; d += 10) {
      readings.push({ distance: d, elapsedTime: d / 4 });
    }
    const session = row(readings);
    expect(session.splits.length).toBe(4);
    expect(session.distance).toBe(2230);

    const { laps } = decode(fitBytes(session));
    expect(laps.length).toBe(5);
    const totalDistance = laps.reduce((sum, l) => sum + Number(l['totalDistance'] ?? 0), 0);
    expect(totalDistance).toBeCloseTo(2230, 0);
    const tail = laps[laps.length - 1];
    expect(Number(tail?.['totalDistance'])).toBeCloseTo(230, 0);
  });

  it('FR1: a reading that crosses two 500 m boundaries at once interpolates both times', () => {
    const session = row([
      { distance: 0, elapsedTime: 0 },
      { distance: 998, elapsedTime: 240 },
      { distance: 1003, elapsedTime: 241 },
    ]);
    // Two splits were cut from the (998, 240) → (1003, 241) reading. The
    // first split at 500 m happened at (500-0)/(998-0) * 240 = 120.2 s, the
    // second at (1000-998)/(1003-998) * (241-240) + 240 = 240.4 s.
    expect(session.splits).toHaveLength(2);
    const [first, second] = session.splits;
    expect(first?.time).toBeCloseTo(120.2, 1);
    expect(second?.time).toBeCloseTo(240.4, 1);
    // And no lap can report zero elapsed time.
    const first500 = first!.time - 0;
    const second500 = second!.time - first!.time;
    expect(first500).toBeGreaterThan(0);
    expect(second500).toBeGreaterThan(0);
  });

  it('FR3: lap pace is the time-weighted average, not the boundary snapshot', () => {
    // 500 m rowed in 125 s, with instantaneous pace 1:50 at the moment of
    // the crossing but an average of 2:05 across the split.
    const readings: PM5Data[] = [
      { distance: 0, elapsedTime: 0, pace: 125 },
      { distance: 250, elapsedTime: 62.5, pace: 125 },
      { distance: 500, elapsedTime: 125, pace: 110 },
    ];
    const session = row(readings);
    const { laps } = decode(fitBytes(session));
    const first = laps[0];
    // avgSpeed stored as scale=1000 → m/s; 4 m/s is a 2:05 pace.
    const avgSpeed = Number(first?.['avgSpeed']);
    expect(avgSpeed).toBeCloseTo(4.0, 1);
  });

  it('FR4: a structured workout exports one lap per segment with active/rest intensity', () => {
    // Build the session directly so the test doesn't need the UI plumbing.
    const svc = new WorkoutService();
    const session = svc.startSession('r', 'R', 'wkt-interval');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });

    const progressAt = (segmentIndex: number, segmentType: 'work' | 'rest'): WorkoutProgress => ({
      workoutId: 'wkt-interval',
      currentSegmentIndex: segmentIndex,
      currentSegment: {
        id: `s${segmentIndex}`,
        order: segmentIndex,
        type: segmentType,
      },
      segmentElapsedTime: 0,
      segmentProgress: 0,
      totalElapsedTime: 0,
      totalProgress: 0,
      isOnTarget: true,
      deviationPercent: 0,
    });

    // Seed segment 0 (work).
    svc.updateWorkoutProgress(progressAt(0, 'work'));

    // Row 500 m of work.
    svc.updateSessionWithPM5Data({ distance: 500, elapsedTime: 120 });
    svc.updateWorkoutProgress(progressAt(1, 'rest'));

    // Row 10 m of rest (60 s).
    svc.updateSessionWithPM5Data({ distance: 510, elapsedTime: 180 });
    svc.updateWorkoutProgress(progressAt(2, 'work'));

    // Row another 500 m of work.
    svc.updateSessionWithPM5Data({ distance: 1010, elapsedTime: 300 });
    svc.updateWorkoutProgress(progressAt(3, 'rest'));

    // A touch of trailing rest.
    svc.updateSessionWithPM5Data({ distance: 1012, elapsedTime: 360 });

    const ended = svc.endSession();
    expect(ended).not.toBeNull();
    expect(ended!.intervalBoundaries?.length).toBe(3);
    void session;

    const { laps } = decode(fitBytes(ended!));
    // 3 recorded boundaries + a tail of 2 m → 4 laps.
    expect(laps.length).toBeGreaterThanOrEqual(3);
    // Intensity on each recorded boundary matches the segment it ended.
    // The SDK may surface the enum as either the numeric value (0/1) or the
    // decoded label ("active"/"rest"); accept both.
    const intensityOf = (l: Record<string, unknown>): string =>
      String(l['intensity'] ?? '');
    expect(intensityOf(laps[0]!)).toMatch(/active|^0$/);
    expect(intensityOf(laps[1]!)).toMatch(/rest|^1$/);
    expect(intensityOf(laps[2]!)).toMatch(/active|^0$/);
  });
});

// A real 9.1 km interval row (2026-12-31) exported 2,028 laps: 2,016 of them
// empty, all at the workout's end. Once a structured workout completes, the
// current-workout state stops updating and the ride session passes the SAME
// final progress, still carrying its last boundary, on every reading.
describe('a finished structured workout records its last boundary once', () => {
  it('ignores the same progress object handed in again on later readings', () => {
    const svc = new WorkoutService();
    svc.startSession('r', 'R', 'wkt-interval');
    svc.updateSessionWithPM5Data({ distance: 0, elapsedTime: 0 });
    const final: WorkoutProgress = {
      workoutId: 'wkt-interval',
      currentSegmentIndex: 1,
      currentSegment: { id: 's1', order: 1, type: 'work' },
      segmentElapsedTime: 0,
      segmentProgress: 100,
      totalElapsedTime: 120,
      totalProgress: 100,
      isOnTarget: true,
      deviationPercent: 0,
      isComplete: true,
      boundariesCrossed: [{ time: 120, distance: 500, intensity: 'active', segmentIndex: 0 }],
    };
    svc.updateSessionWithPM5Data({ distance: 500, elapsedTime: 120 });
    svc.updateWorkoutProgress(final);
    for (let t = 121; t < 400; t += 1) {
      svc.updateSessionWithPM5Data({ distance: 500 + (t - 120) * 4, elapsedTime: t });
      svc.updateWorkoutProgress(final);
    }
    const ended = svc.endSession()!;
    expect(ended.intervalBoundaries).toEqual([{ time: 120, distance: 500, intensity: 'active' }]);
    const { laps } = decode(fitBytes(ended));
    expect(laps.length).toBe(2);
    expect(laps.every((l) => Number(l['totalElapsedTime']) > 0)).toBe(true);
  });
});

describe('#1410 (RR-13) FR5 — a race rowed in the session is its own lap', () => {
  it('splits the row into the paddle before, the race, and the row after', () => {
    const svc = new WorkoutService();
    svc.startSession('r', 'Charles');
    for (let d = 0; d <= 2600; d += 10) svc.updateSessionWithPM5Data({ distance: d, elapsedTime: d / 4 });
    svc.setRace({ title: 'Race: Charles 2,000 m, 2 of 6', startSeconds: 50, startDistance: 200, endSeconds: 550, endDistance: 2200 });
    const ended = svc.endSession()!;
    expect(ended.race?.title).toBe('Race: Charles 2,000 m, 2 of 6');
    const { laps } = decode(fitBytes(ended));
    expect(laps.map((l) => Math.round(Number(l['totalDistance'])))).toEqual([200, 2000, 400]);
    expect(Number(laps[1]!['totalElapsedTime'])).toBeCloseTo(500, 0);
  });

  it('records nothing without a row in progress', () => {
    const svc = new WorkoutService();
    svc.setRace({ title: 'x', startSeconds: 0, startDistance: 0, endSeconds: 1, endDistance: 1 });
    expect(svc.getCurrentSession()).toBeNull();
  });
});
