/**
 * Where the shell sends a rower once sign-in settles. Pure.
 *
 * A signed-in rower with no route chosen goes to the Routes screen, whose map
 * is where a course is picked, rather than the Row screen's near-empty "Pick a
 * route" page. That covers the landing straight after sign-in (the OAuth
 * callback returns to the app root) and any later visit to the Row screen
 * without a route. A sign-in that started on another page still goes back
 * there (#1515 UX-07 FR2), and a deep-linked course lands on the Row screen.
 */
export interface LandingInputs {
  readonly base: string;
  /** The current page's pathname. */
  readonly pathname: string;
  readonly authLoading: boolean;
  readonly signedIn: boolean;
  /** The page the rower signed in from, once the callback has completed. */
  readonly returnTo: string | null;
  readonly routesLoaded: boolean;
  readonly hasSelectedRoute: boolean;
  /** A `?rownativeCourseId=` link is still importing; it selects its course. */
  readonly deepLinkPending: boolean;
}

export interface LandingRedirect {
  readonly to: string;
  /** True when this consumes {@link LandingInputs.returnTo}. */
  readonly clearReturn: boolean;
}

const isHome = (path: string, base: string): boolean => path === base || path === `${base}/`;

const pathOnly = (path: string): string => path.split(/[?#]/, 1)[0] ?? path;

export const landingRedirect = (i: LandingInputs): LandingRedirect | null => {
  if (i.authLoading) return null;
  const routeMap = `${i.base}/search`;

  if (i.returnTo !== null) {
    const backHome = isHome(pathOnly(i.returnTo), i.base);
    return { to: backHome && i.signedIn && !i.deepLinkPending ? routeMap : i.returnTo, clearReturn: true };
  }

  if (
    i.signedIn &&
    isHome(i.pathname, i.base) &&
    i.routesLoaded &&
    !i.hasSelectedRoute &&
    !i.deepLinkPending
  ) {
    return { to: routeMap, clearReturn: false };
  }
  return null;
};
