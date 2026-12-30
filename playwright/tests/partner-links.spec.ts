/**
 * #1707 — partner links (Strava, Concept2 Logbook) belong to the signed-in
 * account. Signed out, none shows and none can be made; a sign-out (the
 * button or another tab) clears every partner key from the browser; a
 * sign-in on any browser brings the links and their push settings back from
 * the account's D1 copy, before the Preferences page is ever opened.
 *
 * The Worker (D1 token store, profile fields, partner OAuth proxies) is a
 * mock shared by every browser context in a test, reached through the
 * `__VIRTUALROW_TEST_API_BASE_URL` test seam. The intervals.icu sign-in runs
 * through the real callback with its token and profile calls mocked.
 */
import { test, expect, type BrowserContext, type Page, type Route } from '../fixtures/crash-watch';

const WORKER = 'https://worker.e2e.test';
const ATHLETE = { id: 'i123', name: 'Test Rower', email: '' };
const STRAVA_ATHLETE = { id: 99, firstname: 'Ada', lastname: 'Row' };
const C2_USER = { id: 7, username: 'rower7' };
/** Everything a partner link puts in the browser: names and tokens. */
const PARTNER_SECRETS = ['Ada Row', 'rower7', 'st-acc', 'st-ref', 'c2-acc', 'c2-ref'];

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS',
};

/** The Worker's state, shared by every context of one test (one account). */
class MockWorker {
  readonly tokens = new Map<string, string>();
  readonly profile = new Map<string, { value: unknown; updatedAt: number }>();

  async install(context: BrowserContext): Promise<void> {
    await context.addInitScript((worker) => {
      Object.assign(window, { __PLAYWRIGHT_TESTING: true, __VIRTUALROW_TEST_API_BASE_URL: worker });
    }, WORKER);
    await context.route(`${WORKER}/**`, (route) => this.#serve(route));
    await context.route('**/proxy/api/oauth/token**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: CORS,
        body: JSON.stringify({
          access_token: 'icu-access',
          refresh_token: 'icu-refresh',
          expires_in: 3600,
          token_type: 'Bearer',
          athlete_id: ATHLETE.id,
        }),
      }),
    );
    await context.route(`**/proxy/api/v1/athlete/${ATHLETE.id}**`, (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', headers: CORS, body: JSON.stringify(ATHLETE) }),
    );
  }

  #json(route: Route, body: unknown, status = 200) {
    return route.fulfill({ status, contentType: 'application/json', headers: CORS, body: JSON.stringify(body) });
  }

  #serve(route: Route) {
    const request = route.request();
    const method = request.method();
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
    const { pathname, searchParams } = new URL(request.url());
    const token = /^\/api\/tokens\/(\w+)$/.exec(pathname);
    if (token) {
      const provider = token[1] ?? '';
      if (method === 'GET') {
        const refreshToken = this.tokens.get(provider);
        return this.#json(route, { value: refreshToken ? { refreshToken, expiresAt: null, updatedAt: 1 } : null });
      }
      if (method === 'PUT') {
        const body = request.postDataJSON() as { refreshToken: string };
        this.tokens.set(provider, body.refreshToken);
        return this.#json(route, { value: { refreshToken: body.refreshToken, expiresAt: null, updatedAt: 1 } });
      }
      this.tokens.delete(provider);
      return this.#json(route, { ok: true });
    }
    const field = /^\/api\/profile\/(\w+)$/.exec(pathname);
    if (field) {
      const name = field[1] ?? '';
      if (method === 'PUT') {
        const body = request.postDataJSON() as { value: unknown; updatedAt: number };
        const held = this.profile.get(name);
        if (held && held.updatedAt > body.updatedAt) return this.#json(route, held, 409);
        this.profile.set(name, body);
        return this.#json(route, body);
      }
      return this.#json(route, this.profile.get(name) ?? { value: null, updatedAt: null });
    }
    switch (pathname) {
      case '/proxy/strava/oauth/authorize': {
        // Strava's consent, approved: back to the app's callback.
        const back = new URL(searchParams.get('redirect_uri') ?? '');
        back.search = new URLSearchParams({
          code: 'strava-code',
          state: searchParams.get('state') ?? '',
          scope: 'read,activity:write',
        }).toString();
        return route.fulfill({ status: 302, headers: { Location: back.toString() } });
      }
      case '/proxy/strava/oauth/token':
        return this.#json(route, {
          access_token: 'st-acc',
          refresh_token: 'st-ref',
          expires_at: Math.floor(Date.now() / 1000) + 6 * 3600,
          athlete: STRAVA_ATHLETE,
        });
      case '/proxy/strava/athlete':
        return this.#json(route, STRAVA_ATHLETE);
      case '/proxy/strava/oauth/deauthorize':
        return this.#json(route, {});
      case '/proxy/c2/oauth/access_token':
        return this.#json(route, { access_token: 'c2-acc', refresh_token: 'c2-ref', expires_in: 3600 });
      case '/proxy/c2/users/me':
        return this.#json(route, { data: C2_USER });
      default:
        return this.#json(route, { error: 'not-mocked' }, 404);
    }
  }
}

