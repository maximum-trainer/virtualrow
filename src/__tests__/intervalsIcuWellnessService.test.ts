import { describe, it, expect, vi } from 'vitest';
import { Effect, Either } from 'effect';
import { IntervalsIcuWellnessService, wellnessUrl } from '../lib/adapters/intervalsIcuWellnessService';
import { latestWellnessWeight } from '../lib/domain/wellnessWeight';
import { PROXY_BASE } from '../lib/adapters/authService';

/** #1761 D3 — latest intervals.icu weight. fetch is injected, nothing leaves the test. */

const NOW = Date.parse('2027-01-01T12:00:00Z');

const auth = (token: string | null = 't1', refreshes = true) => {
  let current = token;
  return {
    getAccessToken: () => current,
    refreshAccessToken: vi.fn(async () => {
      if (!refreshes) return false;
      current = 't2';
      return true;
    }),
  };
};

const respond = (...replies: Array<[number, unknown]>) => {
  const fn = vi.fn<typeof fetch>();
  for (const [status, body] of replies) fn.mockResolvedValueOnce(new Response(JSON.stringify(body), { status }));
  return fn;
};

const run = (svc: IntervalsIcuWellnessService, a = auth()) => Effect.runPromise(Effect.either(svc.fetchLatestWeight(a, NOW)));

describe('latestWellnessWeight', () => {
  it('takes the newest day that has a weight', () => {
    expect(
      latestWellnessWeight([
        { id: '2026-12-20', weight: 81.2 },
        { id: '2026-12-31', weight: null },
        { id: '2026-12-28', weight: 80.4 },
      ]),
    ).toBe(80.4);
  });

  it('is null with no usable weight or a non-list body', () => {
    expect(latestWellnessWeight([{ id: '2026-12-31', weight: 5 }])).toBeNull();
    expect(latestWellnessWeight({})).toBeNull();
  });
});

describe('IntervalsIcuWellnessService', () => {
  it('asks for the last 60 days of wellness', () => {
    expect(wellnessUrl(NOW)).toBe(`${PROXY_BASE}/api/v1/athlete/0/wellness?oldest=2026-11-02&newest=2027-01-01`);
  });

  it('returns the latest weight', async () => {
    const f = respond([200, [{ id: '2026-12-30', weight: 79.9 }]]);
    expect(await run(new IntervalsIcuWellnessService(f))).toEqual(Either.right(79.9));
    expect(f.mock.calls[0]![1]).toMatchObject({ headers: { Authorization: 'Bearer t1' } });
  });

  it('refreshes once on 401', async () => {
    const f = respond([401, null], [200, [{ id: '2026-12-30', weight: 70 }]]);
    expect(await run(new IntervalsIcuWellnessService(f))).toEqual(Either.right(70));
  });

  it('fails expired when the refresh fails, rejected on 5xx, unreachable on a throw', async () => {
    const expired = await run(new IntervalsIcuWellnessService(respond([401, null])), auth('t1', false));
    expect(Either.isLeft(expired) && expired.left._tag).toBe('WellnessAuthExpired');
    const rejected = await run(new IntervalsIcuWellnessService(respond([503, null])));
    expect(Either.isLeft(rejected) && rejected.left._tag).toBe('WellnessRejected');
    const down = await run(new IntervalsIcuWellnessService(vi.fn<typeof fetch>().mockRejectedValue(new Error('offline'))));
    expect(Either.isLeft(down) && down.left._tag).toBe('WellnessUnreachable');
  });
});
