import { describe, it, expect, vi, afterEach } from 'vitest';

// the maintainer 12-18: "concept2 connection is not persisted between sessions". After a
// reload (or the OAuth callback's full-page return) the intervals.icu access
// token is restored asynchronously, so a D1 token-store call made at once went
// out with no bearer, was skipped, and the Logbook refresh token never reached
// D1. The shared links must wait for the bearer, like every other Worker store.

const auth = { token: null as string | null };
function authStub() {
  auth.token = null;
  return { getAccessToken: () => auth.token, getUser: () => ({ id: 'i1' }) };
}
/** The silent restore lands a moment after the call has started. */
function restoreSoon() {
  setTimeout(() => { auth.token = 'intervals-bearer'; }, 20);
}

function storeFetch() {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/api/tokens/c2') || url.endsWith('/api/tokens/strava')) {
      return new Response(JSON.stringify({ value: null }), { status: 200 });
    }
    void init;
    return new Response('{}', { status: 404 });
  });
}

describe('shared C2 and Strava links wait for the intervals.icu bearer', () => {
  afterEach(() => {
    vi.doUnmock('../lib/adapters/apiBaseUrl');
    vi.doUnmock('../lib/adapters/authService');
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it('sharedC2Auth hands out one link and reads D1 with the restored bearer', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => 'https://api.test' }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const fetchMock = storeFetch();
    vi.stubGlobal('fetch', fetchMock);
    const { sharedC2Auth } = await import('../lib/ui/sharedC2');
    expect(sharedC2Auth()).toBe(sharedC2Auth());
    const hydrating = sharedC2Auth().hydrateFromStore();
    restoreSoon();
    await hydrating;
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/tokens/c2'));
    expect(call).toBeDefined();
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer intervals-bearer');
  });

  it('sharedStravaAuth reads D1 with the restored bearer', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => 'https://api.test' }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const fetchMock = storeFetch();
    vi.stubGlobal('fetch', fetchMock);
    const { Effect } = await import('effect');
    const { sharedStravaAuth } = await import('../lib/ui/sharedStrava');
    const hydrating = Effect.runPromise(sharedStravaAuth().hydrateFromStore());
    restoreSoon();
    await hydrating;
    const call = fetchMock.mock.calls.find(([u]) => String(u).endsWith('/api/tokens/strava'));
    expect(call).toBeDefined();
    expect(new Headers(call?.[1]?.headers).get('Authorization')).toBe('Bearer intervals-bearer');
  });
});

describe('the Concept2 push setting follows the account (#1707 AC7)', () => {
  afterEach(() => {
    vi.doUnmock('../lib/adapters/apiBaseUrl');
    vi.doUnmock('../lib/adapters/authService');
    vi.unstubAllGlobals();
    vi.resetModules();
    localStorage.clear();
  });

  it('is off without a Worker', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const { sharedC2PushSync } = await import('../lib/ui/sharedC2');
    expect(sharedC2PushSync()).toBeNull();
  });

  it('takes the account copy from the profile field `c2`', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => 'https://api.test' }));
    vi.doMock('../lib/adapters/authService', () => ({ authService: authStub() }));
    const fetchMock = vi.fn(async (input: RequestInfo | URL) =>
      String(input).endsWith('/api/profile/c2')
        ? new Response(JSON.stringify({ value: { enabled: true }, updatedAt: 50 }), { status: 200 })
        : new Response('{}', { status: 404 }),
    );
    vi.stubGlobal('fetch', fetchMock);
    const { sharedC2PushSync } = await import('../lib/ui/sharedC2');
    const { c2PushPreferenceStore } = await import('../lib/adapters/c2PushPreferenceStore');
    auth.token = 'intervals-bearer';
    expect(sharedC2PushSync()).toBe(sharedC2PushSync());
    await sharedC2PushSync()?.sync();
    expect(c2PushPreferenceStore.isEnabled()).toBe(true);
  });
});
