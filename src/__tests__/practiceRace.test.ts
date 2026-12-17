/**
 * #1516 (UX-08) — a practice race against bots: the opposition's pace from
 * the rower's own (or 2:15 / 2:00 / 1:50 per 500 m), five bots, no scripted
 * mishaps, and the rower's pace read from their recent rows.
 */
import { describe, expect, it } from 'vitest';
import { PRACTICE_DEFAULT_PACES, myRecentPace, practicePaceS500, practiceSettings } from '../lib/ui/practiceRace';

describe('practicePaceS500 (#1516 FR1)', () => {
  it('without a known pace: 2:15, 2:00, 1:50 per 500 m', () => {
    expect(PRACTICE_DEFAULT_PACES).toEqual({ slower: 135, even: 120, faster: 110 });
    expect(practicePaceS500('slower', null)).toBe(135);
    expect(practicePaceS500('even', null)).toBe(120);
    expect(practicePaceS500('faster', null)).toBe(110);
  });

  it('from my pace: slower, about my pace, faster', () => {
    expect(practicePaceS500('slower', 125)).toBe(133);
    expect(practicePaceS500('even', 125)).toBe(125);
    expect(practicePaceS500('faster', 125)).toBe(119);
  });
});

describe('practiceSettings (#1516 FR1/FR2)', () => {
  it('five bots at the chosen pace, no false starts, stops or drop-outs', () => {
    const s = practiceSettings({ kind: 'regatta', distanceM: 500, level: 'even', myPaceS500: null });
    expect(s).toMatchObject({ kind: 'regatta', distanceM: 500, crews: 6, falseStart: false, stopAtM: null, disconnectForS: null });
    expect(s.paceMps).toBeCloseTo(500 / 120, 5);
  });
});

describe('myRecentPace (#1516 FR1)', () => {
  const row = (averagePace: number, distance = 2000) => ({ averagePace, distance });

  it('is null with no rows of any length', () => {
    expect(myRecentPace([])).toBeNull();
    expect(myRecentPace([row(120, 100)])).toBeNull();
  });

  it('is the median split of the latest rows of 500 m or more', () => {
    expect(myRecentPace([row(130), row(120), row(125), row(0), row(110, 50)])).toBe(125);
  });
});
