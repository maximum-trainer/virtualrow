/**
 * A signed-in rower with no route chosen goes to the Routes map rather than
 * the near-empty "Pick a route" page, both straight after sign-in and on any
 * later visit to the Row screen without a route.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { landingRedirect, type LandingInputs } from '../lib/ui/landingRedirect';

const BASE = '/virtualrow/app';
const SEARCH = `${BASE}/search`;

const home = (over: Partial<LandingInputs> = {}): LandingInputs => ({
  base: BASE,
  pathname: `${BASE}/`,
  authLoading: false,
  signedIn: true,
  returnTo: null,
  routesLoaded: true,
  hasSelectedRoute: false,
  deepLinkPending: false,
  ...over,
});

describe('landingRedirect — after sign-in', () => {
  it('sends a sign-in that started on the Row screen to the route map', () => {
    expect(landingRedirect(home({ returnTo: `${BASE}/` }))).toEqual({ to: SEARCH, clearReturn: true });
    expect(landingRedirect(home({ returnTo: BASE }))).toEqual({ to: SEARCH, clearReturn: true });
  });

  it('still goes back to any other page the rower signed in from', () => {
    expect(landingRedirect(home({ returnTo: `${BASE}/race?id=abc` }))).toEqual({
      to: `${BASE}/race?id=abc`,
      clearReturn: true,
    });
  });

  it('goes to the route map when the sign-in had no page to return to', () => {
    expect(landingRedirect(home())).toEqual({ to: SEARCH, clearReturn: false });
  });

  it('lets a deep-linked course land on the Row screen instead', () => {
    expect(landingRedirect(home({ returnTo: `${BASE}/`, deepLinkPending: true }))).toEqual({
      to: `${BASE}/`,
      clearReturn: true,
    });
    expect(landingRedirect(home({ deepLinkPending: true }))).toBeNull();
  });

  it('waits while sign-in is still completing', () => {
    expect(landingRedirect(home({ authLoading: true, returnTo: `${BASE}/` }))).toBeNull();
  });
});

describe('landingRedirect — the Row screen with no route', () => {
  it('leaves a guest, a chosen route and other screens alone', () => {
    expect(landingRedirect(home({ signedIn: false }))).toBeNull();
    expect(landingRedirect(home({ hasSelectedRoute: true }))).toBeNull();
    expect(landingRedirect(home({ pathname: `${BASE}/profile` }))).toBeNull();
    expect(landingRedirect(home({ pathname: SEARCH }))).toBeNull();
  });

  it('waits for the route catalogue', () => {
    expect(landingRedirect(home({ routesLoaded: false }))).toBeNull();
  });

  it('never stays on the Row screen signed in without a route once everything is ready (law)', () => {
    fc.assert(
      fc.property(fc.constantFrom(`${BASE}/`, BASE), (pathname) => {
        const r = landingRedirect(home({ pathname }));
        return r !== null && r.to === SEARCH;
      }),
    );
  });

  it('never redirects to the page it is already on (law)', () => {
    fc.assert(
      fc.property(
        fc.record({
          pathname: fc.constantFrom(`${BASE}/`, BASE, SEARCH, `${BASE}/race`, `${BASE}/profile`),
          authLoading: fc.boolean(),
          signedIn: fc.boolean(),
          routesLoaded: fc.boolean(),
          hasSelectedRoute: fc.boolean(),
          deepLinkPending: fc.boolean(),
        }),
        (over) => {
          const r = landingRedirect(home(over));
          return r === null || r.to !== over.pathname;
        },
      ),
    );
  });
});
