// #1762 FR7 — reading and saving the rower's intervals.icu rowing FTP.
import { Effect, Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { IntervalsIcuRowingFtpService } from '../lib/adapters/intervalsIcuRowingFtpService';

const auth = (token: string | null = 't', refreshed = true) => ({
  getAccessToken: () => token,
  refreshAccessToken: vi.fn(() => Promise.resolve(refreshed)),
});
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }));

describe('IntervalsIcuRowingFtpService', () => {
  it("reads the rowing FTP from the athlete's sport settings", async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) =>
      reply(200, [{ id: 9, types: ['Rowing'], ftp: 215 }]),
    );
    const out = await Effect.runPromise(new IntervalsIcuRowingFtpService(fetchImpl).fetchRowingFtp(auth(), 'i42'));
    expect(out).toEqual({ id: '9', ftp: 215 });
    expect(String(fetchImpl.mock.calls[0]?.[0])).toMatch(/\/api\/v1\/athlete\/i42\/sport-settings$/);
  });

  it('saves a new FTP with one PUT to the Rowing settings', async () => {
    const fetchImpl = vi.fn((_url: RequestInfo | URL, _init?: RequestInit) => reply(200, { id: 9, ftp: 231 }));
    await Effect.runPromise(new IntervalsIcuRowingFtpService(fetchImpl).saveRowingFtp(auth(), 'i42', '9', 231));
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(String(url)).toMatch(/\/api\/v1\/athlete\/i42\/sport-settings\/9$/);
    expect(init?.method).toBe('PUT');
    expect(JSON.parse(String(init?.body))).toEqual({ ftp: 231 });
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer t');
  });

  it('refreshes once on a 401, then gives up as expired', async () => {
    const fetchImpl = vi.fn(() => reply(401, {}));
    const a = auth('t', false);
    const out = await Effect.runPromise(
      Effect.either(new IntervalsIcuRowingFtpService(fetchImpl).saveRowingFtp(a, 'i42', '9', 231)),
    );
    expect(Either.isLeft(out) && out.left._tag).toBe('RowingFtpAuthExpired');
    expect(a.refreshAccessToken).toHaveBeenCalledOnce();
  });

  it('retries with the fresh token after a refresh', async () => {
    const fetchImpl = vi.fn().mockReturnValueOnce(reply(401, {})).mockReturnValueOnce(reply(200, []));
    const out = await Effect.runPromise(new IntervalsIcuRowingFtpService(fetchImpl).fetchRowingFtp(auth(), 'i42'));
    expect(out).toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('reports a server error and a network failure', async () => {
    const rejected = await Effect.runPromise(
      Effect.either(new IntervalsIcuRowingFtpService(() => reply(500, {})).saveRowingFtp(auth(), 'i42', '9', 231)),
    );
    expect(Either.isLeft(rejected) && rejected.left._tag).toBe('RowingFtpRejected');
    const offline = await Effect.runPromise(
      Effect.either(
        new IntervalsIcuRowingFtpService(() => Promise.reject(new Error('offline'))).fetchRowingFtp(auth(), 'i42'),
      ),
    );
    expect(Either.isLeft(offline) && offline.left._tag).toBe('RowingFtpUnreachable');
  });
});
