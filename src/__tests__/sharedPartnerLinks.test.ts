import { describe, it, expect, vi, afterEach } from 'vitest';

// #1707 — the app's one partner link store: links belong to the signed-in
// intervals.icu user, and the D1 mirror waits for the restored bearer.

const auth = { user: null as { id: string } | null, token: null as string | null };
const authStub = () => ({ getAccessToken: () => auth.token, getUser: () => auth.user });

afterEach(() => {
  vi.doUnmock('../lib/adapters/apiBaseUrl');
  vi.doUnmock('../lib/adapters/authService');
  vi.unstubAllGlobals();
  vi.resetModules();
  sessionStorage.clear();
});

describe('sharedPartnerLinks (#1707)', () => {
  it('hands out one store, keyed to the signed-in user', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const { sharedPartnerLinks } = await import('../lib/ui/sharedPartnerLinks');
    const links = sharedPartnerLinks();
    expect(sharedPartnerLinks()).toBe(links);
    expect(links.hasMirror).toBe(false);
    auth.user = null;
    expect(links.accountId()).toBeNull();
    auth.user = { id: 'i7' };
    expect(links.accountId()).toBe('i7');
  });

  it('reads the D1 copy with the bearer once it is restored', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => 'https://api.test' }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => new Response(JSON.stringify({ value: null }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    auth.user = { id: 'i7' };
    auth.token = null;
    const { sharedPartnerLinks } = await import('../lib/ui/sharedPartnerLinks');
    const reading = sharedPartnerLinks().mirrored('strava');
    setTimeout(() => { auth.token = 'bearer'; }, 20);
    await reading;
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/tokens/strava'));
    expect(call).toBeDefined();
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer bearer');
  });
});
