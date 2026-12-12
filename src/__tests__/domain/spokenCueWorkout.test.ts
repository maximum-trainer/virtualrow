// #1138 FR1 — the bridge from a running structured workout to the spoken-cue
// controller's `interval` and `compliancePrompt` inputs.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { WorkoutProgress, WorkoutSegment } from '../../lib/types/index';
import {
  spokenCompliancePrompt,
  spokenInterval,
} from '../../lib/domain/spokenCueWorkout';
import { initialSpokenCueState, stepSpokenCues } from '../../lib/domain/spokenCues';

const seg = (overrides: Partial<WorkoutSegment> & Pick<WorkoutSegment, 'type'>): WorkoutSegment => ({
  id: `s-${overrides.type}-${overrides.order ?? 0}`,
  order: overrides.order ?? 0,
  ...overrides,
});

const progressOn = (
  segments: readonly WorkoutSegment[],
  index: number,
  overrides: Partial<WorkoutProgress> = {},
): WorkoutProgress => {
  const current = segments[index];
  if (!current) throw new Error(`no segment ${index}`);
  return {
    workoutId: 'w',
    currentSegmentIndex: index,
    currentSegment: current,
    segmentElapsedTime: 0,
    segmentProgress: 0,
    totalElapsedTime: 0,
    totalProgress: 0,
    isOnTarget: true,
    deviationPercent: 0,
    ...overrides,
  };
};

// 10 min warm-up, 3 × (4 min work / 2 min rest), 5 min cool-down.
const PLAN: readonly WorkoutSegment[] = [
  seg({ type: 'warmup', duration: 600, order: 0 }),
  seg({ type: 'work', duration: 240, order: 1, targetRateMin: 24, targetRateMax: 26 }),
  seg({ type: 'rest', duration: 120, order: 2 }),
  seg({ type: 'work', duration: 240, order: 3, targetRateMin: 24, targetRateMax: 26 }),
  seg({ type: 'rest', duration: 120, order: 4 }),
  seg({ type: 'work', duration: 240, order: 5, targetPaceMin: 110, targetPaceMax: 115 }),
  seg({ type: 'cooldown', duration: 300, order: 6 }),
];

describe('spokenInterval', () => {
  it('is null without a running workout', () => {
    expect(spokenInterval(null, PLAN, null)).toBeNull();
  });

  it('numbers only the work intervals, and names warm-up, rest and cool-down', () => {
    const names = PLAN.map((_, i) => spokenInterval(progressOn(PLAN, i), PLAN, null)?.name);
    expect(names).toEqual([
      'Warm up',
      'Interval 1',
      'Rest',
      'Interval 2',
      'Rest',
      'Interval 3',
      'Cool down',
    ]);
  });

  it('counts the seconds left in a timed segment', () => {
    const view = spokenInterval(progressOn(PLAN, 1, { segmentElapsedTime: 231 }), PLAN, null);
    expect(view?.secondsToBoundary).toBe(9);
    expect(view?.inRest).toBe(false);
  });

  it('estimates the seconds left in a distance segment from the split', () => {
    const plan = [seg({ type: 'work', distance: 1000 })];
    // 900 m of 1000 m rowed at 2:00/500 m → 100 m at 0.24 s/m = 24 s.
    const view = spokenInterval(progressOn(plan, 0, { segmentProgress: 90 }), plan, 120);
    expect(view?.secondsToBoundary).toBeCloseTo(24, 6);
    expect(spokenInterval(progressOn(plan, 0, { segmentProgress: 90 }), plan, null)?.secondsToBoundary)
      .toBeNull();
  });

  it('reports a finished workout as complete', () => {
    const view = spokenInterval(progressOn(PLAN, 6, { isComplete: true }), PLAN, null);
    expect(view?.complete).toBe(true);
  });

  it('never reports negative seconds, and numbers stay inside the plan (fast-check)', () => {
    const workCount = PLAN.filter((s) => s.type === 'work' || s.type === 'interval').length;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: PLAN.length - 1 }),
        fc.double({ min: 0, max: 2000, noNaN: true }),
        (index, elapsed) => {
          const view = spokenInterval(progressOn(PLAN, index, { segmentElapsedTime: elapsed }), PLAN, 120);
          expect(view).not.toBeNull();
          if (view?.secondsToBoundary != null) expect(view.secondsToBoundary).toBeGreaterThanOrEqual(0);
          const match = /^Interval (\d+)$/.exec(view?.name ?? '');
          if (match) {
            const n = Number(match[1]);
            expect(n).toBeGreaterThanOrEqual(1);
            expect(n).toBeLessThanOrEqual(workCount);
          }
        },
      ),
      { seed: 1138, numRuns: 200 },
    );
  });
});

