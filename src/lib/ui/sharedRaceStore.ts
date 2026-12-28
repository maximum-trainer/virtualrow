// #1143 — the app's one race store, wired to the Worker and the signed-in
// rower's intervals.icu token. No Worker URL (local builds without
// VITE_API_BASE_URL) leaves racing off.
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { createRaceApiClient } from '../adapters/raceApiClient';
import { connectRaceRoom } from '../adapters/raceRoomClient';
import { RaceStore, type RaceStoreDeps } from './raceStore.svelte';
import { DEBUG_TOOLS, testSeamsEnabled } from '../deployEnv';
import { createLocalRaceWorld, simulatedBots } from '../adapters/localRaceRoom';

let shared: RaceStore | undefined;

/**
 * E2E seam (maintainer 15 Dec 2026, the signed-in lobby journey): with test seams on
 * and `window.__TEST_LOCAL_RACE_CREWS` set (crews, you included), the store
 * talks to a browser-side races API and room whose bots enter every race made,
 * so a spec can drive sign-in, the lobby's create and join forms, the start
 * and the race itself with no Worker. Null otherwise; a production bundle
 * drops it (`scripts/check-prod-bundle.mjs`).
 */
export const testRaceDeps = (win: unknown = globalThis.window): RaceStoreDeps | null => {
  if (!DEBUG_TOOLS || !testSeamsEnabled(win) || typeof win !== 'object' || win === null) return null;
  const crews = '__TEST_LOCAL_RACE_CREWS' in win ? win.__TEST_LOCAL_RACE_CREWS : undefined;
  if (typeof crews !== 'number' || !(crews >= 1)) return null;
  const world = createLocalRaceWorld({
    bots: simulatedBots({
      kind: 'head',
      distanceM: 2000,
      crews,
      paceMps: 4.5,
      spm: 28,
      variability: 0.05,
      falseStart: false,
      stopAtM: null,
      disconnectForS: null,
      sprintFinish: false,
    }),
  });
  return { api: world.api, connect: world.connect };
};

/** The Worker-backed races API and room, or none in a build without a Worker URL. */
export const serverRaceDeps = (): RaceStoreDeps => {
  const seam = testRaceDeps();
  if (seam) return seam;
  const baseUrl = readApiBaseUrl();
  return {
    api: baseUrl ? createRaceApiClient({ baseUrl, getToken: () => authService.getAccessToken() }) : null,
    connect: baseUrl
      ? (raceId) => {
          const token = authService.getAccessToken();
          return token ? connectRaceRoom({ baseUrl, token, raceId }) : null;
        }
      : null,
  };
};

export const sharedRaceStore = (): RaceStore => {
  shared ??= new RaceStore(serverRaceDeps());
  return shared;
};
