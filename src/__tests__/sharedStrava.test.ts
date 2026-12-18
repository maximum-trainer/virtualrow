import { describe, it, expect, vi, afterEach } from 'vitest';


// #417 — the app's one Strava link, push service and setting sync.
describe('sharedStrava', () => {
  afterEach(() => {
    vi.doUnmock('../lib/adapters/apiBaseUrl');
    vi.resetModules();
  });

  it('hands out one push service and one link, and no sync without a Worker', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
    const mod = await import('../lib/ui/sharedStrava');
    expect(mod.sharedStravaPush()).toBe(mod.sharedStravaPush());
    expect(mod.sharedStravaAuth()).toBe(mod.sharedStravaAuth());
    expect(mod.sharedStravaPushSync()).toBeNull();
  });

  it('syncs the setting through the profile API when a Worker is configured', async () => {
    vi.doMock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => 'https://api.test' }));
    const mod = await import('../lib/ui/sharedStrava');
    const sync = mod.sharedStravaPushSync();
    expect(sync).not.toBeNull();
    expect(mod.sharedStravaPushSync()).toBe(sync);
  });
});
