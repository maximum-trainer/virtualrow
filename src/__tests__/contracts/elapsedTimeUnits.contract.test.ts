import { describe, it, expect } from 'vitest';
import { WorkoutService } from '../../lib/adapters/workoutService';
import { WorkoutProgressController } from '../../lib/utils/workoutProgress';
import type { PM5Data, StructuredWorkout } from '../../lib/types/index';
import { ReadingNormaliser, type RowReading } from '../../lib/domain/rowReading';

/**
 * #1120 FR3: the same `PM5Data` sequence fed to `WorkoutService` and to
 * `WorkoutProgressController` must agree on elapsed seconds. This failed
 * before the controller's `/ 1000` was removed; a seconds-based reading
 * divided by 1000 gave near-zero elapsed inside the controller, while
 * the service already treated the field as seconds.
 *
 * #1121 — the controller now takes a `RowReading`; the readings are
 * produced by a normaliser primed to zero, mirroring the service's own.
 */

const workout: StructuredWorkout = {
  id: 'w',
  name: 'w',
  description: '',
  type: 'custom',
  segments: [
    { id: 's0', order: 0, type: 'work', duration: 60 },
    { id: 's1', order: 1, type: 'work', duration: 60 },
  ],
  totalDuration: 120,
  targetMetric: 'pace',
  createdAt: new Date(),
};

const pm5 = (seconds: number, metres: number): PM5Data => ({
  elapsedTime: seconds,
  distance: metres,
});

function readingStream(): (seconds: number, metres: number) => RowReading {
  const n = new ReadingNormaliser();
  n.next({ elapsedTime: 0, distance: 0 });
  return (seconds: number, metres: number): RowReading =>
    n.next({ elapsedTime: seconds, distance: metres });
}

describe('elapsed-time units contract (#1120)', () => {
  it('WorkoutService and WorkoutProgressController agree within 1 s for the same stream', () => {
    const service = new WorkoutService();
    service.startSession('r', 'R');
    const controller = new WorkoutProgressController(workout);
    const r = readingStream();

    const sequence = [0, 10, 30, 59, 60, 61, 90, 120];
    for (const t of sequence) {
      service.updateSessionWithPM5Data(pm5(t, t * 4));
      const progress = controller.update(r(t, t * 4));
      const serviceDuration = service.getCurrentSession()?.duration ?? 0;
      expect(Math.abs(progress.totalElapsedTime - serviceDuration)).toBeLessThanOrEqual(1);
    }
  });

  it('the controller advances a 60 s segment at 60 s of elapsed seconds', () => {
    const controller = new WorkoutProgressController(workout);
    const r = readingStream();
    expect(controller.update(r(59, 240)).currentSegmentIndex).toBe(0);
    expect(controller.update(r(60, 250)).currentSegmentIndex).toBe(1);
    expect(controller.update(r(61, 260)).segmentElapsedTime).toBe(1);
  });

  it('remaining time for a 300 s segment reads 3:00 at elapsed=120', () => {
    const w: StructuredWorkout = {
      ...workout,
      segments: [{ id: 's0', order: 0, type: 'work', duration: 300 }],
      totalDuration: 300,
    };
    const controller = new WorkoutProgressController(w);
    const r = readingStream();
    const progress = controller.update(r(120, 480));
    expect(progress.segmentElapsedTime).toBe(120);
    const segmentDuration = progress.currentSegment.duration ?? 0;
    const remaining = segmentDuration - progress.segmentElapsedTime;
    expect(remaining).toBe(180);
  });
});
