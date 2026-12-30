import { describe, it, expect, beforeEach, vi } from 'vitest';
import { C2AuthService, type C2AuthServiceDeps } from '../lib/adapters/c2AuthService';
import type { TokensApiClient } from '../lib/adapters/tokensApiClient';
import { createPartnerLinkStore, linkKey } from '../lib/adapters/partnerLinkStore';

/**
 * Concept2 Logbook OAuth flow (#999 Phase 4). The service drives the login
 * redirect, the Worker-proxied token exchange and the D1 mirror. These tests
 * pin the happy path, the CSRF check on state, and the hydrate-from-store
 * recovery across devices.
 */

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

function tokensClientMock(): TokensApiClient & { calls: { method: string; args: unknown[] }[] } {
  const calls: { method: string; args: unknown[] }[] = [];
  return {
    calls,
    get: vi.fn(async (...args) => {
      calls.push({ method: 'get', args });
      return null;
    }),
    put: vi.fn(async (...args) => {
      calls.push({ method: 'put', args });
      return { refreshToken: args[1] as string, expiresAt: args[2] as number | null, updatedAt: 1 };
    }),
    delete: vi.fn(async (...args) => {
      calls.push({ method: 'delete', args });
      return true;
    }),
  } as TokensApiClient & { calls: { method: string; args: unknown[] }[] };
}

/** #1707 — the link lives in the partner link store; the D1 mirror is its token client. */
function makeDeps(
  overrides: Partial<C2AuthServiceDeps> & { tokensClient?: TokensApiClient | null } = {},
): C2AuthServiceDeps {
  const { tokensClient = tokensClientMock(), ...rest } = overrides;
  return {
    links: createPartnerLinkStore({ tokensClient, accountId: () => 'i1' }),
    apiBaseUrl: 'https://api.test',
    fetch: vi.fn(),
    redirect: vi.fn(),
    generateState: () => 'deterministic-state',
    getRedirectUri: () => 'https://app.test/auth/c2/callback/',
    ...rest,
  };
}

beforeEach(() => {
  sessionStorage.clear();
});

describe('C2AuthService.startLogin', () => {
  it('stores state and redirects to the authorize URL with the configured client id', () => {
    const redirect = vi.fn();
    const deps = makeDeps({ redirect });
    // VITE_C2_CLIENT_ID is read via import.meta.env; stub it for this suite.
    vi.stubEnv('VITE_C2_CLIENT_ID', 'c2-client-abc');

    const svc = new C2AuthService(deps);
    svc.startLogin();

    expect(sessionStorage.getItem('vr_c2_oauth_state')).toBe('deterministic-state');
    expect(redirect).toHaveBeenCalledOnce();
    const url = new URL(redirect.mock.calls[0]![0]);
    expect(url.origin + url.pathname).toBe('https://log.concept2.com/oauth/authorize');
    expect(url.searchParams.get('client_id')).toBe('c2-client-abc');
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('state')).toBe('deterministic-state');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.test/auth/c2/callback/');
    expect(url.search).toContain('scope=user:read,results:write');

    vi.unstubAllEnvs();
  });

  it('throws when VITE_C2_CLIENT_ID is not set', () => {
    vi.stubEnv('VITE_C2_CLIENT_ID', '');
    const svc = new C2AuthService(makeDeps());
    expect(() => svc.startLogin()).toThrow(/VITE_C2_CLIENT_ID/);
    vi.unstubAllEnvs();
  });
});

