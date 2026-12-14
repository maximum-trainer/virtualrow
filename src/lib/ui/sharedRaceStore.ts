// #1143 — the app's one race store, wired to the Worker and the signed-in
// rower's intervals.icu token. No Worker URL (local builds without
// VITE_API_BASE_URL) leaves racing off.
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { createRaceApiClient } from '../adapters/raceApiClient';
import { connectRaceRoom } from '../adapters/raceRoomClient';
import { RaceStore, type RaceStoreDeps } from './raceStore.svelte';

let shared: RaceStore | undefined;

/** The Worker-backed races API and room, or none in a build without a Worker URL. */
export const serverRaceDeps = (): RaceStoreDeps => {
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
