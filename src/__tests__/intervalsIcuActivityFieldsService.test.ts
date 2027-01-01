import { describe, it, expect, vi, afterEach } from 'vitest';
import { Effect, Either } from 'effect';
import {
  IntervalsIcuActivityFieldsService,
  activityFieldsUrl,
} from '../lib/adapters/intervalsIcuActivityFieldsService';
import { PROXY_BASE } from '../lib/adapters/authService';

/** #1761 / #1762 — one PUT of computed fields after upload. fetch is stubbed. */

const VO2 = { field: 'VirtualRowVO2max', label: 'VO2max', value: 52.34, unit: 'ml/kg/min', decimals: 1, method: 'Concept2 formula' };
const FTP = { field: 'VirtualRowFTP', label: 'FTP', value: 231.6, unit: 'W', decimals: 0, method: '20 min' };

function makeAuth(token: string | null = 'token-1', refreshes = true) {
  let current = token;
  return {
    getAccessToken: () => current,
    refreshAccessToken: vi.fn(async () => {
      if (!refreshes) return false;
      current = 'token-2';
      return true;
    }),
  };
}

const run = (
  fields: Record<string, number>,
  auth = makeAuth(),
  id = '12345',
) => Effect.runPromise(Effect.either(new IntervalsIcuActivityFieldsService().writeFields(id, fields, auth)));

const stubFetch = (...statuses: number[]) => {
  const fetchMock = vi.fn();
  for (const status of statuses) fetchMock.mockResolvedValueOnce(new Response('{}', { status }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

afterEach(() => vi.unstubAllGlobals());

describe('IntervalsIcuActivityFieldsService.writeFields', () => {
  it('sends every field in one JSON PUT to the activity', async () => {
    const fetchMock = stubFetch(200);
    const result = await run({ VirtualRowVO2max: 52.3, VirtualRowFTP: 232 });
    expect(result).toEqual(Either.right('written'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`${PROXY_BASE}/api/v1/activity/12345`);
    expect(init.method).toBe('PUT');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer token-1', 'Content-Type': 'application/json' });
    expect(JSON.parse(init.body)).toEqual({ VirtualRowVO2max: 52.3, VirtualRowFTP: 232 });
  });

  it('skips the request when there is nothing to write or no activity id', async () => {
    const fetchMock = stubFetch();
    expect(await run({})).toEqual(Either.right('skipped'));
    expect(await run({ a: 1 }, makeAuth(), '')).toEqual(Either.right('skipped'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes once on 401 and retries with the new token', async () => {
    const fetchMock = stubFetch(401, 200);
    const auth = makeAuth();
    expect(await run({ a: 1 }, auth)).toEqual(Either.right('written'));
    expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[1]![1].headers.Authorization).toBe('Bearer token-2');
  });

  it('fails FieldsAuthExpired when the refresh fails or there is no token', async () => {
    stubFetch(401);
    const refused = await run({ a: 1 }, makeAuth('token-1', false));
    expect(Either.isLeft(refused) && refused.left._tag).toBe('FieldsAuthExpired');
    const noToken = await run({ a: 1 }, makeAuth(null));
    expect(Either.isLeft(noToken) && noToken.left._tag).toBe('FieldsAuthExpired');
  });

  it('fails FieldsRejected with the status on a 4xx/5xx', async () => {
    stubFetch(422);
    const result = await run({ a: 1 });
    expect(Either.isLeft(result) && result.left._tag).toBe('FieldsRejected');
    expect(Either.isLeft(result) && 'httpStatus' in result.left && result.left.httpStatus).toBe(422);
  });

  it('fails FieldsUnreachable when fetch throws', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
    const result = await run({ a: 1 });
    expect(Either.isLeft(result) && result.left._tag).toBe('FieldsUnreachable');
  });

  it('encodes the activity id into the path', () => {
    expect(activityFieldsUrl('i/1')).toBe(`${PROXY_BASE}/api/v1/activity/i%2F1`);
  });

  it('defines a missing field, then writes every value in one PUT (writeEstimates)', async () => {
    const fetchMock = vi.fn();
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify([{ type: 'ACTIVITY_FIELD', content: { code: 'VirtualRowFTP' } }]), { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }))
      .mockResolvedValueOnce(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const service = new IntervalsIcuActivityFieldsService();
    const result = await Effect.runPromise(Effect.either(service.writeEstimates('99', [VO2, FTP], makeAuth())));
    expect(result).toEqual(Either.right('written'));
    const calls = fetchMock.mock.calls.map(([url, init]) => [init.method, String(url).replace(PROXY_BASE, '')]);
    expect(calls).toEqual([
      ['GET', '/api/v1/athlete/0/custom-item'],
      ['POST', '/api/v1/athlete/0/custom-item'],
      ['PUT', '/api/v1/activity/99'],
    ]);
    expect(JSON.parse(fetchMock.mock.calls[1]![1].body).content.code).toBe('VirtualRowVO2max');
    expect(JSON.parse(fetchMock.mock.calls[2]![1].body)).toEqual({ VirtualRowVO2max: 52.3, VirtualRowFTP: 232 });

    // Known fields are not asked for again in the same session.
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 200 }));
    await Effect.runPromise(Effect.either(service.writeEstimates('100', [VO2, FTP], makeAuth())));
    expect(fetchMock.mock.calls[3]![1].method).toBe('PUT');
  });

  it('skips writeEstimates with no estimates, and stops before the PUT if defining fails', async () => {
    const fetchMock = stubFetch(403);
    const service = new IntervalsIcuActivityFieldsService();
    expect(await Effect.runPromise(Effect.either(service.writeEstimates('99', [], makeAuth())))).toEqual(Either.right('skipped'));
    const refused = await Effect.runPromise(Effect.either(service.writeEstimates('99', [VO2], makeAuth())));
    expect(Either.isLeft(refused) && refused.left._tag).toBe('FieldsRejected');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

