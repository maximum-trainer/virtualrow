/**
 * Pins `WorkoutProgressController.update` over 40 seeded workouts — time and
 * distance segments, rests, repeats, and every mix of pace, power, heart-rate
 * and rate targets — each fed 120 seeded readings (some with strokes, some
 * without, some with gaps that cross several segments) on a fake wall clock.
 * Every progress object is recorded (its segment by id), numbers rounded to six significant
 * figures so Node versions agree: the first 8 workouts line by line, the
 * rest as one digest per workout to keep the snapshot small. Recorded before the compliance check and
 * the segment stepping were split into small functions.
 */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import { ReadingNormaliser, type RawReading } from '../lib/domain/rowReading';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';

/** mulberry32: a small seeded generator, so the rows are the same on every run. */
function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const TYPES: readonly WorkoutSegment['type'][] = ['warmup', 'work', 'rest', 'cooldown', 'interval'];

function randomSegment(next: () => number, order: number): WorkoutSegment {
  const seg: WorkoutSegment = {
    id: `s${order}`,
    order,
    type: TYPES[Math.floor(next() * TYPES.length)] ?? 'work',
    intensity: 'zone2',
  };
  if (next() < 0.65) seg.duration = 5 + Math.floor(next() * 40);
  else seg.distance = 20 + Math.floor(next() * 150);
  if (next() < 0.5) {
    seg.targetPaceMin = 110 + Math.floor(next() * 30);
    seg.targetPaceMax = seg.targetPaceMin + Math.floor(next() * 15);
  }
  if (next() < 0.4) seg.targetPower = 120 + Math.floor(next() * 180);
  if (next() < 0.4) {
    seg.targetHeartRateMin = 120 + Math.floor(next() * 30);
    seg.targetHeartRateMax = seg.targetHeartRateMin + Math.floor(next() * 20);
  }
  if (next() < 0.4) {
    seg.targetRateMin = 18 + Math.floor(next() * 8);
    seg.targetRateMax = seg.targetRateMin + Math.floor(next() * 4);
  }
  if (next() < 0.15) seg.repeat = 2 + Math.floor(next() * 3);
  return seg;
}

function randomWorkout(next: () => number, index: number): StructuredWorkout {
  const segments = Array.from({ length: 2 + Math.floor(next() * 6) }, (_, i) => randomSegment(next, i));
  return {
    id: `w${index}`,
    name: 'characterisation',
    description: '',
    type: 'custom',
    segments,
    totalDuration: 60 + Math.floor(next() * 600),
    targetMetric: 'pace',
    createdAt: new Date('2026-12-01'),
  };
}

/** Rounds every number so last-bit float differences between Node versions don't show. */
function describeProgress(progress: object): string {
  return JSON.stringify(progress, (key, value: unknown) => {
    if (key === 'currentSegment' && typeof value === 'object' && value !== null && 'id' in value) return value.id;
    if (value === undefined) return '<undefined>';
    if (typeof value === 'number' && !Number.isInteger(value)) return Number(value.toPrecision(6));
    return value;
  });
}

describe('WorkoutProgressController — characterisation', () => {
  it('gives the recorded progress for 40 seeded workouts of 80 readings each', () => {
    const next = seeded(1179);
    const lines: string[] = [];
    for (let w = 0; w < 40; w++) {
      let wallMs = 1_000_000;
      const controller = new WorkoutProgressController(randomWorkout(next, w), { now: () => wallMs });
      const normaliser = new ReadingNormaliser();
      normaliser.next({ elapsedTime: 0, distance: 0 });
      const withStrokes = next() < 0.6;
      const rows: string[] = [];
      let t = 0;
      let d = 0;
      let strokes = 0;
      for (let r = 0; r < 80; r++) {
        const gap = next() < 0.05 ? 10 + next() * 40 : 0.5 + next() * 2;
        t += gap;
        d += gap * (3 + next() * 2);
        wallMs += gap * 1000 * (next() < 0.1 ? 3 : 1);
        if (withStrokes && next() < 0.5) strokes += 1;
        const raw: RawReading = { elapsedTime: t, distance: d };
        if (next() < 0.9) raw.pace = 100 + next() * 60;
        if (next() < 0.7) raw.power = 100 + next() * 250;
        if (next() < 0.6) raw.heartRate = 110 + Math.floor(next() * 70);
        if (next() < 0.8) raw.cadence = 16 + next() * 14;
        if (withStrokes) raw.strokeCount = strokes;
        rows.push(`${w}.${r} ${describeProgress(controller.update(normaliser.next(raw)))}`);
      }
      if (w < 8) lines.push(...rows);
      else lines.push(`${w} ${createHash('sha256').update(rows.join('\n')).digest('hex').slice(0, 16)}`);
    }
    expect(lines.join('\n')).toMatchSnapshot();
    // Heavy corpus: give CI's coverage run room.
  }, 30_000);
});
