import { describe, it, expect, vi, afterEach } from 'vitest';


// #417 — the app's one Strava link, push service and setting sync.
describe('sharedStrava', () => {
  afterEach(() => {
    vi.doUnmock('../lib/adapters/apiBaseUrl');
    vi.resetModules();
  });

  it('hands out one push service and one link, over the shared partner store', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
    const mod = await import('../lib/ui/sharedStrava');
    const partners = await import('../lib/ui/sharedPartners');
    expect(mod.sharedStravaPush()).toBe(mod.sharedStravaPush());
    expect(mod.sharedStravaAuth()).toBe(mod.sharedStravaAuth());
    expect(mod.sharedStravaAuth()).toBe(partners.sharedStravaAuth());
    // No Worker: the setting has nowhere to sync to, and that is not an error.
    await expect(mod.syncSharedStravaPushPreference()).resolves.toBeUndefined();
  });
});
