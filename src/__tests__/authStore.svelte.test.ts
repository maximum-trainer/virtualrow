import { describe, it, expect, vi, afterEach } from 'vitest';

import { AuthStore } from '../lib/ui/auth.svelte';
import type { AuthPort } from '../lib/ports';
import type { AuthUser } from '../lib/types/index';
import type { AuthErrorClass } from '../lib/adapters/authService';

const USER: AuthUser = { id: 'u1', name: 'Dana Rower', email: 'dana@example.com' };

function stubAuth(over: Partial<AuthPort> = {}): AuthPort {
  return {
    getUser: vi.fn(() => null),
    startLogin: vi.fn(async () => {}),
    handleCallback: vi.fn(async () => null),
    logout: vi.fn(),
    getAccessToken: vi.fn(() => null),
    getLastError: vi.fn(() => null),
    getLastErrorClass: vi.fn(() => null),
    refreshAccessToken: vi.fn(async () => false),
    scheduleRefresh: vi.fn(),
    isAuthenticated: vi.fn(() => false),
    ...over,
  } as unknown as AuthPort;
}

function setUrl(search: string) {
  window.history.replaceState({}, '', `/${search}`);
}

// #542 P1 (F3): the AuthStore runes port of AuthProvider/useAuth.
describe('AuthStore', () => {
  afterEach(() => setUrl(''));

  it('seeds the user from the service on construction', () => {
    const store = new AuthStore(stubAuth({ getUser: vi.fn(() => USER) }));
    expect(store.user).toEqual(USER);
    expect(store.isAuthenticated).toBe(true);
  });

  it('init without OAuth params restores the service session', () => {
    setUrl('');
    const service = stubAuth({ getUser: vi.fn(() => USER) });
    const store = new AuthStore(service);
    store.user = null;
    store.init();
    expect(store.user).toEqual(USER);
    expect(service.handleCallback).not.toHaveBeenCalled();
  });

  it('init completes an OAuth callback and clears the query params', async () => {
    setUrl('?code=abc&state=xyz');
    const service = stubAuth({ handleCallback: vi.fn(async () => USER) });
    const store = new AuthStore(service);
    store.init();
    expect(store.isLoading).toBe(true);
    await vi.waitFor(() => expect(store.isLoading).toBe(false));
    expect(service.handleCallback).toHaveBeenCalledWith('abc', 'xyz');
    expect(store.user).toEqual(USER);
    expect(window.location.search).toBe('');
  });

  it('init surfaces a classified error when the callback returns no user', async () => {
    setUrl('?code=abc&state=xyz');
    const service = stubAuth({
      handleCallback: vi.fn(async () => null),
      getLastError: vi.fn(() => 'network blip'),
      getLastErrorClass: vi.fn((): AuthErrorClass => 'network'),
    });
    const store = new AuthStore(service);
    store.init();
    await vi.waitFor(() => expect(store.isLoading).toBe(false));
    expect(store.authError).toBe('network blip');
    expect(store.authErrorClass).toBe('network');
    expect(store.user).toBeNull();
  });

  it('init falls back to the unknown class when the callback throws', async () => {
    setUrl('?code=abc&state=xyz');
    const service = stubAuth({
      handleCallback: vi.fn(async () => {
        throw new Error('engine boom');
      }),
    });
    const store = new AuthStore(service);
    store.init();
    await vi.waitFor(() => expect(store.isLoading).toBe(false));
    expect(store.authError).toBe('engine boom');
    expect(store.authErrorClass).toBe('unknown');
  });

  it('login clears errors and starts the OAuth flow', async () => {
    const service = stubAuth();
    const store = new AuthStore(service);
    store.authError = 'old';
    store.authErrorClass = 'config';
    await store.login();
    expect(store.authError).toBeNull();
    expect(store.authErrorClass).toBeNull();
    expect(service.startLogin).toHaveBeenCalledTimes(1);
  });

  it('logout clears the user, errors and pending action', () => {
    const service = stubAuth({ getUser: vi.fn(() => USER) });
    const store = new AuthStore(service);
    store.authError = 'x';
    store.setPendingAction('start-workout');
    store.logout();
    expect(service.logout).toHaveBeenCalledTimes(1);
    expect(store.user).toBeNull();
    expect(store.authError).toBeNull();
    expect(store.pendingAction).toBeNull();
  });

  it('clearAuthError resets both error fields', () => {
    const store = new AuthStore(stubAuth());
    store.authError = 'x';
    store.authErrorClass = 'transient';
    store.clearAuthError();
    expect(store.authError).toBeNull();
    expect(store.authErrorClass).toBeNull();
  });
});

