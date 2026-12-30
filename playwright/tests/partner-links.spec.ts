/**
 * #1707 — partner links (Strava, Concept2 Logbook) belong to the signed-in
 * account. Signed out, the browser holds and shows none of them; signing in,
 * on this browser or a fresh one, brings them back from the account's D1 copy
 * without the Preferences page being the trigger.
 *
 * The Worker is mocked in this file, same-origin under /__mock-worker, and
 * its state (`Account`) is shared by every browser context in a test, as D1
 * is shared by every device. The build carries no Worker URL; the test seam
 * `__TEST_API_BASE_URL` points it at the mock.
 */
import { test, expect, type BrowserContext, type Page } from '../fixtures/crash-watch';

const OAUTH_STATE = 'partner-links-state';
const PKCE_VERIFIER = 'partner-links-verifier';
const ATHLETE = { id: 'i555', name: 'Partner Tester', email: '' };

interface Account {
  tokens: Map<string, { refreshToken: string; expiresAt: number | null; updatedAt: number }>;
  profile: Map<string, { value: unknown; updatedAt: number }>;
}

const newAccount = (): Account => ({ tokens: new Map(), profile: new Map() });

function workerBase(baseURL: string | undefined): string {
  return new URL('/__mock-worker', baseURL ?? 'http://localhost:5173/').toString();
}

/** The Worker and intervals.icu, mocked for one browser context. */
async function mockServices(context: BrowserContext, account: Account): Promise<void> {
  await context.route('**/__mock-worker/**', async (route) => {
    const request = route.request();
    const path = new URL(request.url()).pathname.replace(/^.*\/__mock-worker/, '');
    const method = request.method();
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    const token = /^\/api\/tokens\/(\w+)$/.exec(path);
    if (token) {
      const provider = token[1]!;
      if (method === 'GET') return json({ value: account.tokens.get(provider) ?? null });
      if (method === 'DELETE') {
        account.tokens.delete(provider);
        return json({ ok: true });
      }
      const body = request.postDataJSON() as { refreshToken: string; expiresAt: number | null };
      const stored = { refreshToken: body.refreshToken, expiresAt: body.expiresAt, updatedAt: Date.now() };
      account.tokens.set(provider, stored);
      return json({ value: stored });
    }
    const field = /^\/api\/profile\/(\w+)$/.exec(path);
    if (field) {
      const name = field[1]!;
      if (method === 'PUT') {
        const body = request.postDataJSON() as { value: unknown; updatedAt: number };
        const held = account.profile.get(name);
        if (!held || body.updatedAt >= held.updatedAt) account.profile.set(name, { value: body.value, updatedAt: body.updatedAt });
      }
      const held = account.profile.get(name);
      return json({ value: held?.value ?? null, updatedAt: held?.updatedAt ?? null });
    }
    if (path === '/proxy/c2/oauth/access_token') {
      return json({ access_token: 'c2-access', refresh_token: 'c2-refresh', expires_in: 3600, token_type: 'Bearer' });
    }
    if (path === '/proxy/c2/users/me') return json({ data: { id: 7, username: 'logbook-rower' } });
    const athlete = { id: 9, firstname: 'Ada', lastname: 'Row' };
    if (path === '/proxy/strava/oauth/token') {
      return json({ access_token: 'strava-access', refresh_token: 'strava-refresh', expires_in: 21_600, athlete });
    }
    if (path === '/proxy/strava/athlete') return json(athlete);
    return route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
  });
  await context.route('**/proxy/api/oauth/token**', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ access_token: 'icu-access', refresh_token: 'icu-refresh', expires_in: 3600, token_type: 'Bearer', athlete_id: ATHLETE.id }),
    }),
  );
  await context.route(`**/proxy/api/v1/athlete/${ATHLETE.id}`, (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(ATHLETE) }),
  );
}

async function openBrowser(context: BrowserContext, account: Account, baseURL: string | undefined): Promise<Page> {
  await mockServices(context, account);
  await context.addInitScript((worker) => {
    Object.assign(window, { __PLAYWRIGHT_TESTING: true, __TEST_API_BASE_URL: worker });
  }, workerBase(baseURL));
  return context.newPage();
}

/** Sign in with intervals.icu through the OAuth callback, as a returning redirect does. */
async function signIn(page: Page): Promise<void> {
  await page.goto('./');
  await page.evaluate(({ state, verifier }) => {
    sessionStorage.setItem('vr_auth_state', state);
    sessionStorage.setItem('vr_auth_code_verifier', verifier);
  }, { state: OAUTH_STATE, verifier: PKCE_VERIFIER });
  await page.goto(`./?code=icu-code&state=${OAUTH_STATE}`);
  await expect(page.locator('.auth-user-trigger')).toBeVisible({ timeout: 15_000 });
}

async function signOut(page: Page): Promise<void> {
  await page.locator('.auth-user-trigger').click();
  await page.locator('.auth-dropdown-item--signout').click();
  await expect(page.locator('.auth-user-trigger')).toHaveCount(0);
}

