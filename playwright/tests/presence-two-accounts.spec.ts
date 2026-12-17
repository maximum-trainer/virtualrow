// #1495 AC4 — live rowers against the real dev Worker: two intervals.icu test
// accounts, signed in from two different browsers (Chrome and Edge), row the
// same route on /virtualrow/dev/ and each sees the other.
//
// Unlike presence-two-rowers.spec.ts (one browser, the local presence room),
// nothing here is faked on the presence path: each browser signs in for real,
// opens a socket to the dev Worker's /api/presence/ws/<route> with its own
// bearer, and the Worker's RouteRoom relays positions between them. Only the
// rowing machine is simulated (the PM5 simulator the demo row starts).
//
// Opt-in and laptop-only (boats are placed by the engine, which needs a
// hardware WebGPU adapter; signing in needs a person the first time):
//
//   PRESENCE_LIVE_CHECK=1 BASE_URL=https://maximum-trainer.github.io/virtualrow/dev/ \
//     npx playwright test --config=playwright/playwright.config.ts --project=default presence-two-accounts
//
// Each browser keeps its own profile under ~/.virtualrow-e2e/ (override with
// PRESENCE_PROFILE_DIR), so the intervals.icu session survives between runs.
// On the first run each window waits up to 5 minutes on the sign-in: sign in
// with test account A in Chrome and test account B in Edge. Later runs pass
// through intervals.icu's authorize page on their own once it is approved.
// PRESENCE_BROWSER_A / PRESENCE_BROWSER_B pick other Playwright channels.
//
// No token or password is stored by the spec or read from the environment.
import os from 'node:os';
import path from 'node:path';
import { chromium, test, expect, type BrowserContext, type Page, type WebSocket } from '../fixtures/crash-watch';
import { forceRender, installRideHarness, pinGpuGovernor, pinTier, startDemoRide, waitForRideOutcome } from './helpers/engineRide';

const BASE_URL = process.env['BASE_URL'] ?? '';
const LIVE = process.env['PRESENCE_LIVE_CHECK'] === '1';
const SIGN_IN_TIMEOUT_MS = 5 * 60_000;
const PROFILE_ROOT = process.env['PRESENCE_PROFILE_DIR'] ?? path.join(os.homedir(), '.virtualrow-e2e');

interface Rower {
  readonly label: string;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly sockets: string[];
}

interface Fleet {
  members: { id: string; distanceMeters: number }[];
}

