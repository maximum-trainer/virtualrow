import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { C2AuthService, C2_SIGN_IN_FIRST, type C2AuthServiceDeps } from '../lib/adapters/c2AuthService';
import { PartnerLinkStore } from '../lib/adapters/partnerLinkStore';
import type { TokensApiClient } from '../lib/adapters/tokensApiClient';

/**
 * Concept2 Logbook OAuth flow (#999 Phase 4). The service drives the login
 * redirect, the Worker-proxied token exchange and the D1 mirror. These tests
 * pin the happy path, the CSRF check on state, and the hydrate-from-store
 * recovery across devices. #1707: the link lives in the partner store, keyed
 * to the signed-in account, and linking needs a sign-in.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function tokensClientMock(stored: string | null = null) {
  return {
    get: vi.fn(async () => (stored ? { refreshToken: stored, expiresAt: null, updatedAt: 1 } : null)),
    put: vi.fn(async () => null),
    delete: vi.fn(async () => true),
  } satisfies TokensApiClient;
}

const signedIn = { account: 'i1' as string | null };

function linksWith(tokens: TokensApiClient | null = tokensClientMock()) {
  return new PartnerLinkStore({ account: () => signedIn.account, tokens, profile: null });
}

function makeDeps(overrides: Partial<C2AuthServiceDeps> = {}): C2AuthServiceDeps {
  return {
    links: linksWith(),
    apiBaseUrl: 'https://api.test',
    fetch: vi.fn(),
    redirect: vi.fn(),
    generateState: () => 'deterministic-state',
    getRedirectUri: () => 'https://app.test/auth/c2/callback/',
    ...overrides,
  };
}

const exchanged = () =>
  vi
    .fn()
    .mockResolvedValueOnce(jsonResponse({ access_token: 'acc', refresh_token: 'ref', expires_in: 3600, token_type: 'Bearer' }))
    .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));

beforeEach(() => {
  sessionStorage.clear();
  signedIn.account = 'i1';
  vi.stubEnv('VITE_C2_CLIENT_ID', 'c2-client-abc');
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('C2AuthService.startLogin', () => {
  it('stores state and redirects to the authorize URL with the configured client id', () => {
    const redirect = vi.fn();
    const links = linksWith();
    const svc = new C2AuthService(makeDeps({ redirect, links }));
    svc.startLogin();

    expect(links.takeOAuthState('c2')).toBe('deterministic-state');
    expect(redirect).toHaveBeenCalledOnce();
    const url = new URL(redirect.mock.calls[0]![0]);
    expect(url.origin + url.pathname).toBe('https://log.concept2.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('c2-client-abc');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('deterministic-state');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/auth/c2/callback/');
    expect(url.search).toContain('scope=user:read,results:write');
  });

  it('throws when VITE_C2_CLIENT_ID is not set', () => {
    vi.stubEnv('VITE_C2_CLIENT_ID', '');
    const svc = new C2AuthService(makeDeps());
    expect(() => svc.startLogin()).toThrow(/VITE_C2_CLIENT_ID/);
  });

  it('refuses to start while signed out, with no redirect (#1707 AC5)', () => {
    signedIn.account = null;
    const redirect = vi.fn();
    const svc = new C2AuthService(makeDeps({ redirect }));
    expect(() => svc.startLogin()).toThrow(C2_SIGN_IN_FIRST);
    expect(redirect).not.toHaveBeenCalled();
    expect(sessionStorage.length).toBe(0);
  });
});

describe('C2AuthService.handleCallback', () => {
  it('exchanges the code, fetches the user, and mirrors the refresh token to D1', async () => {
    const tokens = tokensClientMock();
    const links = linksWith(tokens);
    links.setOAuthState('c2', 'abc');
    const fetchMock = exchanged();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links }));

    const user = await svc.handleCallback('the-code', 'abc');
    expect(user).toEqual({ id: '999', username: 'rower1' });
    expect(svc.isLinked).toBe(true);
    expect(svc.getAccessToken()).toBe('acc');

    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(tokenUrl).toBe('https://api.test/proxy/c2/oauth/access_token');
    expect(tokenInit.method).toBe('POST');
    const body = new URLSearchParams(String(tokenInit.body));
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('the-code');
    expect(body.get('redirect_uri')).toBe('https://app.test/auth/c2/callback/');

    const [userUrl, userInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(userUrl).toBe('https://api.test/proxy/c2/users/me');
    expect(new Headers(userInit.headers).get('Authorization')).toBe('Bearer acc');

    expect(tokens.put).toHaveBeenCalledWith('c2', 'ref', expect.any(Number));
    expect(links.get('c2')).toMatchObject({ user: { id: '999', name: 'rower1' }, refreshToken: 'ref' });
  });

  it('returns null and clears state on a state mismatch (CSRF)', async () => {
    const links = linksWith();
    links.setOAuthState('c2', 'mine');
    const fetchMock = vi.fn();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links }));

    const user = await svc.handleCallback('code', 'attacker');
    expect(user).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(links.takeOAuthState('c2')).toBeNull();
  });

  it('returns null when the Worker is not configured', async () => {
    const links = linksWith(null);
    links.setOAuthState('c2', 'abc');
    const svc = new C2AuthService(makeDeps({ apiBaseUrl: null, links }));
    expect(await svc.handleCallback('c', 'abc')).toBeNull();
  });

  it('refuses a callback that lands signed out (#1707)', async () => {
    const links = linksWith();
    links.setOAuthState('c2', 'abc');
    signedIn.account = null;
    const fetchMock = exchanged();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links }));
    expect(await svc.handleCallback('code', 'abc')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('C2AuthService.disconnect', () => {
  it('clears local state and deletes the D1 row', async () => {
    const tokens = tokensClientMock();
    const links = linksWith(tokens);
    links.save('c2', { user: { id: '1', name: 'u' }, accessToken: 'acc', refreshToken: 'ref' });
    const svc = new C2AuthService(makeDeps({ links }));
    expect(svc.isLinked).toBe(true);

    await svc.disconnect();
    expect(svc.isLinked).toBe(false);
    expect(svc.getAccessToken()).toBeNull();
    expect(tokens.delete).toHaveBeenCalledWith('c2');
  });

  it('a sign-out reset in the store unlinks it at once (#1707)', () => {
    const links = linksWith();
    links.save('c2', { user: { id: '1', name: 'u' }, accessToken: 'acc' });
    const svc = new C2AuthService(makeDeps({ links }));
    links.reset();
    expect(svc.isLinked).toBe(false);
    expect(svc.getAccessToken()).toBeNull();
  });
});

describe('C2AuthService.hydrateFromStore', () => {
  it('recovers the link on a fresh browser by refreshing the stored token', async () => {
    const tokens = tokensClientMock('stored-refresh');
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new-acc', refresh_token: 'new-ref', expires_in: 3600, token_type: 'Bearer' }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));

    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links: linksWith(tokens) }));
    const user = await svc.hydrateFromStore();
    expect(user).toEqual({ id: '999', username: 'rower1' });

    const [, tokenInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = new URLSearchParams(String(tokenInit.body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('stored-refresh');
    expect(tokens.put).toHaveBeenCalledWith('c2', 'new-ref', expect.any(Number));
  });

  it('keeps a link this tab already holds without a refresh', async () => {
    const links = linksWith(tokensClientMock('stored-refresh'));
    links.save('c2', { user: { id: '1', name: 'u' }, accessToken: 'acc' });
    const fetchMock = vi.fn();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links }));
    expect(await svc.hydrateFromStore()).toEqual({ id: '1', username: 'u' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a no-op when the D1 row is empty, or signed out', async () => {
    const fetchMock = vi.fn();
    expect(await new C2AuthService(makeDeps({ fetch: fetchMock })).hydrateFromStore()).toBeNull();
    signedIn.account = null;
    expect(await new C2AuthService(makeDeps({ fetch: fetchMock, links: linksWith(tokensClientMock('r')) })).hydrateFromStore()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// 01-01 on main: the push sent whatever access token the tab held, days
// after Concept2 stopped taking it (its tokens last 7 days).
describe('C2AuthService fresh access tokens', () => {
  const NOW = 1_000_000_000;
  const refreshed = () =>
    vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new-acc', refresh_token: 'new-ref', expires_in: 604800, token_type: 'Bearer' }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));
  const held = (links: PartnerLinkStore, expiresAt: number | null, refreshToken?: string) =>
    links.save('c2', { user: { id: '999', name: 'rower1' }, accessToken: 'old-acc', expiresAt, ...(refreshToken ? { refreshToken } : {}) });

  it('hands back a held token that is not near expiry, with no token call', async () => {
    const links = linksWith();
    held(links, NOW + 3_600_000, 'held-ref');
    const fetchMock = vi.fn();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.freshAccessToken()).toBe('old-acc');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refreshes a token that has expired, or is about to, with the held refresh token', async () => {
    const tokens = tokensClientMock();
    const links = linksWith(tokens);
    held(links, NOW + 30_000, 'held-ref');
    const fetchMock = refreshed();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.freshAccessToken()).toBe('new-acc');
    const body = new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('held-ref');
    expect(links.get('c2')).toMatchObject({ accessToken: 'new-acc', refreshToken: 'new-ref', expiresAt: NOW + 604_800_000 });
    expect(tokens.put).toHaveBeenCalledWith('c2', 'new-ref', NOW + 604_800_000);
  });

  it('falls back to the D1 refresh token when the tab holds none', async () => {
    const links = linksWith(tokensClientMock('stored-ref'));
    held(links, NOW - 1);
    const fetchMock = refreshed();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.refreshAccessToken()).toBe('new-acc');
    const body = new URLSearchParams(String((fetchMock.mock.calls[0] as unknown as [string, RequestInit])[1].body));
    expect(body.get('refresh_token')).toBe('stored-ref');
  });

  it('gives null when there is nothing to refresh with, or Concept2 refuses it', async () => {
    const links = linksWith(tokensClientMock(null));
    held(links, NOW - 1);
    const none = new C2AuthService(makeDeps({ fetch: vi.fn(), links, now: () => NOW }));
    expect(await none.freshAccessToken()).toBeNull();

    const refusing = linksWith();
    held(refusing, NOW - 1, 'dead-ref');
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: 'invalid_grant' }, 401));
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links: refusing, now: () => NOW }));
    expect(await svc.refreshAccessToken()).toBeNull();
  });

  it('keeps using a held token with no known expiry until Concept2 refuses it', async () => {
    const links = linksWith();
    held(links, null, 'held-ref');
    const fetchMock = vi.fn();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.freshAccessToken()).toBe('old-acc');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

// 01-01 (the owner): every partner token is checked, in the background, once
// the row has started, so the summary never meets a dead one.
describe('C2AuthService.revalidate', () => {
  const NOW = 1_000_000_000;
  const linked = (links: PartnerLinkStore) =>
    links.save('c2', { user: { id: '999', name: 'rower1' }, accessToken: 'acc', expiresAt: NOW + 86_400_000, refreshToken: 'ref' });

  it('is true when Concept2 still takes the held token, with no refresh', async () => {
    const links = linksWith();
    linked(links);
    const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.revalidate()).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0]![0])).toBe('https://api.test/proxy/c2/users/me');
  });

  it('refreshes when Concept2 refuses the held token, even one not yet expired', async () => {
    const links = linksWith();
    linked(links);
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse({ message: 'Invalid OAuth access token' }, 401))
      .mockResolvedValueOnce(jsonResponse({ access_token: 'new-acc', refresh_token: 'new-ref', expires_in: 604800 }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW }));
    expect(await svc.revalidate()).toBe(true);
    expect(links.get('c2').accessToken).toBe('new-acc');
  });

  it('is false when the refresh fails too, and does nothing for an unlinked account', async () => {
    const links = linksWith();
    linked(links);
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse({ error: 'invalid' }, 401));
    expect(await new C2AuthService(makeDeps({ fetch: fetchMock, links, now: () => NOW })).revalidate()).toBe(false);

    sessionStorage.clear();
    const unlinked = vi.fn();
    expect(await new C2AuthService(makeDeps({ fetch: unlinked, links: linksWith(), now: () => NOW })).revalidate()).toBe(false);
    expect(unlinked).not.toHaveBeenCalled();
  });
});
