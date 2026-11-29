import { describe, it, expect, vi } from 'vitest';

import { RowerAppearanceStore } from '../lib/ui/useRowerAppearance.svelte';
import {
  DEFAULT_ROWER_APPEARANCE,
  type RowerAppearancePreference,
  type RowerAppearanceService,
} from '../lib/adapters/rowerAppearanceService';

function stubService(initial: RowerAppearancePreference = DEFAULT_ROWER_APPEARANCE) {
  let stored: RowerAppearancePreference = { ...initial };
  return {
    read: vi.fn(() => ({ ...stored })),
    write: vi.fn((next: RowerAppearancePreference) => {
      stored = { ...next };
    }),
    get stored() {
      return stored;
    },
  } as unknown as RowerAppearanceService & { stored: RowerAppearancePreference };
}

// #542 P1 Row screen: the appearance store ported from useRowerAppearance.
describe('RowerAppearanceStore', () => {
  it('seeds its appearance from the service', () => {
    const service = stubService({ ...DEFAULT_ROWER_APPEARANCE, top: 'crimson' });
    const store = new RowerAppearanceStore(service);
    expect(store.appearance.top).toBe('crimson');
    expect(service.read).toHaveBeenCalled();
  });

  it('setSlot updates one slot and writes the whole preference', () => {
    const service = stubService();
    const store = new RowerAppearanceStore(service);
    store.setSlot('hat', 'cap');
    expect(store.appearance.hat).toBe('cap');
    // The other slots are untouched.
    expect(store.appearance.top).toBe(DEFAULT_ROWER_APPEARANCE.top);
    expect(service.write).toHaveBeenCalledWith(expect.objectContaining({ hat: 'cap' }));
  });

  it('reset restores the default appearance and persists it', () => {
    const service = stubService();
    const store = new RowerAppearanceStore(service);
    store.setSlot('top', 'crimson');
    store.reset();
    expect(store.appearance).toEqual(DEFAULT_ROWER_APPEARANCE);
    expect(service.write).toHaveBeenLastCalledWith(DEFAULT_ROWER_APPEARANCE);
  });
});

describe('RowerAppearanceStore sync (#477)', () => {
  it('shows the server copy when the service reports it won', async () => {
    const service = stubService();
    const winner = { ...DEFAULT_ROWER_APPEARANCE, top: 'crimson' };
    (service as RowerAppearanceService).sync = vi.fn(async () => winner);
    const store = new RowerAppearanceStore(service);
    await store.sync();
    expect(store.appearance).toEqual(winner);
  });

  it('keeps the local copy when sync returns null', async () => {
    const service = stubService({ ...DEFAULT_ROWER_APPEARANCE, top: 'crimson' });
    (service as RowerAppearanceService).sync = vi.fn(async () => null);
    const store = new RowerAppearanceStore(service);
    await store.sync();
    expect(store.appearance.top).toBe('crimson');
  });
});

// #650 FR10 / AC10 — the test-only read-back of the merged preference.
describe('__VIRTUALROW_APPEARANCE', () => {
  type G = { __PLAYWRIGHT_TESTING?: boolean; __VIRTUALROW_APPEARANCE?: RowerAppearancePreference };
  const g = globalThis as G;

  it('is published under Playwright and follows every pick', () => {
    g.__PLAYWRIGHT_TESTING = true;
    try {
      const store = new RowerAppearanceStore(stubService());
      expect(g.__VIRTUALROW_APPEARANCE?.hull).toBe(DEFAULT_ROWER_APPEARANCE.hull);
      store.setSlot('hull', 'club-red');
      expect(g.__VIRTUALROW_APPEARANCE?.hull).toBe('club-red');
      store.reset();
      expect(g.__VIRTUALROW_APPEARANCE?.hull).toBe(DEFAULT_ROWER_APPEARANCE.hull);
    } finally {
      delete g.__PLAYWRIGHT_TESTING;
      delete g.__VIRTUALROW_APPEARANCE;
    }
  });

  it('is not published outside test mode', () => {
    new RowerAppearanceStore(stubService()).setSlot('hull', 'club-red');
    expect(g.__VIRTUALROW_APPEARANCE).toBeUndefined();
  });
});
