import { describe, it, expect, vi } from 'vitest';
import { buildC2Payload, C2PushService, forceAnalysisComment, logbookResultUrl } from '../lib/adapters/c2PushService';
import type { WorkoutSession, ActivitySample } from '../lib/types/index';

/**
 * Concept2 Logbook push (#999 Phase 5). The payload builder is pure and
 * carries the Phase 1 per-stroke mechanics onto the Logbook result; the
 * service turns the push into a single Worker-proxied POST.
 */

function sampleSession(overrides: Partial<WorkoutSession> = {}): WorkoutSession {
  const samples: ActivitySample[] = [
    { t: 1, distance: 100 },
    { t: 2, distance: 200, strokeCount: 12 },
  ];
  return {
    id: 'session-1',
    routeId: 'r1',
    routeName: 'Loch Ness',
    startTime: new Date('2026-12-05T08:00:00Z'),
    endTime: new Date('2026-12-05T08:20:00Z'),
    duration: 1200,
    distance: 5000.4,
    averagePace: 120,
    calories: 300,
    samples,
    splits: [],
    isActive: false,
    ...overrides,
  };
}

describe('buildC2Payload', () => {
  // 2026-12-31: Logbook pushes never landed. The Logbook needs a weight class
  // on every result and takes only its own workout types; `other` is not one.
  it('maps distance (whole metres), time (deciseconds), date (Logbook format) and marks it a rower JustRow, heavyweight', () => {
    const payload = buildC2Payload(sampleSession());
    expect(payload).toMatchObject({
      type: 'rower',
      date: '2026-12-05 08:20:00',
      timezone: 'UTC',
      distance: 5000,
      time: 12000,
      workout_type: 'JustRow',
      weight_class: 'H',
      stroke_count: 12,
    });
    expect(payload.comments).toContain('Loch Ness');
  });

  it('includes drag_factor when the session captured it', () => {
    const payload = buildC2Payload(sampleSession({ dragFactor: 125.6 }));
    expect(payload.drag_factor).toBe(126);
  });

  it('omits drag_factor and stroke_count when they are unknown', () => {
    const base = sampleSession();
    delete (base as { dragFactor?: number }).dragFactor;
    base.samples = [{ t: 1, distance: 100 }];
    const payload = buildC2Payload(base);
    expect(payload.drag_factor).toBeUndefined();
    expect(payload.stroke_count).toBeUndefined();
  });

  it('falls back to startTime when endTime is missing', () => {
    const base = sampleSession();
    delete (base as { endTime?: Date }).endTime;
    const payload = buildC2Payload(base);
    expect(payload.date).toBe('2026-12-05 08:00:00');
  });
});

describe('logbookResultUrl', () => {
  it('links the result under the owner’s profile id, never profile/me', () => {
    expect(logbookResultUrl({ id: 124986149, user_id: 7654321 })).toBe('https://log.concept2.com/profile/7654321/log/124986149');
  });

  it('falls back to the rower’s own log when the result has no usable user id', () => {
    for (const userId of [undefined, 0, -1, 1.5]) {
      expect(logbookResultUrl({ id: 5, ...(userId === undefined ? {} : { user_id: userId }) })).toBe('https://log.concept2.com/log');
    }
  });
});

describe('C2PushService.push', () => {
  it('POSTs to the Worker proxy with the Logbook bearer and returns ok+id on 201', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: 777, user_id: 1234567 } }), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({
      status: 'ok',
      resultId: 777,
      resultUrl: 'https://log.concept2.com/profile/1234567/log/777',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/proxy/c2/users/me/results');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer c2-access');
    expect(JSON.parse(init.body as string)).toMatchObject({ type: 'rower', distance: 5000 });
  });

  it('treats a 409 with an id as a duplicate (still returns the Logbook URL)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: 42, user_id: 1234567 } }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({
      status: 'duplicate',
      resultId: 42,
      resultUrl: 'https://log.concept2.com/profile/1234567/log/42',
    });
  });

  it('returns not-linked when the caller has no access token', async () => {
    const fetchMock = vi.fn();
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), null);
    expect(result).toEqual({ status: 'not-linked' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('returns error on a network failure', async () => {
    const fetchMock = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result.status).toBe('error');
    if (result.status === 'error') expect(result.message).toContain('Failed to fetch');
  });

  it('returns error with the Logbook message on a 4xx/5xx', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ message: 'Server exploded' }), { status: 500, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({ status: 'error', message: 'Server exploded' });
  });

  // 01-01 on main: a held token the Logbook no longer takes ("Invalid OAuth
  // access token") surfaced as a raw error and the row never reached Concept2.
  const unauthorized = () =>
    new Response(JSON.stringify({ message: 'Invalid OAuth access token' }), { status: 401, headers: { 'Content-Type': 'application/json' } });
  const created = () =>
    new Response(JSON.stringify({ data: { id: 5, user_id: 7 } }), { status: 201, headers: { 'Content-Type': 'application/json' } });

  it('on a 401 refreshes the token once and retries the row with the new one', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(unauthorized()).mockResolvedValueOnce(created());
    const refresh = vi.fn(async () => 'fresh-access');
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'stale-access', refresh);
    expect(result).toEqual({ status: 'ok', resultId: 5, resultUrl: 'https://log.concept2.com/profile/7/log/5' });
    expect(refresh).toHaveBeenCalledOnce();
    const auths = fetchMock.mock.calls.map(([, init]) => new Headers((init as RequestInit).headers).get('Authorization'));
    expect(auths).toEqual(['Bearer stale-access', 'Bearer fresh-access']);
  });

  it('asks for a reconnect when the refresh fails, or the retry is still refused', async () => {
    const noRefresh = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: vi.fn(async () => unauthorized()) });
    expect(await noRefresh.push(sampleSession(), 'stale', async () => null)).toEqual({ status: 'reconnect' });
    expect(await noRefresh.push(sampleSession(), 'stale')).toEqual({ status: 'reconnect' });

    const stillRefused = vi.fn(async () => unauthorized());
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: stillRefused });
    const refresh = vi.fn(async () => 'fresh');
    expect(await svc.push(sampleSession(), 'stale', refresh)).toEqual({ status: 'reconnect' });
    expect(refresh).toHaveBeenCalledOnce();
    expect(stillRefused).toHaveBeenCalledTimes(2);
  });

  it('refuses when the Worker is not configured', async () => {
    const fetchMock = vi.fn();
    const svc = new C2PushService({ apiBaseUrl: null, fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result.status).toBe('error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// #1109 FR5 / D4 — the Logbook takes no force curves, so the shape goes in the comment.
describe('force analysis in the Logbook comment (#1109 AC4)', () => {
  const curve = [0, 0, 100, 250, 350, 400, 380, 300, 250, 150, 80, 20, 0, 0];
  const forceCurves = Array.from({ length: 12 }, (_, i) => ({ t: i * 2.5, distance: i * 10, curve, axis: 'distance' as const }));

  it('adds one line of mean curve-shape measures to the comment', () => {
    const payload = buildC2Payload(sampleSession({ forceCurves }));
    const [first, line] = (payload.comments ?? '').split('\n');
    expect(first).toMatch(/^VirtualRow — /);
    expect(line).toBe(
      'Force analysis, 12 strokes: peak 400 N, average 228 N, rectangle index 57%, ' +
        'peak at 33% of the drive (9 cm), catch gradient 22%, finish plateau 22%.',
    );
  });

  it('adds nothing for a row without curves (FTMS)', () => {
    expect(forceAnalysisComment({})).toBe('');
    expect(buildC2Payload(sampleSession()).comments).not.toContain('\n');
  });
});
