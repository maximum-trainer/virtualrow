// #1674 FR5–FR7, AC5/AC6/AC7 — the plan push, read-back and cancel against a
// mocked intervals.icu (no live calls in unit tests; the live leg is the
// nightly contract check).
import { describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import { IntervalsIcuPlanService, PUSH_BATCH, planEventsFromCalendar } from '../lib/adapters/intervalsIcuPlanService';
import type { PlannedEventBody } from '../lib/domain/trainingPlanSchedule';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const auth = (token: string | null = 'tok', refresh = true) => ({
  getAccessToken: vi.fn(() => token),
  refreshAccessToken: vi.fn(async () => refresh),
});
const event = (n: number): PlannedEventBody => ({
  category: 'WORKOUT',
  type: 'Rowing',
  name: `S${n}`,
  description: '- 10m 20rpm',
  start_date_local: '2027-01-04T00:00:00',
  external_id: `vrplan.p.20270104-ab12.w1s${n}`,
  tags: ['virtualrow-plan', 'vrplan:p'],
  moving_time: 600,
});

describe('push (FR5/FR6)', () => {
  it('upserts in batches through the proxy and reports progress', async () => {
    const bodies: unknown[] = [];
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toMatch(/\/api\/v1\/athlete\/i42\/events\/bulk\?upsert=true$/);
      expect(init?.method).toBe('POST');
      expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok');
      bodies.push(JSON.parse(String(init?.body)));
      return json([]);
    });
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    const events = Array.from({ length: PUSH_BATCH + 5 }, (_, i) => event(i + 1));
    const progress: number[] = [];
    const n = await Effect.runPromise(svc.push(auth(), 'i42', events, (p) => progress.push(p)));
    expect(n).toBe(PUSH_BATCH + 5);
    expect(bodies).toHaveLength(2);
    expect((bodies[0] as unknown[]).length).toBe(PUSH_BATCH);
    expect(progress).toEqual([PUSH_BATCH, PUSH_BATCH + 5]);
  });

  it('a failed batch reports how many sessions landed (AC6)', async () => {
    let calls = 0;
    const fetchImpl = vi.fn(async () => (++calls === 1 ? json([]) : new Response('busy', { status: 503 })));
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    const events = Array.from({ length: PUSH_BATCH * 2 }, (_, i) => event(i + 1));
    const out = await Effect.runPromise(Effect.either(svc.push(auth(), 'i42', events)));
    expect(Either.isLeft(out) && out.left).toMatchObject({ _tag: 'PlanPushIncomplete', pushed: PUSH_BATCH, total: PUSH_BATCH * 2, cause: { _tag: 'PlanRejected', status: 503 } });
  });

  it('refreshes once on a 401, then fails as expired (AC6)', async () => {
    const fetchImpl = vi.fn(async () => new Response('', { status: 401 }));
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    const a = auth('tok', true);
    const out = await Effect.runPromise(Effect.either(svc.push(a, 'i42', [event(1)])));
    expect(a.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(Either.isLeft(out) && out.left).toMatchObject({ _tag: 'PlanPushIncomplete', pushed: 0, cause: { _tag: 'PlanAuthExpired' } });
  });

  it('a network failure is unreachable', async () => {
    const svc = new IntervalsIcuPlanService((async () => { throw new Error('offline'); }) as unknown as typeof fetch);
    const out = await Effect.runPromise(Effect.either(svc.push(auth(), 'i42', [event(1)])));
    expect(Either.isLeft(out) && out.left).toMatchObject({ cause: { _tag: 'PlanUnreachable', message: 'offline' } });
  });

  it('no token means expired without a fetch', async () => {
    const fetchImpl = vi.fn();
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    const out = await Effect.runPromise(Effect.either(svc.push(auth(null, false), 'i42', [event(1)])));
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(Either.isLeft(out) && out.left).toMatchObject({ cause: { _tag: 'PlanAuthExpired' } });
  });
});

describe('fetchPlanEvents (D7)', () => {
  it('reads WORKOUT events for the range and keeps only VirtualRow plan sessions', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toMatch(/\/events\?oldest=2027-01-01&newest=2027-03-31&category=WORKOUT$/);
      return json([
        { id: 174751130, start_date_local: '2027-01-04T00:00:00', name: 'Plan · W1 S1', external_id: 'vrplan.2k-beginner.20270104-ab12.w1s1', tags: ['virtualrow-plan'] },
        { id: 2, start_date_local: '2027-01-05T00:00:00', name: 'Coach session', external_id: null },
        { id: 3, start_date_local: 'bad', external_id: 'vrplan.2k-beginner.20270104-ab12.w1s2' },
      ]);
    });
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    const out = await Effect.runPromise(svc.fetchPlanEvents(auth(), 'i42', new Date(2027, 0, 1), new Date(2027, 2, 31)));
    expect(out).toEqual([
      { id: '174751130', externalId: 'vrplan.2k-beginner.20270104-ab12.w1s1', date: '2027-01-04', name: 'Plan · W1 S1', ref: { planId: '2k-beginner', instance: '20270104-ab12', week: 1, session: 1 } },
    ]);
  });

  it('ignores a non-array answer', () => {
    expect(planEventsFromCalendar({ error: 'x' })).toEqual([]);
    expect(planEventsFromCalendar([null, 3, 'x'])).toEqual([]);
  });
});

describe('deleteEvents (D5, AC7)', () => {
  it('bulk-deletes by external id and returns the count', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      expect(String(url)).toMatch(/\/events\/bulk-delete$/);
      expect(init?.method).toBe('PUT');
      expect(JSON.parse(String(init?.body))).toEqual([{ external_id: 'a' }, { external_id: 'b' }]);
      return json({ eventsDeleted: 2 });
    });
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    expect(await Effect.runPromise(svc.deleteEvents(auth(), 'i42', ['a', 'b']))).toBe(2);
  });

  it('nothing to delete makes no call', async () => {
    const fetchImpl = vi.fn();
    const svc = new IntervalsIcuPlanService(fetchImpl as unknown as typeof fetch);
    expect(await Effect.runPromise(svc.deleteEvents(auth(), 'i42', []))).toBe(0);
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
