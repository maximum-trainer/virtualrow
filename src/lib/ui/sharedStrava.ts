/**
 * #417 — the app's one Strava link, push service and push-setting sync.
 * The token mirror and the profile sync authenticate with the athlete's
 * intervals.icu bearer, as every Worker-backed store does.
 */
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { createPresenceOptInSync, type PresenceOptInSync } from '../adapters/presenceOptInSync';
import { createProfileApiClient } from '../adapters/profileApiClient';
import { awaitAccessToken } from '../adapters/profileSync';
import { getStravaAuthService, type StravaAuthService } from '../adapters/stravaAuthService';
import { StravaPushService } from '../adapters/stravaPushService';
import { createSessionMediaClient, type SessionMediaClient } from '../adapters/sessionMediaClient';
import { sharedPartnerLinks } from './sharedPartnerLinks';
import { STRAVA_PUSH_ENABLED_KEY, stravaPushPreferenceStore } from '../adapters/stravaPushPreferenceStore';

const browserStorage = (): Pick<Storage, 'getItem' | 'setItem'> | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
};

export const sharedStravaAuth = (): StravaAuthService => getStravaAuthService(sharedPartnerLinks());

let pushService: StravaPushService | null = null;
export const sharedStravaPush = (): StravaPushService => {
  if (!pushService) pushService = new StravaPushService({ apiBaseUrl: readApiBaseUrl() });
  return pushService;
};

let pushSync: PresenceOptInSync | null | undefined;

/** The yes/no setting's cross-device sync, or none without a Worker. */
export const sharedStravaPushSync = (): PresenceOptInSync | null => {
  if (pushSync === undefined) {
    const baseUrl = readApiBaseUrl();
    pushSync = baseUrl
      ? createPresenceOptInSync({
          store: stravaPushPreferenceStore,
          client: createProfileApiClient({ baseUrl, getToken: () => awaitAccessToken(authService) }),
          storage: browserStorage(),
          field: 'strava',
          localKey: STRAVA_PUSH_ENABLED_KEY,
        })
      : null;
  }
  return pushSync;
};

let mediaClient: SessionMediaClient | null = null;

/** #1578 — uploads the row's screenshot so the Strava description can link it. */
export const sharedSessionMedia = (): SessionMediaClient => {
  if (!mediaClient) {
    mediaClient = createSessionMediaClient({ baseUrl: readApiBaseUrl(), getToken: () => awaitAccessToken(authService) });
  }
  return mediaClient;
};
