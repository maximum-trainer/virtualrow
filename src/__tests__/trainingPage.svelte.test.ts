// #1674 FR10/FR2–FR9/FR12, AC2/AC3/AC5–AC7/AC10/AC12/AC14 — the Training tab.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Effect } from 'effect';
import TrainingPageHarness from './fixtures/TrainingPageHarness.svelte';
import { AuthStore } from '../lib/ui/auth.svelte';
import { parsePlan, type TrainingPlan } from '../lib/domain/trainingPlanFormat';
import { planExternalId, type PlanCalendarEvent, type PlannedEventBody } from '../lib/domain/trainingPlanSchedule';
import { PlanPushIncomplete, PlanRejected } from '../lib/adapters/intervalsIcuPlanService';
import { CatalogueUnreachable } from '../lib/adapters/trainingPlanCatalogueService';
import { CalendarUnreachable } from '../lib/adapters/intervalsIcuCalendarService';
import type { AuthPort } from '../lib/ports';
import type { AuthUser } from '../lib/types/index';

const USER: AuthUser = { id: 'i42', name: 'Dana', email: 'dana@example.com' };
const stubAuth = (user: AuthUser | null): AuthPort =>
  ({
    getUser: () => user,
    startLogin: vi.fn(),
    handleCallback: vi.fn(async () => null),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => 't'),
    getLastError: vi.fn(() => null),
    getLastErrorClass: vi.fn(() => null),
    refreshAccessToken: vi.fn(async () => false),
    scheduleRefresh: vi.fn(),
    isAuthenticated: vi.fn(() => user !== null),
  }) as unknown as AuthPort;

const planText = (id: string, distance: string, level: string) => `id: ${id}
name: Plan ${id}
distance: ${distance}
level: ${level}
weeks: 2
sessions-per-week: 2
description: Two weeks for ${id}.

# Week 1
## Session 1: Steady
- 10m warmup @18-20spm Z1 pace +25
- 20m work @20-22spm Z2 pace +18
## Session 2: Repeats
4x
  - 500mtr work @28spm Z4 pace -2
  - 2m rest @18spm Z1

# Week 2
## Session 1: Steady
- 25m work @20spm Z2
## Session 2: Test
- 2000mtr work @30spm Z5 pace 2k
`;
const mk = (id: string, d: string, l: string): TrainingPlan => {
  const r = parsePlan(planText(id, d, l));
  if (!r.ok) throw new Error(`fixture ${id}`);
  return r.plan;
};
const PLANS = [mk('2k-beginner', '2k', 'beginner'), mk('2k-advanced', '2k', 'advanced'), mk('5k-intermediate', '5k', 'intermediate')];
const NOW = () => new Date(2027, 0, 6, 9); // Wednesday 6 Jan 2027

const ev = (week: number, session: number, date: string, instance = '20270104-ab12'): PlanCalendarEvent => ({
  id: `${week}${session}`,
  externalId: planExternalId('2k-beginner', instance, week, session),
  date,
  name: `W${week} S${session}`,
  ref: { planId: '2k-beginner', instance, week, session },
});
const ACTIVE = [ev(1, 1, '2027-01-04'), ev(1, 2, '2027-01-07'), ev(2, 1, '2027-01-11'), ev(2, 2, '2027-01-14')];

const seams = (over: Record<string, unknown> = {}) => ({
  loadPlans: vi.fn(() => Effect.succeed(PLANS)),
  now: NOW,
  random: () => 0.5,
  loadSummaries: () => [],
  fetchZones: vi.fn(() => Effect.succeed([130, 145, 160, 172, 185] as readonly number[])),
  fetchPlanEvents: vi.fn(() => Effect.succeed([] as PlanCalendarEvent[])),
  pushEvents: vi.fn(() => Effect.succeed(0)),
  deleteEvents: vi.fn(() => Effect.succeed(0)),
  fetchCalendar: vi.fn(() => Effect.succeed({ rows: [], externalIds: new Set<string>() })),
  ...over,
});

beforeEach(() => localStorage.clear());

