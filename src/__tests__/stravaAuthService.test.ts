import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Effect, Either } from 'effect';
import { StravaAuthService, toStravaUser } from '../lib/adapters/stravaAuthService';
import type { TokensApiClient } from '../lib/adapters/tokensApiClient';
import { PartnerLinkStore } from '../lib/adapters/partnerLinkStore';

// #417 — the Strava link: consent redirect, code exchange through the Worker,
// rotating refresh tokens mirrored into the encrypted D1 store.

const API = 'https://api.test';
const NOW = 1_800_000_000_000;
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function tokensClient(stored: string | null = null) {
  return {
    get: vi.fn(async () => (stored ? { refreshToken: stored, expiresAt: null, updatedAt: 1 } : null)),
    put: vi.fn(async () => null),
    delete: vi.fn(async () => true),
  } satisfies TokensApiClient;
}

/** #1707 — the link's state lives in the partner store, keyed to the signed-in account. */
const signedIn = { account: 'i1' as string | null };
function links(client: TokensApiClient | null = tokensClient()) {
  return new PartnerLinkStore({ account: () => signedIn.account, tokens: client, profile: null });
}

function make(fetchImpl = vi.fn(), client: TokensApiClient | null = tokensClient(), redirect = vi.fn()) {
  return new StravaAuthService({
    links: links(client),
    apiBaseUrl: API,
    clientId: '12345',
    fetch: fetchImpl as unknown as typeof fetch,
    redirect,
    generateState: () => 'state-1',
    getRedirectUri: () => 'https://maximum-trainer.github.io/virtualrow/app/auth/strava/callback/',
    now: () => NOW,
  });
}

const exchange = {
  access_token: 'acc-1',
  refresh_token: 'ref-1',
  expires_at: NOW / 1000 + 6 * 3600,
  athlete: { id: 99, firstname: 'Ada', lastname: 'Row', profile_medium: 'https://x/a.jpg' },
};
const callback = (over: Record<string, string> = {}) =>
  new URLSearchParams({ code: 'the-code', state: 'state-1', scope: 'read,activity:write', ...over });

beforeEach(() => {
  sessionStorage.clear();
  signedIn.account = 'i1';
});

