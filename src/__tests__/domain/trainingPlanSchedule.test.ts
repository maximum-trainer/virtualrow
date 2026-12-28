// #1674 FR4/FR5/FR7, AC4/AC5/AC7 — scheduling, intervals.icu text, active plan.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { parsePlan, type TrainingPlan } from '../../lib/domain/trainingPlanFormat';
import {
  activePlanFrom,
  addDays,
  currentWeek,
  defaultWeekdays,
  formatSplit,
  futureEvents,
  newInstanceId,
  nextMonday,
  parsePlanExternalId,
  planEvents,
  planExternalId,
  planHasTarget,
  scheduleSessions,
  sessionState,
  sessionText,
  splitFrom2k,
  weekdayOf,
  type PlanCalendarEvent,
} from '../../lib/domain/trainingPlanSchedule';

const PLAN_TEXT = `id: test-plan
name: Test plan
distance: 2k
level: beginner
weeks: 2
sessions-per-week: 2
description: Two weeks.

# Week 1
## Session 1: Steady
- 10m warmup @18-20spm Z1 pace +25
- 20m work @20-22spm Z2 pace +18
- 5m cooldown @18spm Z1
## Session 2: Repeats
- 10m warmup @18-20spm Z1
4x
  - 500mtr work @28-30spm Z4-Z5 pace -2..+2
  - 2m rest @18spm Z1
- 5m cooldown

# Week 2
## Session 1: Steady
- 25m work @20spm Z2
## Session 2: Test
- 2000mtr work @30spm Z5 pace 2k
`;
const parsed = parsePlan(PLAN_TEXT);
if (!parsed.ok) throw new Error('fixture plan does not parse');
const plan: TrainingPlan = parsed.plan;
const s1 = plan.schedule[0]!.sessions[0]!;
const s2 = plan.schedule[0]!.sessions[1]!;

describe('dates', () => {
  it('nextMonday and weekdays', () => {
    expect(weekdayOf('2026-12-28')).toBe(0); // a Monday
    expect(nextMonday('2026-12-28')).toBe('2026-12-28');
    expect(nextMonday('2026-12-29')).toBe('2027-01-04');
    expect(nextMonday('2027-01-03')).toBe('2027-01-04');
    expect(defaultWeekdays(3)).toEqual([0, 2, 5]);
  });

  it('puts sessions on the chosen weekdays from the start week', () => {
    const r = scheduleSessions(plan, { startDate: '2026-12-30', weekdays: [5, 1] });
    expect(r).toEqual({
      ok: true,
      sessions: [
        { week: 1, session: 1, date: '2026-12-29' },
        { week: 1, session: 2, date: '2027-01-02' },
        { week: 2, session: 1, date: '2027-01-05' },
        { week: 2, session: 2, date: '2027-01-09' },
      ],
    });
  });

  it('in goal mode the last session lands exactly on the goal date (AC4)', () => {
    const r = scheduleSessions(plan, { startDate: '', goalDate: '2027-01-08', weekdays: [1, 5] });
    expect(r.ok && r.sessions.map((s) => s.date)).toEqual(['2026-12-29', '2027-01-02', '2027-01-05', '2027-01-08']);
  });

  it('keeps local dates across a DST change (AC4)', () => {
    // UK clocks go forward on 28 Mar 2027.
    const r = scheduleSessions(plan, { startDate: '2027-03-22', weekdays: [6, 0] });
    expect(r.ok && r.sessions.map((s) => s.date)).toEqual(['2027-03-22', '2027-03-28', '2027-03-29', '2027-04-04']);
  });

  it('refuses the wrong number of weekdays or a bad date', () => {
    expect(scheduleSessions(plan, { startDate: '2027-01-04', weekdays: [0] })).toEqual({ ok: false, error: 'weekdays' });
    expect(scheduleSessions(plan, { startDate: '2027-01-04', weekdays: [0, 0] })).toEqual({ ok: false, error: 'weekdays' });
    expect(scheduleSessions(plan, { startDate: '2027-02-30', weekdays: [0, 3] })).toEqual({ ok: false, error: 'start' });
    expect(scheduleSessions(plan, { startDate: '', goalDate: 'soon', weekdays: [0, 3] })).toEqual({ ok: false, error: 'goal' });
  });

  it('every session gets a distinct date in order, one per chosen weekday (property)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 800 }),
        fc.uniqueArray(fc.integer({ min: 0, max: 6 }), { minLength: 2, maxLength: 2 }),
        (offset, weekdays) => {
          const start = addDays('2026-01-01', offset);
          const r = scheduleSessions(plan, { startDate: start, weekdays });
          if (!r.ok) return false;
          const dates = r.sessions.map((s) => s.date);
          return dates.every((d, i) => i === 0 || d > (dates[i - 1] ?? '')) && dates.every((d) => weekdays.includes(weekdayOf(d)));
        },
      ),
    );
  });
});

