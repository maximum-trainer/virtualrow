// #1416 (RR-18) FR1 / FR5 — the app's presence ports. With a Worker URL
// (`VITE_API_BASE_URL`) live presence goes over the real socket to the route's
// room; without one the Phase 1 stub keeps the app single-player. The build
// flag that used to gate this is gone (Dan, 15 Dec 2026): the per-rower
// setting, off by default, is the only switch a rower sees.
import { PresenceCountsService } from '../adapters/presenceCountsService';
import { presenceService as stubPresenceService } from '../adapters/presenceService';
import { WsPresenceService } from '../adapters/wsPresenceService';
import type { PresenceCountsPort, PresencePort } from '../ports';
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { presenceOptInStore } from '../adapters/presenceOptInStore';
import { createPresenceOptInSync, type PresenceOptInSync } from '../adapters/presenceOptInSync';
import { createProfileApiClient } from '../adapters/profileApiClient';
import { awaitAccessToken } from '../adapters/profileSync';

/** The presence port for a build: the socket adapter with a Worker URL, else the stub. */
export const pickPresencePort = (baseUrl: string | null): PresencePort =>
  baseUrl ? new WsPresenceService({ baseUrl }) : stubPresenceService;

/** The Routes-screen counts port: only with a Worker URL to ask. */
export const pickPresenceCountsPort = (baseUrl: string | null): PresenceCountsPort | undefined =>
  baseUrl ? new PresenceCountsService({ baseUrl }) : undefined;

let optInSync: PresenceOptInSync | null | undefined;

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** #1416 (RR-18) FR4 — the opt-in's profile sync for a build, or none without a Worker. */
export const presenceOptInSyncFor = (baseUrl: string | null): PresenceOptInSync | null =>
  baseUrl
    ? createPresenceOptInSync({
        store: presenceOptInStore,
        client: createProfileApiClient({ baseUrl, getToken: () => awaitAccessToken(authService) }),
        storage: browserStorage(),
      })
    : null;

/** The app's one opt-in sync, made on first use. */
export const sharedPresenceOptInSync = (): PresenceOptInSync | null => {
  if (optInSync === undefined) optInSync = presenceOptInSyncFor(readApiBaseUrl());
  return optInSync;
};
