// #1495 AC4 — live rowers against the real dev Worker with a signed-in
// intervals.icu account: a row on /virtualrow/dev/ opens the Worker's
// presence socket with the account's bearer, the Worker's RouteRoom answers
// with a roster, and the HUD shows "Live" with no "unavailable", connecting
// or reconnecting state.
//
// One account, by the maintainer's choice (17 Dec 2026): there is no second test
// account, and the Worker keys a rower by account (a second socket for the
// same account replaces the first), so two windows on one account cannot see
// each other. "Two rowers see each other" is covered by
// presence-two-rowers.spec.ts (two tabs, the same room rules run locally).
//
// Opt-in and laptop-only (the presence publisher runs in the engine's frame
// loop, which needs a hardware WebGPU adapter; signing in needs a person the
// first time):
//
//   PRESENCE_LIVE_CHECK=1 BASE_URL=https://maximum-trainer.github.io/virtualrow/dev/ \
//     npx playwright test --config=playwright/playwright.config.ts --project=default presence-live-dev
//
// The browser keeps its profile under ~/.virtualrow-e2e/presence-a (override
// the root with PRESENCE_PROFILE_DIR), so the intervals.icu session survives
// between runs. On the first run the window waits up to 5 minutes on the
// sign-in. PRESENCE_BROWSER picks another Playwright channel (default chrome).
//
// No token or password is stored by the spec or read from the environment.
import os from 'node:os';
import path from 'node:path';
import { chromium, test, expect, type Page, type WebSocket } from '../fixtures/crash-watch';
import { forceRender, installRideHarness, pinGpuGovernor, pinTier, startDemoRide, waitForRideOutcome } from './helpers/engineRide';

const BASE_URL = process.env['BASE_URL'] ?? '';
const LIVE = process.env['PRESENCE_LIVE_CHECK'] === '1';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const PROFILE_ROOT = process.env['PRESENCE_PROFILE_DIR'] ?? path.join(os.homedir(), '.virtualrow-e2e');
const PRESENCE_SOCKET = '/api/presence/ws/';
/** VirtualRow's intervals.icu OAuth client (authService.ts). */
const INTERVALS_CLIENT_ID = '463';
/** A real rownative course (not the demo) to import into an empty library. */
const IMPORT_COURSE_ID = process.env['PRESENCE_COURSE_ID'] ?? '61';

interface SocketLog {
  readonly url: string;
  readonly frames: string[];
  closed: boolean;
  error: string | null;
}

// A retry would only open a fresh window and wait on a sign-in again.
test.describe.configure({ retries: 0 });

/** Sign in for real, waiting on a person at intervals.icu the first time. */
const signIn = async (page: Page): Promise<string> => {
  await page.goto('./');
  const signedIn = page.locator('.auth-user-menu');
  const signInButton = page.locator('.auth-button--signin');
  await expect(signedIn.or(signInButton)).toBeVisible({ timeout: 30_000 });
  if (!(await signedIn.isVisible())) {
    console.log('Sign in with the test account in the window if asked (up to 5 min).');
    await signInButton.click();
    // intervals.icu asks "Connect with VirtualRow?" on most runs even for an
    // account that already approved it. Press its OK (maintainer, 18 Dec 2026), but
    // only on intervals.icu's own authorize page for VirtualRow's client.
    // Logging in, if intervals.icu asks for that, stays with the person.
    const deadline = Date.now() + SIGN_IN_TIMEOUT_MS;
    while (!page.url().startsWith(BASE_URL)) {
      if (Date.now() > deadline) throw new Error(`sign-in did not return to ${BASE_URL} within 5 min (at ${page.url()})`);
      const url = new URL(page.url());
      const consent = page.getByRole('button', { name: /^ok$/i });
      if (
        url.host === 'intervals.icu' &&
        url.pathname === '/oauth/authorize' &&
        url.searchParams.get('client_id') === INTERVALS_CLIENT_ID &&
        (await consent.isVisible().catch(() => false))
      ) {
        console.log('Pressing OK on the intervals.icu consent page.');
        await consent.click();
      }
      await page.waitForTimeout(1_000);
    }
    await page.waitForLoadState('load');
  }
  await expect(signedIn).toBeVisible({ timeout: 30_000 });
  return ((await page.locator('.auth-user-trigger').getAttribute('aria-label')) ?? '').replace(/^Account menu for /, '');
};

/**
 * Pick a route on the Routes screen: the first one in the account's library,
 * or else import a rownative course (61) by its ID, as a rower would with
 * "Add a rownative course" (the import stays in the dev
 * library, so later runs skip it). Returns its title and leaves the page on
 * the Row screen with the route selected (no reload after an import: the
 * library is in memory only).
 */
