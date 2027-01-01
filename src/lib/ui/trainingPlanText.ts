// #1674 FR3/FR7/FR12 — words for the Training tab: a plan step as the athlete
// reads it, durations and dates. Pure.

import { DISTANCE_LABELS, LEVEL_LABELS, type PlanStep, type TrainingPlan } from '../domain/trainingPlanFormat';
import { formatSplit, type ScheduleOptions, type TargetChoice } from '../domain/trainingPlanSchedule';

const KIND_WORDS: Record<PlanStep['kind'], string> = { warmup: 'warm-up', work: 'work', rest: 'rest', cooldown: 'cool-down' };

/** 600 → "10 min", 90 → "1 min 30 s", 4500 → "1 h 15 min". */
export const formatDuration = (seconds: number): string => {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  if (h > 0) return m > 0 ? `${h} h ${m} min` : `${h} h`;
  if (m > 0) return r > 0 ? `${m} min ${r} s` : `${m} min`;
  return `${r} s`;
};

const signed = (n: number): string => (n > 0 ? `+${n}` : `${n}`);

/** "20 min work · r20–22 · Z2 · 2k split +18 s (2:23)" — the split only with a benchmark. */
export const describeStep = (step: PlanStep, benchmarkSplit: number | null = null): string => {
  const length = 'seconds' in step.length ? formatDuration(step.length.seconds) : `${step.length.metres.toLocaleString('en-GB')} m`;
  const parts = [`${length} ${KIND_WORDS[step.kind]}`];
  const { rate, hrZone, pace } = step.targets;
  if (rate) parts.push(rate.min === rate.max ? `r${rate.min}` : `r${rate.min}–${rate.max}`);
  if (hrZone) parts.push(hrZone.min === hrZone.max ? `Z${hrZone.min}` : `Z${hrZone.min}–Z${hrZone.max}`);
  if (pace) {
    const rel = pace.min === pace.max ? (pace.min === 0 ? '2k split' : `2k split ${signed(pace.min)} s`) : `2k split ${signed(pace.min)} to ${signed(pace.max)} s`;
    const abs = benchmarkSplit === null ? '' : pace.min === pace.max ? ` (${formatSplit(benchmarkSplit + pace.min)})` : ` (${formatSplit(benchmarkSplit + pace.min)}–${formatSplit(benchmarkSplit + pace.max)})`;
    parts.push(`${rel}${abs}`);
  }
  return parts.join(' · ');
};

export const planSubtitle = (plan: Pick<TrainingPlan, 'distance' | 'level' | 'weeks' | 'sessionsPerWeek'>): string =>
  `${DISTANCE_LABELS[plan.distance]} · ${LEVEL_LABELS[plan.level]} · ${plan.weeks} weeks · ${plan.sessionsPerWeek} sessions a week`;

/** "4 Jan 2027" from `YYYY-MM-DD`. */
export const formatDay = (ymd: string): string =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

/** "Mon 4 Jan". */
export const formatShortDay = (ymd: string): string =>
  new Date(`${ymd}T12:00:00`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });

/** 430 s → "7:10.0" for the benchmark field. */
export const format2kTime = (seconds: number): string => {
  const tenths = Math.round(seconds * 10);
  const m = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${m}:${rest.toFixed(1).padStart(4, '0')}`;
};

export const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;

// ---- What the picker hands the Training page when the athlete commits ----


export interface CommitRequest {
  readonly plan: TrainingPlan;
  readonly schedule: ScheduleOptions;
  readonly targets: TargetChoice;
  readonly benchmarkSplit: number | undefined;
}

export type CommitOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly pushed: number; readonly total: number; readonly message: string };
