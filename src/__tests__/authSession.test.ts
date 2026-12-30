import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { AuthService, SIGNED_OUT_BROADCAST_KEY } from '../lib/adapters/authService';

// #1707 AC9 — the auth service tells the app when the athlete signs in and
// out, so partner links can follow: a sign-out here, a sign-out in another
// tab, and an intervals.icu session that can no longer be refreshed all count.

const tokenResponse = {
  access_token: 'access-abc',
  refresh_token: 'refresh-xyz',
  expires_in: 3600,
  token_type: 'Bearer',
  athlete_id: 'i123',
};
const profile = { id: 'i123', name: 'Test Rower', email: '' };

async function signIn(service: AuthService): Promise<void> {
  sessionStorage.setItem('vr_auth_state', 'valid-state');
  sessionStorage.setItem('vr_auth_code_verifier', 'valid-verifier');
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(tokenResponse) })
      .mockResolvedValueOnce({ ok: true, json: () => Promise.resolve(profile) })
      .mockResolvedValue({ ok: false, status: 404, json: () => Promise.resolve({}) }),
  );
  expect(await service.handleCallback('code', 'valid-state')).not.toBeNull();
}

beforeEach(() => {
  vi.stubEnv('VITE_INTERVALS_CLIENT_ID', 'test-client-id');
  sessionStorage.clear();
  localStorage.clear();
  document.cookie = 'vr_auth_session=; Max-Age=0; Path=/';
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('AuthService session changes (#1707)', () => {
  it('announces a sign-in and a sign-out, once each', async () => {
    const service = new AuthService();
    service.setTokensClient(null);
    const seen: boolean[] = [];
    const stop = service.onSessionChange((signedIn) => seen.push(signedIn));
    await signIn(service);
    service.logout();
    service.logout();
    expect(seen).toEqual([true, false]);
    stop();
    await signIn(service);
    expect(seen).toEqual([true, false]);
  });

  it('a sign-out tells the other tabs, which sign out too', async () => {
    const here = new AuthService();
    here.setTokensClient(null);
    await signIn(here);
    const elsewhere = new AuthService();
    elsewhere.setTokensClient(null);
    await vi.waitFor(() => expect(elsewhere.isAuthenticated).toBe(true));
    const seen: boolean[] = [];
    elsewhere.onSessionChange((signedIn) => seen.push(signedIn));

    here.logout();
    const marker = localStorage.getItem(SIGNED_OUT_BROADCAST_KEY);
    expect(marker).not.toBeNull();
    // The browser fires `storage` in every other tab of the origin.
    window.dispatchEvent(new StorageEvent('storage', { key: SIGNED_OUT_BROADCAST_KEY, newValue: marker }));

    expect(elsewhere.isAuthenticated).toBe(false);
    expect(elsewhere.getUser()).toBeNull();
    expect(seen).toEqual([false]);
  });

  it('ignores storage events for other keys', async () => {
    const service = new AuthService();
    service.setTokensClient(null);
    await signIn(service);
    window.dispatchEvent(new StorageEvent('storage', { key: 'virtualrow:appearance:v2', newValue: '{}' }));
    expect(service.isAuthenticated).toBe(true);
  });

  it('an intervals.icu session that refuses to refresh signs the athlete out', async () => {
    const service = new AuthService();
    service.setTokensClient(null);
    await signIn(service);
    const seen: boolean[] = [];
    service.onSessionChange((signedIn) => seen.push(signedIn));
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 401 }));

    expect(await service.refreshAccessToken()).toBe(false);
    expect(service.isAuthenticated).toBe(false);
    expect(service.getUser()).toBeNull();
    expect(seen).toEqual([false]);
  });

  it('a refresh that fails for another reason keeps the session', async () => {
    const service = new AuthService();
    service.setTokensClient(null);
    await signIn(service);
    vi.stubGlobal('fetch', vi.fn().mockResolvedValueOnce({ ok: false, status: 503 }));
    expect(await service.refreshAccessToken()).toBe(false);
    expect(service.isAuthenticated).toBe(true);
  });

  it('a listener that throws does not stop the others', async () => {
    const service = new AuthService();
    service.setTokensClient(null);
    const after = vi.fn();
    service.onSessionChange(() => {
      throw new Error('boom');
    });
    service.onSessionChange(after);
    await signIn(service);
    expect(after).toHaveBeenCalledWith(true);
  });
});
