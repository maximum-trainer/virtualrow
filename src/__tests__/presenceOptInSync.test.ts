// #1416 (RR-18) FR4 — the "show me to other rowers" setting is saved to the
// profile's `presence` field and mirrored to localStorage; the newer copy wins.
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { PresenceOptInStore, PRESENCE_OPT_IN_KEY } from '../lib/adapters/presenceOptInStore';
import { createPresenceOptInSync, PRESENCE_OPT_IN_UPDATED_AT_KEY } from '../lib/adapters/presenceOptInSync';
import type { ProfileApiClient, StoredProfileValue } from '../lib/adapters/profileApiClient';

const fakeClient = (server: StoredProfileValue | null) => {
  const puts: { field: string; value: unknown; at: number }[] = [];
  const client: Pick<ProfileApiClient, 'get' | 'put'> = {
    get: <T,>() => Promise.resolve(server as StoredProfileValue<T> | null),
    put: <T,>(field: Parameters<ProfileApiClient['put']>[0], value: T, at: number) => {
      puts.push({ field, value, at });
      return Promise.resolve(null);
    },
  };
  return { client, puts };
};

describe('presence opt-in profile sync', () => {
  beforeEach(() => localStorage.clear());

  it('pushes a local flip to the profile, stamped', () => {
    const store = new PresenceOptInStore();
    const { client, puts } = fakeClient(null);
    createPresenceOptInSync({ store, client, now: () => 1000, storage: localStorage });
    store.setEnabled(true);
    expect(puts).toEqual([{ field: 'presence', value: { enabled: true }, at: 1000 }]);
    expect(localStorage.getItem(PRESENCE_OPT_IN_UPDATED_AT_KEY)).toBe('1000');
    expect(localStorage.getItem(PRESENCE_OPT_IN_KEY)).toBe('true');
  });

  it('takes a newer server copy, without pushing it back', async () => {
    const store = new PresenceOptInStore();
    const { client, puts } = fakeClient({ value: { enabled: true }, updatedAt: 5000 });
    const sync = createPresenceOptInSync({ store, client, now: () => 1000, storage: localStorage });
    await sync.sync();
    expect(store.isEnabled()).toBe(true);
    expect(localStorage.getItem(PRESENCE_OPT_IN_UPDATED_AT_KEY)).toBe('5000');
    expect(puts).toEqual([]);
  });

  it('keeps a newer local choice and pushes it', async () => {
    const store = new PresenceOptInStore();
    const { client, puts } = fakeClient({ value: { enabled: true }, updatedAt: 500 });
    const sync = createPresenceOptInSync({ store, client, now: () => 1000, storage: localStorage });
    store.setEnabled(false); // stamped 1000
    puts.length = 0;
    await sync.sync();
    expect(store.isEnabled()).toBe(false);
    expect(puts).toEqual([{ field: 'presence', value: { enabled: false }, at: 1000 }]);
  });

  it('uploads a local choice once when the server has none', async () => {
    const store = new PresenceOptInStore();
    localStorage.setItem(PRESENCE_OPT_IN_KEY, 'true');
    const { client, puts } = fakeClient({ value: null, updatedAt: null });
    const sync = createPresenceOptInSync({ store, client, now: () => 7000, storage: localStorage });
    await sync.sync();
    expect(puts).toEqual([{ field: 'presence', value: { enabled: true }, at: 7000 }]);
  });

  it('does nothing for a guest or offline, and stops pushing once disposed', async () => {
    const store = new PresenceOptInStore();
    const client = { get: vi.fn(() => Promise.reject(new Error('offline'))), put: vi.fn(() => Promise.resolve(null)) };
    const sync = createPresenceOptInSync({ store, client, storage: localStorage });
    await sync.sync();
    expect(store.isEnabled()).toBe(false);
    sync.dispose();
    store.setEnabled(true);
    expect(client.put).not.toHaveBeenCalled();
  });
});

// #417 — the same sync carries any `{ enabled }` setting under its own field and key.
// (#1707 moved the Strava setting itself into the partner store.)
const STRAVA_PUSH_ENABLED_KEY = 'virtualrow:stravaPushEnabled';
describe('a setting under its own profile field and key (#417)', () => {
  beforeEach(() => localStorage.clear());

  it('pushes a flip to the strava field and takes a newer server copy from it', async () => {
    const store = new PresenceOptInStore();
    const { client, puts } = fakeClient({ value: { enabled: true }, updatedAt: 5000 });
    const get = vi.spyOn(client, 'get');
    const sync = createPresenceOptInSync({
      store,
      client,
      now: () => 1000,
      storage: localStorage,
      field: 'strava',
      localKey: STRAVA_PUSH_ENABLED_KEY,
    });
    await sync.sync();
    expect(get).toHaveBeenCalledWith('strava');
    expect(store.isEnabled()).toBe(true);
    expect(localStorage.getItem(`${STRAVA_PUSH_ENABLED_KEY}:updatedAt`)).toBe('5000');
    expect(localStorage.getItem(PRESENCE_OPT_IN_UPDATED_AT_KEY)).toBeNull();

    store.setEnabled(false);
    expect(puts).toEqual([{ field: 'strava', value: { enabled: false }, at: 1000 }]);
  });
});