// #1515 (UX-07) FR2 — signing in from a page returns to that page, query included.
describe('AuthStore — the return path (#1515 UX-07 FR2)', () => {
  afterEach(() => {
    setUrl('');
    sessionStorage.clear();
  });

  it('remembers the page, query string included, and hands it back after the callback', async () => {
    window.history.replaceState({}, '', '/virtualrow/app/race?id=abc-123');
    const service = stubAuth({ handleCallback: vi.fn(async () => USER) });
    const store = new AuthStore(service);
    await store.login();
    expect(service.startLogin).toHaveBeenCalledOnce();
    // intervals.icu sends the rower back to the app root with the code.
    window.history.replaceState({}, '', '/virtualrow/app/?code=abc&state=xyz');
    const back = new AuthStore(service);
    back.init();
    await vi.waitFor(() => expect(back.isLoading).toBe(false));
    expect(back.returnTo).toBe('/virtualrow/app/race?id=abc-123');
  });

  it('gives nothing back when the sign-in failed, or for an unsafe path', async () => {
    sessionStorage.setItem('vr_auth_return_to', '/virtualrow/app/race?id=1');
    setUrl('?code=abc&state=xyz');
    const failed = new AuthStore(stubAuth({ handleCallback: vi.fn(async () => null) }));
    failed.init();
    await vi.waitFor(() => expect(failed.isLoading).toBe(false));
    expect(failed.returnTo).toBeNull();

    sessionStorage.setItem('vr_auth_return_to', '//evil.example/x');
    setUrl('?code=abc&state=xyz');
    const store = new AuthStore(stubAuth({ handleCallback: vi.fn(async () => USER) }));
    store.init();
    await vi.waitFor(() => expect(store.isLoading).toBe(false));
    expect(store.returnTo).toBeNull();
  });
});

// #1707 AC9 — a sign-out the header did not start (another tab, an expired
// session) still shows as signed out, and a restored session as signed in.
describe('AuthStore follows the session events (#1707)', () => {
  it('drops the user on a signed-out event and picks it up on signed-in', () => {
    let listener: ((e: 'signed-in' | 'signed-out') => void) | null = null;
    const events = { subscribe: vi.fn((fn: (e: 'signed-in' | 'signed-out') => void) => { listener = fn; return () => {}; }) };
    let current: AuthUser | null = USER;
    const store = new AuthStore(stubAuth({ getUser: vi.fn(() => current) }), events);
    expect(store.user).toEqual(USER);
    current = null;
    listener!('signed-out');
    expect(store.user).toBeNull();
    current = USER;
    listener!('signed-in');
    expect(store.user).toEqual(USER);
  });
});

// #1707 — the partner OAuth callbacks (Strava, Concept2) land with their own
// `?code=&state=`. Those are not intervals.icu's: taking them for a sign-in
// callback failed the state check and showed a signed-in rower as signed out.
describe('AuthStore.init leaves the partner callbacks alone (#1707)', () => {
  afterEach(() => window.history.replaceState({}, '', '/'));

  for (const path of ['/auth/strava/callback/', '/virtualrow/app/auth/c2/callback/', '/auth/strava/callback']) {
    it(`does not treat ${path} as a sign-in callback`, () => {
      window.history.replaceState({}, '', `${path}?code=partner-code&state=partner-state&scope=read`);
      const service = stubAuth({ getUser: vi.fn(() => USER) });
      const store = new AuthStore(service);
      store.init();
      expect(service.handleCallback).not.toHaveBeenCalled();
      expect(store.user).toEqual(USER);
      expect(window.location.search).toContain('code=partner-code');
    });
  }
});
