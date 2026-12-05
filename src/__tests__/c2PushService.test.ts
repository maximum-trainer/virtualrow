import { describe, it, expect, vi } from 'vitest';
import { buildC2Payload, C2PushService } from '../lib/adapters/c2PushService';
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
  it('maps distance (whole metres), time (deciseconds), date (Logbook format) and marks it rower/other', () => {
    const payload = buildC2Payload(sampleSession());
    expect(payload).toMatchObject({
      type: 'rower',
      date: '2026-12-05 08:20:00',
      distance: 5000,
      time: 12000,
      workout_type: 'other',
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

describe('C2PushService.push', () => {
  it('POSTs to the Worker proxy with the Logbook bearer and returns ok+id on 201', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: 777 } }), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({
      status: 'ok',
      resultId: 777,
      resultUrl: 'https://log.concept2.com/profile/me/log/777',
    });
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/proxy/c2/users/me/results');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer c2-access');
    expect(JSON.parse(init.body as string)).toMatchObject({ type: 'rower', distance: 5000 });
  });

  it('treats a 409 with an id as a duplicate (still returns the Logbook URL)', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(JSON.stringify({ data: { id: 42 } }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({
      status: 'duplicate',
      resultId: 42,
      resultUrl: 'https://log.concept2.com/profile/me/log/42',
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
      new Response(JSON.stringify({ message: 'Invalid access token' }), { status: 401, headers: { 'Content-Type': 'application/json' } }),
    );
    const svc = new C2PushService({ apiBaseUrl: 'https://api.test', fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result).toEqual({ status: 'error', message: 'Invalid access token' });
  });

  it('refuses when the Worker is not configured', async () => {
    const fetchMock = vi.fn();
    const svc = new C2PushService({ apiBaseUrl: null, fetch: fetchMock });
    const result = await svc.push(sampleSession(), 'c2-access');
    expect(result.status).toBe('error');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
