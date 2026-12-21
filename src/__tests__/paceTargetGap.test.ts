import { describe, expect, it } from 'vitest';
import fc from 'fast-check';

import { paceTargetGap, targetSplitOf } from '../lib/ui/paceTargetGap';
import { WorkoutProgressController } from '../lib/utils/workoutProgress';
import { complianceOf } from '../lib/utils/workoutPlan';
import type { StructuredWorkout, WorkoutSegment } from '../lib/types/index';
import { ReadingNormaliser, type RawReading } from '../lib/domain/rowReading';

/** #1606 AC1 / AC2 — the split tile's gap to the pace band. */

const band = { targetPaceMin: 135, targetPaceMax: 145 };

describe('#1606 paceTargetGap', () => {
  it('inside the band: "on target"', () => {
    expect(paceTargetGap({ isOnTarget: true, paceWindowMean: 140, deviations: { pace: 0 } }, band)).toMatchObject({ kind: 'on', text: 'on target' });
  });

  it('faster or slower: seconds to the near edge, tenths under 10 s', () => {
    expect(paceTargetGap({ isOnTarget: false, paceWindowMean: 132.6, deviations: { pace: 1.8 } }, band)).toMatchObject({ kind: 'faster', text: '2.4 s faster' });
    expect(paceTargetGap({ isOnTarget: false, paceWindowMean: 157.2, deviations: { pace: -8 } }, band)).toMatchObject({ kind: 'slower', text: '12 s slower' });
    expect(paceTargetGap({ isOnTarget: false, paceWindowMean: 157.2, deviations: { pace: -8 } }, band)!.label).toBe('12 seconds slower than the target pace');
  });

  it('nothing while the compliance is settling, before a pace sample, or with no pace band (FR3)', () => {
    expect(paceTargetGap({ isOnTarget: null, paceWindowMean: 140, deviations: { pace: 0 } }, band)).toBeNull();
    expect(paceTargetGap({ isOnTarget: true }, band)).toBeNull();
    expect(paceTargetGap({ isOnTarget: true, paceWindowMean: 140, deviations: {} }, {})).toBeNull();
    expect(paceTargetGap(null, band)).toBeNull();
  });
});

describe('#1606 AC2 — the tile and the workout panel agree on every sample of a replayed row', () => {
  const workout = (segments: WorkoutSegment[]): StructuredWorkout => ({
    id: 'w',
    name: 'replay',
    description: '',
    type: 'custom',
    segments,
    totalDuration: 1200,
    targetMetric: 'pace',
    createdAt: new Date('2026-12-01'),
  });
  const seg: WorkoutSegment = { id: 's0', order: 0, type: 'work', duration: 1200, intensity: 'zone2', ...band };
  const expected = { 'on-target': 'on', 'too-fast': 'faster', 'too-slow': 'slower', settling: null } as const;

  it('for any stroke-by-stroke pace trace', () => {
    fc.assert(
      fc.property(fc.array(fc.double({ min: 115, max: 170, noNaN: true }), { minLength: 1, maxLength: 60 }), fc.boolean(), (paces, strokes) => {
        const n = new ReadingNormaliser();
        n.next({ elapsedTime: 0, distance: 0 });
        const ctl = new WorkoutProgressController(workout([seg]));
        paces.forEach((pace, i) => {
          const raw = { elapsedTime: (i + 1) * 2, distance: (i + 1) * 8, pace, ...(strokes ? { strokeCount: i + 1 } : {}) } as RawReading;
          const progress = ctl.update(n.next(raw));
          const word = complianceOf(progress, progress.currentSegment);
          const gap = paceTargetGap(progress, progress.currentSegment);
          expect(word in expected).toBe(true);
          expect(gap?.kind ?? null).toBe(expected[word as keyof typeof expected]);
        });
      }),
      { numRuns: 200 },
    );
  });
});

describe('targetSplitOf (#1607 FR3)', () => {
  it("is the band's middle, either edge alone, or null", () => {
    expect(targetSplitOf({ targetPaceMin: 110, targetPaceMax: 120 })).toBe(115);
    expect(targetSplitOf({ targetPaceMin: 110 })).toBe(110);
    expect(targetSplitOf({})).toBeNull();
    expect(targetSplitOf(null)).toBeNull();
  });
});
