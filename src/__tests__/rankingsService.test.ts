// #1337 — the client side of rankings: opt in with a public name and the
// category fields, submit a PB with its 1 Hz stream, read a table, leave.
import { describe, expect, it, vi } from 'vitest';
import { Effect, Either } from 'effect';
import { RankingsService, streamForRanking } from '../lib/adapters/rankingsService';

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const service = (fetchImpl: typeof fetch, token: string | null = 'tok') =>
  new RankingsService({ baseUrl: 'https://api.test/', fetch: fetchImpl, getAccessToken: () => token });

describe('RankingsService (#1337)', () => {
  it('opts in with a bearer and the profile fields', async () => {
    const fetchImpl = vi.fn(async () => json({ displayName: 'Ada', birthYear: 1981, sex: 'M', weightKg: 88 }));
    const out = await Effect.runPromise(service(fetchImpl as unknown as typeof fetch).optIn({ displayName: 'Ada', birthYear: 1981, sex: 'M', weightKg: 88 }));
    expect(out.displayName).toBe('Ada');
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/rankings/me');
    expect(init.method).toBe('PUT');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('reads "not opted in" as null, not an error', async () => {
    const out = await Effect.runPromise(service((async () => json({ error: 'not-opted-in' }, 404)) as unknown as typeof fetch).membership());
    expect(out).toBeNull();
  });

  it('a rejected submission is a tagged error carrying the server reason', async () => {
    const out = await Effect.runPromise(
      Effect.either(service((async () => json({ error: 'time-does-not-match-stream' }, 422)) as unknown as typeof fetch).submit({ pieceId: '2k', seconds: 300, metres: 2000, achievedAt: 1 }, [])),
    );
    expect(Either.isLeft(out) && out.left._tag).toBe('RankingRejected');
    expect(Either.isLeft(out) && out.left._tag === 'RankingRejected' && out.left.reason).toBe('time-does-not-match-stream');
  });

  it('without a sign-in it asks nothing', async () => {
    const fetchImpl = vi.fn();
    const out = await Effect.runPromise(Effect.either(service(fetchImpl as unknown as typeof fetch, null).membership()));
    expect(Either.isLeft(out) && out.left._tag).toBe('RankingSignedOut');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reads a public table without a bearer', async () => {
    const fetchImpl = vi.fn(async () => json({ entries: [{ rank: 1, displayName: 'Ada', seconds: 430, metres: 2000, achievedAt: 1 }] }));
    const rows = await Effect.runPromise(service(fetchImpl as unknown as typeof fetch, null).table({ piece: '2k', sex: 'M', age: '40-49', weightClass: 'heavyweight' }));
    expect(rows[0]?.displayName).toBe('Ada');
    const [url] = fetchImpl.mock.calls[0] as unknown as [string];
    expect(url).toBe('https://api.test/api/rankings?piece=2k&sex=M&age=40-49&class=heavyweight');
  });

  it('streams go up as {t, d} pairs', () => {
    expect(streamForRanking([{ t: 0, distance: 0 }, { t: 1, distance: 4.5 }])).toEqual([{ t: 0, d: 0 }, { t: 1, d: 4.5 }]);
  });
});
