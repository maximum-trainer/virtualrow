// #1416 (RR-18) FR1 / FR5 — with a Worker URL the app's presence port is the
// real socket adapter (and the Routes screen gets a counts port); without one
// it keeps the single-player stub and makes no count requests. No build flag.
import { describe, expect, it } from 'vitest';
import { presenceService as stub } from '../lib/adapters/presenceService';
import { PresenceCountsService } from '../lib/adapters/presenceCountsService';
import { WsPresenceService } from '../lib/adapters/wsPresenceService';
import { pickPresenceCountsPort, pickPresencePort, presenceOptInSyncFor } from '../lib/ui/sharedPresence';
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

  it('has no presence build flag left (Dan, 15 Dec: the API URL is the only gate)', () => {
    const root = resolve(__dirname, '../..');
    expect(readFileSync(resolve(root, 'vite.config.ts'), 'utf8')).not.toMatch(/VR_PRESENCE/);
    expect(readFileSync(resolve(root, 'src/routes/(app)/search/+page.svelte'), 'utf8')).not.toMatch(/__VR_PRESENCE__/);
  });

  it('the row page takes the port from the services bundle and binds its roster to the scene', () => {
    const page = readFileSync(resolve(__dirname, '../routes/(app)/row/+page.svelte'), 'utf8');
    expect(page).toMatch(/getServices\(\)\.presenceService/);
    expect(page).toMatch(/liveRowers\.bind\(presencePort\.remoteRowers\$\(session\)\)/);
    expect(page).toMatch(/raceLinked \? race\.opponents\(\) : liveRowers\.rowers/);
  });
});
