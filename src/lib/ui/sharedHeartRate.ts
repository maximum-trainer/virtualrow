/**
 * #1610 — the app's one heart-rate profile sync, and the refresh of the
 * rower's rowing zones from intervals.icu (D1: intervals.icu first, the
 * profile's max heart rate as the fallback).
 */
import { Either } from 'effect';
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { heartRateProfileStore, type HeartRateProfileStore } from '../adapters/heartRateProfileStore';
import { createHeartRateProfileSync, type HeartRateProfileSync } from '../adapters/heartRateProfileSync';
import { intervalsIcuZonesService, type IntervalsIcuZonesService, type ZonesAuth } from '../adapters/intervalsIcuZonesService';
import { createProfileApiClient } from '../adapters/profileApiClient';
import { awaitAccessToken } from '../adapters/profileSync';
import { runEither } from '../entry/runEffect';

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

let profileSync: HeartRateProfileSync | null | undefined;

/** The heart-rate profile's cross-device sync, or none without a Worker. */
export const sharedHeartRateProfileSync = (): HeartRateProfileSync | null => {
  if (profileSync === undefined) {
    const baseUrl = readApiBaseUrl();
    profileSync = baseUrl
      ? createHeartRateProfileSync({
          store: heartRateProfileStore,
          client: createProfileApiClient({ baseUrl, getToken: () => awaitAccessToken(authService) }),
          storage: browserStorage(),
        })
      : null;
  }
  return profileSync;
};

export interface RefreshRowingZonesDeps {
  readonly service?: Pick<IntervalsIcuZonesService, 'fetchRowingZones'>;
  readonly auth?: ZonesAuth;
  readonly store?: Pick<HeartRateProfileStore, 'get' | 'set'>;
}

/**
 * Read the signed-in rower's rowing zones and keep them when they changed.
 * A failure keeps the zones already stored (the tile still shows the last
 * known zones, or the max-HR fallback); an athlete with no rowing zones
 * clears them so the fallback takes over.
 */
export const refreshRowingZones = (athleteId: string, deps: RefreshRowingZonesDeps = {}): Promise<void> => {
  const service = deps.service ?? intervalsIcuZonesService;
  const auth = deps.auth ?? authService;
  const store = deps.store ?? heartRateProfileStore;
  return runEither(service.fetchRowingZones(auth, athleteId)).then((outcome) => {
    if (Either.isLeft(outcome)) return;
    const zones = outcome.right;
    const kept = store.get().zones;
    if (JSON.stringify(kept) === JSON.stringify(zones)) return;
    store.set({ zones });
  });
};
