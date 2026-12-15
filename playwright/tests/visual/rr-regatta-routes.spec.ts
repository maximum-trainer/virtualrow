// A regatta through the real sign-in → Routes → Race lobby journey, on two
// imported rownative courses (Lake Quinsigamond, Hamburg Alster), against a
// local Worker (wrangler dev --local, local D1 + Durable Objects) with local
// test sign-ins. The opponents are scripts/race-bots.mjs: Node crews signed in
// as other athletes that join through the races API, report ready and send
// monitor readings like a real crew's app.
//
// A laptop GPU check, never CI: skipped unless RACE_LOCAL_WORKER=1, which only
// `npm run race:local -- --spec` sets after it has the Worker and the app up
// (docs/races.md). Shots go to RR_OUT (default tmp/rr-shots/, ignored by git),
// not test-results/, which Playwright empties at the start of every run.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect, type Page } from '../../fixtures/crash-watch';
import { installRideHarness, pinGpuGovernor, pinTier, waitForRideOutcome, forceRender } from '../helpers/engineRide';
import { BOTS, localTestToken, startBot } from '../../../scripts/race-bots.mjs';

test.skip(process.env['RACE_LOCAL_WORKER'] !== '1', 'needs the local Worker: npm run race:local -- --spec');

test.use({
  channel: 'chrome',
  headless: false,
  launchOptions: {
    ...(process.env.PW_LOCAL_CHROME ? { executablePath: process.env.PW_LOCAL_CHROME } : {}),
    args: ['--enable-unsafe-webgpu', '--no-sandbox', '--disable-dev-shm-usage'],
  },
  viewport: null,
});

const API = process.env['RR_API'] ?? 'http://127.0.0.1:8787';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = process.env['RR_OUT'] ?? path.join(ROOT, 'tmp', 'rr-shots', 'regatta');
const rownativeCourse = (id: string): string =>
  fs.readFileSync(path.join(ROOT, 'src/__tests__/fixtures/rownative', `${id}.json`), 'utf8');
const token = localTestToken;

const HOST = { id: 'host1', name: 'Dan Host' };

type Bot = Awaited<ReturnType<typeof startBot>>;

async function signInAsHost(page: Page): Promise<void> {
  await page.addInitScript(({ user }) => {
    sessionStorage.setItem('vr_auth_user', JSON.stringify(user));
    sessionStorage.setItem('vr_auth_refresh_token', 'e2e-refresh-token');
  }, { user: { id: HOST.id, name: HOST.name, email: 'host@virtualrow.test' } });
  await page.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ access_token: token(HOST.id, HOST.name), refresh_token: 'e2e-refresh-token', expires_in: 3600, token_type: 'Bearer', athlete_id: 1 }),
    }),
  );
}

const COURSES = [
  { id: '1', label: 'quinsigamond' },
  { id: '124', label: 'hamburg' },
];

