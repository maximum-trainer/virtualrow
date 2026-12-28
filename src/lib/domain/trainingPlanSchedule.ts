// #1674 FR4/FR5 — a committed training plan as intervals.icu planned
// workouts: dates from the start (or goal) date and the athlete's chosen
// weekdays, and each session's steps in intervals.icu's workout text with
// only the target types the athlete chose (D2: stroke rate, heart rate
// and/or pace). The text syntax is the one intervals.icu turns into a
// `workout_doc` (seen live 2026-12-28, contract run 52260944318):
//
//   Warmup                       → warmup: true on the steps under it
//   - 10m Z1 HR 18-20rpm         → hr {value: 1, units: hr_zone}, cadence {start, end}
//   4x                           → reps: 4, steps: [...]
//   - 500mtr 2:05/500m Pace      → distance: 500, pace {value: 125, units: secs/500m}
//   - Rest 2m 18rpm              → text: "Rest"
//   Cooldown                     → cooldown: true
//
// Events carry an external id `vrplan.<plan>.<instance>.w<W>s<S>` and the tag
// `virtualrow-plan`, so a re-push upserts in place (events/bulk?upsert=true
// matches on external_id) and the active plan is found again from the
// calendar alone (D7). Pure.

import {
  flatSteps,
  printLength,
  sessionSeconds,
  type Band,
  type PlanSession,
  type PlanStep,
  type StepKind,
  type TrainingPlan,
} from './trainingPlanFormat';

export type TargetKind = 'rate' | 'hr' | 'pace';

export interface TargetChoice {
  readonly rate: boolean;
  readonly hr: boolean;
  readonly pace: boolean;
}

export interface ScheduleOptions {
  /** `YYYY-MM-DD`: the plan starts in the week of this date (its Monday). */
  readonly startDate: string;
  /** When set, the plan instead ends on this date: its last session lands here. */
  readonly goalDate?: string | undefined;
  /** Weekdays to row, 0 = Monday … 6 = Sunday; one per session in a week. */
  readonly weekdays: readonly number[];
}

export interface ScheduledSession {
  readonly week: number;
  readonly session: number;
  /** `YYYY-MM-DD`, the athlete's local date. */
  readonly date: string;
}

/** Local `YYYY-MM-DD` arithmetic at noon, so DST never moves a date. */
const toDate = (ymd: string): Date => new Date(`${ymd}T12:00:00`);
export const ymdOf = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const addDays = (ymd: string, days: number): string => {
  const d = toDate(ymd);
  d.setDate(d.getDate() + days);
  return ymdOf(d);
};
/** 0 = Monday … 6 = Sunday. */
export const weekdayOf = (ymd: string): number => (toDate(ymd).getDay() + 6) % 7;
export const mondayOf = (ymd: string): string => addDays(ymd, -weekdayOf(ymd));
export const isYmd = (s: string): boolean => /^\d{4}-\d{2}-\d{2}$/.test(s) && ymdOf(toDate(s)) === s;

/** The Monday after `today` (today itself if it is a Monday): the default start. */
export const nextMonday = (today: string): string => (weekdayOf(today) === 0 ? today : addDays(mondayOf(today), 7));

/** Evenly spread default rowing days for a sessions-per-week count. */
export const defaultWeekdays = (perWeek: number): number[] => {
  const presets: Record<number, number[]> = {
    1: [5],
    2: [1, 5],
    3: [0, 2, 5],
    4: [0, 2, 4, 6],
    5: [0, 1, 3, 4, 6],
    6: [0, 1, 2, 3, 4, 5],
    7: [0, 1, 2, 3, 4, 5, 6],
  };
  return presets[perWeek] ?? [0];
};

export type ScheduleError = 'weekdays' | 'start' | 'goal';

/**
 * Every session's date. Sessions of a week go on the chosen weekdays in
 * order; in goal mode week 1 starts so the plan's last week holds the goal
 * date, and the final session is moved onto it (race or test day).
 */
