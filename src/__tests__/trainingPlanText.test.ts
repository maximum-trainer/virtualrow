// #1674 — Training tab wording.
import { describe, expect, it } from 'vitest';
import { describeStep, format2kTime, formatDay, formatDuration, formatShortDay, planSubtitle } from '../lib/ui/trainingPlanText';
import type { PlanStep } from '../lib/domain/trainingPlanFormat';

const step = (targets: PlanStep['targets'], length: PlanStep['length'] = { seconds: 1200 }, kind: PlanStep['kind'] = 'work'): PlanStep => ({ type: 'step', kind, length, targets });

describe('trainingPlanText', () => {
  it('durations', () => {
    expect(formatDuration(600)).toBe('10 min');
    expect(formatDuration(90)).toBe('1 min 30 s');
    expect(formatDuration(4500)).toBe('1 h 15 min');
    expect(formatDuration(3600)).toBe('1 h');
    expect(formatDuration(45)).toBe('45 s');
  });
  it('steps, with and without a benchmark', () => {
    const s = step({ rate: { min: 20, max: 22 }, hrZone: { min: 2, max: 2 }, pace: { min: 18, max: 18 } });
    expect(describeStep(s)).toBe('20 min work · r20–22 · Z2 · 2k split +18 s');
    expect(describeStep(s, 125)).toBe('20 min work · r20–22 · Z2 · 2k split +18 s (2:23)');
    expect(describeStep(step({ rate: { min: 18, max: 18 }, pace: { min: 0, max: 0 } }, { metres: 2000 }), 120)).toBe('2,000 m work · r18 · 2k split (2:00)');
    expect(describeStep(step({ hrZone: { min: 4, max: 5 }, pace: { min: -2, max: 2 } }, { seconds: 90 }, 'rest'), 120)).toBe('1 min 30 s rest · Z4–Z5 · 2k split -2 to +2 s (1:58–2:02)');
    expect(describeStep(step({}, { seconds: 300 }, 'cooldown'))).toBe('5 min cool-down');
  });
  it('subtitle, dates and 2k time', () => {
    expect(planSubtitle({ distance: 'half', level: 'advanced', weeks: 12, sessionsPerWeek: 5 })).toBe('Half marathon · Advanced · 12 weeks · 5 sessions a week');
    expect(formatDay('2027-01-04')).toBe('4 Jan 2027');
    expect(formatShortDay('2027-01-04')).toBe('Mon 4 Jan');
    expect(format2kTime(430)).toBe('7:10.0');
    expect(format2kTime(405.25)).toBe('6:45.3');
  });
});