describe('spokenCompliancePrompt', () => {
  const rated = PLAN[1]!;
  const paced = PLAN[5]!;

  it('says nothing on target, while settling, on a rest or without a target', () => {
    expect(spokenCompliancePrompt(null)).toBeNull();
    expect(spokenCompliancePrompt(progressOn(PLAN, 1, { isOnTarget: true }))).toBeNull();
    expect(spokenCompliancePrompt(progressOn(PLAN, 1, { isOnTarget: null }))).toBeNull();
    expect(spokenCompliancePrompt(progressOn(PLAN, 2, { isOnTarget: false, deviationPercent: -8 })))
      .toBeNull();
    expect(spokenCompliancePrompt(progressOn(PLAN, 0, { isOnTarget: false, deviationPercent: -8 })))
      .toBeNull();
    expect(rated.type).toBe('work');
  });

  it('asks for the rate when the rate is the worst offender', () => {
    expect(
      spokenCompliancePrompt(
        progressOn(PLAN, 1, { isOnTarget: false, deviationPercent: -9, deviations: { rate: -9 } }),
      ),
    ).toBe('rate up');
    expect(
      spokenCompliancePrompt(
        progressOn(PLAN, 1, { isOnTarget: false, deviationPercent: 7, deviations: { rate: 7 } }),
      ),
    ).toBe('rate down');
  });

  it('says ease off / push on for pace, power and heart rate', () => {
    expect(paced.type).toBe('work');
    expect(
      spokenCompliancePrompt(
        progressOn(PLAN, 5, { isOnTarget: false, deviationPercent: 4, deviations: { pace: 4 } }),
      ),
    ).toBe('ease off');
    expect(
      spokenCompliancePrompt(
        progressOn(PLAN, 5, { isOnTarget: false, deviationPercent: -4, deviations: { pace: -4 } }),
      ),
    ).toBe('push on');
  });

  it('points the same way as the deviation (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -50, max: 50, noNaN: true }).filter((v) => v !== 0),
        fc.constantFrom<'pace' | 'rate'>('pace', 'rate'),
        (deviation, metric) => {
          const index = metric === 'rate' ? 1 : 5;
          const prompt = spokenCompliancePrompt(
            progressOn(PLAN, index, {
              isOnTarget: false,
              deviationPercent: deviation,
              deviations: { [metric]: deviation },
            }),
          );
          const slowDown = prompt === 'ease off' || prompt === 'rate down';
          expect(slowDown).toBe(deviation > 0);
        },
      ),
      { seed: 1138, numRuns: 200 },
    );
  });
});

describe('spoken workout cues end to end through the controller', () => {
  it('announces the interval start, the ten-second warning, the rest and the finish', () => {
    let state = initialSpokenCueState();
    const said: string[] = [];
    const tick = (progress: WorkoutProgress, nowMs: number): void => {
      const step = stepSpokenCues(state, {
        nowMs,
        distanceMetres: 0,
        splitSecondsPer500: null,
        compliancePrompt: spokenCompliancePrompt(progress),
        startPhase: 'rowing',
        interval: spokenInterval(progress, PLAN, null),
      });
      state = step.state;
      said.push(...step.utterances);
    };
    tick(progressOn(PLAN, 0, { segmentElapsedTime: 0 }), 0);
    tick(progressOn(PLAN, 0, { segmentElapsedTime: 591 }), 591_000);
    tick(progressOn(PLAN, 1, { segmentElapsedTime: 0 }), 600_000);
    tick(progressOn(PLAN, 2, { segmentElapsedTime: 0 }), 840_000);
    tick(progressOn(PLAN, 6, { segmentElapsedTime: 300, isComplete: true }), 2_000_000);
    expect(said).toEqual(['ten seconds', 'Interval 1', 'Rest', 'Cool down', 'Workout complete']);
  });

  it('speaks a compliance prompt at most once every 20 s', () => {
    let state = initialSpokenCueState();
    const said: string[] = [];
    for (let s = 0; s <= 45; s++) {
      const progress = progressOn(PLAN, 1, {
        segmentElapsedTime: 10 + s,
        isOnTarget: false,
        deviationPercent: -9,
        deviations: { rate: -9 },
      });
      const step = stepSpokenCues(state, {
        nowMs: s * 1000,
        distanceMetres: 0,
        splitSecondsPer500: null,
        compliancePrompt: spokenCompliancePrompt(progress),
        startPhase: 'rowing',
        interval: spokenInterval(progress, PLAN, null),
      });
      state = step.state;
      said.push(...step.utterances);
    }
    expect(said).toEqual(['rate up two', 'rate up two', 'rate up two']);
  });
});
