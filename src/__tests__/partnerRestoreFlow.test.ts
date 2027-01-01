import { describe, it, expect, beforeEach } from 'vitest';
import { PartnerLinkStore } from '../lib/adapters/partnerLinkStore';
import { C2AuthService } from '../lib/adapters/c2AuthService';
import { StravaAuthService } from '../lib/adapters/stravaAuthService';
import { createTokensApiClient } from '../lib/adapters/tokensApiClient';
import { createProfileApiClient } from '../lib/adapters/profileApiClient';
import { startPartnerSession } from '../lib/ui/sharedPartners';
import type { AuthEvent } from '../lib/adapters/authService';

const W = 'https://worker.test';

/** A fake Worker + Strava + Concept2 where refresh tokens are single-use. */
function world() {
  const d1 = new Map<string, string>();
  const live = { strava: new Set<string>(), c2: new Set<string>() };
  let n = 0;
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  const fetchFn: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const tok = /^\/api\/tokens\/(\w+)$/.exec(url.pathname);
    if (tok) {
      const p = tok[1]!;
      if (method === 'GET') return json({ value: d1.has(p) ? { refreshToken: d1.get(p), expiresAt: null, updatedAt: 1 } : null });
      if (method === 'PUT') {
        const body = JSON.parse(String(init?.body)) as { refreshToken: string };
        d1.set(p, body.refreshToken);
        return json({ value: { refreshToken: body.refreshToken, expiresAt: null, updatedAt: 2 } });
      }
      d1.delete(p);
      return new Response(null, { status: 204 });
    }
    if (url.pathname.startsWith('/api/profile')) return json({ value: null, updatedAt: null });
    const partner = url.pathname.startsWith('/proxy/strava/oauth/token')
      ? 'strava'
      : url.pathname.startsWith('/proxy/c2/oauth/access_token')
        ? 'c2'
        : null;
    if (partner) {
      const form = new URLSearchParams(String(init?.body));
      const old = form.get('refresh_token') ?? '';
      if (!live[partner].has(old)) return json({ message: 'invalid grant' }, 400);
      live[partner].delete(old);
      const next = `${partner}-r${++n}`;
      live[partner].add(next);
      return json({ access_token: `${partner}-a${n}`, refresh_token: next, expires_in: 21600, expires_at: Math.floor(Date.now() / 1000) + 21600 });
    }
    if (url.pathname === '/proxy/strava/athlete') return json({ id: 7, firstname: 'A', lastname: 'Rower' });
    if (url.pathname === '/proxy/c2/users/me') return json({ data: { id: 8, username: 'arower' } });
    return json({}, 404);
  };
  return { d1, live, fetchFn };
}

function fakeAuth() {
  const listeners = new Set<(e: AuthEvent) => void>();
  const auth = {
    user: { id: 'i1' } as { id: string } | null,
    token: 'bearer' as string | null,
    get isAuthenticated() {
      return auth.user !== null && auth.token !== null;
    },
    subscribe(l: (e: AuthEvent) => void) {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    emit(e: AuthEvent) {
      for (const l of listeners) l(e);
    },
    revalidateAccessToken: () => Promise.resolve(true),
  };
  return auth;
}

const settle = () => new Promise((r) => setTimeout(r, 50));

describe('partner links survive sign-out and sign-in against single-use refresh tokens (#1707 reopen)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('stays linked over two sign-out/sign-in cycles', async () => {
    const w = world();
    w.d1.set('strava', 'strava-r0');
    w.live.strava.add('strava-r0');
    w.d1.set('c2', 'c2-r0');
    w.live.c2.add('c2-r0');
    const auth = fakeAuth();
    const getToken = () => auth.token;
    const links = new PartnerLinkStore({
      account: () => auth.user?.id ?? null,
      tokens: createTokensApiClient({ baseUrl: W, getToken, fetch: w.fetchFn }),
      profile: createProfileApiClient({ baseUrl: W, getToken, fetch: w.fetchFn }),
    });
    const c2 = new C2AuthService({ links, apiBaseUrl: W, fetch: w.fetchFn });
    const strava = new StravaAuthService({ links, apiBaseUrl: W, fetch: w.fetchFn, clientId: 'x' });
    startPartnerSession({ auth, links, c2, strava });
    await settle();
    expect([strava.getUser()?.id, c2.getUser()?.id]).toEqual(['7', '8']);

    for (let cycle = 0; cycle < 2; cycle++) {
      auth.user = null;
      auth.token = null;
      auth.emit('signed-out');
      expect([strava.getUser(), c2.getUser()]).toEqual([null, null]);
      auth.user = { id: 'i1' };
      auth.token = 'bearer';
      auth.emit('signed-in');
      await settle();
      expect([strava.getUser()?.id, c2.getUser()?.id], `cycle ${cycle}`).toEqual(['7', '8']);
    }
  });
});
