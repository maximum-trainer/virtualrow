// #438 AC7 (FR7) — with the live-rowers Worker out of reach at the network
// layer, a signed-in row with live rowers on finishes and saves exactly the
// session it saves with live rowers off. One offline mark shows on the HUD,
// and the rower can dismiss it.
//
// The Worker URL is a spec-only host (`window.__TEST_PRESENCE_BASE_URL`,
// `.invalid`, so no name lookup can answer it): every socket the app opens
// to it fails in the network stack, and the publisher's tagged
// `PresenceOffline` turns into the HUD's "Reconnecting..." mark.
//
// The two rows are made identical as in lake-offline.spec.ts: the page clock
// is pinned and moved once, by the time rowed, before the reading that
// crosses the 1,000 m target; both rows get the same PM5 frames. Nothing in
// the saved JSON is normalised.
//
// A GPU check: the row page publishes from the engine's frame loop, so
// without a hardware WebGPU adapter nothing connects and the spec skips (CI).
// Run it on the laptop with
//   PW_LOCAL_CHROME=<chrome.exe> VISUAL_HEADFUL=1 npx playwright test \
//     --config=playwright/playwright.config.ts --project=default presence-offline
import { test, expect, type Browser, type Page } from '../fixtures/crash-watch';
import * as fs from 'fs';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { installRideHarness, pinGpuGovernor, pinTier, waitForRideOutcome } from './helpers/engineRide';
import { simPortsForWorker } from '../utils/simPorts';
import { isOverpassUrl } from './helpers/overpass';
import { openDevices, closeDevices } from '../utils/devices';

test.use({
  headless: process.env['VISUAL_HEADFUL'] === '1' ? false : undefined,
  launchOptions: {
    ...(process.env['PW_LOCAL_CHROME'] ? { executablePath: process.env['PW_LOCAL_CHROME'] } : {}),
    args: [
      '--enable-unsafe-webgpu',
      '--no-sandbox',
      '--disable-dev-shm-usage',
      ...(process.platform === 'linux' ? ['--enable-features=Vulkan', '--use-angle=vulkan'] : []),
    ],
  },
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const mockBluetoothPath = path.resolve(__dirname, '../mock-bluetooth.js');
const COURSE = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, '../../src/__tests__/fixtures/rownative/1.json'), 'utf8'),
) as { id: string; name: string; country: string; distance_m: number; status: string };

const ATHLETE = { id: 'i12345', name: 'Test Athlete', email: 'athlete@example.com' };
const SESSIONS_KEY = `virtualrow:sessions:${ATHLETE.id}`;
const PINNED_TIME = new Date('2026-06-01T07:00:00Z');
const BLOCKED_WORKER = 'https://presence-worker.invalid';
const TARGET_METRES = 1000;
const FRAME_SECONDS = 10;
const METRES_PER_SECOND = 4;

interface Row {
  saved: string;
  streams: string;
  sockets: number;
  marks: number;
  dismissed: boolean;
}

