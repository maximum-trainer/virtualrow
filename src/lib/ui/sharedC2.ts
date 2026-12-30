/**
 * The app's one Concept2 Logbook link (#999) and its push-setting sync.
 * #1707 — the link lives in the shared partner link store, keyed to the
 * signed-in account; the "push my rows" setting follows the account as the
 * profile field `c2`, as Strava's does as `strava`.
 */
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { getC2AuthService, type C2AuthService } from '../adapters/c2AuthService';
import { C2_PUSH_ENABLED_KEY, c2PushPreferenceStore } from '../adapters/c2PushPreferenceStore';
import { createPresenceOptInSync, type PresenceOptInSync } from '../adapters/presenceOptInSync';
import { createProfileApiClient } from '../adapters/profileApiClient';
import { awaitAccessToken } from '../adapters/profileSync';
import { sharedPartnerLinks } from './sharedPartnerLinks';

export const sharedC2Auth = (): C2AuthService => getC2AuthService(sharedPartnerLinks());

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

let pushSync: PresenceOptInSync | null | undefined;

/** The Concept2 push setting's cross-device sync (#1707 AC7), or none without a Worker. */
export const sharedC2PushSync = (): PresenceOptInSync | null => {
  if (pushSync === undefined) {
    const baseUrl = readApiBaseUrl();
    pushSync = baseUrl
      ? createPresenceOptInSync({
          store: c2PushPreferenceStore,
          client: createProfileApiClient({ baseUrl, getToken: () => awaitAccessToken(authService) }),
          storage: browserStorage(),
          field: 'c2',
          localKey: C2_PUSH_ENABLED_KEY,
        })
      : null;
  }
  return pushSync;
};