describe('benchmark', () => {
  it('2 km time → split', () => {
    expect(splitFrom2k('7:30')).toBe(112.5);
    expect(splitFrom2k('8:20.0')).toBe(125);
    expect(splitFrom2k('7:70')).toBeNull();
    expect(splitFrom2k('3:00')).toBeNull();
    expect(splitFrom2k('fast')).toBeNull();
    expect(formatSplit(125)).toBe('2:05');
    expect(formatSplit(112.5)).toBe('1:53');
  });
});

describe('sessionText (intervals.icu workout syntax, D2)', () => {
  it('all three targets', () => {
    expect(sessionText(s1, { targets: { rate: true, hr: true, pace: true }, benchmarkSplit: 125 })).toBe(
      'Warmup\n- 10m Z1 HR 2:30/500m Pace 18-20rpm\n\n- 20m Z2 HR 2:23/500m Pace 20-22rpm\n\nCooldown\n- 5m Z1 HR 18rpm',
    );
  });
  it('stroke rate only', () => {
    expect(sessionText(s2, { targets: { rate: true, hr: false, pace: false } })).toBe(
      'Warmup\n- 10m 18-20rpm\n\n4x\n- 500mtr 28-30rpm\n- Rest 2m 18rpm\n\nCooldown\n- 5m',
    );
  });
  it('heart rate only, with a zone band', () => {
    expect(sessionText(s2, { targets: { rate: false, hr: true, pace: false } })).toContain('- 500mtr Z4-Z5 HR');
  });
  it('pace only, with a pace band from the benchmark', () => {
    const text = sessionText(s2, { targets: { rate: false, hr: false, pace: true }, benchmarkSplit: 120 });
    expect(text).toContain('- 500mtr 1:58-2:02/500m Pace');
    expect(text).not.toMatch(/rpm|HR/);
  });
  it('pace is dropped without a benchmark', () => {
    expect(sessionText(s1, { targets: { rate: false, hr: false, pace: true } })).not.toContain('Pace');
  });
  it('every combination carries exactly the chosen targets (AC4)', () => {
    for (const rate of [false, true]) for (const hr of [false, true]) for (const pace of [false, true]) {
      const text = sessionText(s1, { targets: { rate, hr, pace }, benchmarkSplit: 120 });
      expect(/rpm/.test(text)).toBe(rate);
      expect(/ HR/.test(text)).toBe(hr);
      expect(/Pace/.test(text)).toBe(pace);
    }
  });
});

