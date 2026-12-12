/**
 * #1315 FR2 — CSAFE workout programming, checked byte for byte against the
 * "Concept2 PM CSAFE Communication Definition" rev 0.31 sample frames
 * (Proprietary CSAFE Workout Configuration, pp. 80-95).
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import fixture from './fixtures/intervals-icu/rv20-rate-cap-4x500.event.json';
import {
  CSAFE_MAX_FRAME_BYTES,
  DurationType,
  ScreenType,
  ScreenValueWorkout,
  WorkoutType,
  buildCsafeFrame,
  configureWorkout,
  parseFrameStatus,
  pmConfig,
  setRestDuration,
  setScreenState,
  setSplitDuration,
  setWorkoutDuration,
  setWorkoutType,
  unframeCsafe,
} from '../lib/adapters/pm5Csafe';
import {
  PM5_LIMITS,
  planPm5Workout,
  programPm5Workout,
} from '../lib/adapters/pm5WorkoutProgram';
import type { Pm5ControlIo } from '../lib/adapters/pm5DragFactorReader';
import { IntervalsIcuWorkoutService } from '../lib/adapters/intervalsIcuWorkoutService';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';

const hex = (s: string): number[] => s.trim().split(/\s+/).map((b) => parseInt(b, 16));
const frame = (commands: number[]): number[] => [...buildCsafeFrame(pmConfig(commands))];
const PREPARE = setScreenState(ScreenType.workout, ScreenValueWorkout.prepareToRowWorkout);

describe('CSAFE workout commands match the spec samples (#1315 FR2)', () => {
  it('JustRow (p. 80)', () => {
    expect(frame([...setWorkoutType(WorkoutType.justRowSplits), ...PREPARE])).toEqual(
      hex('F1 76 07 01 01 01 13 02 01 01 61 F2'),
    );
  });

  it('Fixed Distance 2000 m / 400 m splits (p. 81)', () => {
    expect(
      frame([
        ...setWorkoutType(WorkoutType.fixedDistSplits),
        ...setWorkoutDuration(DurationType.distance, 2000),
        ...setSplitDuration(DurationType.distance, 400),
        ...configureWorkout(),
        ...PREPARE,
      ]),
    ).toEqual(hex('F1 76 18 01 01 03 03 05 80 00 00 07 D0 05 05 80 00 00 01 90 14 01 01 13 02 01 01 28 F2'));
  });

  it('Fixed Time 20:00 / 4:00 splits (p. 82)', () => {
    expect(
      frame([
        ...setWorkoutType(WorkoutType.fixedTimeSplits),
        ...setWorkoutDuration(DurationType.time, 120_000),
        ...setSplitDuration(DurationType.time, 24_000),
        ...configureWorkout(),
        ...PREPARE,
      ]),
    ).toEqual(hex('F1 76 18 01 01 05 03 05 00 00 01 D4 C0 05 05 00 00 00 5D C0 14 01 01 13 02 01 01 E0 F2'));
  });

  it('Fixed Distance Interval 500 m / :30 rest (p. 90)', () => {
    expect(
      frame([
        ...setWorkoutType(WorkoutType.fixedDistInterval),
        ...setWorkoutDuration(DurationType.distance, 500),
        ...setRestDuration(30),
        ...configureWorkout(),
        ...PREPARE,
      ]),
    ).toEqual(hex('F1 76 15 01 01 07 03 05 80 00 00 01 F4 04 02 00 1E 14 01 01 13 02 01 01 0A F2'));
  });

  it('Variable Interval v500m/1:00r…4 (pp. 93-95): same frame contents as the sample', () => {
    const pace = { targetPaceMin: 100, targetPaceMax: 100 };
    const seg = (id: string, s: Partial<WorkoutSegment>): WorkoutSegment => ({ id, order: 0, type: 'work', ...s });
    const workout = {
      id: 'v', name: 'v', description: '', type: 'intervals', totalDuration: 0, targetMetric: 'pace',
      createdAt: new Date(0),
      segments: [
        seg('1', { distance: 500, ...pace }), seg('1r', { type: 'rest', duration: 60 }),
        seg('2', { duration: 180, ...pace }),
        seg('3', { distance: 1000, ...pace }),
        seg('4', { duration: 300, ...pace }), seg('4r', { type: 'rest', duration: 120 }),
      ],
    } satisfies StructuredWorkout;
    const plan = planPm5Workout(workout);
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.frames).toHaveLength(1);
    const sample = hex(`F1 76 6F 18 01 00 01 01 08 17 01 01 03 05 80 00 00 01 F4 04 02 00 3C 06 04 00 00 27 10 14 01 01 18 01 01 17 01
      00 03 05 00 00 00 46 50 04 02 00 00 06 04 00 00 27 10 14 01 01 18 01 02 17 01 01 03 05 80 00 00 03 E8 04 02 00
      00 06 04 00 00 27 10 14 01 01 18 01 03 17 01 00 03 05 00 00 00 75 30 04 02 00 78 06 04 00 00 27 10 14 01 01 13
      02 01 01 C6 F2`);
    const ours = [...plan.frames[0]!];
    // The sample's printed checksum (C6) is not the XOR of its own bytes
    // (that is 0x09), an erratum like the Fixed Time Interval sample's; the
    // contents are compared exactly and the checksum is recomputed.
    expect(unframeCsafe(Uint8Array.from(ours))).toEqual(sample.slice(1, -2));
    expect(ours.length).toBe(sample.length);
  });
});

async function rv20Workout(): Promise<StructuredWorkout> {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify([fixture]), { status: 200 })));
  const svc = new IntervalsIcuWorkoutService();
  const [plan] = await svc.fetchPlannedRowingWorkouts('token', 'i1', 7);
  return svc.toStructuredWorkout(plan!);
}

const workoutOf = (segments: Partial<WorkoutSegment>[]): StructuredWorkout => ({
  id: 'w', name: 'w', description: '', type: 'custom', totalDuration: 0, targetMetric: 'time',
  createdAt: new Date(0),
  segments: segments.map((s, i) => ({ id: `s${i}`, order: i, type: 'work', ...s })),
});

describe('planPm5Workout (#1315 FR1)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('programs the RV-20 test workout: warmup, 4 × 500 m with 1:00 rest, cooldown', async () => {
    const plan = planPm5Workout(await rv20Workout());
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.intervals).toEqual([
      { kind: 'time', value: 300, restSeconds: 0 },
      { kind: 'distance', value: 500, restSeconds: 60 },
      { kind: 'distance', value: 500, restSeconds: 60 },
      { kind: 'distance', value: 500, restSeconds: 60 },
      { kind: 'distance', value: 500, restSeconds: 60 },
      { kind: 'time', value: 180, restSeconds: 0 },
    ]);
    for (const f of plan.frames) expect(f.length).toBeLessThanOrEqual(CSAFE_MAX_FRAME_BYTES);
  });

  it('leaves rate bands out (FR4): no command carries the stroke rate', async () => {
    const plan = planPm5Workout(workoutOf([{ distance: 500, targetRateMin: 24, targetRateMax: 26 }]));
    if (!plan.ok) throw new Error(plan.reason);
    expect(unframeCsafe(Uint8Array.from(plan.frames[0]!))).toEqual(
      pmConfig([0x18, 1, 0, 0x01, 1, 0x08, 0x17, 1, 0x01, 0x03, 5, 0x80, 0, 0, 0x01, 0xf4, 0x04, 2, 0, 0, 0x14, 1, 1, ...PREPARE]),
    );
  });

  it('splits a long plan over frames of whole intervals, each under 120 bytes', () => {
    const plan = planPm5Workout(
      workoutOf(Array.from({ length: 16 }, (_, i) => (i % 2 ? { type: 'rest', duration: 60 } : { distance: 1000 }))),
    );
    if (!plan.ok) throw new Error(plan.reason);
    expect(plan.frames.length).toBeGreaterThan(1);
    plan.frames.forEach((f, i) => {
      expect(f.length).toBeLessThanOrEqual(CSAFE_MAX_FRAME_BYTES);
      const contents = unframeCsafe(Uint8Array.from(f))!;
      expect(contents[0]).toBe(0x76);
      expect(contents[1]).toBe(contents.length - 2);
      expect(contents[2]).toBe(0x18); // every frame starts on an interval
      const endsWithScreen = contents.slice(-4).join() === PREPARE.join();
      expect(endsWithScreen).toBe(i === plan.frames.length - 1);
    });
  });

  it('refuses what the PM5 cannot program, with a reason (FR3)', () => {
    const reason = (segments: Partial<WorkoutSegment>[]) => {
      const plan = planPm5Workout(workoutOf(segments));
      return plan.ok ? null : plan.reason;
    };
    expect(reason([])).toMatch(/no pieces/);
    expect(reason([{ type: 'rest', duration: 60 }, { distance: 500 }])).toMatch(/starts with a rest/);
    expect(reason([{ distance: 500 }, { type: 'rest', distance: 100 }])).toMatch(/rest is set by distance/);
    expect(reason([{ duration: 10 }])).toMatch(/0:20/);
    expect(reason([{ distance: 50 }])).toMatch(/100 m/);
    expect(reason([{ distance: 500 }, { type: 'rest', duration: 600 }])).toMatch(/9:55/);
    expect(reason(Array.from({ length: PM5_LIMITS.maxIntervals + 1 }, () => ({ distance: 500 })))).toMatch(/at most/);
  });

  it('law: every plan of valid pieces fits the PM frame limit and keeps every interval', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            distance: fc.option(fc.integer({ min: 100, max: 50_000 }), { nil: undefined }),
            duration: fc.integer({ min: 20, max: 3600 }),
            rest: fc.integer({ min: 0, max: 595 }),
          }),
          { minLength: 1, maxLength: PM5_LIMITS.maxIntervals },
        ),
        (pieces) => {
          const segments = pieces.flatMap((p): Partial<WorkoutSegment>[] => [
            p.distance !== undefined ? { distance: p.distance } : { duration: p.duration },
            ...(p.rest > 0 ? [{ type: 'rest' as const, duration: p.rest }] : []),
          ]);
          const plan = planPm5Workout(workoutOf(segments));
          if (!plan.ok) throw new Error(plan.reason);
          expect(plan.intervals).toHaveLength(pieces.length);
          let counted = 0;
          for (const f of plan.frames) {
            expect(f.length).toBeLessThanOrEqual(CSAFE_MAX_FRAME_BYTES);
            const contents = unframeCsafe(Uint8Array.from(f));
            expect(contents).not.toBeNull();
            counted += contents!.filter((_, i, a) => a[i] === 0x14 && a[i + 1] === 1 && a[i + 2] === 1).length;
          }
          expect(counted).toBeGreaterThanOrEqual(pieces.length);
        },
      ),
      { numRuns: 60 },
    );
  });
});

describe('parseFrameStatus', () => {
  it('reads Previous Frame Status from the status byte', () => {
    expect(parseFrameStatus(buildCsafeFrame([0x81, 0x76, 0x01, 0x01]))).toBe('ok');
    expect(parseFrameStatus(buildCsafeFrame([0x11]))).toBe('reject');
    expect(parseFrameStatus(buildCsafeFrame([0xa1]))).toBe('bad');
    expect(parseFrameStatus(buildCsafeFrame([0x31]))).toBe('not-ready');
    expect(parseFrameStatus(Uint8Array.from([0xf1, 0x01, 0x02, 0xf2]))).toBeNull(); // checksum
  });
});

/** A fake PM5 control channel that answers each frame with `status`. */
function fakeIo(answer: (frameIndex: number) => number | null | 'throw'): Pm5ControlIo & { writes: Uint8Array[] } {
  let listener: ((b: Uint8Array) => void) | null = null;
  const writes: Uint8Array[] = [];
  return {
    writes,
    subscribe: async (l) => {
      listener = l;
      return () => {
        listener = null;
      };
    },
    write: async (bytes) => {
      const i = writes.length;
      writes.push(bytes);
      const status = answer(i);
      if (status === 'throw') throw new Error('gatt');
      if (status !== null) queueMicrotask(() => listener?.(buildCsafeFrame([status])));
    },
  };
}

