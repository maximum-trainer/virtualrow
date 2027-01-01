import { test, expect, type Page } from '../fixtures/crash-watch';
import { loadTestRoute } from './helpers/loadTestRoute';

/**
 * The signed-in regatta journey through the lobby (maintainer, 15 Dec 2026), on two
 * routes that are not the demo course: sign in, pick the route, open Race
 * from the nav, create a regatta, join it, call the start, go to the water
 * and race. The races API and room are the browser-side ones the 🐛 race
 * simulator uses (`sharedRaceStore.testRaceDeps`), so no Worker is needed;
 * the lobby, the forms and the race path are the real ones.
 */

const TOKEN_PROXY_URL = '**/proxy/api/oauth/token**';
const ATHLETE = { id: 'i424242', name: 'Lobby Sculler', email: 'lobby@virtualrow.test' } as const;
const CREWS = 6;

const ROUTES = [
  {
    name: 'Regatta Lake Course',
    // A straight 2 km course west to east.
    lngLat: [
      [-0.1, 51.4],
      [-0.085, 51.4],
      [-0.071, 51.4],
    ],
  },
  {
    name: 'Regatta River Reach',
    // A gently bending 2.2 km reach.
    lngLat: [
      [-1.26, 51.75],
      [-1.252, 51.7515],
      [-1.244, 51.7522],
      [-1.236, 51.7518],
      [-1.229, 51.7508],
    ],
  },
] as const;

async function signIn(page: Page): Promise<void> {
  await page.addInitScript(
    ({ user, crews }) => {
      sessionStorage.setItem('vr_auth_user', JSON.stringify(user));
      sessionStorage.setItem('vr_auth_refresh_token', 'lobby-refresh-token');
      const w = window as unknown as Record<string, unknown>;
      w.__PLAYWRIGHT_TESTING = true;
      w.__TEST_LOCAL_RACE_CREWS = crews;
    },
    { user: ATHLETE, crews: CREWS },
  );
  await page.route(TOKEN_PROXY_URL, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        access_token: 'lobby-access-token',
        refresh_token: 'lobby-refresh-token',
        expires_in: 3600,
        token_type: 'Bearer',
        athlete_id: 424242,
      }),
    }),
  );
}