describe('TrainingPage — no active plan (picker)', () => {
  it('filters the menu by distance and level, and says when a combination has no plan (AC2)', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams() });
    await screen.findByTestId('training-picker');
    expect(within(screen.getByTestId('plan-cards')).getAllByRole('button')).toHaveLength(3);
    await fireEvent.click(screen.getByTestId('plan-distance-2k'));
    expect(within(screen.getByTestId('plan-cards')).getAllByRole('button').map((b) => b.dataset['testid'])).toEqual(['plan-card-2k-beginner', 'plan-card-2k-advanced']);
    await fireEvent.click(screen.getByTestId('plan-level-intermediate'));
    expect(screen.getByTestId('plan-empty').textContent).toMatch(/No 2 km plan for intermediate rowers yet/);
    expect(screen.getByTestId('plan-empty').querySelector('a')?.getAttribute('href')).toBe('/virtualrow/training-plans.html');
    await fireEvent.click(screen.getByTestId('plan-level-all'));
    await fireEvent.click(screen.getByTestId('plan-distance-all'));
    expect(within(screen.getByTestId('plan-cards')).getAllByRole('button')).toHaveLength(3);
  });

  it('previews every week and session with its steps and targets (AC3)', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams() });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    const preview = screen.getByTestId('plan-preview');
    expect(within(preview).getAllByTestId('plan-session')).toHaveLength(4);
    expect(preview.textContent).toContain('20 min work · r20–22 · Z2 · 2k split +18 s');
    expect(preview.textContent).toContain('4 ×');
  });

  it('commits: pushes one tagged planned workout per session with the chosen targets, then shows the plan (AC5)', async () => {
    const pushed: PlannedEventBody[][] = [];
    const fetchPlanEvents = vi.fn().mockReturnValueOnce(Effect.succeed([])).mockReturnValue(Effect.succeed(ACTIVE));
    const pushEvents = vi.fn((_id: string, events: readonly PlannedEventBody[], onProgress: (p: number, t: number) => void) => {
      pushed.push([...events]);
      onProgress(events.length, events.length);
      return Effect.succeed(events.length);
    });
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents, pushEvents }) });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    await fireEvent.click(screen.getByTestId('plan-target-hr'));
    await fireEvent.click(screen.getByTestId('plan-commit'));
    await screen.findByTestId('training-outline');
    expect(pushEvents).toHaveBeenCalledTimes(1);
    const events = pushed[0]!;
    expect(events).toHaveLength(4);
    expect(events[0]).toMatchObject({ category: 'WORKOUT', type: 'Rowing', start_date_local: '2027-01-12T00:00:00', tags: ['virtualrow-plan', 'vrplan:2k-beginner'] });
    expect(events[0]!.external_id).toMatch(/^vrplan\.2k-beginner\.20270111-[0-9a-z]{4}\.w1s1$/);
    expect(events[0]!.description).toContain('Z2 HR 20-22rpm');
    expect(events[0]!.description).not.toContain('Pace');
  });

  it('needs a 2 km time for pace targets', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams() });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    await fireEvent.click(screen.getByTestId('plan-target-pace'));
    expect(screen.getByTestId('plan-problem').textContent).toMatch(/2 km time/);
    expect(screen.getByTestId<HTMLButtonElement>('plan-commit').disabled).toBe(true);
    await fireEvent.input(screen.getByTestId('plan-benchmark'), { target: { value: '7:30' } });
    expect(screen.queryByTestId('plan-problem')).toBeNull();
    expect(screen.getByTestId('plan-preview').textContent).toContain('(2:11)');
  });

  it('pre-fills the 2 km benchmark from the athlete\'s PB', async () => {
    localStorage.setItem('virtualrow:progress:i42', JSON.stringify({ version: 1, bests: [{ pieceId: '2k', seconds: 430, metres: 2000, sessionId: 'a', achievedAt: 0, startSeconds: 0 }], pbsBySession: {} }));
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams() });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    await fireEvent.click(screen.getByTestId('plan-target-pace'));
    expect(screen.getByTestId<HTMLInputElement>('plan-benchmark').value).toBe('7:10.0');
  });

  it('offers heart rate only when the athlete has intervals.icu zones', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchZones: () => Effect.succeed(null) }) });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    expect(screen.getByTestId<HTMLInputElement>('plan-target-hr').disabled).toBe(true);
  });

  it('needs the right number of rowing days', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams() });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    await fireEvent.click(screen.getByTestId('plan-day-6'));
    expect(screen.getByTestId('plan-problem').textContent).toBe('Pick 2 rowing days.');
  });

  it('a partial push says how many landed and retries the same instance, never duplicating (AC6)', async () => {
    const ids: string[][] = [];
    const pushEvents = vi
      .fn()
      .mockImplementationOnce((_id: string, events: readonly PlannedEventBody[]) => {
        ids.push(events.map((e) => e.external_id));
        return Effect.fail(new PlanPushIncomplete({ pushed: 2, total: 4, cause: new PlanRejected({ status: 503, message: 'intervals.icu answered 503' }) }));
      })
      .mockImplementationOnce((_id: string, events: readonly PlannedEventBody[]) => {
        ids.push(events.map((e) => e.external_id));
        return Effect.succeed(4);
      });
    const fetchPlanEvents = vi.fn().mockReturnValueOnce(Effect.succeed([])).mockReturnValue(Effect.succeed(ACTIVE));
    let r = 0.1;
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ pushEvents, fetchPlanEvents, random: () => (r += 0.2) }) });
    await fireEvent.click(await screen.findByTestId('plan-card-2k-beginner'));
    await fireEvent.click(screen.getByTestId('plan-commit'));
    const alert = await screen.findByTestId('plan-failure');
    expect(alert.textContent).toContain('Added 2 of 4 sessions');
    await fireEvent.click(screen.getByTestId('plan-retry'));
    await screen.findByTestId('training-outline');
    expect(ids[1]).toEqual(ids[0]);
  });

  it('a guest browses and previews, and is asked to sign in to commit (AC10)', async () => {
    const auth = stubAuth(null);
    const s = seams();
    render(TrainingPageHarness, { store: new AuthStore(auth), ...s });
    await fireEvent.click(await screen.findByTestId('plan-card-5k-intermediate'));
    expect(screen.getByTestId('plan-preview')).toBeTruthy();
    expect(screen.queryByTestId('plan-commit')).toBeNull();
    await fireEvent.click(screen.getByTestId('plan-sign-in'));
    await waitFor(() => expect(auth.startLogin).toHaveBeenCalled());
    expect(s.fetchPlanEvents).not.toHaveBeenCalled();
  });

  it('a calendar read failure shows a retry', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.fail(new PlanRejected({ status: 500, message: 'x' })) }) });
    expect((await screen.findByTestId('training-error')).textContent).toContain('intervals.icu refused');
  });
});