async function open(page: Page, presence: boolean, row: Row): Promise<void> {
  await installRideHarness(page);
  await pinGpuGovernor(page);
  await pinTier(page, 'medium');
  await page.addInitScript({ content: fs.readFileSync(mockBluetoothPath, 'utf8') });
  await page.addInitScript(
    ({ athlete, presence, worker, target }) => {
      window.__AUTH_USER = athlete;
      sessionStorage.setItem('vr_auth_user', JSON.stringify(athlete));
      sessionStorage.setItem('vr_auth_refresh_token', 'e2e-refresh-token');
      localStorage.setItem('virtualrow:ride-loop', JSON.stringify({ enabled: true, kind: 'distance', distanceMeters: target, timeSeconds: 1200 }));
      localStorage.setItem('virtualrow:presence-opt-in', presence ? 'true' : 'false');
      if (presence) (window as unknown as { __TEST_PRESENCE_BASE_URL?: string }).__TEST_PRESENCE_BASE_URL = worker;
      // A session takes a random id: the same sequence in both rows, so the
      // bytes can match. Nothing else in the row reads it.
      let n = 0;
      crypto.randomUUID = () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
    },
    { athlete: ATHLETE, presence, worker: BLOCKED_WORKER, target: TARGET_METRES },
  );
  await page.clock.setFixedTime(PINNED_TIME);
  await page.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'e2e-access-token', expires_in: 3600, token_type: 'Bearer', athlete_id: 12345 }),
    }),
  );
  page.on('websocket', (ws) => {
    if (ws.url().startsWith(BLOCKED_WORKER.replace('https', 'wss'))) row.sockets += 1;
  });
  // A signed-in rower's route: rownative course 1 from the recorded mirror,
  // with map data and elevation refused (the app falls back, as in
  // lake-offline.spec.ts), rowed to the seeded 1,000 m loop target.
  await page.route('**/rownative/courses/**/index.json', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify([{ id: COURSE.id, name: COURSE.name, country: COURSE.country, distance_m: COURSE.distance_m, status: COURSE.status }]),
    }),
  );
  await page.route(`**/rownative/courses/**/${COURSE.id}.json`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(COURSE) }),
  );
  await page.route((url) => isOverpassUrl(url), (route) => route.abort('internetdisconnected'));
  await page.route(/api\.opentopodata\.org/, (route) => route.abort('internetdisconnected'));
  await page.goto(`./?rownativeCourseId=${COURSE.id}`);
  await page.waitForSelector('.route-map-info-overlay h2', { timeout: 20_000 });
}

async function connectDevices(page: Page): Promise<void> {
  const connected = (name: string) =>
    page.waitForFunction((name) => {
      const containers = Array.from(document.querySelectorAll('.bluetooth-device-container'));
      const device = containers.find((c) => String(c.querySelector('.device-name')?.textContent).includes(name));
      return String(device?.querySelector('.device-status')?.textContent).includes('Connected');
    }, name, { timeout: 20_000 });
  await openDevices(page);
  await page.click('button:has-text("Connect rowing machine")');
  await connected('Concept2 PM5');
  await page.click('button:has-text("Connect HR Monitor")');
  await connected('Heart Rate Monitor');
  await closeDevices(page);
}

/** PM5 readings for `from`..`to` seconds of the erg's clock (wire format as pm5-base.js parses it). */
function sendReadings(page: Page, from: number, to: number) {
  return page.evaluate(
    async ({ from, to, frameSeconds, metresPerSecond }) => {
      type Characteristic = { _dispatch: (v: DataView) => void };
      const w = window as unknown as { __pm5CharGeneral?: Characteristic; __pm5CharAdditional?: Characteristic };
      for (let s = from; s <= to; s += frameSeconds) {
        const g = new Uint8Array(11);
        const cs = Math.round(s * 100);
        g[0] = cs & 0xff; g[1] = (cs >> 8) & 0xff; g[2] = (cs >> 16) & 0xff;
        const dm = Math.round(s * metresPerSecond * 10);
        g[3] = dm & 0xff; g[4] = (dm >> 8) & 0xff; g[5] = (dm >> 16) & 0xff;
        g[10] = 2;
        w.__pm5CharGeneral?._dispatch(new DataView(g.buffer));
        const a = new Uint8Array(11);
        a[0] = cs & 0xff; a[1] = (cs >> 8) & 0xff; a[2] = (cs >> 16) & 0xff;
        a[3] = 0xa0; a[4] = 0x0f; a[5] = 24; a[6] = 130;
        a[7] = 0xd4; a[8] = 0x30; a[9] = 0xd4; a[10] = 0x30;
        w.__pm5CharAdditional?._dispatch(new DataView(a.buffer));
        await new Promise((resolve) => setTimeout(resolve, 60));
      }
    },
    { from, to, frameSeconds: FRAME_SECONDS, metresPerSecond: METRES_PER_SECOND },
  );
}

/** Every stored stream record, as JSON. */
function readStreams(page: Page): Promise<string> {
  return page.evaluate(
    () =>
      new Promise<string>((resolve) => {
        const open = indexedDB.open('virtualrow:workout-streams');
        open.onerror = () => resolve('[]');
        open.onsuccess = () => {
          const db = open.result;
          if (!db.objectStoreNames.contains('streams')) return resolve('[]');
          const all = db.transaction('streams').objectStore('streams').getAll();
          all.onsuccess = () => resolve(JSON.stringify(all.result));
          all.onerror = () => resolve('[]');
        };
      }),
  );
}

