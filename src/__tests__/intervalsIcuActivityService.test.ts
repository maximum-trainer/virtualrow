import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Effect, Either } from 'effect';
import {
  IntervalsIcuActivityService,
  type ActivityUploadAuth,
} from '../lib/adapters/intervalsIcuActivityService';
import { PROXY_BASE } from '../lib/adapters/authService';
import type { WorkoutSession } from '../lib/types/index';

/**
 * Upload tests for issue #221, R3.
 *
 * Nothing here reaches intervals.icu or the real proxy (AC3.8) — `fetch` is
 * stubbed and every assertion is made against the request the service built.
 */

function makeSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  return {
    id: '1773475200000',
    routeId: 'r1',
    routeName: 'Charles River - DeWolfe to Soldiers Field Rev F',
    startTime: new Date('2026-03-14T08:00:00Z'),
    endTime: new Date('2026-03-14T08:21:14Z'),
    duration: 1274,
    distance: 5000,
    averagePace: 127,
    calories: 240,
    splits: [],
    isActive: false,
    samples: [{ t: 0, distance: 0 }],
    ...overrides,
  };
}

const FILE = new Uint8Array([0x0e, 0x10, 0x20, 0x00]);

function makeAuth(overrides: Partial<{ accessToken: string | null; refreshes: boolean }> = {}) {
  const { accessToken = 'token-1', refreshes = true } = overrides;
  let token = accessToken;
  return {
    getAccessToken: () => token,
    refreshAccessToken: vi.fn(async () => {
      if (!refreshes) return false;
      token = 'token-2';
      return true;
    }),
  };
}

/**
 * Run the upload Effect (#892 Phase 2) and flatten its two channels into one
 * value to assert on: the success value as-is, or a failure as its tag plus
 * its message. Runs the Effect with `Effect.either`, so a defect (a throw the
 * adapter did not type) still rejects the promise and fails the test.
 */
