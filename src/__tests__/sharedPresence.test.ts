// #1416 (RR-18) FR1 / FR5 — with a Worker URL the app's presence port is the
// real socket adapter (and the Routes screen gets a counts port); without one
// it keeps the single-player stub and makes no count requests. No build flag.
import { describe, expect, it } from 'vitest';
import { presenceService as stub } from '../lib/adapters/presenceService';
import { PresenceCountsService } from '../lib/adapters/presenceCountsService';
import { WsPresenceService } from '../lib/adapters/wsPresenceService';
import {
  LOCAL_PRESENCE_KEY,
  localPresencePort,
  localPresenceRoomOn,
  testPresenceBaseUrl,
  pickPresenceCountsPort,
  pickPresencePort,
  presenceOptInSyncFor,
} from '../lib/ui/sharedPresence';
import { LocalRouteRoom } from '../lib/adapters/localRouteRoom';
import { Effect } from 'effect';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

describe('sharedPresence', () => {
  it('uses the socket adapter with a Worker URL', () => {
    expect(pickPresencePort('https://api.example')).toBeInstanceOf(WsPresenceService);
    expect(pickPresenceCountsPort('https://api.example')).toBeInstanceOf(PresenceCountsService);
    expect(presenceOptInSyncFor('https://api.example')).not.toBeNull();
  });

  it('keeps the stub, and no counts or profile sync, without one', () => {
    expect(pickPresencePort(null)).toBe(stub);
    expect(pickPresenceCountsPort(null)).toBeUndefined();
    expect(presenceOptInSyncFor(null)).toBeNull();
  });

  it('has no presence build flag left (maintainer, 15 Dec: the API URL is the only gate)', () => {
    const root = resolve(__dirname, '../..');
    expect(readFileSync(resolve(root, 'vite.config.ts'), 'utf8')).not.toMatch(/VR_PRESENCE/);
    expect(readFileSync(resolve(root, 'src/routes/(app)/search/+page.svelte'), 'utf8')).not.toMatch(/__VR_PRESENCE__/);
  });

  it('the row page takes the port from the services bundle and binds its roster to the scene', () => {
    const page = readFileSync(resolve(__dirname, '../routes/(app)/row/+page.svelte'), 'utf8');
    expect(page).toMatch(/getServices\(\)\.presenceService/);
    expect(page).toMatch(/liveRowers\.bind\(presencePort\.remoteRowers\$\(session\)\)/);
    expect(page).toMatch(/raceLinked \? race\.opponents\(\) : drawnLiveRowers/);
    expect(page).toMatch(/liveRowers\.rowers\.filter\(\(r\) => r\.state !== 'waiting'\)/);
  });

  it('#1424 FR6: the local room is on only by the Debug switch or the test seam', () => {
    const storage = (v: string | null) => ({ getItem: (k: string) => (k === LOCAL_PRESENCE_KEY ? v : null) });
    expect(localPresenceRoomOn({}, storage(null))).toBe(false);
    expect(localPresenceRoomOn({}, storage('1'))).toBe(true);
    expect(localPresenceRoomOn({ __TEST_LOCAL_PRESENCE: true }, storage(null))).toBe(false);
    expect(localPresenceRoomOn({ __PLAYWRIGHT_TESTING: true, __TEST_LOCAL_PRESENCE: true }, storage(null))).toBe(true);
    expect(localPresenceRoomOn({ __PLAYWRIGHT_TESTING: true, __TEST_LOCAL_PRESENCE: 'yes' }, null)).toBe(false);
  });

  it('#438 AC7: a spec can point presence at a Worker URL of its own, only under the test seams', () => {
    expect(testPresenceBaseUrl({ __TEST_PRESENCE_BASE_URL: 'https://x.invalid' })).toBeNull();
    expect(testPresenceBaseUrl({ __PLAYWRIGHT_TESTING: true })).toBeNull();
    expect(testPresenceBaseUrl({ __PLAYWRIGHT_TESTING: true, __TEST_PRESENCE_BASE_URL: 7 })).toBeNull();
    expect(testPresenceBaseUrl({ __PLAYWRIGHT_TESTING: true, __TEST_PRESENCE_BASE_URL: 'https://x.invalid' })).toBe('https://x.invalid');
  });

  it('#1424 FR2: with the local room the port joins without a Worker or a token', () => {
    const room = new LocalRouteRoom({ bus: null, defer: (fn) => fn() });
    const port = pickPresencePort('https://api.example', room);
    expect(port).not.toBeInstanceOf(WsPresenceService);
    const session = Effect.runSync(
      localPresencePort(room).connect('r1', { getAccessToken: () => null, getDisplayName: () => null }),
    );
    expect(session.routeId).toBe('r1');
    expect(room.count('r1')).toBe(1);
  });
});