describe('programPm5Workout (#1315 FR1/FR3)', () => {
  const four = workoutOf(
    Array.from({ length: 8 }, (_, i) => (i % 2 ? { type: 'rest', duration: 60 } : { distance: 500 })),
  );

  it('sends every frame and succeeds when the PM5 answers Ok', async () => {
    const io = fakeIo(() => 0x81);
    const result = await programPm5Workout(io, four);
    expect(result).toEqual({ ok: true, intervals: 4 });
    const plan = planPm5Workout(four);
    expect(io.writes.map((w) => [...w])).toEqual(plan.ok ? plan.frames.map((f) => [...f]) : []);
  });

  it('gives up with a reason on Reject, a dead channel, silence or an unsupported plan', async () => {
    expect(await programPm5Workout(fakeIo(() => 0x11), four)).toEqual({
      ok: false,
      reason: 'the PM5 rejected the workout',
    });
    expect((await programPm5Workout(fakeIo(() => 'throw'), four)).ok).toBe(false);
    expect(await programPm5Workout(fakeIo(() => null), four, 20)).toEqual({
      ok: false,
      reason: 'the PM5 did not answer',
    });
    const io = fakeIo(() => 0x81);
    expect((await programPm5Workout(io, workoutOf([{ duration: 5 }]))).ok).toBe(false);
    expect(io.writes).toHaveLength(0);
  });
});