export const scheduleSessions = (
  plan: Pick<TrainingPlan, 'weeks' | 'sessionsPerWeek'>,
  options: ScheduleOptions,
): { readonly ok: true; readonly sessions: readonly ScheduledSession[] } | { readonly ok: false; readonly error: ScheduleError } => {
  const days = [...new Set(options.weekdays)].sort((a, b) => a - b);
  if (days.length !== plan.sessionsPerWeek || days.some((d) => !Number.isInteger(d) || d < 0 || d > 6)) return { ok: false, error: 'weekdays' };
  const goal = options.goalDate;
  if (goal !== undefined && !isYmd(goal)) return { ok: false, error: 'goal' };
  if (goal === undefined && !isYmd(options.startDate)) return { ok: false, error: 'start' };
  const firstMonday = goal !== undefined ? addDays(mondayOf(goal), -7 * (plan.weeks - 1)) : mondayOf(options.startDate);
  const sessions: ScheduledSession[] = [];
  for (let w = 0; w < plan.weeks; w++) {
    days.forEach((d, s) => sessions.push({ week: w + 1, session: s + 1, date: addDays(firstMonday, w * 7 + d) }));
  }
  if (goal !== undefined && sessions.length > 0) {
    const last = sessions[sessions.length - 1];
    const before = sessions[sessions.length - 2];
    if (last && (!before || before.date < goal)) sessions[sessions.length - 1] = { ...last, date: goal };
  }
  return { ok: true, sessions };
};

/** "7:30" or "7:30.5" (2 km time) → split seconds per 500 m. */
export const splitFrom2k = (text: string): number | null => {
  const m = /^\s*(\d{1,2}):(\d{2}(?:\.\d)?)\s*$/.exec(text);
  if (!m?.[1] || !m[2]) return null;
  const secs = Number(m[1]) * 60 + Number(m[2]);
  if (Number(m[2]) >= 60 || secs < 300 || secs > 900) return null;
  return secs / 4;
};