const pickRoute = async (page: Page): Promise<string> => {
  // In-app, not page.goto: the access token lives in memory, and a reload on
  // /dev/ came back signed in but tokenless ("Sign in to row with others",
  // laptop run 9, 18 Dec 2026).
  await page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name: 'Routes' }).click();
  await page.waitForURL(/\/search\/?$/, { timeout: 30_000 });
  const own = page.getByTestId('route-item-title');
  const importBox = page.getByLabel('Rownative course ID or link');
  await expect(own.or(importBox).first()).toBeVisible({ timeout: 60_000 });
  // The library loads after the screen: give it a moment before importing.
  await own.first().waitFor({ timeout: 5_000 }).catch(() => undefined);
  if ((await own.count()) === 0) {
    // Not 142: that is the bundled Charles demo, which a signed-in athlete's
    // picker hides and deselects (#955 FR10/FR11; laptop runs 17-18 Dec).
    await importBox.fill(IMPORT_COURSE_ID);
    await importBox.press('Enter');
    // A finished import selects the course and jumps to the Row screen. The
    // library lives in memory only (routeService), so a reload would lose it:
    // stay in the app and take the selection the import made.
    await page.waitForURL((url) => !url.pathname.endsWith('/search') && !url.pathname.endsWith('/search/'), { timeout: 120_000 });
    const heading = page.locator('.route-map-info-overlay h2');
    await expect(heading).toBeVisible({ timeout: 60_000 });
    return (await heading.innerText()).trim();
  }
  const title = (await own.first().innerText()).trim();
  await own.first().click();
  await page.getByTestId('route-config-dialog-start').click();
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 60_000 });
  return title;
};

test('#1495 AC4 a signed-in row on /dev/ goes live through the dev Worker', async () => {
  test.skip(!LIVE, 'opt-in live check: set PRESENCE_LIVE_CHECK=1 (laptop, see the header)');
  test.skip(!/\/virtualrow\/dev\/$/.test(BASE_URL), 'BASE_URL must be the dev site, …/virtualrow/dev/');
  test.setTimeout(SIGN_IN_TIMEOUT_MS + 180_000);

  const context = await chromium.launchPersistentContext(path.join(PROFILE_ROOT, 'presence-a'), {
    channel: process.env['PRESENCE_BROWSER'] ?? 'chrome',
    headless: false,
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 720 },
    args: ['--enable-unsafe-webgpu'],
  });
  try {
    const page = context.pages()[0] ?? (await context.newPage());
    const sockets: SocketLog[] = [];
    page.on('websocket', (ws: WebSocket) => {
      const log: SocketLog = { url: ws.url(), frames: [], closed: false, error: null };
      sockets.push(log);
      ws.on('framereceived', (f) => {
        if (typeof f.payload === 'string') log.frames.push(f.payload);
      });
      ws.on('socketerror', (e) => {
        log.error = e;
      });
      ws.on('close', () => {
        log.closed = true;
      });
    });
    // Auth warnings (a failed silent refresh) explain a tokenless session.
    page.on('console', (msg) => {
      if (msg.text().includes('[AuthService]')) console.log(`app: ${msg.text()}`);
    });
    await installRideHarness(page);
    await pinGpuGovernor(page);
    await pinTier(page, 'medium');
    await page.addInitScript(() => localStorage.setItem('virtualrow:presence-opt-in', 'true'));

    console.log(`Signed in as: ${await signIn(page)}`);

    // A signed-in account has no route preselected (the Row tab shows "Pick a
    // route", and a ?rownativeCourseId= link did not select one on /dev/,
    // laptop run 17 Dec 2026), so pick one on the Routes screen as a rower
    // would, then start the simulated row from it.
    console.log(`Route: ${await pickRoute(page)}`);
    await startDemoRide(page, { inApp: true });
    test.skip((await waitForRideOutcome(page, 60_000)) !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');

    // Keep drawing so the row publishes its position.
    let on = true;
    const pumping = (async () => {
      while (on) {
        await forceRender(page).catch(() => undefined);
        await new Promise((r) => setTimeout(r, 100));
      }
    })();
    try {
      // The socket goes to the dev Worker (not a local room).
      const presence = () => sockets.find((s) => s.url.includes(PRESENCE_SOCKET));
      await expect.poll(() => presence()?.url ?? '', { timeout: 30_000 }).toContain(PRESENCE_SOCKET);
      const socket = presence();
      if (!socket) throw new Error('no presence socket');
      expect(new URL(socket.url).host, 'presence socket goes to the Worker, not the Pages host').not.toBe(new URL(BASE_URL).host);
      console.log(`Presence socket: ${socket.url}`);

      // The Worker's room answers: a roster frame arrives on that socket.
      await expect.poll(() => socket.frames.some((f) => f.includes('"roster"')), { timeout: 30_000, intervals: [500] }).toBe(true);

      // The HUD says "Live": no connecting, reconnecting or unavailable state.
      const mark = page.getByTestId('row-hud-presence');
      await expect(mark).toHaveAttribute('data-tone', 'live', { timeout: 15_000 });
      await expect(mark).toHaveText(/^Live/);
      await expect(page.getByText(/live rowers unavailable|Sign in to row with others/i)).toHaveCount(0);

      // It stays live: ten seconds on, the socket has neither errored nor closed.
      await page.waitForTimeout(10_000);
      await expect(mark).toHaveAttribute('data-tone', 'live');
      expect(socket.error, 'presence socket error').toBeNull();
      expect(socket.closed, 'presence socket closed').toBe(false);
      console.log(`HUD mark: ${await mark.innerText()}; frames received: ${socket.frames.length}`);
    } finally {
      on = false;
      await pumping;
    }
  } finally {
    await context.close().catch(() => undefined);
  }
});
