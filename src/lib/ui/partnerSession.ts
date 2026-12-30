/**
 * #1707 — partner links (Strava, Concept2) follow the intervals.icu sign-in.
 *
 *  - Signed out (at start, or on any sign-out: this tab, another tab, an
 *    expired session) → the browser copy of every link and partner setting
 *    is removed. The account's D1 copies stay.
 *  - Signed in → each link and setting is restored from the account's D1
 *    copy, on whichever page the athlete is.
 *
 * A reload restores the user at once and the access token a moment later;
 * the tab's cached links stay through that gap, and the restore runs when
 * the token arrives.
 */
import { Effect } from 'effect';
import type { AuthPort } from '../ports';
import type { PartnerLinkStore } from '../adapters/partnerLinkStore';
import { sharedPartnerLinks } from './sharedPartnerLinks';
import { sharedC2Auth, sharedC2PushSync } from './sharedC2';
import { sharedStravaAuth, sharedStravaPushSync } from './sharedStrava';
import { authService } from '../adapters/authService';

export interface PartnerSessionDeps {
  readonly auth: Pick<AuthPort, 'getUser' | 'isAuthenticated' | 'onSessionChange'>;
  readonly links: Pick<PartnerLinkStore, 'resetLocal'>;
  /** Each pulls one link or setting from the account; failures are soft. */
  readonly restore: ReadonlyArray<() => Promise<unknown>>;
}

/** Start following the sign-in. Returns a stop. */
export function startPartnerSession(deps: PartnerSessionDeps): () => void {
  const restoreAll = (): void => {
    for (const pull of deps.restore) {
      try {
        void pull().catch(() => null);
      } catch {
        // One partner failing to start does not hold up the others.
      }
    }
  };
  if (deps.auth.getUser() === null) deps.links.resetLocal();
  else if (deps.auth.isAuthenticated) restoreAll();
  return deps.auth.onSessionChange((signedIn) => {
    if (signedIn) restoreAll();
    else deps.links.resetLocal();
  });
}

/** The app's wiring: the shared auth service, link store, links and setting syncs. */
export function startSharedPartnerSession(): () => void {
  return startPartnerSession({
    auth: authService,
    links: sharedPartnerLinks(),
    restore: [
      () => sharedC2Auth().hydrateFromStore(),
      () => Effect.runPromise(sharedStravaAuth().hydrateFromStore()),
      () => sharedC2PushSync()?.sync() ?? Promise.resolve(),
      () => sharedStravaPushSync()?.sync() ?? Promise.resolve(),
    ],
  });
}
