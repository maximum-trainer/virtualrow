/**
 * Once a signed-in row starts, check every token the summary will upload
 * with: intervals.icu, Concept2 Logbook and Strava. Each refreshes itself if
 * its partner refuses it. All three go out together in the background and
 * nothing waits on them. A failure is soft: the summary's own refresh and
 * retry, or its "reconnect" line, is the fallback.
 *
 * 01-01 (the owner): "check the intervals.icu & Strava token refresh & ensure
 * they are revalidated as well. Perform all refreshes async once the row has
 * commenced." A Concept2 token had gone stale by the summary.
 */
import type { Effect } from 'effect';
import { authService } from '../adapters/authService';
import { runEither } from '../entry/runEffect';
import { sharedC2Auth, sharedStravaAuth } from './sharedPartners';

export const ROW_STARTED_EVENT = 'virtualrow:sessionStarted';

export interface RowTokenRevalidationDeps {
  target: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  auth: { readonly isAuthenticated: boolean; revalidateAccessToken(): Promise<boolean> };
  c2: { revalidate(): Promise<boolean> };
  strava: { revalidate(): Effect.Effect<boolean> };
}

/** A guest row uploads nowhere: its `isGuest` flag says so. */
function isGuestRow(event: Event): boolean {
  if (!(event instanceof CustomEvent)) return false;
  const detail: unknown = event.detail;
  return typeof detail === 'object' && detail !== null && Reflect.get(detail, 'isGuest') === true;
}

/** Listen for row starts; returns the unsubscribe. Call once from the app layout. */
export function startRowTokenRevalidation(deps?: RowTokenRevalidationDeps): () => void {
  const resolved: RowTokenRevalidationDeps = deps ?? {
    target: window,
    auth: authService,
    c2: sharedC2Auth(),
    strava: sharedStravaAuth(),
  };
  const onStarted = (event: Event): void => {
    if (isGuestRow(event) || !resolved.auth.isAuthenticated) return;
    void resolved.auth.revalidateAccessToken().catch(() => false);
    void resolved.c2.revalidate().catch(() => false);
    void runEither(resolved.strava.revalidate());
  };
  resolved.target.addEventListener(ROW_STARTED_EVENT, onStarted);
  return () => resolved.target.removeEventListener(ROW_STARTED_EVENT, onStarted);
}
