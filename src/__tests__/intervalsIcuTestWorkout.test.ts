// #1139 FR6 — the predefined RV-20 test workout, kept in source control in
// intervals.icu's own planned-event shape (workout_doc with nested `reps`,
// distance steps and `cadence: { start, end, units }`). It is loaded through
// the same adapter the app uses, executed against a simulated row, and the
// recorded activity must match the workout's format lap for lap.

import { describe, it, expect, vi, afterEach } from 'vitest';
import { Decoder, Stream } from '@garmin/fitsdk';
import fixture from './fixtures/intervals-icu/rv20-rate-cap-4x500.event.json';
import { IntervalsIcuWorkoutService } from '../lib/adapters/intervalsIcuWorkoutService';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import { expandRepeats, validateWorkout } from '../lib/utils/workoutPlan';
import { ReadingNormaliser } from '../lib/domain/rowReading';
import { WorkoutService } from '../lib/adapters/workoutService';
import { encodeSession } from '../lib/adapters/fitEncoderService';
import { computeWorkAverages } from '../lib/domain/workoutWorkAverages';
import type { StructuredWorkout } from '../lib/types/index';

async function loadFixture(): Promise<StructuredWorkout> {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify([fixture]), { status: 200 })),
  );
  const svc = new IntervalsIcuWorkoutService();
  const plans = await svc.fetchPlannedRowingWorkouts('token', 'i1', 7);
  expect(plans).toHaveLength(1);
  return svc.toStructuredWorkout(plans[0]!);
}

afterEach(() => vi.unstubAllGlobals());

describe('#1139 FR6 — predefined intervals.icu test workout', () => {
  it('loads every step: warmup, 4 × (500 m work, 1:00 rest), cooldown, with rate bands', async () => {
    const workout = await loadFixture();
    expect(validateWorkout(workout).valid).toBe(true);
    const segs = expandRepeats(workout.segments);
    expect(segs.map((s) => s.type)).toEqual([
      'warmup',
      'work', 'rest', 'work', 'rest', 'work', 'rest', 'work', 'rest',
      'cooldown',
    ]);
    expect(segs[0]).toMatchObject({ duration: 300, targetRateMin: 18, targetRateMax: 20 });
    expect(segs[1]).toMatchObject({ distance: 500, targetRateMin: 24, targetRateMax: 26 });
    expect(segs[1]!.duration).toBeUndefined();
    expect(segs[2]).toMatchObject({ duration: 60 });
    expect(segs[2]!.targetRateMin).toBeUndefined();
    expect(segs[9]).toMatchObject({ duration: 180, targetRateMin: 18, targetRateMax: 18 });
  });

  it('executes against a simulated row and the activity matches the workout lap for lap', async () => {
    const workout = await loadFixture();
    const controller = new WorkoutProgressController(workout);
    const normaliser = new ReadingNormaliser();
    const svc = new WorkoutService();
    svc.startSession('r', 'R', workout.id);

    // 1 Hz PM5 frames: 3:00/500 m on warmup/cooldown, 1:50 on work, the
    // flywheel spinning down to 0.5 m/s on rest.
    let t = 0;
    let d = 0;
    let guard = 0;
    while (!controller.getProgress().isComplete && guard++ < 3000) {
      const seg = controller.getProgress().currentSegment;
      const speed = seg.type === 'work' ? 500 / 110 : seg.type === 'rest' ? 0.5 : 500 / 180;
      t += 1;
      d += speed;
      const frame = { elapsedTime: t, distance: d, cadence: seg.type === 'work' ? 25 : 19 };
      svc.updateSessionWithPM5Data(frame);
      const reading = normaliser.next(frame);
      const progress = controller.update(reading);
      svc.updateWorkoutProgress(progress);
    }
    expect(controller.getProgress().isComplete).toBe(true);
    const session = svc.endSession()!;

    const kinds = (session.intervalBoundaries ?? []).map((b) => b.intensity);
    expect(kinds).toEqual([
      'active',
      'active', 'rest', 'active', 'rest', 'active', 'rest', 'active', 'rest',
      'active',
    ]);

    // Work averages cover the four 500 m pieces only (AC "Rest excluded").
    const work = computeWorkAverages(session);
    expect(work.restDuration).toBeCloseTo(240, 0);

    // The FIT the app uploads carries the same laps.
    const { messages, errors } = new Decoder(Stream.fromByteArray(encodeSession(session))).read();
    expect(errors).toEqual([]);
    const laps = (messages.lapMesgs ?? []) as unknown as Array<Record<string, unknown>>;
    expect(laps).toHaveLength(10);
    const workLaps = laps.filter((_, i) => i >= 1 && i <= 8 && i % 2 === 1);
    for (const lap of workLaps) {
      expect(Number(lap['totalDistance'])).toBeCloseTo(500, 0);
      // 1 Hz frames: the first second of a piece is still at the previous speed.
      expect(Math.abs(Number(lap['totalElapsedTime']) - 110)).toBeLessThan(2);
    }
    const restLaps = laps.filter((_, i) => i >= 2 && i <= 8 && i % 2 === 0);
    for (const lap of restLaps) {
      expect(String(lap['intensity'])).toMatch(/rest|^1$/);
      expect(Math.abs(Number(lap['totalElapsedTime']) - 60)).toBeLessThan(1);
    }
  });
});
