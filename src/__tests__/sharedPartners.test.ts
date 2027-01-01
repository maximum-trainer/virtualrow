import { describe, it, expect, vi, afterEach } from 'vitest';
import { Effect } from 'effect';
import { startPartnerSession, type PartnerSessionDeps } from '../lib/ui/sharedPartners';

// #1707 — the partner links follow the session: a sign-out (any kind) resets
// them in the browser, a sign-in on any device brings them back from D1,
// without the Profile page being what triggers it.

function deps(authenticated = false) {
  let listener: ((e: 'signed-in' | 'signed-out') => void) | null = null;
  const d = {
    auth: {
      isAuthenticated: authenticated,
      revalidateAccessToken: vi.fn(async () => true),
      subscribe: vi.fn((fn: (e: 'signed-in' | 'signed-out') => void) => {
        listener = fn;
        return () => { listener = null; };
      }),
    },
    links: { reset: vi.fn(), syncPush: vi.fn(async (_partner: 'strava' | 'c2') => undefined) },
    c2: { hydrateFromStore: vi.fn(async () => null), revalidate: vi.fn(async () => true) },
    strava: { hydrateFromStore: vi.fn(() => Effect.succeed(null)), revalidate: vi.fn(() => Effect.succeed(true)) },
  } satisfies PartnerSessionDeps;
  return { d, emit: (e: 'signed-in' | 'signed-out') => listener?.(e) };
}

describe('startPartnerSession (#1707)', () => {
  afterEach(() => vi.restoreAllMocks());

  it('resets every partner link on sign-out (AC2, AC9)', () => {
    const { d, emit } = deps(true);
    startPartnerSession(d);
    emit('signed-out');
    expect(d.links.reset).toHaveBeenCalledOnce();
  });

  it('restores both links and both push settings on sign-in (AC3, AC4)', async () => {
    const { d, emit } = deps();
    startPartnerSession(d);
    expect(d.c2.hydrateFromStore).not.toHaveBeenCalled();
    emit('signed-in');
    await vi.waitFor(() => expect(d.strava.hydrateFromStore).toHaveBeenCalled());
    expect(d.c2.hydrateFromStore).toHaveBeenCalled();
    expect(d.links.syncPush.mock.calls.map(([p]) => p).sort()).toEqual(['c2', 'strava']);
  });

  it('restores at once for a session that was already signed in', async () => {
    const { d } = deps(true);
    startPartnerSession(d);
    await vi.waitFor(() => expect(d.c2.hydrateFromStore).toHaveBeenCalled());
  });

  // 01-01 (the owner): "refresh when a user logs back in". A link this tab
  // already held was kept as it was, however stale; now every token is
  // checked (and refreshed if refused) after the restore, in the background.
  it('revalidates every token once the links are restored on sign-in', async () => {
    const { d, emit } = deps();
    startPartnerSession(d);
    emit('signed-in');
    await vi.waitFor(() => expect(d.strava.revalidate).toHaveBeenCalledOnce());
    expect(d.c2.revalidate).toHaveBeenCalledOnce();
    expect(d.auth.revalidateAccessToken).toHaveBeenCalledOnce();
    // After the restore, never racing it with the same refresh token.
    expect(d.c2.hydrateFromStore.mock.invocationCallOrder[0]!).toBeLessThan(d.c2.revalidate.mock.invocationCallOrder[0]!);
  });

  it('still revalidates when the restore fails', async () => {
    const { d, emit } = deps();
    d.c2.hydrateFromStore.mockRejectedValueOnce(new Error('offline'));
    startPartnerSession(d);
    emit('signed-in');
    await vi.waitFor(() => expect(d.c2.revalidate).toHaveBeenCalledOnce());
  });

  it('a failed restore is soft: nothing throws', async () => {
    const { d, emit } = deps();
    d.c2.hydrateFromStore.mockRejectedValueOnce(new Error('offline'));
    d.links.syncPush.mockRejectedValue(new Error('offline'));
    startPartnerSession(d);
    emit('signed-in');
    await vi.waitFor(() => expect(d.strava.hydrateFromStore).toHaveBeenCalled());
  });

  it('stops listening when disposed', () => {
    const { d, emit } = deps();
    const stop = startPartnerSession(d);
    stop();
    emit('signed-out');
    expect(d.links.reset).not.toHaveBeenCalled();
  });
});

describe('shared partner wiring (#1707)', () => {
  afterEach(() => {
    vi.doUnmock('../lib/adapters/apiBaseUrl');
    vi.doUnmock('../lib/adapters/authService');
    vi.resetModules();
  });

  it('hands out one store, keyed to the signed-in athlete, under both services', async () => {
    // The static import above already loaded the real wiring.
    vi.resetModules();
    const user = { current: { id: 'i9' } as { id: string } | null };
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
    vi.doMock('../lib/adapters/authService', () => ({
      authService: { getUser: () => user.current, getAccessToken: () => null, subscribe: () => () => {}, isAuthenticated: false },
    }));
    const mod = await import('../lib/ui/sharedPartners');
    expect(mod.sharedPartnerLinks()).toBe(mod.sharedPartnerLinks());
    expect(mod.sharedPartnerLinks().account()).toBe('i9');
    mod.sharedPartnerLinks().save('c2', { user: { id: '1', name: 'rower' } });
    expect(mod.sharedC2Auth().getUser()?.username).toBe('rower');
    mod.sharedC2PushPreference.setEnabled(false);
    expect(mod.sharedC2PushPreference.isEnabled()).toBe(false);
    expect(mod.sharedStravaPushPreference.isEnabled()).toBe(true);
    user.current = null;
    expect(mod.sharedC2Auth().isLinked).toBe(false);
  });
});
