/**
 * Concept2 Logbook OAuth 2.0 authorization code flow (#999 Phase 4).
 *
 * The browser never sees the client secret: the authorization code is
 * exchanged by the virtualrow-api Worker, which injects `C2_CLIENT_SECRET`
 * server-side (D6 fallback). The refresh token is mirrored into the same
 * encrypted D1 store intervals.icu already uses, so a fresh browser recovers
 * the link just like it recovers the sign-in (FR5 / AC4).
 *
 * Why no PKCE: Concept2 Logbook's OAuth server did not advertise the PKCE
 * parameters at the time of #999 (2026-12-05). The Worker-proxy pattern makes
 * the client-secret flow safe from the SPA's point of view.
 *
 *  Environment variables:
 *   VITE_C2_CLIENT_ID      — public client id registered with log.concept2.com
 *   VITE_API_BASE_URL      — base URL of virtualrow-api; without it, the whole
 *                            feature is disabled (same contract as the rest of
 *                            the Worker-backed features).
 */

import { readApiBaseUrl } from './apiBaseUrl';
import { createTokensApiClient, type TokensApiClient } from './tokensApiClient';

const C2_AUTHORIZE_URL = 'https://log.concept2.com/oauth/authorize';
/** Scopes Phase 4 needs. `results:write` is retained ahead of Phase 5's push toggle. */
const C2_SCOPES = ['user:read', 'results:write'];

const SK_C2_STATE = 'vr_c2_oauth_state';
const SK_C2_USER = 'vr_c2_user';
const SK_C2_ACCESS_TOKEN = 'vr_c2_access_token';
const SK_C2_REFRESH_TOKEN = 'vr_c2_refresh_token';

export interface C2User {
  id: string;
  username: string;
  avatarUrl?: string;
}

export interface C2AuthServiceDeps {
  /** `null` → feature is disabled. */
  tokensClient: TokensApiClient | null;
  /** Access token for the token-store calls (the athlete's intervals.icu bearer). */
  getIntervalsBearer: () => string | null | Promise<string | null>;
  /** Base URL of the virtualrow-api Worker, from `readApiBaseUrl`. */
  apiBaseUrl: string | null;
  fetch?: typeof fetch;
  /** Injection for tests. Defaults to `window.location.href = …`. */
  redirect?: (url: string) => void;
  /** State generator — injection for tests. Default uses `crypto.getRandomValues`. */
  generateState?: () => string;
  /** Resolves the OAuth redirect URI the SPA registered with Concept2. */
  getRedirectUri?: () => string;
}

interface RawTokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
}

interface RawC2User {
  data?: { id?: number | string; username?: string; profile_image?: string };
}

export class C2AuthService {
  #deps: C2AuthServiceDeps;
  /** Access token held in memory for the duration of the page view. Phase 5 reads it to push rows. */
  #accessToken: string | null = null;
  #user: C2User | null = null;

  constructor(deps: C2AuthServiceDeps) {
    this.#deps = deps;
    this.#restoreSession();
  }

  /** True when the SPA has `VITE_API_BASE_URL` wired (otherwise everything is a no-op). */
  get isEnabled(): boolean {
    return this.#deps.apiBaseUrl !== null && this.#deps.tokensClient !== null;
  }

  get isLinked(): boolean {
    return this.#user !== null;
  }

  getUser(): C2User | null {
    return this.#user;
  }

  /** Access token the Logbook `/results` endpoint needs. Phase 5 push reads this. */
  getAccessToken(): string | null {
    return this.#accessToken;
  }

  /** Begin the OAuth flow by redirecting to log.concept2.com. */
  startLogin(): void {
    if (typeof window === 'undefined') return;
    const clientId = getClientId();
    if (!clientId) throw new Error('VITE_C2_CLIENT_ID is not set');
    const state = (this.#deps.generateState ?? generateDefaultState)();
    sessionStorage.setItem(SK_C2_STATE, state);
    const redirect = this.#deps.getRedirectUri?.() ?? defaultRedirectUri();
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirect,
      state,
    });
    // Scopes are comma-separated per the Concept2 Logbook docs; leave them
    // unencoded so the `:` separator inside each scope stays as-is.
    const url = `${C2_AUTHORIZE_URL}?${params.toString()}&scope=${C2_SCOPES.join(',')}`;
    (this.#deps.redirect ?? ((u) => { window.location.href = u; }))(url);
  }