/** Sign in through the real intervals.icu callback (token and profile mocked). */
async function signIn(page: Page): Promise<void> {
  if (page.url() === 'about:blank') await page.goto('./');
  await page.evaluate(() => {
    sessionStorage.setItem('vr_auth_state', 'e2e-state');
    sessionStorage.setItem('vr_auth_code_verifier', 'e2e-verifier');
  });
  await page.goto('./?code=e2e-code&state=e2e-state');
  await expect(page.locator('.auth-user-trigger')).toBeVisible({ timeout: 15_000 });
}

async function signOut(page: Page): Promise<void> {
  await page.locator('.auth-user-trigger').click();
  await page.locator('.auth-dropdown-item--signout').click();
}

async function openPreferences(page: Page): Promise<void> {
  await page.goto('./profile');
  await expect(page.locator('[data-testid="profile-section-linked-accounts"]')).toBeVisible({ timeout: 15_000 });
}

/** Link Strava through the Connect button (consent mocked) and Concept2 through its callback. */
async function linkBoth(page: Page): Promise<void> {
  await openPreferences(page);
  await page.locator('[data-testid="linked-account-strava"] button', { hasText: 'Connect Strava' }).click();
  await expect(page.locator('[data-testid="linked-account-strava"]')).toContainText('Connected as Ada Row', { timeout: 15_000 });
  // This build has no VITE_C2_CLIENT_ID, so the Connect button cannot reach
  // log.concept2.com: hand the callback the state the button would have kept.
  await page.evaluate((account) => {
    sessionStorage.setItem(
      'vr_c2_link',
      JSON.stringify({ account, link: { user: null, accessToken: null, refreshToken: null, expiresAt: null }, push: null, oauthState: 'c2-state' }),
    );
  }, ATHLETE.id);
  await page.goto('./auth/c2/callback/?code=c2-code&state=c2-state');
  await expect(page.locator('[data-testid="linked-account-concept2"]')).toContainText('Connected as rower7', { timeout: 15_000 });
}

