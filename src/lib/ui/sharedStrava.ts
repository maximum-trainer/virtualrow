/**
 * #417 — the app's one Strava link, push service and screenshot uploads.
 * #1707: the link and its yes/no push setting live in the shared partner
 * store (`sharedPartners.ts`), which syncs the setting through the profile's
 * `strava` field and resets both on sign-out.
 */
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { awaitAccessToken } from '../adapters/profileSync';
import { StravaPushService } from '../adapters/stravaPushService';
import { createSessionMediaClient, type SessionMediaClient } from '../adapters/sessionMediaClient';

export { sharedStravaAuth, sharedStravaPushPreference } from './sharedPartners';
import { sharedPartnerLinks } from './sharedPartners';

let pushService: StravaPushService | null = null;
export const sharedStravaPush = (): StravaPushService => {
  if (!pushService) pushService = new StravaPushService({ apiBaseUrl: readApiBaseUrl() });
  return pushService;
};

/** Pull the yes/no setting from the athlete's other devices before a push. */
export const syncSharedStravaPushPreference = (): Promise<void> => sharedPartnerLinks().syncPush('strava');

let mediaClient: SessionMediaClient | null = null;

/** #1578 — uploads the row's screenshot so the Strava description can link it. */
export const sharedSessionMedia = (): SessionMediaClient => {
  if (!mediaClient) {
    mediaClient = createSessionMediaClient({ baseUrl: readApiBaseUrl(), getToken: () => awaitAccessToken(authService) });
  }
  return mediaClient;
};
