// #1416 (RR-18) FR1 / FR5 — the app's presence ports. With a Worker URL
// (`VITE_API_BASE_URL`) live presence goes over the real socket to the route's
// room; without one the Phase 1 stub keeps the app single-player. The build
// flag that used to gate this is gone (maintainer, 15 Dec 2026): the per-rower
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
import { LocalRouteRoom } from '../adapters/localRouteRoom';
import { DEBUG_TOOLS, testSeamsEnabled } from '../deployEnv';

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

/** #1424 (RR-26) FR6 — the Debug panel's "local room" switch, read at load. */
export const LOCAL_PRESENCE_KEY = 'virtualrow:debug-local-presence';

/**
 * #1424 (RR-26) FR2 / FR6 — free rows go through the browser's local room
 * (tabs share it, simulator bots join it) instead of the Worker: when the
 * Debug panel's switch is on, or a spec sets `window.__TEST_LOCAL_PRESENCE`.
 * Never in a production bundle.
 */
export const localPresenceRoomOn = (
  win: unknown = globalThis.window,
  storage: Pick<Storage, 'getItem'> | null = browserStorage(),
): boolean => {
  if (!DEBUG_TOOLS) return false;
  if (testSeamsEnabled(win) && typeof win === 'object' && win !== null && '__TEST_LOCAL_PRESENCE' in win) {
    if (win.__TEST_LOCAL_PRESENCE === true) return true;
  }
  return storage?.getItem(LOCAL_PRESENCE_KEY) === '1';
};

/**
 * #438 AC7 — a spec's own Worker URL for the presence socket
 * (`window.__TEST_PRESENCE_BASE_URL`), so it can block that Worker at the
 * network and row on. Never in a production bundle.
 */
export const testPresenceBaseUrl = (win: unknown = globalThis.window): string | null => {
  if (!DEBUG_TOOLS || !testSeamsEnabled(win) || typeof win !== 'object' || win === null) return null;
  if (!('__TEST_PRESENCE_BASE_URL' in win)) return null;
  const url = win.__TEST_PRESENCE_BASE_URL;
  return typeof url === 'string' && url.length > 0 ? url : null;
};

let localRoom: LocalRouteRoom | undefined;

/** The tab's one local room, made on first use; closed when the page goes. */
export const sharedLocalRouteRoom = (): LocalRouteRoom => {
  if (!localRoom) {
    const room = new LocalRouteRoom();
    localRoom = room;
    if (typeof window !== 'undefined') window.addEventListener('pagehide', () => room.dispose());
  }
  return localRoom;
};

/**
 * The real socket adapter over a local room. No Worker checks a token here,
 * so a signed-out tester still joins.
 */
export const localPresencePort = (room: LocalRouteRoom): PresencePort => {
  const ws = new WsPresenceService({ baseUrl: 'local://', WebSocketCtor: room.WebSocketCtor });
  return {
    connect: (routeId, auth) =>
      ws.connect(routeId, {
        getAccessToken: () => auth.getAccessToken() ?? 'local',
        getDisplayName: () => auth.getDisplayName(),
      }),
    publish: (session, update) => ws.publish(session, update),
    remoteRowers$: (session) => ws.remoteRowers$(session),
  };
};

/**
 * The presence port for a build: the local room when it is switched on, the
 * socket adapter with a Worker URL, else the stub.
 */
export const pickPresencePort = (baseUrl: string | null, local: LocalRouteRoom | null = null): PresencePort => {
  if (local) return localPresencePort(local);
  return baseUrl ? new WsPresenceService({ baseUrl }) : stubPresenceService;
};

/** The Routes-screen counts port: only with a Worker URL to ask. */
export const pickPresenceCountsPort = (baseUrl: string | null): PresenceCountsPort | undefined =>
  baseUrl ? new PresenceCountsService({ baseUrl }) : undefined;

let optInSync: PresenceOptInSync | null | undefined;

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