/** 125 → "2:05". */
export const formatSplit = (seconds: number): string => {
  const s = Math.round(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const rateText = (b: Band): string => (b.min === b.max ? `${b.min}rpm` : `${b.min}-${b.max}rpm`);
const hrText = (b: Band): string => (b.min === b.max ? `Z${b.min} HR` : `Z${b.min}-Z${b.max} HR`);
const paceText = (b: Band, split: number): string => {
  const lo = split + b.min;
  const hi = split + b.max;
  return lo === hi ? `${formatSplit(lo)}/500m Pace` : `${formatSplit(lo)}-${formatSplit(hi)}/500m Pace`;
};

export interface CompileOptions {
  readonly targets: TargetChoice;
  /** Benchmark 2 km split, seconds per 500 m; needed when `targets.pace`. */
  readonly benchmarkSplit?: number | undefined;
}

/** One step as an intervals.icu text line, keeping only the chosen targets. */
export const stepLine = (step: PlanStep, options: CompileOptions): string => {
  const parts: string[] = [];
  if (step.kind === 'rest') parts.push('Rest');
  parts.push(printLength(step.length));
  const t = step.targets;
  if (options.targets.hr && t.hrZone) parts.push(hrText(t.hrZone));
  if (options.targets.pace && t.pace && options.benchmarkSplit !== undefined) parts.push(paceText(t.pace, options.benchmarkSplit));
  if (options.targets.rate && t.rate) parts.push(rateText(t.rate));
  return `- ${parts.join(' ')}`;
};

const sectionOf = (kind: StepKind): 'Warmup' | 'Cooldown' | null => (kind === 'warmup' ? 'Warmup' : kind === 'cooldown' ? 'Cooldown' : null);

/** A session as intervals.icu workout text (blank lines between sections). */
export const sessionText = (session: PlanSession, options: CompileOptions): string => {
  const blocks: string[][] = [];
  let lastKey = '';
  for (const item of session.items) {
    if (item.type === 'repeat') {
      blocks.push([`${item.reps}x`, ...item.steps.map((st) => stepLine(st, options))]);
      lastKey = 'repeat';
      continue;
    }
    const section = sectionOf(item.kind);
    const key = section ?? 'main';
    const open = blocks[blocks.length - 1];
    if (open && key === lastKey) open.push(stepLine(item, options));
    else blocks.push(section ? [section, stepLine(item, options)] : [stepLine(item, options)]);
    lastKey = key;
  }
  return blocks.map((b) => b.join('\n')).join('\n\n');
};

export const PLAN_TAG = 'virtualrow-plan';
const EXTERNAL_PREFIX = 'vrplan.';

export const planExternalId = (planId: string, instance: string, week: number, session: number): string =>
  `${EXTERNAL_PREFIX}${planId}.${instance}.w${week}s${session}`;

export interface PlanEventRef {
  readonly planId: string;
  readonly instance: string;
  readonly week: number;
  readonly session: number;
}

export const parsePlanExternalId = (externalId: string | null | undefined): PlanEventRef | null => {
  const m = /^vrplan\.([a-z0-9-]+)\.([A-Za-z0-9-]+)\.w(\d+)s(\d+)$/.exec(externalId ?? '');
  if (!m?.[1] || !m[2] || !m[3] || !m[4]) return null;
  return { planId: m[1], instance: m[2], week: Number(m[3]), session: Number(m[4]) };
};

/** A new plan instance id: the start date plus a short random suffix. */
export const newInstanceId = (startMonday: string, random: () => number): string =>
  `${startMonday.replace(/-/g, '')}-${Math.floor(random() * 36 ** 4).toString(36).padStart(4, '0')}`;

export interface PlannedEventBody {
  readonly category: 'WORKOUT';
  readonly type: 'Rowing';
  readonly name: string;
  readonly description: string;
  readonly start_date_local: string;
  readonly external_id: string;
  readonly tags: readonly string[];
  readonly moving_time: number;
}

/** Every session of the plan as an intervals.icu planned event (FR5). */
export const planEvents = (
  plan: TrainingPlan,
  sessions: readonly ScheduledSession[],
  options: CompileOptions,
  instance: string,
): PlannedEventBody[] =>
  sessions.flatMap((slot) => {
    const session = plan.schedule[slot.week - 1]?.sessions[slot.session - 1];
    if (!session) return [];
    return [
      {
        category: 'WORKOUT' as const,
        type: 'Rowing' as const,
        name: `${plan.name} · W${slot.week} S${slot.session}: ${session.title}`,
        description: sessionText(session, options),
        start_date_local: `${slot.date}T00:00:00`,
        external_id: planExternalId(plan.id, instance, slot.week, slot.session),
        tags: [PLAN_TAG, `vrplan:${plan.id}`],
        moving_time: sessionSeconds(session),
      },
    ];
  });

/** Whether any step of the plan would carry a target of this kind. */
export const planHasTarget = (plan: TrainingPlan, kind: TargetKind): boolean =>
  plan.schedule.some((w) =>
    w.sessions.some((s) => flatSteps(s).some((st) => (kind === 'rate' ? st.targets.rate : kind === 'hr' ? st.targets.hrZone : st.targets.pace) !== undefined)),
  );

// ---- The active plan, read back from the calendar (D7) -----------------

export interface PlanCalendarEvent {
  readonly id: string;
  readonly externalId: string;
  readonly date: string;
  readonly name: string;
  readonly ref: PlanEventRef;
}

export interface CompletedRow {
  /** `YYYY-MM-DD`. */
  readonly date: string;
}

export type SessionState = 'done' | 'missed' | 'today' | 'upcoming';

export interface ActivePlan {
  readonly planId: string;
  readonly instance: string;
  readonly events: readonly PlanCalendarEvent[];
  readonly firstDate: string;
  readonly lastDate: string;
}

/**
 * The plan the athlete is on: the instance with a session today or later,
 * latest-ending first. A plan whose last session is in the past is over.
 */
export const activePlanFrom = (events: readonly PlanCalendarEvent[], today: string): ActivePlan | null => {
  const byInstance = new Map<string, PlanCalendarEvent[]>();
  for (const e of events) {
    const list = byInstance.get(e.ref.instance) ?? [];
    list.push(e);
    byInstance.set(e.ref.instance, list);
  }
  const candidates: ActivePlan[] = [];
  for (const [instance, list] of byInstance) {
    const sorted = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.ref.week - b.ref.week || a.ref.session - b.ref.session));
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (!first || !last || last.date < today) continue;
    candidates.push({ planId: first.ref.planId, instance, events: sorted, firstDate: first.date, lastDate: last.date });
  }
  candidates.sort((a, b) => (a.lastDate < b.lastDate ? 1 : -1));
  return candidates[0] ?? null;
};

/** Done if a rowing activity is on that date; else missed, today or upcoming. */
export const sessionState = (date: string, today: string, rowedDates: ReadonlySet<string>): SessionState => {
  if (rowedDates.has(date)) return 'done';
  if (date < today) return 'missed';
  if (date === today) return 'today';
  return 'upcoming';
};

/** The events Cancel deletes (D5): only sessions after today, never today's or past ones. */
export const futureEvents = (plan: ActivePlan, today: string): PlanCalendarEvent[] => plan.events.filter((e) => e.date > today);

/** Which week of the plan `today` falls in (1-based, clamped). */
export const currentWeek = (plan: ActivePlan, weeks: number, today: string): number => {
  const start = mondayOf(plan.firstDate);
  const diff = Math.floor((toDate(today).getTime() - toDate(start).getTime()) / (7 * 86400000));
  return Math.max(1, Math.min(weeks, diff + 1));
};