async function row(page: Page, presence: boolean): Promise<Row | null> {
  const result: Row = { saved: '', streams: '', sockets: 0, marks: 0, dismissed: false };
  await open(page, presence, result);
  await connectDevices(page);
  await page.evaluate(() => {
    window.__VIRTUALROW_AUTO_FINISH = true;
  });
  await expect(page.locator('.btn-start-workout')).toBeEnabled({ timeout: 10_000 });
  await page.evaluate(() => (document.querySelector('.btn-start-workout') as HTMLButtonElement | null)?.click());
  await expect(page.locator('.activity-view')).toBeVisible({ timeout: 25_000 });
  if ((await waitForRideOutcome(page)) === 'fallback') return null;

  const lastSeconds = Math.ceil((TARGET_METRES * 1.01) / METRES_PER_SECOND / FRAME_SECONDS) * FRAME_SECONDS;
  const half = Math.floor(lastSeconds / 2 / FRAME_SECONDS) * FRAME_SECONDS;
  await sendReadings(page, 0, half);
  const mark = page.getByTestId('row-hud-presence');
  if (presence) {
    // The Worker can't be reached: one offline mark, which the rower dismisses.
    await expect.poll(() => result.sockets, { message: 'the app never tried the Worker', timeout: 20_000 }).toBeGreaterThan(0);
    await expect(mark).toHaveText(/Reconnecting/, { timeout: 20_000 });
    result.marks = await mark.count();
    await page.getByTestId('row-hud-presence-dismiss').click();
    await expect(mark).toHaveCount(0);
  } else {
    await expect(mark).toHaveCount(0);
  }
  await sendReadings(page, half + FRAME_SECONDS, lastSeconds - FRAME_SECONDS);
  // Still offline and still trying, the mark stays dismissed.
  result.dismissed = presence ? (await mark.count()) === 0 : false;
  await page.clock.setFixedTime(PINNED_TIME.getTime() + lastSeconds * 1000);
  await sendReadings(page, lastSeconds, lastSeconds);

  await expect(page.getByTestId('finish-banner')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.session-summary-modal')).toBeVisible({ timeout: 20_000 });
  result.saved = await page.evaluate((key) => localStorage.getItem(key) ?? '', SESSIONS_KEY);
  // The row's streams (#1131): the 1 Hz samples, splits and heart rate, in IndexedDB.
  await expect.poll(() => readStreams(page), { timeout: 15_000 }).not.toBe('[]');
  result.streams = await readStreams(page);
  return result;
}

async function inFreshContext<T>(browser: Browser, parallelIndex: number, run: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL });
  try {
    const page = await context.newPage();
    await page.addInitScript((ports) => {
      (window as unknown as { __SIM_PORTS?: unknown }).__SIM_PORTS = ports;
    }, simPortsForWorker(parallelIndex));
    return await run(page);
  } finally {
    await context.close();
  }
}

test('#438 AC7 — Worker unreachable: the row finishes, saves the same bytes as with live rowers off, one dismissible offline mark', async ({ page, browser }, testInfo) => {
  test.slow();
  const offline = await row(page, true);
  test.skip(offline === null, 'no hardware WebGPU adapter: the row page publishes from the engine loop (laptop check)');
  const off = await inFreshContext(browser, testInfo.parallelIndex, (fresh) => row(fresh, false));
  expect(off).not.toBeNull();

  expect(offline!.sockets, 'sockets tried against the blocked Worker').toBeGreaterThan(0);
  expect(offline!.marks, 'offline marks on the HUD').toBe(1);
  expect(offline!.dismissed, 'the dismissed mark came back while still offline').toBe(true);
  expect(off!.sockets).toBe(0);

  const sessions = JSON.parse(offline!.saved) as Array<{ distance: number; samples: unknown[] }>;
  expect(sessions, 'exactly one row was kept').toHaveLength(1);
  expect(sessions[0]!.distance).toBeGreaterThanOrEqual(TARGET_METRES);
  // FR7: byte for byte.
  expect(offline!.saved).toBe(off!.saved);
  expect(offline!.streams).toBe(off!.streams);
});
