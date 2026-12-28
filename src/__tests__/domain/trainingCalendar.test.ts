// #1144 FR3 — training calendar: rows by day, totals per ISO week.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isoWeekKey, planWeekCalendar, weeklyTotals, type CalendarRow, type PlanCalendarSession } from '../../lib/domain/trainingCalendar';

const row = (y: number, m: number, d: number, km: number, minutes = 30, id = `${y}-${m}-${d}-${km}`): CalendarRow => ({
  id,
  startTime: new Date(y, m - 1, d, 9, 0, 0).getTime(),
  distance: km * 1000,
  duration: minutes * 60,
});

describe('isoWeekKey', () => {
  it('uses ISO weeks: Monday start, week 1 holds the first Thursday', () => {
    expect(isoWeekKey(new Date(2026, 11, 14))).toBe('2026-W51'); // Monday
    expect(isoWeekKey(new Date(2026, 11, 20))).toBe('2026-W51'); // Sunday
    expect(isoWeekKey(new Date(2027, 0, 1))).toBe('2026-W53'); // Friday 1 Jan 2027
    expect(isoWeekKey(new Date(2024, 11, 30))).toBe('2025-W01'); // Monday 30 Dec 2024
  });
});

describe('weeklyTotals', () => {
  it('rows of 6 km, 10 km and 8 km in one ISO week show 24 km', () => {
    const weeks = weeklyTotals([row(2026, 12, 14, 6), row(2026, 12, 16, 10), row(2026, 12, 20, 8), row(2026, 12, 21, 5)]);
    expect(weeks.get('2026-W51')).toEqual({ week: '2026-W51', metres: 24000, seconds: 5400, rows: 3 });
    expect(weeks.get('2026-W52')?.metres).toBe(5000);
  });

  it('shows planned workouts but never counts them', () => {
    const planned: CalendarRow = { ...row(2026, 12, 15, 12), id: 'plan', planned: true };
    expect(weeklyTotals([row(2026, 12, 14, 6), planned]).get('2026-W51')?.metres).toBe(6000);
    const [week] = planWeekCalendar('2026-12-14', 1, [], [planned], '2026-12-16');
    expect(week?.done).toEqual({ sessions: 0, metres: 0, seconds: 0 });
  });

  it('law: the week totals add up to the total of all rows', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            day: fc.integer({ min: 0, max: 400 }),
            km: fc.integer({ min: 0, max: 30 }),
            minutes: fc.integer({ min: 0, max: 120 }),
          }),
          { maxLength: 60 },
        ),
        (rows) => {
          const list = rows.map((r, i) => row(2026, 1, 1 + r.day, r.km, r.minutes, String(i)));
          const weeks = [...weeklyTotals(list).values()];
          expect(weeks.reduce((s, w) => s + w.metres, 0)).toBe(list.reduce((s, r) => s + r.distance, 0));
          expect(weeks.reduce((s, w) => s + w.rows, 0)).toBe(list.length);
        },
      ),
    );
  });
});

describe('planWeekCalendar (#1674 FR12)', () => {
  const sessions: PlanCalendarSession[] = [
    { date: '2026-12-14', week: 1, session: 1, title: 'Steady', seconds: 2100 },
    { date: '2026-12-16', week: 1, session: 2, title: 'Repeats', seconds: 2400 },
    { date: '2026-12-19', week: 1, session: 3, title: 'Long', seconds: 3000 },
    { date: '2026-12-22', week: 2, session: 1, title: 'Steady', seconds: 2100 },
  ];
  const cal = planWeekCalendar('2026-12-14', 2, sessions, [row(2026, 12, 14, 6, 35), row(2026, 12, 17, 4, 20)], '2026-12-16');

  it('one row per plan week, Monday to Sunday', () => {
    expect(cal.map((w) => [w.week, w.monday, w.days.length])).toEqual([[1, '2026-12-14', 7], [2, '2026-12-21', 7]]);
    expect(cal[0]?.days.map((d) => d.date)).toEqual(['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20']);
  });

  it('marks sessions done, today and upcoming, and highlights the current week', () => {
    const states = cal[0]?.days.flatMap((d) => d.sessions.map((s) => `${s.title}:${s.state}`));
    expect(states).toEqual(['Steady:done', 'Repeats:today', 'Long:upcoming']);
    expect(cal.map((w) => w.current)).toEqual([true, false]);
    const later = planWeekCalendar('2026-12-14', 1, sessions, [], '2026-12-17');
    expect(later[0]?.days[2]?.sessions[0]?.state).toBe('missed');
  });

  it('totals planned vs done per week; rowing on a rest day still counts as rowed', () => {
    expect(cal[0]?.planned).toEqual({ sessions: 3, seconds: 7500 });
    expect(cal[0]?.done).toEqual({ sessions: 1, metres: 10000, seconds: 3300 });
    expect(cal[1]?.planned).toEqual({ sessions: 1, seconds: 2100 });
  });
});