const openRower = async (label: string, channel: string): Promise<Rower> => {
  const context = await chromium.launchPersistentContext(path.join(PROFILE_ROOT, `presence-${label}`), {
    channel,
    headless: false,
    baseURL: BASE_URL,
    viewport: { width: 1280, height: 720 },
    args: [
      '--enable-unsafe-webgpu',
      // Both windows row at once: keep the one behind drawing.
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
    ],
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const sockets: string[] = [];
  page.on('websocket', (ws: WebSocket) => sockets.push(ws.url()));
  await installRideHarness(page);
  await pinGpuGovernor(page);
  await pinTier(page, 'medium');
  await page.addInitScript(() => localStorage.setItem('virtualrow:presence-opt-in', 'true'));
  return { label, context, page, sockets };
};

/** Sign in for real, waiting on a person at intervals.icu the first time. */
const signIn = async ({ label, page }: Rower): Promise<string> => {
  await page.goto('./');
  const signedIn = page.locator('.auth-user-menu');
  const signInButton = page.locator('.auth-button--signin');
  await expect(signedIn.or(signInButton)).toBeVisible({ timeout: 30_000 });
  if (!(await signedIn.isVisible())) {
    console.log(`[${label}] Sign in with this browser's test account in the window (up to 5 min).`);
    await signInButton.click();
    await page.waitForURL((url) => url.href.startsWith(BASE_URL), { timeout: SIGN_IN_TIMEOUT_MS });
  }
  await expect(signedIn).toBeVisible({ timeout: 30_000 });
  return ((await page.locator('.auth-user-trigger').getAttribute('aria-label')) ?? '').replace(/^Account menu for /, '');
};

/** Draw a frame (publishing this rower's position) and read what it drew. */
const look = (page: Page) =>
  forceRender(page).then(() =>
    page.evaluate(() => {
      const w = window as unknown as {
        __ROWER3D_REMOTE_FLEET?: Fleet;
        __ROWER3D_BOAT?: { distanceMeters: number };
      };
      return {
        own: w.__ROWER3D_BOAT?.distanceMeters ?? null,
        remote: (w.__ROWER3D_REMOTE_FLEET?.members ?? []).map((m) => m.distanceMeters),
      };
    }),
  );

/** Keep both windows drawing (so both publish) while the checks poll. */
const pump = (pages: readonly Page[]) => {
  let on = true;
  const loop = async () => {
    while (on) {
      await Promise.all(pages.map((p) => (p.isClosed() ? undefined : forceRender(p).catch(() => undefined))));
      await new Promise((r) => setTimeout(r, 100));
    }
  };
  const done = loop();
  return () => {
    on = false;
    return done;
  };
};

// A retry would only open fresh windows and wait on a sign-in again.
test.describe.configure({ retries: 0 });

test('#1495 AC4 two signed-in test accounts in two browsers see each other on /dev/', async () => {
  test.skip(!LIVE, 'opt-in live check: set PRESENCE_LIVE_CHECK=1 (laptop, see the header)');
  test.skip(!/\/virtualrow\/dev\/$/.test(BASE_URL), 'BASE_URL must be the dev site, …/virtualrow/dev/');
  test.setTimeout(2 * SIGN_IN_TIMEOUT_MS + 240_000);

  const a = await openRower('a', process.env['PRESENCE_BROWSER_A'] ?? 'chrome');
  const b = await openRower('b', process.env['PRESENCE_BROWSER_B'] ?? 'msedge');
  try {
    // Two accounts, not one account twice: the Worker hashes the athlete id
    // into the playerId, so one account in both windows would be one rower.
    const [nameA, nameB] = [await signIn(a), await signIn(b)];
    expect(nameA, 'browser A and B must be signed in as different test accounts').not.toBe(nameB);

    await startDemoRide(a.page);
    test.skip((await waitForRideOutcome(a.page, 60_000)) !== 'ready', 'needs a hardware WebGPU adapter (laptop GPU check)');
    await startDemoRide(b.page);
    expect(await waitForRideOutcome(b.page, 60_000)).toBe('ready');

    const stop = pump([a.page, b.page]);
    try {
      // Each window draws exactly one remote boat: the other account.
      await expect.poll(async () => (await look(a.page)).remote.length, { timeout: 30_000, intervals: [250, 500] }).toBe(1);
      await expect.poll(async () => (await look(b.page)).remote.length, { timeout: 10_000, intervals: [250, 500] }).toBe(1);

      // It went through the dev Worker, not a local room.
      for (const r of [a, b]) {
        expect(r.sockets.some((u) => u.includes('/api/presence/ws/')), `${r.label} opened a Worker presence socket: ${r.sockets.join(', ')}`).toBe(true);
      }

      // Drawn where the other boat is (generous: two networks, two clocks).
      await expect
        .poll(
          async () => {
            const [sa, sb] = await Promise.all([look(a.page), look(b.page)]);
            return Math.max(Math.abs((sa.remote[0] ?? -1e9) - (sb.own ?? 0)), Math.abs((sb.remote[0] ?? -1e9) - (sa.own ?? 0)));
          },
          { timeout: 10_000, intervals: [500] },
        )
        .toBeLessThanOrEqual(10);

      // The HUD counts the other rower with no "unavailable" state, and the list names them.
      for (const [r, other] of [[a, nameB], [b, nameA]] as const) {
        await expect(r.page.getByTestId('live-rowers-tile')).toHaveText(/On this route: 1/, { timeout: 10_000 });
        await expect(r.page.getByText(/live rowers unavailable/i)).toHaveCount(0);
        await r.page.getByTestId('live-rowers-tile').click();
        await expect(r.page.getByTestId('live-rowers-row')).toHaveCount(1);
        console.log(`[${r.label}] sees: ${await r.page.getByTestId('live-rowers-row').innerText()} (other account: ${other})`);
      }

      // One leaves: its boat goes from the other window.
      await a.context.close();
      await expect.poll(async () => (await look(b.page)).remote.length, { timeout: 15_000, intervals: [250, 500] }).toBe(0);
    } finally {
      await stop();
    }
  } finally {
    await a.context.close().catch(() => undefined);
    await b.context.close().catch(() => undefined);
  }
});