describe('TrainingPage — active plan (outline + calendar)', () => {
  const rows = [{ id: 'icu-1', startTime: new Date(2027, 0, 4, 7).getTime(), distance: 6000, duration: 1900, source: 'intervals' as const }];

  it('shows the outline and the read-only weekly calendar from intervals.icu (AC12/AC14)', async () => {
    const fetchCalendar = vi.fn(() => Effect.succeed({ rows, externalIds: new Set<string>() }));
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.succeed(ACTIVE), fetchCalendar }) });
    await screen.findByTestId('training-outline');
    expect(screen.queryByTestId('training-picker')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: 'Plan 2k-beginner' })).toBeTruthy();
    expect(screen.getByTestId('training-outline-dates').textContent).toBe('4 Jan 2027 to 14 Jan 2027');
    expect(screen.getByTestId('training-outline-week').textContent).toBe('1 of 2');
    await waitFor(() => expect(screen.getByTestId('training-outline-sessions').textContent).toBe('1 of 1 done so far · 4 in the plan'));
    expect(fetchCalendar).toHaveBeenCalledWith('i42', new Date(2027, 0, 4), expect.any(Date));
    const states = screen.getAllByTestId('training-session').map((s) => `${s.querySelector('.training-calendar__title')?.textContent}:${s.dataset['state']}`);
    expect(states).toEqual(['Steady:done', 'Repeats:upcoming', 'Steady:upcoming', 'Test:upcoming']);
    expect(screen.getByTestId('training-week-1').getAttribute('aria-current')).toBe('date');
    expect(screen.getByTestId('training-week-total-1').textContent).toContain('1/2 sessions');
    const link = screen.getByTestId<HTMLAnchorElement>('training-calendar-link');
    expect(link.href).toBe('https://intervals.icu/calendar');
    expect(link.target).toBe('_blank');
    // Read only: nothing in the calendar can be edited.
    expect(within(screen.getByTestId('training-calendar')).queryAllByRole('button')).toHaveLength(0);
    expect(within(screen.getByTestId('training-calendar')).queryAllByRole('textbox')).toHaveLength(0);
  });

  it('falls back to rows saved here when the calendar read fails', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.succeed(ACTIVE), fetchCalendar: () => Effect.fail(new CalendarUnreachable({ message: 'down' })) }) });
    expect((await screen.findByTestId('training-calendar-error')).textContent).toMatch(/could not be reached/);
  });

  it('cancel asks first, deletes only the sessions after today, and returns to the picker (AC7)', async () => {
    const deleteEvents = vi.fn(() => Effect.succeed(3));
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.succeed(ACTIVE), deleteEvents }) });
    await fireEvent.click(await screen.findByTestId('training-cancel'));
    expect(screen.getByRole('group', { name: 'Cancel plan' }).textContent).toContain('Remove the 3 sessions still to come');
    await fireEvent.click(screen.getByTestId('training-cancel-keep'));
    expect(deleteEvents).not.toHaveBeenCalled();
    await fireEvent.click(screen.getByTestId('training-cancel'));
    await fireEvent.click(screen.getByTestId('training-cancel-confirm'));
    await screen.findByTestId('training-picker');
    expect(deleteEvents).toHaveBeenCalledWith('i42', [ACTIVE[1]!.externalId, ACTIVE[2]!.externalId, ACTIVE[3]!.externalId]);
  });

  it('a failed cancel keeps the plan and says why', async () => {
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.succeed(ACTIVE), deleteEvents: () => Effect.fail(new PlanRejected({ status: 500, message: 'x' })) }) });
    await fireEvent.click(await screen.findByTestId('training-cancel'));
    await fireEvent.click(screen.getByTestId('training-cancel-confirm'));
    expect((await screen.findByTestId('training-cancel-error')).textContent).toContain('refused');
    expect(screen.getByTestId('training-outline')).toBeTruthy();
  });

  it('a plan that is over leaves the picker showing', async () => {
    const old = [ev(1, 1, '2026-11-02', 'old'), ev(2, 2, '2026-11-12', 'old')];
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ fetchPlanEvents: () => Effect.succeed(old) }) });
    expect(await screen.findByTestId('training-picker')).toBeTruthy();
  });
});