describe('StravaAuthService (#417)', () => {
  it('sends the athlete to Strava with the scopes and the callback', () => {
    const redirect = vi.fn();
    make(vi.fn(), tokensClient(), redirect).startLogin();
    const url = new URL(redirect.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe('https://www.strava.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('12345');
    expect(url.searchParams.get('scope')).toBe('read,activity:write');
    expect(url.searchParams.get('redirect_uri')).toBe('https://maximum-trainer.github.io/virtualrow/app/auth/strava/callback/');
    expect(url.searchParams.get('state')).toBe('state-1');
  });

  it('links on a good callback and mirrors the refresh token into D1', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(exchange));
    const client = tokensClient();
    const svc = make(fetchImpl, client);
    svc.startLogin();
    const user = await Effect.runPromise(svc.handleCallback(callback()));
    expect(user).toEqual({ id: '99', name: 'Ada Row', avatarUrl: 'https://x/a.jpg' });
    expect(svc.isLinked).toBe(true);
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`${API}/proxy/strava/oauth/token`);
    const body = new URLSearchParams(String(init.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('the-code');
    expect(body.has('client_secret')).toBe(false);
    expect(client.put).toHaveBeenCalledWith('strava', 'ref-1', exchange.expires_at * 1000);
    expect(await Effect.runPromise(svc.getFreshAccessToken())).toBe('acc-1');
  });

  it('refuses a callback without upload permission, a bad state, or a cancel', async () => {
    for (const params of [callback({ scope: 'read' }), callback({ state: 'other' }), new URLSearchParams({ error: 'access_denied' })]) {
      const fetchImpl = vi.fn();
      const svc = make(fetchImpl);
      svc.startLogin();
      const out = await Effect.runPromise(Effect.either(svc.handleCallback(params)));
      expect(Either.isLeft(out)).toBe(true);
      expect(fetchImpl).not.toHaveBeenCalled();
      expect(svc.isLinked).toBe(false);
    }
  });

  it('refreshes an expired token from the D1 copy and stores the rotated one', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ access_token: 'acc-2', refresh_token: 'ref-2', expires_at: NOW / 1000 + 3600 }))
      .mockResolvedValueOnce(json({ id: 99, firstname: 'Ada' }));
    const client = tokensClient('ref-old');
    const svc = make(fetchImpl, client);
    const user = await Effect.runPromise(svc.hydrateFromStore());
    expect(user?.id).toBe('99');
    const body = new URLSearchParams(String((fetchImpl.mock.calls[0] as [string, RequestInit])[1].body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('ref-old');
    expect(client.put).toHaveBeenCalledWith('strava', 'ref-2', NOW + 3600 * 1000);
  });

  it('has no token and no link when nothing is stored', async () => {
    const svc = make(vi.fn(), tokensClient(null));
    expect(await Effect.runPromise(svc.getFreshAccessToken())).toBeNull();
    expect(await Effect.runPromise(svc.hydrateFromStore())).toBeNull();
  });

  it('disconnect revokes on Strava and deletes the D1 row', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(json(exchange));
    const client = tokensClient();
    const svc = make(fetchImpl, client);
    svc.startLogin();
    await Effect.runPromise(svc.handleCallback(callback()));
    await Effect.runPromise(svc.disconnect());
    expect(fetchImpl.mock.calls[1]?.[0]).toBe(`${API}/proxy/strava/oauth/deauthorize`);
    expect(client.delete).toHaveBeenCalledWith('strava');
    expect(svc.isLinked).toBe(false);
    expect(Object.keys(sessionStorage).filter((k) => k.includes('strava'))).toEqual(['vr_strava_link']);
    expect(sessionStorage.getItem('vr_strava_link')).not.toContain('ref-1');
  });

  it('without a client id in the build, links through the Worker, which holds it', () => {
    // The dev site is built by main's workflow copy, so a build can lack
    // VITE_STRAVA_CLIENT_ID; the Worker's authorize route fills it in.
    const redirect = vi.fn();
    const store = links(null);
    const svc = new StravaAuthService({
      links: store,
      apiBaseUrl: `${API}/`,
      clientId: undefined,
      redirect,
      generateState: () => 'state-1',
      getRedirectUri: () => 'https://maximum-trainer.github.io/virtualrow/dev/auth/strava/callback/',
    });
    expect(svc.isEnabled).toBe(true);
    svc.startLogin();
    const url = new URL(redirect.mock.calls[0]?.[0] as string);
    expect(url.origin + url.pathname).toBe(`${API}/proxy/strava/oauth/authorize`);
    expect(url.searchParams.get('redirect_uri')).toBe('https://maximum-trainer.github.io/virtualrow/dev/auth/strava/callback/');
    expect(url.searchParams.get('state')).toBe('state-1');
    expect(url.searchParams.has('client_id')).toBe(false);
    expect(store.takeOAuthState('strava')).toBe('state-1');
  });

  it('is disabled without a Worker', () => {
    const svc = new StravaAuthService({ links: links(null), apiBaseUrl: null, clientId: '12345' });
    expect(svc.isEnabled).toBe(false);
    expect(() => svc.startLogin()).toThrow(/Worker/);
  });

  it('refuses to start or finish a link while signed out (#1707)', async () => {
    signedIn.account = null;
    const redirect = vi.fn();
    const fetchImpl = vi.fn().mockResolvedValue(json(exchange));
    const svc = make(fetchImpl, tokensClient(), redirect);
    expect(() => svc.startLogin()).toThrow(/Sign in first/);
    expect(redirect).not.toHaveBeenCalled();
    const out = await Effect.runPromise(Effect.either(svc.handleCallback(callback())));
    expect(Either.isLeft(out)).toBe(true);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(svc.isLinked).toBe(false);
  });

  it('a sign-out reset in the store unlinks the service at once (#1707)', async () => {
    const store = links();
    const svc = new StravaAuthService({
      links: store,
      apiBaseUrl: API,
      clientId: '12345',
      fetch: vi.fn().mockResolvedValue(json(exchange)) as unknown as typeof fetch,
      redirect: vi.fn(),
      generateState: () => 'state-1',
      getRedirectUri: () => 'https://example.test/cb/',
      now: () => NOW,
    });
    svc.startLogin();
    await Effect.runPromise(svc.handleCallback(callback()));
    expect(svc.getUser()?.name).toBe('Ada Row');
    store.reset();
    expect(svc.isLinked).toBe(false);
    expect(svc.getUser()).toBeNull();
  });

  it('names the athlete sensibly', () => {
    expect(toStravaUser({ id: 1, username: 'ada' })?.name).toBe('ada');
    expect(toStravaUser({ id: 1, profile_medium: 'avatar/athlete/large.png' })).toEqual({ id: '1', name: 'Athlete 1' });
    expect(toStravaUser({})).toBeNull();
  });
});

// 01-01 (the owner): every partner token is checked in the background once
// the row has started, so the summary never meets a dead one.
describe('StravaAuthService.revalidate', () => {
  function linkedService(fetchImpl: ReturnType<typeof vi.fn>) {
    const store = links();
    store.save('strava', { user: { id: '99', name: 'Ada Row' }, accessToken: 'acc', refreshToken: 'ref', expiresAt: NOW + 3_600_000 });
    const svc = new StravaAuthService({ links: store, apiBaseUrl: API, clientId: '12345', fetch: fetchImpl as unknown as typeof fetch, now: () => NOW });
    return { svc, store };
  }
  const athlete = { id: 99, firstname: 'Ada', lastname: 'Row' };

  it('is true when Strava still takes the held token, with no refresh', async () => {
    const fetchImpl = vi.fn().mockResolvedValueOnce(json(athlete));
    const { svc } = linkedService(fetchImpl);
    expect(await Effect.runPromise(svc.revalidate())).toBe(true);
    expect(fetchImpl).toHaveBeenCalledOnce();
  });

  it('refreshes when Strava refuses a token that has not expired', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(json({ message: 'Authorization Error' }, 401))
      .mockResolvedValueOnce(json({ access_token: 'acc-2', refresh_token: 'ref', expires_at: NOW / 1000 + 21_600 }));
    const { svc, store } = linkedService(fetchImpl);
    expect(await Effect.runPromise(svc.revalidate())).toBe(true);
    expect(store.get('strava').accessToken).toBe('acc-2');
  });

  it('is false when the refresh fails too, and does nothing unlinked', async () => {
    const { svc } = linkedService(vi.fn().mockResolvedValue(json({ message: 'no' }, 401)));
    expect(await Effect.runPromise(svc.revalidate())).toBe(false);
    sessionStorage.clear();
    const idle = vi.fn();
    expect(await Effect.runPromise(make(idle).revalidate())).toBe(false);
    expect(idle).not.toHaveBeenCalled();
  });
});
