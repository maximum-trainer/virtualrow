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
  /** Where it came from: intervals.icu (maintainer 12-12) or a saved row not uploaded yet. */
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

// ---- #1674 FR12 — the Training tab's simplified weekly calendar -------

export type PlanSessionState = 'done' | 'missed' | 'today' | 'upcoming';

export interface PlanCalendarSession {
  /** Local date, `YYYY-MM-DD`. */
  readonly date: string;
  readonly week: number;
  readonly session: number;
  readonly title: string;
  /** Planned time, seconds. */
  readonly seconds: number;
}

export interface PlanWeekDay {
  readonly date: string;
  readonly sessions: readonly (PlanCalendarSession & { readonly state: PlanSessionState })[];
  /** Rows actually rowed that day (intervals.icu or saved here), not planned ones. */
  readonly rowed: readonly CalendarRow[];
}

export interface PlanWeekRow {
  /** Plan week, 1-based. */
  readonly week: number;
  /** Local date of its Monday. */
  readonly monday: string;
  readonly days: readonly PlanWeekDay[];
  readonly planned: { readonly sessions: number; readonly seconds: number };
  readonly done: { readonly sessions: number; readonly metres: number; readonly seconds: number };
  readonly current: boolean;
}

const dayAfter = (ymd: string, n: number): string => {
  const d = new Date(`${ymd}T12:00:00`);
  d.setDate(d.getDate() + n);
  return localDateKey(d);
};

/**
 * One row per plan week (Mon–Sun): each day's planned sessions with a
 * done / missed / today / upcoming state (done = something was rowed that
 * day), the week's planned vs done totals, and which week holds today.
 * Read only: built from intervals.icu data, never edited here.
 */
export const planWeekCalendar = (
  firstMonday: string,
  weeks: number,
  sessions: readonly PlanCalendarSession[],
  rows: readonly CalendarRow[],
  today: string,
): PlanWeekRow[] => {
  const rowedByDay = new Map<string, CalendarRow[]>();
  for (const r of rows) {
    if (r.planned) continue;
    const key = localDateKey(new Date(r.startTime));
    const list = rowedByDay.get(key) ?? [];
    list.push(r);
    rowedByDay.set(key, list);
  }
  const sessionsByDay = new Map<string, PlanCalendarSession[]>();
  for (const s of sessions) {
    const list = sessionsByDay.get(s.date) ?? [];
    list.push(s);
    sessionsByDay.set(s.date, list);
  }
  const out: PlanWeekRow[] = [];
  for (let w = 0; w < weeks; w++) {
    const monday = dayAfter(firstMonday, w * 7);
    const days: PlanWeekDay[] = [];
    let plannedSessions = 0;
    let plannedSeconds = 0;
    let doneSessions = 0;
    let doneMetres = 0;
    let doneSeconds = 0;
    for (let d = 0; d < 7; d++) {
      const date = dayAfter(monday, d);
      const rowed = rowedByDay.get(date) ?? [];
      const state: PlanSessionState = rowed.length > 0 ? 'done' : date < today ? 'missed' : date === today ? 'today' : 'upcoming';
      const daySessions = (sessionsByDay.get(date) ?? []).map((s) => ({ ...s, state }));
      plannedSessions += daySessions.length;
      plannedSeconds += daySessions.reduce((sum, s) => sum + s.seconds, 0);
      if (state === 'done') doneSessions += daySessions.length;
      for (const r of rowed) {
        doneMetres += r.distance;
        doneSeconds += r.duration;
      }
      days.push({ date, sessions: daySessions, rowed });
    }
    out.push({
      week: w + 1,
      monday,
      days,
      planned: { sessions: plannedSessions, seconds: plannedSeconds },
      done: { sessions: doneSessions, metres: doneMetres, seconds: doneSeconds },
      current: today >= monday && today <= dayAfter(monday, 6),
    });
  }
  return out;
};
