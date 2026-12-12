// #1143 — the shared race store: one instance, and racing off without a Worker URL.
import { describe, expect, it, vi } from 'vitest';

vi.mock('../lib/adapters/apiBaseUrl', () => ({ readApiBaseUrl: () => null }));
vi.mock('../lib/adapters/authService', () => ({ authService: { getAccessToken: () => 'tok' } }));

describe('sharedRaceStore (#1143)', () => {
  it('is one store, unavailable when the build has no Worker URL', async () => {
    const { sharedRaceStore } = await import('../lib/ui/sharedRaceStore');
    const a = sharedRaceStore();
    expect(sharedRaceStore()).toBe(a);
    expect(a.available).toBe(false);
  });
});
