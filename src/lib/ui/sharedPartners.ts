/**
 * #1707 — the app's one partner-link store (Strava, Concept2 Logbook), the
 * two OAuth services over it, and the hook that ties it to the session:
 *
 *  - every sign-out (the button, another tab, an expired session) resets the
 *    links and their push settings in this browser; D1 keeps its copy;
 *  - every sign-in, on any device, restores them from D1 — the Profile page
 *    is no longer what brings them back.
 *
 * The token mirror and the profile sync authenticate with the athlete's
 * intervals.icu bearer, as every Worker-backed store does; after a reload
 * that bearer arrives a moment later, so the calls wait for it.
 */
import type { Effect } from 'effect';
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService, type AuthEvent } from '../adapters/authService';
import { getC2AuthService, type C2AuthService } from '../adapters/c2AuthService';
import {
  PartnerLinkStore,
  partnerPushPreference,
  type PartnerLinkPort,
  type PartnerPushPreference,
} from '../adapters/partnerLinkStore';
import { createProfileApiClient } from '../adapters/profileApiClient';
import { awaitAccessToken } from '../adapters/profileSync';
import { getStravaAuthService, type StravaAuthService } from '../adapters/stravaAuthService';
import { createTokensApiClient } from '../adapters/tokensApiClient';
import { runEither } from '../entry/runEffect';

let links: PartnerLinkStore | null = null;

export function sharedPartnerLinks(): PartnerLinkStore {
  if (links) return links;
  const baseUrl = readApiBaseUrl();
  const getToken = () => awaitAccessToken(authService);
  links = new PartnerLinkStore({
    account: () => authService.getUser()?.id ?? null,
    tokens: baseUrl ? createTokensApiClient({ baseUrl, getToken }) : null,
    profile: baseUrl ? createProfileApiClient({ baseUrl, getToken }) : null,
  });
  return links;
}

export const sharedC2Auth = (): C2AuthService => getC2AuthService(sharedPartnerLinks(), readApiBaseUrl());
export const sharedStravaAuth = (): StravaAuthService => getStravaAuthService(sharedPartnerLinks(), readApiBaseUrl());

export const sharedC2PushPreference: PartnerPushPreference = partnerPushPreference(sharedPartnerLinks, 'c2');
export const sharedStravaPushPreference: PartnerPushPreference = partnerPushPreference(sharedPartnerLinks, 'strava');

export interface PartnerSessionDeps {
  auth: {
    readonly isAuthenticated: boolean;
    subscribe(listener: (event: AuthEvent) => void): () => void;
    revalidateAccessToken(): Promise<boolean>;
  };
  links: Pick<PartnerLinkPort, 'reset' | 'syncPush'>;
  c2: Pick<C2AuthService, 'hydrateFromStore' | 'revalidate'>;
  strava: { hydrateFromStore(): Effect.Effect<unknown>; revalidate(): Effect.Effect<boolean> };
}

/**
 * Bring both links and both push settings back from the account's D1 copy,
 * then check every token with its partner and refresh any it refuses (01-01,
 * the owner: "refresh when a user logs back in"). A link this tab already
 * held used to be kept however stale. Each revalidation runs after its own
 * restore, never racing it with the same refresh token. Soft-fails.
 */
function restore(deps: PartnerSessionDeps): void {
  void deps.links.syncPush('strava').catch(() => undefined);
  void deps.links.syncPush('c2').catch(() => undefined);
  void deps.auth.revalidateAccessToken().catch(() => false);
  void deps.c2
    .hydrateFromStore()
    .catch(() => null)
    .then(() => deps.c2.revalidate())
    .catch(() => false);
  void runEither(deps.strava.hydrateFromStore()).then(() => runEither(deps.strava.revalidate()));
}

/**
 * Tie the partner links to the session. Call once from the root layout.
 * Returns the unsubscribe.
 */
export function startPartnerSession(
  deps: PartnerSessionDeps = {
    auth: authService,
    links: sharedPartnerLinks(),
    c2: sharedC2Auth(),
    strava: sharedStravaAuth(),
  },
): () => void {
  const stop = deps.auth.subscribe((event) => {
    if (event === 'signed-out') deps.links.reset();
    else restore(deps);
  });
  if (deps.auth.isAuthenticated) restore(deps);
  return stop;
}