async function upload(
  service: IntervalsIcuActivityService,
  session: WorkoutSession,
  auth: ActivityUploadAuth,
) {
  const outcome = await Effect.runPromise(Effect.either(service.uploadActivity(session, FILE, auth)));
  return Either.isRight(outcome)
    ? outcome.right
    : { status: outcome.left._tag, message: outcome.left.message };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('IntervalsIcuActivityService (issue #221, R3)', () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('returns the created activity id and a link to it (AC3.1)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i99887766' }));
    const service = new IntervalsIcuActivityService();

    const result = await upload(service, makeSession(), makeAuth());

    expect(result).toEqual({
      status: 'uploaded',
      activityId: 'i99887766',
      activityUrl: 'https://intervals.icu/activities/i99887766',
    });
  });

  it('adds one description line per computed estimate (#1761 / #1762)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i1' }));
    const service = new IntervalsIcuActivityService();
    const estimate = {
      field: 'VirtualRowVO2max',
      label: 'VO2max',
      value: 52.34,
      unit: 'ml/kg/min',
      decimals: 1,
      method: 'Concept2 formula',
    };

    await Effect.runPromise(Effect.either(service.uploadActivity(makeSession(), FILE, makeAuth(), [estimate])));

    const requested = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(requested.searchParams.get('description')).toBe(
      'Rowed in VirtualRow on Charles River - DeWolfe to Soldiers Field Rev F.\nVO2max (est., Concept2 formula): 52.3 ml/kg/min',
    );
  });

  it('posts multipart to athlete 0 with the session external id (AC3.2)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i1' }));
    const service = new IntervalsIcuActivityService();

    await upload(service, makeSession(), makeAuth());

    const [url, init] = fetchMock.mock.calls[0]!;
    const requested = new URL(url as string);
    expect(requested.pathname).toBe(new URL(`${PROXY_BASE}/api/v1/athlete/0/activities`).pathname);
    expect(requested.searchParams.get('external_id')).toBe('virtualrow-1773475200000');
    expect(requested.searchParams.get('name')).toBe('Charles River - DeWolfe to Soldiers Field Rev F');
    expect(requested.searchParams.get('description')).toContain('VirtualRow');

    expect((init as RequestInit).method).toBe('POST');
    expect((init as RequestInit).headers).toMatchObject({ Authorization: 'Bearer token-1' });

    const body = (init as RequestInit).body as FormData;
    expect(body).toBeInstanceOf(FormData);
    const file = body.get('file') as File;
    expect(file.name).toBe('charles-river-dewolfe-to-soldiers-field-rev-f-2026-03-14-0800.fit');
  });

  it('#1410 (RR-13) FR5 — a row with a race in it is named after the race', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i1' }));
    const race = { title: 'Race: Charles 2,000 m, 2 of 6', startSeconds: 50, startDistance: 200, endSeconds: 550, endDistance: 2200 };
    await upload(new IntervalsIcuActivityService(), { ...makeSession(), race }, makeAuth());
    const requested = new URL(fetchMock.mock.calls[0]![0] as string);
    expect(requested.searchParams.get('name')).toBe('Race: Charles 2,000 m, 2 of 6');
  });

  it('never sets Content-Type itself, so the multipart boundary survives', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i1' }));
    await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    const headers = fetchMock.mock.calls[0]![1].headers as Record<string, string>;
    expect(Object.keys(headers).map((k) => k.toLowerCase())).not.toContain('content-type');
  });

  it('does not upload the same session twice (AC3.3)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i42' }));
    const service = new IntervalsIcuActivityService();
    const session = makeSession();

    const first = await upload(service, session, makeAuth());
    const second = await upload(service, session, makeAuth());

    expect(first.status).toBe('uploaded');
    expect(second).toEqual({
      status: 'already-uploaded',
      activityId: 'i42',
      activityUrl: 'https://intervals.icu/activities/i42',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('reports an upstream duplicate as already saved (AC3.3)', async () => {
    fetchMock.mockResolvedValue(
      jsonResponse({ error: 'Duplicate activity', id: 'i7' }, 422),
    );

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result.status).toBe('already-uploaded');
  });

  it('refreshes once on a 401 and retries with the new token (AC3.4)', async () => {
    fetchMock
      .mockResolvedValueOnce(jsonResponse({ error: 'Unauthorized' }, 401))
      .mockResolvedValueOnce(jsonResponse({ id: 'i55' }));
    const auth = makeAuth();

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), auth);

    expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1]![1].headers).toMatchObject({ Authorization: 'Bearer token-2' });
    expect(result.status).toBe('uploaded');
  });

  it('surfaces an expired session after a second 401 (AC3.4)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'Unauthorized' }, 401));
    const auth = makeAuth();

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), auth);

    expect(auth.refreshAccessToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      status: 'UploadAuthExpired',
      message: 'Your intervals.icu session expired — sign in again.',
    });
  });

  it('does not retry when the refresh itself fails (AC3.4)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'Unauthorized' }, 401));
    const auth = makeAuth({ refreshes: false });

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), auth);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.status).toBe('UploadAuthExpired');
  });

  it('surfaces the status and the API message for a 4xx (AC3.5)', async () => {
    fetchMock.mockResolvedValue(jsonResponse({ error: 'Unsupported file type' }, 400));

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result.status).toBe('UploadRejected');
    expect(result).toHaveProperty('message', expect.stringContaining('400'));
    expect(result).toHaveProperty('message', expect.stringContaining('Unsupported file type'));
  });

  it('surfaces the status and the body for a 5xx with no JSON (AC3.5)', async () => {
    fetchMock.mockResolvedValue(new Response('Bad Gateway', { status: 502 }));

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result.status).toBe('UploadRejected');
    expect(result).toHaveProperty('message', expect.stringContaining('502'));
    expect(result).toHaveProperty('message', expect.stringContaining('Bad Gateway'));
    expect(result).not.toHaveProperty('message', 'Upload failed');
  });

  it('leaves the session retryable after a network failure (AC3.6)', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const service = new IntervalsIcuActivityService();
    const session = makeSession();

    const failed = await upload(service, session, makeAuth());
    expect(failed.status).toBe('UploadUnreachable');
    expect(failed).toHaveProperty('message', expect.stringContaining('Failed to fetch'));

    // Nothing was recorded as uploaded, so a retry goes out again.
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'i77' }));
    const retried = await upload(service, session, makeAuth());
    expect(retried.status).toBe('uploaded');
  });

  it('refuses to upload without an access token', async () => {
    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth({ accessToken: null }));

    expect(result.status).toBe('UploadAuthExpired');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses to upload a guest session (AC5.1)', async () => {
    const result = await upload(new IntervalsIcuActivityService(), makeSession({ isGuest: true }), makeAuth());

    expect(result.status).toBe('GuestRowNotUploaded');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads an activity id returned as an array', async () => {
    fetchMock.mockResolvedValue(jsonResponse([{ id: 'i123' }]));

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result).toMatchObject({ status: 'uploaded', activityId: 'i123' });
  });

  it('never throws across the port: an unexpected fetch rejection is a typed failure', async () => {
    fetchMock.mockRejectedValueOnce('not even an Error');

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result).toEqual({
      status: 'UploadUnreachable',
      message: 'Could not reach intervals.icu: not even an Error',
    });
  });

  it('does nothing until the Effect is run', () => {
    fetchMock.mockResolvedValue(jsonResponse({ id: 'i1' }));

    new IntervalsIcuActivityService().uploadActivity(makeSession(), FILE, makeAuth());

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('still reports success when the response carries no id', async () => {
    fetchMock.mockResolvedValue(jsonResponse({}));

    const result = await upload(new IntervalsIcuActivityService(), makeSession(), makeAuth());

    expect(result.status).toBe('uploaded');
    expect(result).toMatchObject({ activityId: '' });
  });
});
