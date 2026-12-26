// #1654 — route of the week: weekly pick, leaderboard, entries and archive.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import catalogue from '../../../public/assets/rownative/rownative-index.json';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';
import { LATE_POST_GRACE_MS, checkEntry, readIndex } from '../src/routeOfTheWeek';
import { WEEK_MS, eligibleCourseIds } from '../../../src/lib/domain/routeOfTheWeek';

const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  ada: { id: '1', name: 'Ada Lovelace', email: 'a@example.test' },
  bo: { id: '2', name: 'Bo', email: 'b@example.test' },
};
const DAY = 86_400_000;
// Sunday 3 Jan 2027 00:00 UTC.
const SUN = Date.UTC(2027, 0, 3);
const MON = SUN + DAY;

type Course = { id: string; name: string; distanceMeters: number; status: string };
const courses = catalogue as Course[];
// Every course complete except the first established 1–10 km one.
const eligibleAll = eligibleCourseIds(courses, null);
const excluded = eligibleAll[0]!;
const INDEX = { courses: Object.fromEntries(courses.map((c) => [c.id, { waterway: true, landscape: true, elevation: c.id !== excluded }])) };

let env: Env;
let now: number;
let fetchIndex: ReturnType<typeof vi.fn<() => Promise<unknown>>>;
let handler: ReturnType<typeof createHandler>;

const call = (path: string, init: { method?: string; token?: string; body?: unknown } = {}) => {
  const headers = new Headers({ 'Content-Type': 'application/json' });
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return handler.fetch(
    new Request(`https://api.test${path}`, {
      method: init.method ?? 'GET',
      headers,
      ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
    }),
    env,
  );
};

const steadyStream = (metres: number, seconds: number) => {
  const out: { t: number; d: number }[] = [];
  for (let t = 0; t <= Math.ceil(seconds); t += 1) out.push({ t, d: Math.min(metres, (metres * t) / seconds) });
  return out;
};

const current = async () => (await (await call('/api/route-of-the-week')).json()) as {
  current: { weekStart: string; weekStartMs: number; routeId: string; distanceMeters: number; entries: number; leader: { displayName: string } | null };
  next: { weekStart: string; routeId: string } | null;
};

const entry = (distance: number, seconds: number, extra: Record<string, unknown> = {}) => ({
  displayName: 'Ada',
  startedAt: now - Math.ceil(seconds) * 1000 - 1000,
  seconds,
  strokeCount: Math.round(seconds / 2.5),
  avgRate: 24,
  avgWatts: 210,
  machine: 'pm5',
  dragFactor: 120,
  tier: 'medium',
  country: 'gb',
  stream: steadyStream(distance, seconds),
  ...extra,
});

beforeEach(() => {
  env = { DB: migratedDb().d1 };
  now = MON;
  fetchIndex = vi.fn<() => Promise<unknown>>(async () => INDEX);
  handler = createHandler({ fetchAthlete: vi.fn(async (t: string) => TOKENS[t] ?? null), now: () => now, fetchLandscapeIndex: fetchIndex });
});

describe('#1654 the weekly pick', () => {
  it('names one course per week, picked once and kept', async () => {
    const a = await current();
    expect(a.current.weekStart).toBe('2027-01-03');
    expect(a.current.routeId).not.toBe(excluded);
    expect(courses.find((c) => c.id === a.current.routeId)?.status).toBe('established');
    now = SUN + 6 * DAY;
    fetchIndex.mockResolvedValue({ courses: {} });
    expect((await current()).current.routeId).toBe(a.current.routeId);
  });

  it('changes at Sunday 00:00 UTC (AC: the route changes)', async () => {
    now = SUN + WEEK_MS - 1;
    const before = await current();
    now = SUN + WEEK_MS;
    const after = await current();
    expect(after.current.weekStart).toBe('2027-01-10');
    expect(after.current.routeId).toBe(before.next?.routeId);
  });

  it('reveals next week from Thursday 00:00 UTC (D2-a)', async () => {
    now = SUN + 4 * DAY - 1; // Wednesday 23:59:59.999
    expect((await current()).next).toBeNull();
    now = SUN + 4 * DAY; // Thursday 00:00
    expect((await current()).next?.weekStart).toBe('2027-01-10');
  });

  it('never repeats a course inside 12 weeks', async () => {
    const seen: string[] = [];
    for (let w = 0; w < 30; w += 1) {
      now = SUN + w * WEEK_MS + DAY;
      const id = (await current()).current.routeId;
      expect(seen.slice(-12)).not.toContain(id);
      seen.push(id);
    }
  });

  it('falls back to the catalogue when the index is unreachable', async () => {
    fetchIndex.mockRejectedValue(new Error('offline'));
    const res = await call('/api/route-of-the-week');
    expect(res.status).toBe(200);
  });

  it('reads the index the way the app does', () => {
    expect(readIndex({ courses: { '1': { waterway: true, landscape: true, elevation: false } } })?.get('1')).toEqual({
      waterway: true,
      landscape: true,
      elevation: false,
    });
    expect(readIndex(null)).toBeNull();
  });
});