describe('planEvents (FR5)', () => {
  const sched = scheduleSessions(plan, { startDate: '2027-01-04', weekdays: [0, 3] });
  const sessions = sched.ok ? sched.sessions : [];
  const events = planEvents(plan, sessions, { targets: { rate: true, hr: false, pace: false } }, '20270104-ab12');

  it('one planned rowing workout per session, tagged and with a stable external id', () => {
    expect(events).toHaveLength(4);
    expect(events[0]).toEqual({
      category: 'WORKOUT',
      type: 'Rowing',
      name: 'Test plan · W1 S1: Steady',
      description: 'Warmup\n- 10m 18-20rpm\n\n- 20m 20-22rpm\n\nCooldown\n- 5m 18rpm',
      start_date_local: '2027-01-04T00:00:00',
      external_id: 'vrplan.test-plan.20270104-ab12.w1s1',
      tags: ['virtualrow-plan', 'vrplan:test-plan'],
      moving_time: 2100,
    });
    expect(new Set(events.map((e) => e.external_id)).size).toBe(4);
  });

  it('re-building the same instance gives the same external ids (upsert, AC5)', () => {
    const again = planEvents(plan, sessions, { targets: { rate: false, hr: true, pace: false } }, '20270104-ab12');
    expect(again.map((e) => e.external_id)).toEqual(events.map((e) => e.external_id));
  });

  it('external ids round-trip', () => {
    expect(parsePlanExternalId(planExternalId('2k-beginner', '20270104-ab12', 3, 2))).toEqual({ planId: '2k-beginner', instance: '20270104-ab12', week: 3, session: 2 });
    expect(parsePlanExternalId('virtualrow-123')).toBeNull();
    expect(parsePlanExternalId(undefined)).toBeNull();
    expect(newInstanceId('2027-01-04', () => 0.5)).toMatch(/^20270104-[0-9a-z]{4}$/);
  });

  it('knows which targets a plan offers', () => {
    expect(planHasTarget(plan, 'rate')).toBe(true);
    expect(planHasTarget(plan, 'hr')).toBe(true);
    expect(planHasTarget(plan, 'pace')).toBe(true);
  });
});

describe('active plan (D7) and cancel (D5)', () => {
  const ev = (instance: string, week: number, session: number, date: string): PlanCalendarEvent => ({
    id: `${instance}-${week}-${session}`,
    externalId: planExternalId('test-plan', instance, week, session),
    date,
    name: `W${week} S${session}`,
    ref: { planId: 'test-plan', instance, week, session },
  });
  const current = [ev('b', 1, 1, '2027-01-04'), ev('b', 1, 2, '2027-01-07'), ev('b', 2, 1, '2027-01-11'), ev('b', 2, 2, '2027-01-14')];
  const old = [ev('a', 1, 1, '2026-11-02'), ev('a', 2, 2, '2026-11-12')];

  it('picks the instance with sessions today or later; a finished plan is not active', () => {
    const active = activePlanFrom([...old, ...current], '2027-01-07');
    expect(active?.instance).toBe('b');
    expect(active?.firstDate).toBe('2027-01-04');
    expect(active?.lastDate).toBe('2027-01-14');
    expect(activePlanFrom(old, '2027-01-07')).toBeNull();
    expect(activePlanFrom([], '2027-01-07')).toBeNull();
  });

  it('cancel takes only sessions after today', () => {
    const active = activePlanFrom(current, '2027-01-07')!;
    expect(futureEvents(active, '2027-01-07').map((e) => e.date)).toEqual(['2027-01-11', '2027-01-14']);
  });

  it('session state and current week', () => {
    const active = activePlanFrom(current, '2027-01-07')!;
    const rowed = new Set(['2027-01-04']);
    expect(sessionState('2027-01-04', '2027-01-07', rowed)).toBe('done');
    expect(sessionState('2027-01-05', '2027-01-07', rowed)).toBe('missed');
    expect(sessionState('2027-01-07', '2027-01-07', rowed)).toBe('today');
    expect(sessionState('2027-01-11', '2027-01-07', rowed)).toBe('upcoming');
    expect(currentWeek(active, 2, '2027-01-07')).toBe(1);
    expect(currentWeek(active, 2, '2027-01-12')).toBe(2);
    expect(currentWeek(active, 2, '2027-03-01')).toBe(2);
    expect(currentWeek(active, 2, '2026-12-01')).toBe(1);
  });
});