describe('TrainingPage — plan catalogue from the training-plans repository', () => {
  it('says it is loading until the catalogue arrives, then shows the picker', async () => {
    let resolve: (plans: readonly TrainingPlan[]) => void = () => undefined;
    const pending = Effect.promise(() => new Promise<readonly TrainingPlan[]>((r) => (resolve = r)));
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ loadPlans: () => pending }) });
    expect(await screen.findByTestId('plans-loading')).toBeTruthy();
    resolve(PLANS);
    expect(await screen.findByTestId('training-picker')).toBeTruthy();
  });

  it('offers Try again when the catalogue cannot be loaded, and loads it on retry', async () => {
    const loadPlans = vi
      .fn()
      .mockReturnValueOnce(Effect.fail(new CatalogueUnreachable({ message: 'offline' })))
      .mockReturnValue(Effect.succeed(PLANS));
    render(TrainingPageHarness, { store: new AuthStore(stubAuth(USER)), ...seams({ loadPlans }) });
    const alert = await screen.findByTestId('plans-error');
    expect(alert.textContent).toMatch(/could not be loaded/);
    await fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByTestId('training-picker')).toBeTruthy();
    expect(loadPlans).toHaveBeenCalledTimes(2);
  });

  it('still shows an active plan when the catalogue is unreachable', async () => {
    render(TrainingPageHarness, {
      store: new AuthStore(stubAuth(USER)),
      ...seams({ fetchPlanEvents: () => Effect.succeed(ACTIVE), loadPlans: () => Effect.fail(new CatalogueUnreachable({ message: 'offline' })) }),
    });
    expect(await screen.findByTestId('training-outline')).toBeTruthy();
  });
});
