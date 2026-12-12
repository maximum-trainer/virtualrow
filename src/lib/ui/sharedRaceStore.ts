// #1143 — the app's one race store, wired to the Worker and the signed-in
// rower's intervals.icu token. No Worker URL (local builds without
// VITE_API_BASE_URL) leaves racing off.
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { createRaceApiClient } from '../adapters/raceApiClient';
import { connectRaceRoom } from '../adapters/raceRoomClient';
import { RaceStore } from './raceStore.svelte';

let shared: RaceStore | undefined;

export const sharedRaceStore = (): RaceStore => {
  if (shared) return shared;
  const baseUrl = readApiBaseUrl();
  shared = new RaceStore({
    api: baseUrl ? createRaceApiClient({ baseUrl, getToken: () => authService.getAccessToken() }) : null,
    connect: baseUrl
      ? (raceId) => {
          const token = authService.getAccessToken();
          return token ? connectRaceRoom({ baseUrl, token, raceId }) : null;
        }
      : null,
  });
  return shared;
};