for (const route of ROUTES) {
  test(`a signed-in rower creates, joins and rows a regatta on ${route.name}`, async ({ page }) => {
    test.setTimeout(150_000);
    await signIn(page);
    await page.goto('./');
    await loadTestRoute(page, route.name, route.lngLat.map((p) => [...p]));

    // The lobby, from the nav, signed in, on the picked route.
    await page.locator('.nav-tab', { hasText: /^\s*Race\s*$/ }).click();
    await expect(page.getByTestId('race-lobby')).toBeVisible();
    await expect(page.getByTestId('race-sign-in')).toHaveCount(0);
    await expect(page.getByTestId('race-route')).toContainText(route.name);

    // Create a 1,000 m regatta: the bots enter as it is made.
    await page.getByTestId('race-kind-regatta').check();
    await page.getByTestId('race-distance').fill('1000');
    await page.getByTestId('race-create-submit').click();
    const entries = page.getByTestId('race-entries').locator('li');
    await expect(entries.first()).toBeVisible({ timeout: 15_000 });
    const bots = await entries.count();
    expect(bots).toBeGreaterThanOrEqual(1);
    expect(bots).toBeLessThanOrEqual(CREWS - 1);

    // Join under my own name: one more crew, me among them.
    await page.getByTestId('race-name').fill('Lobby Sculler');
    await page.getByTestId('race-join-submit').click();
    await expect(entries).toHaveCount(bots + 1);
    await expect(page.getByTestId('race-entries')).toContainText('Lobby Sculler');

    // #1510 UX-02 — on the Row screen the race shows, and the way back.
    await page.locator('.nav-tab', { hasText: /^\s*Row\s*$/ }).click();
    await expect(page.getByTestId('race-in-hand')).toContainText('Regatta · 1,000 m');
    await expect(page.getByTestId('race-in-hand-status')).toHaveText('Waiting for the host');
    await expect(page.locator('.btn-start-workout')).toHaveText(/Go to the start line/);
    // #1627 FR3 — the chip says the machine is not connected yet.
    await expect(page.getByTestId('device-status-chip-rower')).toContainText('Rowing machine: Not connected');
    await page.getByTestId('race-in-hand-lobby').click();
    await expect(page.getByTestId('race-lobby')).toBeVisible();

    // The host calls the start; "Go" sends everyone to the water.
    await expect(page.getByTestId('race-start')).toBeEnabled({ timeout: 15_000 });
    await page.getByTestId('race-start').click();
    await page.waitForSelector('.btn-try-demo', { timeout: 15_000 });
    // #1627 FR7 — no machine: the Row screen opens with the devices pop-up up,
    // so the racer is not put on the start line without one. The demo row
    // stays behind it.
    await expect(page.getByTestId('devices-dialog')).toBeVisible();
    await expect(page.getByTestId('devices-dialog-start')).toHaveText('▶ Go to the start line');
    await page.getByTestId('devices-dialog-close').click();
    await expect(page.locator('.route-map-info-overlay h2')).toContainText(route.name);
    // #1510 FR4 — the call to the start is not run unseen.
    await expect(page.getByTestId('race-in-hand-status')).toHaveText(/Go to the start: \d+ s|Racing/);
    await expect(page.getByTestId('race-in-hand-hint')).toHaveText('Start your row now to make the start.');
    await page.evaluate(() => (document.querySelector('.btn-try-demo') as HTMLElement | null)?.click());
    await page.waitForURL(/\/row(\/)?$/, { timeout: 15_000 });

    // The race runs on this route: every crew on the board, the start called, the leader moving.
    const standings = page.getByTestId('race-standing');
    await expect(standings).toHaveCount(bots + 1, { timeout: 15_000 });
    await expect(page.getByTestId('race-call')).toContainText(/Go|Attention|start/, { timeout: 10_000 });
    const leaderMetres = async () =>
      Number((await standings.first().locator('.race-standings-gap').textContent())?.match(/(\d+) m/)?.[1] ?? 0);
    await expect.poll(leaderMetres, { timeout: 25_000, intervals: [500, 1000] }).toBeGreaterThan(10);
  });
}

// #1521 (UX-13) — the race form changes its course through Routes in pick mode,
// takes a standard distance, and a race without handicaps has no Boat column.
test('#1521 (UX-13) changing the course returns to the race form; standard distances', async ({ page }) => {
  test.setTimeout(120_000);
  await signIn(page);
  await page.goto('./');
  const [a, b] = ROUTES;
  await loadTestRoute(page, a.name, a.lngLat.map((p) => [...p]));
  await loadTestRoute(page, b.name, b.lngLat.map((p) => [...p]));

  await page.locator('.nav-tab', { hasText: /^\s*Race\s*$/ }).click();
  await expect(page.getByTestId('race-route')).toContainText(b.name);
  // FR2 — "Change" opens Routes to pick; choosing returns with that course and no setup dialog.
  await page.getByTestId('race-change-route').click();
  await expect(page).toHaveURL(/\/search\?pick=race/);
  const title = page.getByTestId('route-item-title').filter({ hasText: a.name }).first();
  await title.evaluate((el) => (el as HTMLElement).click());
  await expect(page).toHaveURL(/\/race\/?$/);
  await expect(page.getByTestId('race-route')).toContainText(a.name);
  await expect(page.locator('.route-config-dialog')).toHaveCount(0);

  // FR3 — "2,000 m" sets the distance.
  await page.getByTestId('race-distance-preset').filter({ hasText: '2,000 m' }).click();
  await expect(page.getByTestId('race-distance')).toHaveValue('2000');
});