for (const course of COURSES) {
  test(`regatta via sign-in and the race lobby on rownative ${course.id} (${course.label})`, async ({ page }) => {
    test.setTimeout(480_000);
    const dir = `${OUT}/${course.label}`;
    fs.mkdirSync(dir, { recursive: true });
    const bots: Bot[] = [];
    const shot = async (label: string) => {
      await page.screenshot({ path: `${dir}/${label}.jpg`, type: 'jpeg', quality: 72 });
      const info = await page.evaluate(() => ({
        url: location.pathname + location.search,
        call: document.querySelector('[data-testid="race-call"]')?.textContent ?? null,
        light: document.querySelector('[data-testid="race-light"]')?.getAttribute('data-light') ?? null,
        standings: [...document.querySelectorAll('[data-testid="race-standing"]')].map((e) => e.textContent?.trim()),
      }));
      fs.writeFileSync(`${dir}/${label}.json`, JSON.stringify(info, null, 1));
      return info;
    };

    await page.setViewportSize({ width: 1600, height: 900 });
    // The mock PM5 and the demo button a signed-in rower gets under the test seam.
    await installRideHarness(page);
    await pinGpuGovernor(page);
    await pinTier(page, 'medium');
    await page.addInitScript(() => localStorage.setItem('virtualrow:camera-view', 'high'));
    await signInAsHost(page);
    await page.route(`**/rownative/courses/**/${course.id}.json`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: rownativeCourse(course.id) }),
    );
    await page.route('**/rownative.icu/api/**', (route) => route.abort());

    try {
      // 1. Signed in: the header greets the host.
      await page.goto('./');
      await expect(page.locator('.auth-user-trigger .auth-display-name')).toHaveText(HOST.name, { timeout: 20_000 });

      // 2. Routes: import the course and select it.
      await page.getByRole('button', { name: 'Routes', exact: true }).click();
      await page.getByLabel('Rownative course import').waitFor({ state: 'visible' });
      await page.getByLabel('Rownative course ID or link').fill(course.id);
      await page.getByRole('button', { name: /^Import$/ }).click();
      await expect(page.locator('.route-map-info-overlay h2')).toBeVisible({ timeout: 60_000 });
      await shot('00-route');

      // 3. Race lobby: create a 500 m regatta on the selected course.
      await page.getByRole('link', { name: 'Race', exact: true }).or(page.getByRole('button', { name: 'Race', exact: true })).first().click();
      await expect(page.getByTestId('race-create')).toBeVisible({ timeout: 20_000 });
      await expect(page.getByTestId('race-route')).not.toBeEmpty();
      await page.getByTestId('race-kind-regatta').check();
      await page.getByTestId('race-distance').fill('500');
      if (await page.getByTestId('race-too-long').isVisible().catch(() => false)) await page.getByTestId('race-use-route-length').click();
      await shot('01-lobby-create');
      const created = page.waitForResponse((r) => r.request().method() === 'POST' && /\/api\/races$/.test(new URL(r.url()).pathname), { timeout: 20_000 });
      await page.getByTestId('race-create-submit').click();
      const createdRes = await created;
      expect(createdRes.status()).toBe(201);
      const raceId = ((await createdRes.json()) as { id?: string; race?: { id: string } }).id ?? ((await createdRes.json()) as { race: { id: string } }).race.id;
      expect(raceId).toBeTruthy();
      await expect(page.getByTestId('race-join')).toBeVisible({ timeout: 15_000 });

      // 4. The host joins, then the other crews join from their own sign-ins.
      if (await page.getByTestId('race-join').isVisible().catch(() => false)) await page.getByTestId('race-join-submit').click();
      await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(1, { timeout: 15_000 });
      const race = (await (await fetch(`${API}/api/races/${raceId}`, { headers: { Authorization: `Bearer ${token(HOST.id, HOST.name)}` } })).json()) as { maxCrews?: number | null; distanceM: number };
      const room = Math.min(BOTS.length, (race.maxCrews ?? 6) - 1);
      for (const b of BOTS.slice(0, room)) bots.push(await startBot(raceId, b, race.distanceM, { api: API }));
      await expect(page.getByTestId('race-entries').locator('li')).toHaveCount(room + 1, { timeout: 20_000 });
      // Every bot connected and ready; only the host (still in the lobby) is not.
      await expect(page.getByTestId('race-not-ready')).toHaveText(new RegExp(`Not ready: ${HOST.name} \\(you\\)\\.`), { timeout: 30_000 });
      await shot('02-lobby-entries');

      // 5. "Go to the start": the host goes to the water and rows the demo.
      await page.getByTestId('race-go-to-start').click();
      await page.waitForSelector('.btn-try-demo', { timeout: 20_000 });
      await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLButtonElement | null)?.click());
      const startNow = page.getByRole('button', { name: 'Start now with simple scenery' });
      if (await startNow.isVisible().catch(() => false)) await startNow.click();
      await page.waitForURL(/\/row(\/)?$/, { timeout: 20_000 });
      expect(await waitForRideOutcome(page, 90_000)).toBe('ready');

      // On the water the host is ready; all six are, and the host starts from the HUD.
      await expect(page.getByTestId('race-start-panel')).toBeVisible({ timeout: 30_000 });
      await expect(page.getByTestId('race-hud-start')).toBeEnabled({ timeout: 60_000 });
      await expect(page.getByTestId('race-hud-not-ready')).toHaveCount(0, { timeout: 60_000 });
      await forceRender(page);
      await shot('03-on-the-start');
      await page.getByTestId('race-hud-start').click();

      // 6. The start sequence, every 1.5 s until "Go" has passed (lights, stake-boats).
      let n = 4;
      // "Go to the start" (10 s) → "Attention" (red light) → "Go!" (green light).
      const startDeadline = Date.now() + 45_000;
      let sawGo = 0;
      while (Date.now() < startDeadline && sawGo < 2) {
        for (let i = 0; i < 2; i += 1) await forceRender(page);
        const info = await shot(`${String(n).padStart(2, '0')}-start`);
        n += 1;
        if (info.light === 'green' || (info.call !== null && /^Go!/.test(info.call))) sawGo += 1;
        await page.waitForTimeout(1_000);
      }
      // 7. Down the course and over the line.
      for (let s = 1; s <= 10; s += 1) {
        await page.waitForTimeout(15_000);
        for (let i = 0; i < 4; i += 1) {
          await forceRender(page);
          await page.waitForTimeout(150);
        }
        await shot(`${String(n).padStart(2, '0')}-t${s * 15}s`);
        n += 1;
      }
    } finally {
      for (const b of bots) b.stop();
      fs.writeFileSync(`${dir}/bots.log`, bots.map((b, i) => `${BOTS[i]!.name}: ${b.log.join('\n  ')}`).join('\n'));
    }
  });
}
