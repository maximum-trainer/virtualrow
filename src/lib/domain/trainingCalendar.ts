// #1144 FR3 — training calendar: a month of rows, Monday-first, with
// distance and time totals per ISO week. Dates are the rower's local dates.
//
// Pure, framework-free, strict-ready.

export interface CalendarRow {
  readonly id: string;
  /** Epoch ms the row started. */
  readonly startTime: number;
  /** Metres. */
  readonly distance: number;
  /** Seconds. */
  readonly duration: number;
  /** Where it came from: intervals.icu (Dan 12-12) or a saved row not uploaded yet. */
  readonly source?: 'intervals' | 'local';
  readonly name?: string;
  /** A planned workout from the intervals.icu calendar: shown, never counted. */
  readonly planned?: boolean;
}

export interface WeekTotal {
  /** ISO week, `YYYY-Www`. */
  readonly week: string;
  readonly metres: number;
  readonly seconds: number;
  readonly rows: number;
}

export interface CalendarDay {
  /** Local date, `YYYY-MM-DD`. */
  readonly date: string;
  readonly inMonth: boolean;
  readonly rows: readonly CalendarRow[];
}

export interface CalendarWeek {
  readonly week: string;
  readonly days: readonly CalendarDay[];
  readonly total: WeekTotal;
}

export interface MonthCalendar {
  readonly year: number;
  /** 1-12. */
  readonly month: number;
  readonly weeks: readonly CalendarWeek[];
  /** Totals of the month's own days. */
  readonly total: { readonly metres: number; readonly seconds: number; readonly rows: number };
}

const pad = (n: number, w = 2): string => String(n).padStart(w, '0');

export const localDateKey = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** ISO 8601 week of a local date: weeks start Monday, week 1 holds the first Thursday. */
export const isoWeekKey = (d: Date): string => {
  const day = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const dow = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - dow); // the Thursday of this week
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  const week = Math.ceil(((day.getTime() - yearStart) / 86_400_000 + 1) / 7);
  return `${day.getUTCFullYear()}-W${pad(week)}`;
};

const addTo = (map: Map<string, WeekTotal>, key: string, r: CalendarRow): void => {
  if (r.planned) return;
  const t = map.get(key) ?? { week: key, metres: 0, seconds: 0, rows: 0 };
  map.set(key, { week: key, metres: t.metres + r.distance, seconds: t.seconds + r.duration, rows: t.rows + 1 });
};

/** Distance, time and row count per ISO week. */
export const weeklyTotals = (rows: readonly CalendarRow[]): Map<string, WeekTotal> => {
  const out = new Map<string, WeekTotal>();
  for (const r of rows) addTo(out, isoWeekKey(new Date(r.startTime)), r);
  return out;
};

/** A month in Monday-first weeks; days outside the month still show their rows. */
export const monthCalendar = (year: number, month: number, rows: readonly CalendarRow[]): MonthCalendar => {
  const byDay = new Map<string, CalendarRow[]>();
  for (const r of [...rows].sort((a, b) => a.startTime - b.startTime)) {
    const key = localDateKey(new Date(r.startTime));
    const list = byDay.get(key) ?? [];
    list.push(r);
    byDay.set(key, list);
  }
  const first = new Date(year, month - 1, 1);
  const last = new Date(year, month, 0);
  const start = new Date(year, month - 1, 1 - ((first.getDay() + 6) % 7));
  const weeks: CalendarWeek[] = [];
  let metres = 0;
  let seconds = 0;
  let count = 0;
  for (let cursor = start; cursor <= last; ) {
    const days: CalendarDay[] = [];
    const week = isoWeekKey(cursor);
    const totals = new Map<string, WeekTotal>();
    for (let i = 0; i < 7; i++) {
      const date = localDateKey(cursor);
      const inMonth = cursor.getMonth() === month - 1;
      const dayRows = byDay.get(date) ?? [];
      for (const r of dayRows) {
        addTo(totals, week, r);
        if (inMonth && !r.planned) {
          metres += r.distance;
          seconds += r.duration;
          count += 1;
        }
      }
      days.push({ date, inMonth, rows: dayRows });
      cursor = new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate() + 1);
    }
    weeks.push({ week, days, total: totals.get(week) ?? { week, metres: 0, seconds: 0, rows: 0 } });
  }
  return { year, month, weeks, total: { metres, seconds, rows: count } };
};
