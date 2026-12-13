// #1144 FR3 — training calendar: rows by day, totals per ISO week.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { isoWeekKey, monthCalendar, weeklyTotals, type CalendarRow } from '../../lib/domain/trainingCalendar';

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
    const cal = monthCalendar(2026, 12, [planned]);
    expect(cal.total.rows).toBe(0);
    expect(cal.weeks.flatMap((w) => w.days).find((d) => d.date === '2026-12-15')?.rows[0]?.id).toBe('plan');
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

describe('monthCalendar', () => {
  it('lays a month out in Monday-first weeks with each day\'s rows and the week total', () => {
    const cal = monthCalendar(2026, 12, [row(2026, 12, 14, 6), row(2026, 12, 16, 10), row(2026, 12, 20, 8), row(2026, 11, 30, 3)]);
    // December 2026 starts on a Tuesday: the first week begins Monday 30 Nov.
    expect(cal.weeks[0]!.days[0]!.date).toBe('2026-11-30');
    expect(cal.weeks[0]!.days[0]!.inMonth).toBe(false);
    expect(cal.weeks[0]!.days[0]!.rows.map((r) => r.id)).toEqual(['2026-11-30-3']);
    const w51 = cal.weeks.find((w) => w.week === '2026-W51')!;
    expect(w51.total.metres).toBe(24000);
    expect(w51.days.map((d) => d.rows.length)).toEqual([1, 0, 1, 0, 0, 0, 1]);
    expect(cal.weeks.every((w) => w.days.length === 7)).toBe(true);
    expect(cal.weeks[cal.weeks.length - 1]!.days[6]!.date).toBe('2027-01-03');
    expect(cal.total.metres).toBe(24000); // the month's own days only
  });
});