/** Partner keys in this tab's browser storage. */
function partnerKeys(page: Page): Promise<string[]> {
  return page.evaluate(() =>
    [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter((k) => /^vr_(strava|c2)_|PushEnabled/.test(k)),
  );
}

function browserStorageText(page: Page): Promise<string> {
  return page.evaluate(() => JSON.stringify({ ...sessionStorage }) + JSON.stringify({ ...localStorage }));
}

async function expectSignedOutRows(page: Page): Promise<void> {
  const c2 = page.locator('[data-testid="linked-account-concept2"]');
  const strava = page.locator('[data-testid="linked-account-strava"]');
  await expect(c2).toContainText('Sign in first, then link Concept2.');
  await expect(strava).toContainText('Sign in first, then link Strava.');
  await expect(c2.getByRole('button', { name: 'Connect Concept2' })).toBeDisabled();
  await expect(strava.getByRole('button', { name: 'Connect Strava' })).toBeDisabled();
  await expect(page.locator('[data-testid="profile-section-linked-accounts"]')).not.toContainText('Connected as');
}

test.describe('partner links follow the sign-in (#1707)', () => {
  test('signed out: not connected, Connect disabled, nothing partner-related in the browser (AC1, AC8)', async ({ page, context }) => {
    await new MockWorker().install(context);
    // What a pre-#1707 build left behind in a tab that has since signed out.
    await page.goto('./');
    await page.evaluate(() => {
      sessionStorage.setItem('vr_strava_user', JSON.stringify({ id: '99', name: 'Ada Row' }));
      sessionStorage.setItem('vr_strava_refresh_token', 'st-ref');
      sessionStorage.setItem('vr_c2_user', JSON.stringify({ id: '7', username: 'rower7' }));
      sessionStorage.setItem('vr_c2_access_token', 'c2-acc');
      localStorage.setItem('virtualrow:c2PushEnabled', 'true');
    });

    await openPreferences(page);

    await expectSignedOutRows(page);
    // AC8 — intervals.icu is the header's sign-in, not a linked account.
    await expect(page.locator('[data-testid="linked-account-intervals-icu"]')).toHaveCount(0);
    await expect(page.locator('[data-testid="profile-section-linked-accounts"]')).not.toContainText('intervals.icu');
    expect(await partnerKeys(page)).toEqual([]);
    const stored = await browserStorageText(page);
    for (const secret of PARTNER_SECRETS) expect(stored).not.toContain(secret);
  });

  test('sign in, link both, sign out clears them; signing back in restores them from D1 (AC2, AC3, AC7)', async ({ page, context }) => {
    const worker = new MockWorker();
    await worker.install(context);
    await signIn(page);
    await linkBoth(page);
    // D decided (2026-12-30): a linked account uploads by default, so both
    // boxes start ticked. Turning them off is what the server must keep.
    await expect(page.locator('[data-testid="profile-preference-c2-push"] input')).toBeChecked();
    await expect(page.locator('[data-testid="profile-preference-strava-push"] input')).toBeChecked();
    await page.locator('[data-testid="profile-preference-c2-push"] input').uncheck();
    await page.locator('[data-testid="profile-preference-strava-push"] input').uncheck();
    await expect.poll(() => worker.profile.get('c2')?.value).toEqual({ enabled: false });
    await expect.poll(() => worker.profile.get('strava')?.value).toEqual({ enabled: false });
    expect(worker.tokens.get('strava')).toBe('st-ref');
    expect(worker.tokens.get('c2')).toBe('c2-ref');

    // AC2 — sign out from the header.
    await signOut(page);
    await expect(page.locator('.auth-user-trigger')).toHaveCount(0);
    await expectSignedOutRows(page);
    expect(await partnerKeys(page)).toEqual([]);
    const stored = await browserStorageText(page);
    for (const secret of PARTNER_SECRETS) expect(stored).not.toContain(secret);
    // D1 keeps its copy: a sign-out is not a Disconnect.
    expect(worker.tokens.get('strava')).toBe('st-ref');
    expect(worker.tokens.get('c2')).toBe('c2-ref');

    // AC3 — sign back in on the Row screen: the links come back from D1
    // before the Preferences page is opened.
    await signIn(page);
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('vr_strava_link') ?? ''), { timeout: 15_000 }).toContain('Ada Row');
    await expect.poll(() => page.evaluate(() => sessionStorage.getItem('vr_c2_link') ?? ''), { timeout: 15_000 }).toContain('rower7');
    await openPreferences(page);
    await expect(page.locator('[data-testid="linked-account-strava"]')).toContainText('Connected as Ada Row');
    await expect(page.locator('[data-testid="linked-account-concept2"]')).toContainText('Connected as rower7');
    // The explicit off comes back from D1, not the default on.
    await expect(page.locator('[data-testid="profile-preference-c2-push"] input')).not.toBeChecked();
    await expect(page.locator('[data-testid="profile-preference-strava-push"] input')).not.toBeChecked();
  });

  test('a second, clean browser that signs in sees both links and both push settings (AC4, AC7)', async ({ browser }) => {
    const worker = new MockWorker();
    const first = await browser.newContext();
    await worker.install(first);
    const a = await first.newPage();
    await signIn(a);
    await linkBoth(a);
    await a.locator('[data-testid="profile-preference-c2-push"] input').uncheck();
    await a.locator('[data-testid="profile-preference-strava-push"] input').uncheck();
    await expect.poll(() => worker.profile.get('c2')?.value).toEqual({ enabled: false });
    await expect.poll(() => worker.profile.get('strava')?.value).toEqual({ enabled: false });

    const second = await browser.newContext();
    await worker.install(second);
    const b = await second.newPage();
    await signIn(b);
    await openPreferences(b);
    await expect(b.locator('[data-testid="linked-account-strava"]')).toContainText('Connected as Ada Row', { timeout: 15_000 });
    await expect(b.locator('[data-testid="linked-account-concept2"]')).toContainText('Connected as rower7', { timeout: 15_000 });
    await expect(b.locator('[data-testid="profile-preference-c2-push"] input')).not.toBeChecked({ timeout: 15_000 });
    await expect(b.locator('[data-testid="profile-preference-strava-push"] input')).not.toBeChecked({ timeout: 15_000 });
    await first.close();
    await second.close();
  });

  test('a sign-out in one tab resets the partner links in the other (AC9)', async ({ context }) => {
    const worker = new MockWorker();
    await worker.install(context);
    const a = await context.newPage();
    await signIn(a);
    await linkBoth(a);
    const b = await context.newPage();
    await signIn(b);
    await expect.poll(() => b.evaluate(() => sessionStorage.getItem('vr_strava_link') ?? ''), { timeout: 15_000 }).toContain('Ada Row');

    await signOut(a);

    await expect(b.locator('.auth-user-trigger')).toHaveCount(0, { timeout: 10_000 });
    await expect.poll(() => partnerKeys(b)).toEqual([]);
    const stored = await browserStorageText(b);
    for (const secret of PARTNER_SECRETS) expect(stored).not.toContain(secret);
  });
});
