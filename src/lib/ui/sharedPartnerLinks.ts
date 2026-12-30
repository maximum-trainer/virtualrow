/**
 * #1707 — the app's one partner link store. Its D1 mirror authenticates with
 * the athlete's intervals.icu bearer, which a reload restores asynchronously,
 * so calls wait for it; links are keyed to the signed-in intervals.icu user.
 */
import { readApiBaseUrl } from '../adapters/apiBaseUrl';
import { authService } from '../adapters/authService';
import { createPartnerLinkStore, type PartnerLinkStore } from '../adapters/partnerLinkStore';
import { awaitAccessToken } from '../adapters/profileSync';
import { createTokensApiClient } from '../adapters/tokensApiClient';

let store: PartnerLinkStore | null = null;

export const sharedPartnerLinks = (): PartnerLinkStore => {
  if (!store) {
    const baseUrl = readApiBaseUrl();
    store = createPartnerLinkStore({
      tokensClient: baseUrl ? createTokensApiClient({ baseUrl, getToken: () => awaitAccessToken(authService) }) : null,
      accountId: () => authService.getUser()?.id ?? null,
    });
  }
  return store;
};