/** Finish a partner's consent round trip on its callback page. */
async function linkPartner(page: Page, partner: 'strava' | 'c2'): Promise<void> {
  await page.evaluate((key) => sessionStorage.setItem(key, 'partner-state'), `vr_${partner}_oauth_state`);
  const query = partner === 'strava' ? 'code=s&state=partner-state&scope=read,activity:write' : 'code=c&state=partner-state';
  await page.goto(`./auth/${partner}/callback/?${query}`);
  await expect(page).toHaveURL(/\/profile\/?$/, { timeout: 15_000 });
}

/** Every partner key left in this tab's browser storage. */
function partnerStorage(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const keys: string[] = [];
    for (const store of [sessionStorage, localStorage]) {
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i) ?? '';
        if (/^vr_(strava|c2)_/.test(key) || /^virtualrow:(strava|c2)PushEnabled/.test(key)) keys.push(key);
      }
    }
    return keys;
  });
}

const concept2 = (page: Page) => page.locator('[data-testid="linked-account-concept2"]');
const strava = (page: Page) => page.locator('[data-testid="linked-account-strava"]');

async function expectNotConnected(page: Page): Promise<void> {
  for (const [row, partner] of [[concept2(page), 'Concept2'], [strava(page), 'Strava']] as const) {
    await expect(row).not.toContainText('Connected as');
    await expect(row).toContainText(`Sign in with intervals.icu first, then link ${partner}.`);
    await expect(row.getByRole('button', { name: `Connect ${partner}` })).toBeDisabled();
  }
}

test.describe('partner links follow the sign-in (#1707)', () => {
  test('signed out, nothing is connected and nothing is held (AC1)', async ({ context, baseURL }) => {
    const page = await openBrowser(context, newAccount(), baseURL);
    await page.goto('./profile');
    await expectNotConnected(page);
    expect(await partnerStorage(page)).toEqual([]);
  });

  test('sign out clears both links and settings; signing back in restores them from D1 (AC2, AC3)', async ({ context, baseURL }) => {
    const account = newAccount();
    const page = await openBrowser(context, account, baseURL);
    await signIn(page);
    await linkPartner(page, 'strava');
    await linkPartner(page, 'c2');
    await expect(strava(page)).toContainText('Connected as Ada Row');
    await expect(concept2(page)).toContainText('Connected as logbook-rower');
    await page.locator('[data-testid="profile-preference-strava-push"] input').check();
    await page.locator('[data-testid="profile-preference-c2-push"] input').check();
    await expect.poll(() => account.profile.get('c2')?.value).toEqual({ enabled: true });
    expect(account.tokens.get('strava')?.refreshToken).toBe('strava-refresh');
    expect(account.tokens.get('c2')?.refreshToken).toBe('c2-refresh');

    await signOut(page);
    expect(await partnerStorage(page)).toEqual([]);
    await expectNotConnected(page);
    // Sign-out keeps the account's copies.
    expect(account.tokens.has('strava')).toBe(true);
    expect(account.tokens.has('c2')).toBe(true);

    // Back in on the Row screen: the links come back without visiting Preferences.
    await signIn(page);
    await expect.poll(() => partnerStorage(page), { timeout: 15_000 }).toEqual(
      expect.arrayContaining(['vr_strava_link', 'vr_c2_link']),
    );
    await page.goto('./profile');
    await expect(strava(page)).toContainText('Connected as Ada Row');
    await expect(concept2(page)).toContainText('Connected as logbook-rower');
  });

  test('a second, clean browser signed in to the same account shows both links and settings (AC4)', async ({ browser, baseURL }) => {
    const account = newAccount();
    const first = await browser.newContext();
    const firstPage = await openBrowser(first, account, baseURL);
    await signIn(firstPage);
    await linkPartner(firstPage, 'strava');
    await linkPartner(firstPage, 'c2');
    await firstPage.locator('[data-testid="profile-preference-strava-push"] input').check();
    await firstPage.locator('[data-testid="profile-preference-c2-push"] input').check();
    await expect.poll(() => account.profile.get('strava')?.value).toEqual({ enabled: true });
    await expect.poll(() => account.profile.get('c2')?.value).toEqual({ enabled: true });

    const second = await browser.newContext();
    const secondPage = await openBrowser(second, account, baseURL);
    await signIn(secondPage);
    await secondPage.goto('./profile');
    await expect(strava(secondPage)).toContainText('Connected as Ada Row', { timeout: 15_000 });
    await expect(concept2(secondPage)).toContainText('Connected as logbook-rower');
    await expect(secondPage.locator('[data-testid="profile-preference-strava-push"] input')).toBeChecked();
    await expect(secondPage.locator('[data-testid="profile-preference-c2-push"] input')).toBeChecked();
    await first.close();
    await second.close();
  });
});
