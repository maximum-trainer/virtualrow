import { describe, it, expect, vi } from 'vitest';
import { startPartnerSession, type PartnerSessionDeps } from '../lib/ui/partnerSession';

// #1707 — partner links follow the sign-in: a sign-out empties this browser's
// copy (D1 keeps its own), and a sign-in restores links and settings from the
// account without the Profile page being involved.

function harness(start: { user: boolean; token: boolean }) {
  let announce: (signedIn: boolean) => void = () => {};
  const state = { ...start };
  const restore = [vi.fn(async () => null), vi.fn(async () => null)];
  const deps: PartnerSessionDeps = {
    auth: {
      getUser: () => (state.user ? { id: 'i1', name: 'A Rower', email: '' } : null),
      get isAuthenticated() {
        return state.user && state.token;
      },
      onSessionChange: vi.fn((listener: (signedIn: boolean) => void) => {
        announce = listener;
        return () => {
          announce = () => {};
        };
      }),
    },
    links: { resetLocal: vi.fn() },
    restore,
  };
  return { deps, restore, announce: (signedIn: boolean) => announce(signedIn), state };
}

describe('startPartnerSession (#1707)', () => {
  it('a signed-out start empties whatever the browser still holds', () => {
    const h = harness({ user: false, token: false });
    startPartnerSession(h.deps);
    expect(h.deps.links.resetLocal).toHaveBeenCalledOnce();
    for (const fn of h.restore) expect(fn).not.toHaveBeenCalled();
  });

  it('a signed-in start restores at once', () => {
    const h = harness({ user: true, token: true });
    startPartnerSession(h.deps);
    expect(h.deps.links.resetLocal).not.toHaveBeenCalled();
    for (const fn of h.restore) expect(fn).toHaveBeenCalledOnce();
  });

  it('a reload still restoring its token keeps the cache and waits for the sign-in', () => {
    const h = harness({ user: true, token: false });
    startPartnerSession(h.deps);
    expect(h.deps.links.resetLocal).not.toHaveBeenCalled();
    for (const fn of h.restore) expect(fn).not.toHaveBeenCalled();
    h.announce(true);
    for (const fn of h.restore) expect(fn).toHaveBeenCalledOnce();
  });

  it('a sign-out resets, the next sign-in restores', () => {
    const h = harness({ user: true, token: true });
    startPartnerSession(h.deps);
    h.announce(false);
    expect(h.deps.links.resetLocal).toHaveBeenCalledOnce();
    h.announce(true);
    for (const fn of h.restore) expect(fn).toHaveBeenCalledTimes(2);
  });

  it('a failing restore does not stop the others', async () => {
    const h = harness({ user: true, token: true });
    h.restore[0]!.mockRejectedValueOnce(new Error('offline'));
    startPartnerSession(h.deps);
    await Promise.resolve();
    expect(h.restore[1]).toHaveBeenCalledOnce();
  });

  it('stops listening when stopped', () => {
    const h = harness({ user: true, token: true });
    const stop = startPartnerSession(h.deps);
    stop();
    h.announce(false);
    expect(h.deps.links.resetLocal).not.toHaveBeenCalled();
  });
});
