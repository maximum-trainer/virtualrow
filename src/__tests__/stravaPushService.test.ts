import { describe, it, expect, vi } from 'vitest';
import { Duration, Effect, Either } from 'effect';
import {
  StravaPushService,
  classifyUpload,
  duplicateActivityId,
  stravaExternalId,
} from '../lib/adapters/stravaPushService';
import type { WorkoutSession } from '../lib/types/index';

// #417 — the FIT upload to Strava through the Worker, then the status poll.

const API = 'https://api.test';
const session = { id: 'sess-1', routeName: 'Charles', startTime: Date.UTC(2026, 11, 18), isGuest: false } as unknown as WorkoutSession;
const bytes = new Uint8Array([1, 2, 3]);
const auth = (token: string | null = 'tok') => ({ getFreshAccessToken: () => Effect.succeed(token) });
const json = (body: unknown, status = 201) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function service(fetchImpl: ReturnType<typeof vi.fn>, maxPolls = 3) {
  return new StravaPushService({
    apiBaseUrl: API,
    fetch: fetchImpl as unknown as typeof fetch,
    pollInterval: Duration.zero,
    maxPolls,
  });
}

describe('StravaPushService (#417)', () => {
  it('uploads the FIT with an external_id, polls, and links the activity', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ id: 11, id_str: '11', status: 'Your activity is still being processed.' }))
      .mockResolvedValueOnce(json({ id: 11, status: 'Your activity is still being processed.' }, 200))
      .mockResolvedValueOnce(json({ id: 11, status: 'Your activity is ready.', activity_id: 777 }, 200));
    const out = await Effect.runPromise(service(fetchImpl).push(session, bytes, auth()));
    expect(out).toEqual({ status: 'uploaded', activityUrl: 'https://www.strava.com/activities/777' });

    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/proxy/strava/uploads`);
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
    const form = init.body as FormData;
    expect(form.get('data_type')).toBe('fit');
    expect(form.get('external_id')).toBe('virtualrow-sess-1');
    expect(form.get('trainer')).toBe('1');
    expect(form.get('file')).toBeInstanceOf(Blob);
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`${API}/proxy/strava/uploads/11`);
  });

  it('#1578 carries the caller\'s description, defaulting to a plain line', async () => {
    const fetchImpl = vi.fn(async () => json({ id: 1, activity_id: 9 }));
    await Effect.runPromise(
      service(fetchImpl).push(session, bytes, auth(), { description: 'Rowed on VirtualRow.\nScreenshot of the finish: https://x/m.jpg' }),
    );
    const form = (fetchImpl.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData;
    expect(form.get('description')).toContain('https://x/m.jpg');
    const plain = vi.fn(async () => json({ id: 1, activity_id: 9 }));
    await Effect.runPromise(service(plain).push({ ...session, id: 'other' } as WorkoutSession, bytes, auth()));
    expect(((plain.mock.calls[0] as unknown as [string, RequestInit])[1].body as FormData).get('description')).toBe('Rowed on VirtualRow.');
  });

  it('reports a duplicate as already uploaded, linking the existing activity', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(
      json({ id: 12, error: "sess.fit duplicate of <a href='/activities/4242' target='_blank'>activity</a>" }, 201),
    );
    const out = await Effect.runPromise(service(fetchImpl).push(session, bytes, auth()));
    expect(out).toEqual({ status: 'already-uploaded', activityUrl: 'https://www.strava.com/activities/4242' });
  });

  it('does not upload the same row twice in one page view', async () => {
    const fetchImpl = vi.fn(async () => json({ id: 1, activity_id: 9 }));
    const svc = service(fetchImpl);
    await Effect.runPromise(svc.push(session, bytes, auth()));
    const second = await Effect.runPromise(svc.push(session, bytes, auth()));
    expect(second.status).toBe('already-uploaded');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('fails StravaNotLinked without a token, and on a 401', async () => {
    const none = await Effect.runPromise(Effect.either(service(vi.fn()).push(session, bytes, auth(null))));
    expect(Either.isLeft(none) && none.left._tag).toBe('StravaNotLinked');
    const fetch401 = vi.fn().mockResolvedValue(json({ message: 'Authorization Error' }, 401));
    const expired = await Effect.runPromise(Effect.either(service(fetch401).push(session, bytes, auth())));
    expect(Either.isLeft(expired) && expired.left._tag).toBe('StravaNotLinked');
  });

  // 01-01 (the owner): tokens are revalidated, not only checked for expiry.
  // A 401 on a token the clock still calls good gets one refresh and retry.
  it('on a 401 refreshes the token once and uploads again with the new one', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'Authorization Error' }, 401))
      .mockResolvedValueOnce(json({ id: 1, status: 'Your activity is ready.', activity_id: 77, error: null }))
    const refreshAccessToken = vi.fn(() => Effect.succeed<string | null>('fresh'));
    const pushed = await Effect.runPromise(
      service(fetchImpl).push(session, bytes, { getFreshAccessToken: () => Effect.succeed<string | null>('stale'), refreshAccessToken }),
    );
    expect(pushed.status).toBe('uploaded');
    expect(refreshAccessToken).toHaveBeenCalledOnce();
    const auths = fetchImpl.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers).get('Authorization'));
    expect(auths.slice(0, 2)).toEqual(['Bearer stale', 'Bearer fresh']);
  });

  it('stays StravaNotLinked when the refresh gives nothing', async () => {
    const fetch401 = vi.fn().mockResolvedValue(json({ message: 'Authorization Error' }, 401));
    const out = await Effect.runPromise(
      Effect.either(
        service(fetch401).push(session, bytes, { getFreshAccessToken: () => Effect.succeed<string | null>('stale'), refreshAccessToken: () => Effect.succeed(null) }),
      ),
    );
    expect(Either.isLeft(out) && out.left._tag).toBe('StravaNotLinked');
    expect(fetch401).toHaveBeenCalledOnce();
  });

  it('surfaces a processing error and a network failure as typed errors', async () => {
    const bad = vi.fn().mockResolvedValue(json({ id: 3, error: 'Corrupt file.' }));
    const rejected = await Effect.runPromise(Effect.either(service(bad).push(session, bytes, auth())));
    expect(Either.isLeft(rejected) && rejected.left).toMatchObject({ _tag: 'StravaUploadRejected', message: 'Corrupt file.' });
    const down = vi.fn().mockRejectedValue(new Error('offline'));
    const unreachable = await Effect.runPromise(Effect.either(service(down).push(session, bytes, auth())));
    expect(Either.isLeft(unreachable) && unreachable.left._tag).toBe('StravaUploadUnreachable');
  });

  it('stops polling after maxPolls and reports processing', async () => {
    const fetchImpl = vi.fn(async () => json({ id: 5, status: 'Your activity is still being processed.' }));
    const out = await Effect.runPromise(service(fetchImpl, 2).push(session, bytes, auth()));
    expect(out.status).toBe('processing');
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });

  it('classifies uploads and parses duplicate ids', () => {
    expect(classifyUpload({ activity_id: 1 })).toEqual({ kind: 'done', activityId: '1' });
    expect(classifyUpload({ id: 2 })).toEqual({ kind: 'pending', uploadId: '2' });
    expect(classifyUpload({})).toMatchObject({ kind: 'failed' });
    expect(duplicateActivityId('x duplicate of activity 55')).toBe('55');
    expect(duplicateActivityId('Corrupt')).toBeNull();
    expect(stravaExternalId({ id: 'a' })).toBe('virtualrow-a');
  });
});