describe('#1654 entries and leaderboard', () => {
  it('a signed-in athlete enters with a stream-backed time (FR4/FR5)', async () => {
    const { current: week } = await current();
    const res = await call(`/api/route-of-the-week/${week.weekStart}/entries`, { method: 'POST', token: 'ada', body: entry(week.distanceMeters, 1300) });
    expect(res.status).toBe(201);
    const posted = (await res.json()) as { best: { rank: number; seconds: number }; total: number };
    expect(posted.best.rank).toBe(1);
    expect(posted.best.seconds).toBeCloseTo(1300, 3);

    const board = (await (await call(`/api/route-of-the-week/${week.weekStart}/leaderboard`)).json()) as {
      entries: { displayName: string; avgSplitSeconds: number; machine: string; country: string; strokeCount: number }[];
      mine: unknown;
    };
    expect(board.entries[0]).toMatchObject({ displayName: 'Ada', machine: 'pm5', country: 'GB' });
    expect(board.entries[0]!.avgSplitSeconds).toBeCloseTo((1300 * 500) / week.distanceMeters, 3);
    expect(board.mine).toBeNull();
    const mine = (await (await call(`/api/route-of-the-week/${week.weekStart}/leaderboard`, { token: 'ada' })).json()) as { mine: { rank: number } };
    expect(mine.mine.rank).toBe(1);
    expect((await current()).current.leader?.displayName).toBe('Ada');
  });

  it('keeps the faster of two attempts (D7-a) and ranks by time', async () => {
    const { current: week } = await current();
    const post = (token: string, s: number) => call(`/api/route-of-the-week/${week.weekStart}/entries`, { method: 'POST', token, body: entry(week.distanceMeters, s, { displayName: token }) });
    await post('ada', 1300);
    await post('ada', 1350);
    await post('bo', 1320);
    const board = (await (await call(`/api/route-of-the-week/${week.weekStart}/leaderboard`)).json()) as { entries: { displayName: string; seconds: number }[]; total: number };
    expect(board.total).toBe(2);
    expect(board.entries.map((e) => e.displayName)).toEqual(['ada', 'bo']);
    expect(board.entries[0]!.seconds).toBeCloseTo(1300, 3);
  });

  it('needs a sign-in (D4-a)', async () => {
    const { current: week } = await current();
    const res = await call(`/api/route-of-the-week/${week.weekStart}/entries`, { method: 'POST', body: entry(week.distanceMeters, 1300) });
    expect(res.status).toBe(401);
  });

  it('refuses short, demo, too-fast, strokeless and mismatched rows (D8-a)', async () => {
    const { current: week } = await current();
    const d = week.distanceMeters;
    const post = async (body: unknown) => {
      const res = await call(`/api/route-of-the-week/${week.weekStart}/entries`, { method: 'POST', token: 'ada', body });
      return { status: res.status, error: ((await res.json()) as { error: string }).error };
    };
    expect(await post(entry(d - 20, 1300))).toEqual({ status: 422, error: 'short-of-course' });
    expect(await post(entry(d, 1300, { simulated: true }))).toEqual({ status: 422, error: 'demo-row' });
    expect(await post(entry(d, (d / 500) * 65))).toMatchObject({ status: 422 });
    expect(await post(entry(d, 1300, { strokeCount: 0 }))).toEqual({ status: 422, error: 'stroke-data-required' });
    expect(await post(entry(d, 1300, { seconds: 1250 }))).toEqual({ status: 422, error: 'time-does-not-match-stream' });
    const board = (await (await call(`/api/route-of-the-week/${week.weekStart}/leaderboard`)).json()) as { total: number };
    expect(board.total).toBe(0);
  });
});

describe('#1654 the reset (FR7)', () => {
  it('a row across midnight counts for the week it started in', () => {
    const week = { weekStart: SUN, distanceMeters: 2000 };
    const startedAt = SUN + WEEK_MS - 5 * 60_000; // Saturday 23:55
    const body = { startedAt, seconds: 480, strokeCount: 200, machine: 'pm5', stream: steadyStream(2000, 480) };
    expect(checkEntry(body, week, SUN + WEEK_MS + 7 * 60_000)).toMatchObject({ ok: true });
    expect(checkEntry(body, { ...week, weekStart: SUN + WEEK_MS }, SUN + WEEK_MS + 7 * 60_000)).toMatchObject({ ok: false, error: 'not-this-week' });
  });

  it('an entry posted after the week closed lands nowhere', () => {
    const week = { weekStart: SUN, distanceMeters: 2000 };
    const body = { startedAt: SUN + DAY, seconds: 480, strokeCount: 200, machine: 'pm5', stream: steadyStream(2000, 480) };
    expect(checkEntry(body, week, SUN + WEEK_MS + LATE_POST_GRACE_MS)).toMatchObject({ ok: false, error: 'week-closed' });
  });

  it('archives finished weeks with their winner (D9-a)', async () => {
    const { current: week } = await current();
    await call(`/api/route-of-the-week/${week.weekStart}/entries`, { method: 'POST', token: 'ada', body: entry(week.distanceMeters, 1300) });
    now = SUN + WEEK_MS + DAY;
    await current();
    const archive = (await (await call('/api/route-of-the-week/weeks')).json()) as { weeks: { weekStart: string; entries: number; winner: { displayName: string } | null }[] };
    expect(archive.weeks).toHaveLength(1);
    expect(archive.weeks[0]).toMatchObject({ weekStart: '2027-01-03', entries: 1, winner: { displayName: 'Ada' } });
    const board = (await (await call(`/api/route-of-the-week/${week.weekStart}/leaderboard`)).json()) as { closed: boolean };
    expect(board.closed).toBe(true);
  });

  it('refuses a leaderboard for a week that is not a Sunday', async () => {
    expect((await call('/api/route-of-the-week/2027-01-04/leaderboard')).status).toBe(400);
  });
});
