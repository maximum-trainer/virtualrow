import { Effect, Either } from 'effect';
import { describe, expect, it, vi } from 'vitest';
import { PresenceRosterService, readRosterRow } from '../lib/adapters/presenceRosterService';

// #1425 (RR-27) FR1 — the client for the route's read-only roster.
const ok = (body: unknown) => vi.fn(async () => new Response(JSON.stringify(body), { status: 200 }));

describe('PresenceRosterService (#1425 RR-27)', () => {
  it('asks the route with the bearer and returns rows nearest the start first', async () => {
    const fetchImpl = ok({
      serverNowMs: 1,
      rowers: [
        { playerId: 'b', distanceM: 900, routeM: 900, dir: -1, speedMps: 4, name: 'Sam W', strokeRate: 24 },
        { playerId: 'a', distanceM: 100, speedMps: 3 },
        { nonsense: true },
      ],
    });
    const svc = new PresenceRosterService({ baseUrl: 'https://api.test/', fetch: fetchImpl, getAccessToken: () => 'tok' });
    const rows = await Effect.runPromise(svc.fetchRoster('willowbrook'));
    expect(rows.map((r) => r.playerId)).toEqual(['a', 'b']);
    expect(rows[1]).toEqual({ playerId: 'b', name: 'Sam W', routeM: 900, dir: -1, speedMps: 4, strokeRate: 24 });
    expect(rows[0]).toMatchObject({ name: 'Guest', routeM: 100, dir: 1, strokeRate: null });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://api.test/api/presence/roster/willowbrook');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer tok');
  });

  it('fails signed out without asking', async () => {
    const fetchImpl = ok({ rowers: [] });
    const svc = new PresenceRosterService({ baseUrl: 'https://api.test', fetch: fetchImpl });
    const out = await Effect.runPromise(Effect.either(svc.fetchRoster('r')));
    expect(Either.isLeft(out) && out.left._tag).toBe('PresenceRosterSignedOut');
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('reports a refusal and an unreachable server', async () => {
    const refused = new PresenceRosterService({ baseUrl: 'https://api.test', fetch: vi.fn(async () => new Response('{}', { status: 401 })), getAccessToken: () => 't' });
    const a = await Effect.runPromise(Effect.either(refused.fetchRoster('r')));
    expect(Either.isLeft(a) && a.left._tag).toBe('PresenceRosterRejected');
    const down = new PresenceRosterService({ baseUrl: 'https://api.test', fetch: vi.fn(async () => { throw new Error('offline'); }), getAccessToken: () => 't' });
    const b = await Effect.runPromise(Effect.either(down.fetchRoster('r')));
    expect(Either.isLeft(b) && b.left._tag).toBe('PresenceRosterUnreachable');
    expect(new PresenceRosterService({ baseUrl: null }).available).toBe(false);
  });

  it('cleans the name and refuses a row without numbers', () => {
    expect(readRosterRow({ playerId: 'x', distanceM: 'far', speedMps: 1 })).toBeNull();
    expect(readRosterRow({ playerId: 'x', distanceM: 1, speedMps: 1, name: '  Ana\u0007  ' })?.name).toBe('Ana');
  });
});
