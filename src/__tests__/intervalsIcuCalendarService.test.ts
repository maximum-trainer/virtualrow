// #1144 FR3 — the training calendar reads intervals.icu (maintainer 12-12).
import { describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import {
  IntervalsIcuCalendarService,
  activityRows,
  mergeLocalRows,
  plannedRows,
} from '../lib/adapters/intervalsIcuCalendarService';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const ACTIVITIES = [
  { id: 'i101', type: 'Rowing', name: 'Steady 6k', start_date_local: '2026-12-14T07:30:00', distance: 6000, moving_time: 1500, external_id: 'virtualrow-s1' },
  { id: 'i102', type: 'VirtualRow', name: 'Erg 10k', start_date_local: '2026-12-16T18:00:00', distance: 10000, moving_time: 2520 },
  { id: 'i103', type: 'Ride', name: 'Commute', start_date_local: '2026-12-16T08:00:00', distance: 12000, moving_time: 1800 },
];
const EVENTS = [
  { id: 7, category: 'WORKOUT', type: 'Rowing', name: '3x2k', start_date_local: '2026-12-20T00:00:00' },
  { id: 8, category: 'NOTE', type: 'Rowing', name: 'Note', start_date_local: '2026-12-20T00:00:00' },
];

describe('intervals.icu calendar rows', () => {
  it('keeps rowing activities with their local start, distance and moving time', () => {
    const rows = activityRows(ACTIVITIES);
    expect(rows.map((r) => r.id)).toEqual(['icu-i101', 'icu-i102']);
    expect(rows[0]).toMatchObject({ distance: 6000, duration: 1500, source: 'intervals', name: 'Steady 6k' });
    expect(new Date(rows[0]!.startTime).getHours()).toBe(7);
  });

  it('keeps planned rowing workouts, marked planned', () => {
    expect(plannedRows(EVENTS)).toEqual([expect.objectContaining({ id: 'icu-plan-7', planned: true, name: '3x2k' })]);
  });

  it('adds saved rows that never reached intervals.icu, and only those', () => {
    const range = { oldest: new Date(2026, 11, 1).getTime(), newest: new Date(2026, 11, 31, 23, 59).getTime() };
    const base = { routeName: 'Charles', duration: 1200, isActive: false };
    const merged = mergeLocalRows(activityRows(ACTIVITIES), new Set(['virtualrow-s1']), [
      { ...base, id: 's1', startTime: new Date(2026, 11, 14, 7, 30), distance: 6000 }, // external id match
      { ...base, id: 's2', startTime: new Date(2026, 11, 15, 7, 30), distance: 8000, uploadedActivityId: 'i999' }, // uploaded
      { ...base, id: 's3', startTime: new Date(2026, 11, 17, 7, 30), distance: 5000 }, // local only
      { ...base, id: 's4', startTime: new Date(2026, 10, 17, 7, 30), distance: 5000 }, // outside range
    ], range);
    expect(merged.map((r) => r.id)).toEqual(['icu-i101', 'icu-i102', 'local-s3']);
    expect(merged[2]).toMatchObject({ source: 'local', name: 'Charles', distance: 5000 });
  });
});

describe('IntervalsIcuCalendarService.fetchRange', () => {
  const auth = (token: string | null = 'tok', refresh = true) => ({
    getAccessToken: vi.fn(() => token),
    refreshAccessToken: vi.fn(async () => refresh),
  });

  it('fetches activities and events for the range through the proxy', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => (String(url).includes('/activities?') ? json(ACTIVITIES) : json(EVENTS)));
    const svc = new IntervalsIcuCalendarService(fetchImpl as unknown as typeof fetch);
    const out = await Effect.runPromise(svc.fetchRange(auth(), 'i42', new Date(2026, 11, 1), new Date(2026, 11, 31)));
    expect(out.rows.map((r) => r.id)).toEqual(['icu-i101', 'icu-i102', 'icu-plan-7']);
    expect([...out.externalIds]).toEqual(['virtualrow-s1']);
    const urls = fetchImpl.mock.calls.map((c) => String(c[0]));
    expect(urls.some((u) => u.endsWith('/api/v1/athlete/i42/activities?oldest=2026-12-01&newest=2026-12-31'))).toBe(true);
    expect(urls.some((u) => u.includes('/api/v1/athlete/i42/events?oldest=2026-12-01'))).toBe(true);
  });

  it('refreshes once on 401, then fails as auth expired', async () => {
    const fetchImpl = vi.fn(async () => json({}, 401));
    const a = auth('tok', true);
    const svc = new IntervalsIcuCalendarService(fetchImpl as unknown as typeof fetch);
    const out = await Effect.runPromise(Effect.either(svc.fetchRange(a, 'i42', new Date(2026, 11, 1), new Date(2026, 11, 31))));
    expect(Either.isLeft(out) && out.left._tag).toBe('CalendarAuthExpired');
    expect(a.refreshAccessToken).toHaveBeenCalled();
  });

  it('tags a network failure as unreachable and a 500 as rejected', async () => {
    const down = new IntervalsIcuCalendarService((async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
    const r1 = await Effect.runPromise(Effect.either(down.fetchRange(auth(), 'i42', new Date(), new Date())));
    expect(Either.isLeft(r1) && r1.left._tag).toBe('CalendarUnreachable');
    const broken = new IntervalsIcuCalendarService((async () => json({}, 500)) as unknown as typeof fetch);
    const r2 = await Effect.runPromise(Effect.either(broken.fetchRange(auth(), 'i42', new Date(), new Date())));
    expect(Either.isLeft(r2) && r2.left._tag).toBe('CalendarRejected');
  });
});
