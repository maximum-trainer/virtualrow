// #1610 D1 — the rowing zones are read from intervals.icu on sign-in and kept;
// a failure keeps the last zones, an athlete without rowing zones clears them.
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { Effect } from 'effect';
import { HeartRateProfileStore } from '../lib/adapters/heartRateProfileStore';
import { ZonesUnreachable, type ZonesAuth } from '../lib/adapters/intervalsIcuZonesService';
import { refreshRowingZones } from '../lib/ui/sharedHeartRate';

const auth: ZonesAuth = { getAccessToken: () => 't', refreshAccessToken: () => Promise.resolve(true) };
const answering = (zones: readonly number[] | null) => ({
  fetchRowingZones: vi.fn(() => Effect.succeed(zones)),
});

describe('refreshRowingZones (#1610 D1)', () => {
  beforeEach(() => localStorage.clear());

  it("keeps the athlete's rowing zones", async () => {
    const store = new HeartRateProfileStore();
    const service = answering([120, 140, 155, 170, 200]);
    await refreshRowingZones('i42', { service, auth, store });
    expect(service.fetchRowingZones).toHaveBeenCalledWith(auth, 'i42');
    expect(store.get().zones).toEqual([120, 140, 155, 170, 200]);
  });

  it('does not rewrite (and re-sync) zones that did not change', async () => {
    const store = new HeartRateProfileStore();
    store.set({ zones: [120, 140, 155, 170, 200] });
    const listener = vi.fn();
    store.subscribe(listener);
    await refreshRowingZones('i42', { service: answering([120, 140, 155, 170, 200]), auth, store });
    expect(listener).not.toHaveBeenCalled();
  });

  it('clears zones the athlete removed, so the max-HR fallback takes over', async () => {
    const store = new HeartRateProfileStore();
    store.set({ maxHr: 190, zones: [120, 140, 155, 170, 200] });
    await refreshRowingZones('i42', { service: answering(null), auth, store });
    expect(store.get()).toMatchObject({ maxHr: 190, zones: null });
  });

  it('keeps the last zones when intervals.icu cannot be reached', async () => {
    const store = new HeartRateProfileStore();
    store.set({ zones: [120, 140, 155, 170, 200] });
    const service = { fetchRowingZones: vi.fn(() => Effect.fail(new ZonesUnreachable({ message: 'offline' }))) };
    await refreshRowingZones('i42', { service, auth, store });
    expect(store.get().zones).toEqual([120, 140, 155, 170, 200]);
  });
});
