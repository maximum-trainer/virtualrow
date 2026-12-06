/**
 * Deployment smoke: a signed-in user can load the app and open the routes
 * screen without error.
 *
 * Runs against a local server by default (playwright.config.ts's BASE_URL),
 * but is designed to also run against the two deployed trees — set
 * `BASE_URL=https://maximum-trainer.github.io/virtualrow/app/` for production
 * or `.../virtualrow/dev/` for dev. The test uses only production-safe seams:
 *  - Seeds `vr_auth_user` + `vr_auth_refresh_token` in sessionStorage (what
 *    `AuthService.restoreSession` reads on construction).
 *  - Stubs the intervals.icu token proxy URL so the silent refresh completes
 *    with a fake access token.
 *
 * No `__PLAYWRIGHT_TESTING` seam, no `?review=1`, no mocked Bluetooth, so the
 * production bundle check (`scripts/check-prod-bundle.mjs`) can't strip it.
 */

import { test, expect, type Page } from '../fixtures/crash-watch';

/**
 * The intervals.icu token proxy. `getTokenProxyUrl` builds
 * `<worker>/proxy/api/oauth/token?client_id=<id>`; we match any host and query
 * so the stub works for production (`virtualrow-api`), dev (`virtualrow-api-dev`)
 * and any local override. (#1047)
 */
const TOKEN_PROXY_URL = '**/proxy/api/oauth/token**';

/** The athlete the smoke test signs in as. */
const SMOKE_ATHLETE = {
  id: 'i999999',
  name: 'Smoke Athlete',
  email: 'smoke@virtualrow.test',
} as const;

async function signInAsSmokeAthlete(page: Page): Promise<void> {
  // Seed the user before the app's code runs. `AuthService.restoreSession`
  // reads `vr_auth_user` synchronously in the constructor; the refresh token
  // drives the silent `refreshAccessToken()` that follows.
  await page.addInitScript(({ user }) => {
    sessionStorage.setItem('vr_auth_user', JSON.stringify(user));
    sessionStorage.setItem('vr_auth_refresh_token', 'smoke-refresh-token');
  }, { user: SMOKE_ATHLETE });

  // Stub the token proxy so `refreshAccessToken()` completes. Any client_id,
  // any host — the deployed sites hit different workers.
  await page.route(TOKEN_PROXY_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'smoke-access-token',
        refresh_token: 'smoke-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        athlete_id: 999999,
      }),
    }),
  );
}

test.describe('signed-in deployment smoke', () => {
  test('header greets a signed-in user on the home page', async ({ page }) => {
    await signInAsSmokeAthlete(page);

    await page.goto('./');
    await page.waitForSelector('.app-header', { timeout: 15_000 });

    // The signed-in branch of AuthButton.svelte renders the user menu
    // trigger with their display name; the signed-out branch renders
    // `.auth-button--signin`. Either confirms the page mounted, but only
    // the first confirms the session was restored from sessionStorage.
    const userMenu = page.locator('.auth-user-trigger');
    await expect(userMenu).toBeVisible({ timeout: 15_000 });
    await expect(userMenu.locator('.auth-display-name')).toHaveText(SMOKE_ATHLETE.name);

    // The sign-in button must not be showing: it would mean the restore path
    // never set `currentUser` and the token stub never fired.
    await expect(page.locator('.auth-button--signin')).toHaveCount(0);
  });

  test('routes page loads the catalogue drawer and overview map', async ({ page }) => {
    await signInAsSmokeAthlete(page);

    await page.goto('./search');

    // The search page ships two sentinels the test harness cares about:
    //  - `routes-list-title` (always rendered in the drawer, shows "My
    //    routes" when signed-in and no map view is zoomed).
    //  - `route-overview-section` (the MapLibre overview container).
    await expect(page.getByTestId('routes-list-title')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('route-overview-section')).toBeVisible({ timeout: 20_000 });

    // Signed-in catalogue header: either the resting copy ("My routes") or
    // the map-in-view read ("Routes in this area (N)"). A guest sees the
    // same header, so this isn't a signed-in check on its own — the
    // rownative-import region below is.
    await expect(page.getByTestId('routes-list-title')).toHaveText(
      /My routes|Routes in this area/,
      { timeout: 5_000 },
    );

    // The rownative import block only renders for `showAuthFeatures`, so its
    // presence is a second, independent read of the signed-in state — guests
    // see the sign-in-first hint instead of the import region.
    await expect(
      page.getByRole('region', { name: /Rownative course import/i }),
    ).toBeVisible();
  });
});
