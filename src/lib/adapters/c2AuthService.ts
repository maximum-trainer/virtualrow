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
import type { PartnerLinkStore } from './partnerLinkStore';

const C2_AUTHORIZE_URL = 'https://log.concept2.com/oauth/authorize';
/** Scopes Phase 4 needs. `results:write` is retained ahead of Phase 5's push toggle. */
const C2_SCOPES = ['user:read', 'results:write'];

export interface C2User {
  id: string;
  username: string;
  avatarUrl?: string;
}

export const isC2User = (value: unknown): value is C2User =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof value.id === 'string' &&
  'username' in value &&
  typeof value.username === 'string';

export interface C2AuthServiceDeps {
  /**
   * #1707 — where the link lives: the account's D1 token row and the tab's
   * cache, keyed to the signed-in account. The service keeps no copy.
   */
  links: PartnerLinkStore;
  /** Base URL of the virtualrow-api Worker, from `readApiBaseUrl`. `null` → feature is disabled. */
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

  constructor(deps: C2AuthServiceDeps) {
    this.#deps = deps;
  }

  /** True when the SPA has `VITE_API_BASE_URL` wired (otherwise everything is a no-op). */
  get isEnabled(): boolean {
    return this.#deps.apiBaseUrl !== null && this.#deps.links.hasMirror;
  }

  get isLinked(): boolean {
    return this.getUser() !== null;
  }

  getUser(): C2User | null {
    return this.#deps.links.read('c2', isC2User)?.user ?? null;
  }

  /** Access token the Logbook `/results` endpoint needs. Phase 5 push reads this. */
  getAccessToken(): string | null {
    return this.#deps.links.read('c2', isC2User)?.accessToken ?? null;
  }

  /**
   * Begin the OAuth flow by redirecting to log.concept2.com. #1707 AC5: only
   * a signed-in athlete can link, since the link belongs to their account.
   */
  startLogin(): void {
    if (typeof window === 'undefined') return;
    if (this.#deps.links.accountId() === null) {
      throw new Error('Sign in with intervals.icu first, then link Concept2.');
    }
    const clientId = getClientId();
    if (!clientId) throw new Error('VITE_C2_CLIENT_ID is not set');
    const state = (this.#deps.generateState ?? generateDefaultState)();
    this.#deps.links.beginOAuth('c2', state);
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
   * null when the flow fails or nobody is signed in.
   */
  async handleCallback(code: string, state: string): Promise<C2User | null> {
    const stored = this.#deps.links.takeOAuthState('c2');
    if (!stored || stored !== state) return null;
    if (!this.#deps.apiBaseUrl || this.#deps.links.accountId() === null) return null;

    const redirect = this.#deps.getRedirectUri?.() ?? defaultRedirectUri();
    const tokens = await this.#exchangeCode(code, redirect);
    if (!tokens?.access_token) return null;

    const user = await this.#fetchUser(tokens.access_token);
    if (!user) return null;
    return this.#save(user, tokens.access_token, tokens) ? user : null;
  }

  /** Clear the link: this tab's copy and the D1 row. */
  async disconnect(): Promise<void> {
    await this.#deps.links.forget('c2');
  }

  /**
   * Recover the link from the account's D1 copy: after a sign-in on this or
   * another device (#1707). A link this tab already holds is kept. Returns
   * the user on success.
   */
  async hydrateFromStore(): Promise<C2User | null> {
    const known = this.getUser();
    if (known) return known;
    const refreshToken = await this.#deps.links.mirrored('c2');
    if (!refreshToken) return null;
    const refreshed = await this.#refresh(refreshToken);
    if (!refreshed?.access_token) return null;
    const user = await this.#fetchUser(refreshed.access_token);
    if (!user) return null;
    const rotated: RawTokenResponse = { ...refreshed, refresh_token: refreshed.refresh_token ?? refreshToken };
    return this.#save(user, refreshed.access_token, rotated, refreshToken) ? user : null;
  }

  /** Cache the link for the signed-in account and mirror a new refresh token to D1. */
  #save(user: C2User, accessToken: string, tokens: RawTokenResponse, mirroredAlready: string | null = null): boolean {
    const expiresAt = typeof tokens.expires_in === 'number' ? Date.now() + tokens.expires_in * 1000 : null;
    const refreshToken = tokens.refresh_token ?? null;
    const links = this.#deps.links;
    if (!links.write('c2', { user, accessToken, refreshToken, expiresAt })) return false;
    if (refreshToken && refreshToken !== mirroredAlready) links.mirror('c2', refreshToken, expiresAt);
    return true;
  }

  // ─── internals ───────────────────────────────────────────────────────────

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

export function getC2AuthService(links: PartnerLinkStore): C2AuthService {
  if (singleton) return singleton;
  singleton = new C2AuthService({ links, apiBaseUrl: readApiBaseUrl() });
  return singleton;
}

/** Test seam — clear the singleton so each test starts fresh. */
export function __resetC2AuthServiceSingletonForTests(): void {
  singleton = null;
}
