// #1654 — route of the week: the week, the pick and the entry rules.
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  MAX_COURSE_M,
  MIN_COURSE_M,
  MIN_SPLIT_SECONDS,
  REPEAT_WINDOW,
  WEEK_MS,
  eligibleCourseIds,
  finishSeconds,
  isRevealed,
  nextWeekStart,
  pickCourse,
  pickHistory,
  revealAt,
  weekStartOf,
  type CatalogueCourse,
} from '../../lib/domain/routeOfTheWeek';

const DAY = 86_400_000;
const SUN_2027_01_03 = Date.UTC(2027, 0, 3);
// 2020-01-01 .. 2040-01-01
const instant = fc.integer({ min: Date.UTC(2020, 0, 1), max: Date.UTC(2040, 0, 1) });

describe('#1654 week maths', () => {
  it('a week starts at Sunday 00:00 UTC and holds the instant', () => {
    fc.assert(
      fc.property(instant, (now) => {
        const start = weekStartOf(now);
        const d = new Date(start);
        expect(d.getUTCDay()).toBe(0);
        expect(d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() + d.getUTCMilliseconds()).toBe(0);
        expect(start).toBeLessThanOrEqual(now);
        expect(now).toBeLessThan(start + WEEK_MS);
        expect(nextWeekStart(now)).toBe(start + WEEK_MS);
      }),
    );
  });

  it('flips exactly at Sunday 00:00:00.000 UTC', () => {
    expect(weekStartOf(SUN_2027_01_03 - 1)).toBe(SUN_2027_01_03 - WEEK_MS);
    expect(weekStartOf(SUN_2027_01_03)).toBe(SUN_2027_01_03);
  });

  it('next week is revealed from Thursday 00:00 UTC (D2-a)', () => {
    expect(new Date(revealAt(SUN_2027_01_03)).getUTCDay()).toBe(4);
    expect(revealAt(SUN_2027_01_03)).toBe(SUN_2027_01_03 - 3 * DAY);
    expect(isRevealed(SUN_2027_01_03, SUN_2027_01_03 - 3 * DAY - 1)).toBe(false);
    expect(isRevealed(SUN_2027_01_03, SUN_2027_01_03 - 3 * DAY)).toBe(true);
  });
});

const course = (id: string, distanceMeters = 5000, status = 'established'): CatalogueCourse => ({ id, name: `Course ${id}`, distanceMeters, status });
const complete = { waterway: true, landscape: true, elevation: true };

describe('#1654 eligible pool (D1-a)', () => {
  it('keeps established 1–10 km courses with a complete bundle, sorted', () => {
    const catalogue = [
      course('9'),
      course('10'),
      course('2', MIN_COURSE_M - 1),
      course('3', MAX_COURSE_M + 1),
      course('4', 5000, 'provisional'),
      course('5'),
      course('6'),
    ];
    const index = new Map([
      ['9', complete],
      ['10', complete],
      ['2', complete],
      ['3', complete],
      ['4', complete],
      ['5', { ...complete, elevation: false }],
    ]);
    expect(eligibleCourseIds(catalogue, index)).toEqual(['10', '9']);
  });

  it('without an index, falls back to the catalogue rules alone', () => {
    expect(eligibleCourseIds([course('b'), course('a'), course('c', 400)], null)).toEqual(['a', 'b']);
  });
});

const pool = (n: number) => Array.from({ length: n }, (_, i) => String(i + 1));

describe('#1654 deterministic pick (FR1)', () => {
  it('is the same for the same week, pool and history', () => {
    fc.assert(
      fc.property(instant, fc.integer({ min: 1, max: 200 }), (now, n) => {
        const week = weekStartOf(now);
        const ids = pool(n);
        expect(pickCourse(week, ids, [])).toBe(pickCourse(week, [...ids].reverse(), []));
      }),
    );
  });

  it('never repeats inside the last 12 weeks, and only picks eligible ids (520 weeks)', () => {
    fc.assert(
      fc.property(fc.integer({ min: REPEAT_WINDOW + 1, max: 170 }), fc.integer({ min: 0, max: 400 }), (n, offset) => {
        const ids = pool(n);
        const first = SUN_2027_01_03 + offset * WEEK_MS;
        const picks = pickHistory(first, 520, ids);
        expect(picks).toHaveLength(520);
        for (let i = 0; i < picks.length; i += 1) {
          expect(ids).toContain(picks[i]);
          expect(picks.slice(Math.max(0, i - REPEAT_WINDOW), i)).not.toContain(picks[i]);
        }
      }),
      { numRuns: 25 },
    );
  });

  it('a small pool shrinks the repeat window and never throws', () => {
    for (const n of [1, 2, 5, 12]) {
      const picks = pickHistory(SUN_2027_01_03, 60, pool(n));
      expect(picks).toHaveLength(60);
      for (let i = 1; i < picks.length && n > 1; i += 1) expect(picks[i]).not.toBe(picks[i - 1]);
    }
  });

  it('an empty pool picks nothing', () => {
    expect(pickCourse(SUN_2027_01_03, [], [])).toBeNull();
  });

  it('spreads picks over the pool', () => {
    const picks = pickHistory(SUN_2027_01_03, 520, pool(160));
    expect(new Set(picks).size).toBeGreaterThan(150);
  });
});

const steady = (metres: number, seconds: number) => {
  const out: { t: number; distance: number }[] = [];
  for (let t = 0; t <= Math.ceil(seconds); t += 1) out.push({ t, distance: Math.min(metres, (metres * t) / seconds) });
  return out;
};

describe('#1654 finish time over the full course (D6-a)', () => {
  it('interpolates the moment the course length is reached', () => {
    expect(finishSeconds(steady(5000, 1200), 5000)).toBeCloseTo(1200, 6);
    expect(finishSeconds([{ t: 0, distance: 0 }, { t: 10, distance: 40 }, { t: 12, distance: 60 }], 50)).toBeCloseTo(11, 6);
    expect(finishSeconds(steady(6000, 1200), 5000)).toBeCloseTo(1000, 6);
  });

  it('is null when the row stopped short', () => {
    expect(finishSeconds(steady(4990, 1200), 5000)).toBeNull();
    expect(finishSeconds([], 5000)).toBeNull();
  });

  it('the split floor is 1:10 /500 m (D8-a)', () => {
    expect(MIN_SPLIT_SECONDS).toBe(70);
  });
});
