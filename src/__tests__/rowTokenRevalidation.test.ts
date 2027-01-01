import { describe, it, expect, vi } from 'vitest';
import { Effect } from 'effect';
import { startRowTokenRevalidation, type RowTokenRevalidationDeps } from '../lib/ui/rowTokenRevalidation';

// 01-01 (the owner): "check the intervals.icu & Strava token refresh & ensure
// they are revalidated as well. Perform all refreshes async once the row has
// commenced." A Concept2 token had gone stale by the summary.

function deps(authenticated = true) {
  const target = new EventTarget();
  let releaseC2: (v: boolean) => void = () => undefined;
  const d = {
    target,
    auth: { isAuthenticated: authenticated, revalidateAccessToken: vi.fn(async () => true) },
    c2: { revalidate: vi.fn(() => new Promise<boolean>((resolve) => { releaseC2 = resolve; })) },
    strava: { revalidate: vi.fn(() => Effect.succeed(true)) },
  } satisfies RowTokenRevalidationDeps;
  const start = (detail: unknown) => target.dispatchEvent(new CustomEvent('virtualrow:sessionStarted', { detail }));
  return { d, start, releaseC2: (v: boolean) => releaseC2(v) };
}

describe('startRowTokenRevalidation', () => {
  it('revalidates intervals.icu, Concept2 and Strava once a signed-in row starts, without waiting on any', async () => {
    const { d, start, releaseC2 } = deps();
    startRowTokenRevalidation(d);
    expect(d.c2.revalidate).not.toHaveBeenCalled();
    start({ id: 's1', isGuest: false });
    // All three go out together; a slow one holds up neither the row nor the others.
    expect(d.auth.revalidateAccessToken).toHaveBeenCalledOnce();
    expect(d.c2.revalidate).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(d.strava.revalidate).toHaveBeenCalledOnce());
    releaseC2(false);
  });

  it('skips guest rows and signed-out sessions', () => {
    const guest = deps();
    startRowTokenRevalidation(guest.d);
    guest.start({ id: 'g', isGuest: true });
    expect(guest.d.auth.revalidateAccessToken).not.toHaveBeenCalled();

    const out = deps(false);
    startRowTokenRevalidation(out.d);
    out.start({ id: 's', isGuest: false });
    expect(out.d.c2.revalidate).not.toHaveBeenCalled();
  });

  it('a failure anywhere is soft, and the unsubscribe stops it', async () => {
    const { d, start } = deps();
    d.auth.revalidateAccessToken.mockRejectedValueOnce(new Error('offline'));
    d.c2.revalidate.mockRejectedValueOnce(new Error('offline'));
    const stop = startRowTokenRevalidation(d);
    start({ id: 's1' });
    await vi.waitFor(() => expect(d.strava.revalidate).toHaveBeenCalledOnce());
    stop();
    start({ id: 's2' });
    expect(d.auth.revalidateAccessToken).toHaveBeenCalledOnce();
  });
});