describe('C2AuthService.handleCallback', () => {
  it('exchanges the code, fetches the user, and mirrors the refresh token to D1', async () => {
    sessionStorage.setItem('vr_c2_oauth_state', 'abc');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: 'acc',
        refresh_token: 'ref',
        expires_in: 3600,
        token_type: 'Bearer',
      }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));
    const tokensClient = tokensClientMock();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, tokensClient }));

    const user = await svc.handleCallback('the-code', 'abc');
    expect(user).toEqual({ id: '999', username: 'rower1' });
    expect(svc.isLinked).toBe(true);

    // 1st fetch: token exchange via the Worker
    const [tokenUrl, tokenInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(tokenUrl).toBe('https://api.test/proxy/c2/oauth/access_token');
    expect(tokenInit.method).toBe('POST');
    const body = new URLSearchParams(tokenInit.body as string);
    expect(body.get('grant_type')).toBe('authorization_code');
    expect(body.get('code')).toBe('the-code');
    expect(body.get('redirect_uri')).toBe('https://app.test/auth/c2/callback/');

    // 2nd fetch: /users/me via the Worker with the access token
    const [userUrl, userInit] = fetchMock.mock.calls[1] as unknown as [string, RequestInit];
    expect(userUrl).toBe('https://api.test/proxy/c2/users/me');
    expect(new Headers(userInit.headers).get('Authorization')).toBe('Bearer acc');

    // D1 mirror
    const putCall = tokensClient.calls.find((c) => c.method === 'put');
    expect(putCall?.args[0]).toBe('c2');
    expect(putCall?.args[1]).toBe('ref');

    // The tab's copy, stamped with the signed-in account (#1707)
    const cached = JSON.parse(sessionStorage.getItem(linkKey('c2')) ?? '{}');
    expect(cached).toMatchObject({ accountId: 'i1', user: { username: 'rower1' }, refreshToken: 'ref' });
  });

  it('returns null and clears state on a state mismatch (CSRF)', async () => {
    sessionStorage.setItem('vr_c2_oauth_state', 'mine');
    const fetchMock = vi.fn();
    const svc = new C2AuthService(makeDeps({ fetch: fetchMock }));

    const user = await svc.handleCallback('code', 'attacker');
    expect(user).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(sessionStorage.getItem('vr_c2_oauth_state')).toBeNull();
  });

  it('returns null when the Worker is not configured', async () => {
    sessionStorage.setItem('vr_c2_oauth_state', 'abc');
    const svc = new C2AuthService(makeDeps({ apiBaseUrl: null, tokensClient: null }));
    const user = await svc.handleCallback('c', 'abc');
    expect(user).toBeNull();
  });
});

describe('C2AuthService.disconnect', () => {
  it('clears local state and deletes the D1 row', async () => {
    const tokensClient = tokensClientMock();
    const deps = makeDeps({ tokensClient });
    deps.links.write('c2', { user: { id: '1', username: 'u' }, accessToken: 'acc', refreshToken: 'ref', expiresAt: null });
    const svc = new C2AuthService(deps);
    expect(svc.isLinked).toBe(true);

    await svc.disconnect();
    expect(svc.isLinked).toBe(false);
    expect(sessionStorage.getItem(linkKey('c2'))).toBeNull();
    const delCall = tokensClient.calls.find((c) => c.method === 'delete');
    expect(delCall?.args[0]).toBe('c2');
  });
});

describe('C2AuthService.hydrateFromStore', () => {
  it('recovers the link on a fresh browser by refreshing the stored token', async () => {
    const tokensClient = tokensClientMock();
    (tokensClient.get as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      refreshToken: 'stored-refresh',
      expiresAt: null,
      updatedAt: 1,
    });
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        access_token: 'new-acc',
        refresh_token: 'new-ref',
        expires_in: 3600,
        token_type: 'Bearer',
      }))
      .mockResolvedValueOnce(jsonResponse({ data: { id: 999, username: 'rower1' } }));

    const svc = new C2AuthService(makeDeps({ fetch: fetchMock, tokensClient }));
    const user = await svc.hydrateFromStore();
    expect(user).toEqual({ id: '999', username: 'rower1' });

    const [, tokenInit] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = new URLSearchParams(tokenInit.body as string);
    expect(body.get('grant_type')).toBe('refresh_token');
    expect(body.get('refresh_token')).toBe('stored-refresh');
  });

  it('keeps a link the tab already holds without a round trip', async () => {
    const fetchMock = vi.fn();
    const deps = makeDeps({ fetch: fetchMock });
    deps.links.write('c2', { user: { id: '1', username: 'u' }, accessToken: 'acc', refreshToken: 'ref', expiresAt: null });
    expect(await new C2AuthService(deps).hydrateFromStore()).toEqual({ id: '1', username: 'u' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('is a no-op when the D1 row is empty', async () => {
    const svc = new C2AuthService(makeDeps({ fetch: vi.fn() }));
    const user = await svc.hydrateFromStore();
    expect(user).toBeNull();
  });
});
