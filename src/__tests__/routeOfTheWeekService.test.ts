// #1654 — the client side of route of the week: read the week, a leaderboard
// and the archive in public; post a time with the bearer.
import { describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import { RouteOfTheWeekService } from '../lib/adapters/routeOfTheWeekService';
import type { RouteOfTheWeekEntryBody } from '../lib/domain/routeOfTheWeek';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const service = (fetchImpl: typeof fetch, token: string | null = 'tok') =>
  new RouteOfTheWeekService({ baseUrl: 'https://api.test/', fetch: fetchImpl, getAccessToken: () => token });

const ENTRY: RouteOfTheWeekEntryBody = {
  displayName: 'Ada',
  startedAt: 1,
  seconds: 480,
  strokeCount: 190,
  avgRate: 24,
  avgWatts: 200,
  machine: 'pm5',
  dragFactor: 120,
  tier: 'medium',
  simulated: false,
  stream: [{ t: 0, d: 0 }],
};

describe('RouteOfTheWeekService (#1654)', () => {
  it('reads the current week without a bearer', async () => {
    const fetchImpl = vi.fn(async () => json({ nowMs: 1, current: { weekStart: '2027-01-03', routeId: '142' }, next: null }));
    const out = await Effect.runPromise(service(fetchImpl as unknown as typeof fetch).current());
    expect(out.current.routeId).toBe('142');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/route-of-the-week');
    expect(new Headers(init.headers).has('Authorization')).toBe(false);
  });

  it('sends the bearer with a leaderboard read when signed in, and none when not', async () => {
    const fetchImpl = vi.fn(async () => json({ week: {}, closed: false, total: 0, entries: [], mine: null }));
    await Effect.runPromise(service(fetchImpl as unknown as typeof fetch).leaderboard('2027-01-03'));
    await Effect.runPromise(service(fetchImpl as unknown as typeof fetch, null).leaderboard('2027-01-03'));
    const calls = fetchImpl.mock.calls as unknown as [string, RequestInit][];
    expect(calls[0]![0]).toBe('https://api.test/api/route-of-the-week/2027-01-03/leaderboard');
    expect(new Headers(calls[0]![1].headers).get('Authorization')).toBe('Bearer tok');
    expect(new Headers(calls[1]![1].headers).has('Authorization')).toBe(false);
  });

  it('posts an entry with the bearer and the stream', async () => {
    const fetchImpl = vi.fn(async () => json({ seconds: 480, best: { rank: 2 }, improved: true, total: 9 }, 201));
    const out = await Effect.runPromise(service(fetchImpl as unknown as typeof fetch).post('2027-01-03', ENTRY));
    expect(out.total).toBe(9);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/route-of-the-week/2027-01-03/entries');
    expect(init.method).toBe('POST');
    expect(JSON.parse(String(init.body))).toMatchObject({ seconds: 480, stream: [{ t: 0, d: 0 }] });
  });

  it('a refused entry is a tagged error with the Worker reason', async () => {
    const out = await Effect.runPromise(Effect.either(service((async () => json({ error: 'short-of-course' }, 422)) as unknown as typeof fetch).post('2027-01-03', ENTRY)));
    expect(Either.isLeft(out) && out.left._tag === 'RouteOfTheWeekRejected' && out.left.reason).toBe('short-of-course');
  });

  it('signed out, posting asks nothing', async () => {
    const fetchImpl = vi.fn();
    const out = await Effect.runPromise(Effect.either(service(fetchImpl as unknown as typeof fetch, null).post('2027-01-03', ENTRY)));
    expect(Either.isLeft(out) && out.left._tag).toBe('RouteOfTheWeekSignedOut');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads the archive, and is unavailable without a Worker', async () => {
    const fetchImpl = vi.fn(async () => json({ weeks: [{ weekStart: '2026-12-27', entries: 3, winner: { displayName: 'Bo', seconds: 400 } }] }));
    const weeks = await Effect.runPromise(service(fetchImpl as unknown as typeof fetch).archive());
    expect(weeks[0]?.winner?.displayName).toBe('Bo');
    const none = new RouteOfTheWeekService({ baseUrl: null });
    expect(none.available).toBe(false);
    const out = await Effect.runPromise(Effect.either(none.current()));
    expect(Either.isLeft(out) && out.left._tag).toBe('RouteOfTheWeekUnreachable');
  });
});