  /**
   * Exchange the callback code for tokens, fetch the user, and mirror the
   * refresh token into the encrypted D1 store. Returns the linked user, or
   * null when the flow fails.
   */
  async handleCallback(code: string, state: string): Promise<C2User | null> {
    const stored = sessionStorage.getItem(SK_C2_STATE);
    sessionStorage.removeItem(SK_C2_STATE);
    if (!stored || stored !== state) return null;
    if (!this.#deps.apiBaseUrl) return null;

    const redirect = this.#deps.getRedirectUri?.() ?? defaultRedirectUri();
    const tokens = await this.#exchangeCode(code, redirect);
    if (!tokens?.access_token) return null;

    const user = await this.#fetchUser(tokens.access_token);
    if (!user) return null;

    this.#accessToken = tokens.access_token;
    this.#user = user;
    sessionStorage.setItem(SK_C2_USER, JSON.stringify(user));
    sessionStorage.setItem(SK_C2_ACCESS_TOKEN, tokens.access_token);
    if (tokens.refresh_token) {
      sessionStorage.setItem(SK_C2_REFRESH_TOKEN, tokens.refresh_token);
      const expiresAt =
        typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : null;
      // Guests have no intervals.icu bearer, so the mirror is a soft no-op.
      const client = this.#deps.tokensClient;
      if (client) {
        void client.put('c2', tokens.refresh_token, expiresAt).catch(() => { /* soft-fail */ });
      }
    }
    return user;
  }

  /** Clear the stored link. Deletes the D1 row and the sessionStorage copies. */
  async disconnect(): Promise<void> {
    this.#accessToken = null;
    this.#user = null;
    sessionStorage.removeItem(SK_C2_USER);
    sessionStorage.removeItem(SK_C2_ACCESS_TOKEN);
    sessionStorage.removeItem(SK_C2_REFRESH_TOKEN);
    const client = this.#deps.tokensClient;
    if (client) {
      await client.delete('c2').catch(() => { /* soft-fail */ });
    }
  }

  /**
   * Hydrate the C2 session from the Worker-backed store. Called when the
   * athlete signs in (so another device's link picks up here) or when the
   * sessionStorage copy is empty on page load. Returns the user on success.
   */
  async hydrateFromStore(): Promise<C2User | null> {
    const client = this.#deps.tokensClient;
    if (!client) return null;
    const stored = await client.get('c2').catch(() => null);
    if (!stored?.refreshToken) return null;
    const refreshed = await this.#refresh(stored.refreshToken);
    if (!refreshed?.access_token) return null;
    const user = await this.#fetchUser(refreshed.access_token);
    if (!user) return null;
    this.#accessToken = refreshed.access_token;
    this.#user = user;
    sessionStorage.setItem(SK_C2_USER, JSON.stringify(user));
    sessionStorage.setItem(SK_C2_ACCESS_TOKEN, refreshed.access_token);
    if (refreshed.refresh_token) {
      sessionStorage.setItem(SK_C2_REFRESH_TOKEN, refreshed.refresh_token);
      const expiresAt =
        typeof refreshed.expires_in === 'number'
          ? Date.now() + refreshed.expires_in * 1000
          : null;
      void client.put('c2', refreshed.refresh_token, expiresAt).catch(() => { /* soft-fail */ });
    }
    return user;
  }

  // ─── internals ───────────────────────────────────────────────────────────

  #restoreSession(): void {
    if (typeof sessionStorage === 'undefined') return;
    const json = sessionStorage.getItem(SK_C2_USER);
    if (json) {
      try {
        this.#user = JSON.parse(json) as C2User;
      } catch {
        sessionStorage.removeItem(SK_C2_USER);
      }
    }
    this.#accessToken = sessionStorage.getItem(SK_C2_ACCESS_TOKEN);
  }

  async #exchangeCode(code: string, redirectUri: string): Promise<RawTokenResponse | null> {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: redirectUri,
    });
    return this.#callTokenEndpoint(body);
  }

  async #refresh(refreshToken: string): Promise<RawTokenResponse | null> {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: refreshToken,
    });
    return this.#callTokenEndpoint(body);
  }

  async #callTokenEndpoint(body: URLSearchParams): Promise<RawTokenResponse | null> {
    if (!this.#deps.apiBaseUrl) return null;
    const doFetch = this.#deps.fetch ?? fetch;
    try {
      const res = await doFetch(`${this.#deps.apiBaseUrl.replace(/\/+$/, '')}/proxy/c2/oauth/access_token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      if (!res.ok) return null;
      return (await res.json()) as RawTokenResponse;
    } catch {
      return null;
    }
  }

  async #fetchUser(accessToken: string): Promise<C2User | null> {
    if (!this.#deps.apiBaseUrl) return null;
    const doFetch = this.#deps.fetch ?? fetch;
    try {
      const res = await doFetch(`${this.#deps.apiBaseUrl.replace(/\/+$/, '')}/proxy/c2/users/me`, {
        headers: { Authorization: `Bearer ${accessToken}` },
      });
      if (!res.ok) return null;
      const raw = (await res.json()) as RawC2User;
      const id = raw.data?.id;
      const username = raw.data?.username;
      if (id === undefined || !username) return null;
      const user: C2User = { id: String(id), username };
      if (raw.data?.profile_image) user.avatarUrl = raw.data.profile_image;
      return user;
    } catch {
      return null;
    }
  }
}

function getClientId(): string | undefined {
  const value = (import.meta.env as Record<string, string | undefined>)['VITE_C2_CLIENT_ID'];
  return value;
}

function defaultRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  const base = (import.meta.env.BASE_URL as string).replace(/\/$/, '') + '/';
  return window.location.origin + base + 'auth/c2/callback/';
}

function generateDefaultState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lazily-constructed singleton used by the Svelte shell. */
let singleton: C2AuthService | null = null;

export function getC2AuthService(getIntervalsBearer: () => string | null | Promise<string | null>): C2AuthService {
  if (singleton) return singleton;
  const apiBaseUrl = readApiBaseUrl();
  const tokensClient = apiBaseUrl
    ? createTokensApiClient({ baseUrl: apiBaseUrl, getToken: getIntervalsBearer })
    : null;
  singleton = new C2AuthService({
    tokensClient,
    getIntervalsBearer,
    apiBaseUrl,
  });
  return singleton;
}

/** Test seam — clear the singleton so each test starts fresh. */
export function __resetC2AuthServiceSingletonForTests(): void {
  singleton = null;
}
