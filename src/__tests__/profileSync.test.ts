import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProfileApiClient, StoredProfileValue } from '../lib/adapters/profileApiClient';
import {
  awaitAccessToken,
  createDefaultRowerAppearanceService,
  createSyncedRowerAppearanceService,
  ROWER_APPEARANCE_UPDATED_AT_KEY,
  ROWER_APPEARANCE_V1_UPDATED_AT_KEY,
} from '../lib/adapters/profileSync';
import {
  createLocalStorageRowerAppearanceService,
  DEFAULT_ROWER_APPEARANCE,
  ROWER_APPEARANCE_STORAGE_KEY,
  ROWER_APPEARANCE_V1_STORAGE_KEY,
} from '../lib/adapters/rowerAppearanceService';

const RED = { ...DEFAULT_ROWER_APPEARANCE, top: 'red' };
const FOREST = { ...DEFAULT_ROWER_APPEARANCE, shorts: 'forest' };

function fakeClient(server: StoredProfileValue | null) {
  const client = {
    get: vi.fn(async () => server),
    put: vi.fn(async (_f: string, value: unknown, updatedAt: number) => ({ value, updatedAt })),
  };
  return client as typeof client & ProfileApiClient;
}

function synced(server: StoredProfileValue | null, now = 1_000) {
  const client = fakeClient(server);
  const local = createLocalStorageRowerAppearanceService();
  return { client, service: createSyncedRowerAppearanceService({ local, client, now: () => now }) };
}

describe('profileSync: rower appearance (#477)', () => {
  beforeEach(() => localStorage.clear());

  it('stamps and pushes every write', () => {
    const { client, service } = synced(null, 42);
    service.write(RED);
    expect(service.read()).toEqual(RED);
    expect(localStorage.getItem(ROWER_APPEARANCE_UPDATED_AT_KEY)).toBe('42');
    expect(client.put).toHaveBeenCalledWith('appearance', RED, 42);
  });

  it('uploads a local choice once when the server is empty', async () => {
    localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(RED));
    const { client, service } = synced({ value: null, updatedAt: null }, 7);
    await expect(service.sync?.()).resolves.toBeNull();
    expect(client.put).toHaveBeenCalledWith('appearance', RED, 7);
  });

  it('uploads nothing when neither side has a choice', async () => {
    const { client, service } = synced({ value: null, updatedAt: null });
    await service.sync?.();
    expect(client.put).not.toHaveBeenCalled();
  });

  it('takes the server copy when it is newer', async () => {
    localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(RED));
    localStorage.setItem(ROWER_APPEARANCE_UPDATED_AT_KEY, '100');
    const { service } = synced({ value: FOREST, updatedAt: 200 });
    await expect(service.sync?.()).resolves.toEqual(FOREST);
    expect(service.read()).toEqual(FOREST);
    expect(localStorage.getItem(ROWER_APPEARANCE_UPDATED_AT_KEY)).toBe('200');
  });

  it('takes the server copy on a device with no local choice', async () => {
    const { service } = synced({ value: FOREST, updatedAt: 5 });
    await expect(service.sync?.()).resolves.toEqual(FOREST);
  });

  it("keeps a v1 choice's stamp, so a newer v1 pick still beats an older server copy (#650 D7-a)", async () => {
    const v1 = { top: 'red', shorts: 'navy', shoes: 'black', hair: 'black', hairstyle: 'short', hat: 'none', hatColor: 'black' };
    localStorage.setItem(ROWER_APPEARANCE_V1_STORAGE_KEY, JSON.stringify(v1));
    localStorage.setItem(ROWER_APPEARANCE_V1_UPDATED_AT_KEY, '300');
    const { client, service } = synced({ value: FOREST, updatedAt: 200 });
    await expect(service.sync?.()).resolves.toBeNull();
    expect(client.put).toHaveBeenCalledWith('appearance', RED, 300);
  });

  it('carries the boat slots through the server round-trip (#650 FR4, AC5)', async () => {
    const boat = { ...DEFAULT_ROWER_APPEARANCE, hull: 'club-red', oarBlade: 'purple' };
    const { service } = synced({ value: boat, updatedAt: 5 });
    await expect(service.sync?.()).resolves.toEqual(boat);
    expect(service.read()).toEqual(boat);
  });

  it('a save from before there was a figure changes its own slots and keeps the rest', async () => {
    const chosen = { ...DEFAULT_ROWER_APPEARANCE, look: 'puppet' as const, figure: 'female' as const, sleeves: 'long' as const, deck: 'walnut' };
    localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(chosen));
    localStorage.setItem(ROWER_APPEARANCE_UPDATED_AT_KEY, '100');
    const since = ['body', 'trim', 'figure', 'look', 'skin', 'sleeves', 'legs', 'deck', 'bladeMatch'];
    const older = Object.fromEntries(Object.entries(RED).filter(([slot]) => !since.includes(slot)));
    const { service } = synced({ value: older, updatedAt: 200 });
    await expect(service.sync?.()).resolves.toEqual({ ...chosen, top: 'red' });
    expect(service.read()).toEqual({ ...chosen, top: 'red' });
  });

  it('pushes the local copy when it is newer', async () => {
    localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(RED));
    localStorage.setItem(ROWER_APPEARANCE_UPDATED_AT_KEY, '300');
    const { client, service } = synced({ value: FOREST, updatedAt: 200 });
    await expect(service.sync?.()).resolves.toBeNull();
    expect(client.put).toHaveBeenCalledWith('appearance', RED, 300);
  });

  it('sanitises a server value the palette no longer knows', async () => {
    const { service } = synced({ value: { ...FOREST, top: 'puce' }, updatedAt: 5 });
    const next = await service.sync?.();
    expect(next?.top).toBe(DEFAULT_ROWER_APPEARANCE.top);
    expect(next?.shorts).toBe('forest');
  });

  it('leaves the local copy alone when the server is unreachable', async () => {
    localStorage.setItem(ROWER_APPEARANCE_STORAGE_KEY, JSON.stringify(RED));
    const { client, service } = synced(null);
    await expect(service.sync?.()).resolves.toBeNull();
    expect(service.read()).toEqual(RED);
    expect(client.put).not.toHaveBeenCalled();
  });

  it('stays local-only when no API base URL is configured', () => {
    const service = createDefaultRowerAppearanceService(null);
    expect(service.sync).toBeUndefined();
  });

  it('syncs when an API base URL is configured', () => {
    const service = createDefaultRowerAppearanceService('https://api.test');
    expect(typeof service.sync).toBe('function');
  });
});

describe('awaitAccessToken (#477)', () => {
  it('returns null at once for a guest', async () => {
    await expect(awaitAccessToken({ getAccessToken: () => null, getUser: () => null })).resolves.toBeNull();
  });

  it('waits for a signed-in user\'s token to be restored', async () => {
    let token: string | null = null;
    setTimeout(() => (token = 'tok'), 20);
    const auth = { getAccessToken: () => token, getUser: () => ({ id: '1' }) };
    await expect(awaitAccessToken(auth, 1_000, 5)).resolves.toBe('tok');
  });

  it('gives up after the timeout', async () => {
    const auth = { getAccessToken: () => null, getUser: () => ({ id: '1' }) };
    await expect(awaitAccessToken(auth, 20, 5)).resolves.toBeNull();
  });
});
