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
 * #1707 — the link's identity and tokens live in the partner store
 * (`partnerLinkStore.ts`), keyed to the signed-in account and reset on
 * sign-out; this service keeps only Concept2's flow. Linking needs a sign-in.
 *
 *  Environment variables:
 *   VITE_C2_CLIENT_ID      — public client id registered with log.concept2.com
 *   VITE_API_BASE_URL      — base URL of virtualrow-api; without it, the whole
 *                            feature is disabled (same contract as the rest of
 *                            the Worker-backed features).
 */

import type { PartnerIdentity, PartnerLinkPort } from './partnerLinkStore';

const C2_AUTHORIZE_URL = 'https://log.concept2.com/oauth/authorize';
/** Scopes Phase 4 needs. `results:write` is retained ahead of Phase 5's push toggle. */
const C2_SCOPES = ['user:read', 'results:write'];

/** Shown when a link is attempted signed out (#1707 AC5). */
export const C2_SIGN_IN_FIRST = 'Sign in first, then link Concept2.';

export interface C2User {
  id: string;
  username: string;
  avatarUrl?: string;
}

export interface C2AuthServiceDeps {
  /** #1707 — where the link lives: the partner store, over the D1 mirror. */
  links: PartnerLinkPort;
  /** Base URL of the virtualrow-api Worker, from `readApiBaseUrl`. `null` → feature disabled. */
  apiBaseUrl: string | null;
  fetch?: typeof fetch;
  /** Injection for tests. Defaults to `window.location.href = …`. */
  redirect?: (url: string) => void;
  /** State generator — injection for tests. Default uses `crypto.getRandomValues`. */
  generateState?: () => string;
  /** Resolves the OAuth redirect URI the SPA registered with Concept2. */
  getRedirectUri?: () => string;
  /** Clock in epoch ms — injection for tests. */
  now?: () => number;
}

/**
 * Refresh this long before the held token's expiry, so an upload never goes
 * out on a token that lapses in flight. Concept2 access tokens last 7 days.
 */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

interface TokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

function tokenResponseOf(raw: unknown): TokenResponse | null {
  if (!isRecord(raw) || typeof raw['access_token'] !== 'string' || !raw['access_token']) return null;
  return {
    accessToken: raw['access_token'],
    refreshToken: typeof raw['refresh_token'] === 'string' ? raw['refresh_token'] : null,
    expiresIn: typeof raw['expires_in'] === 'number' ? raw['expires_in'] : null,
  };
}

function userOf(raw: unknown): C2User | null {
  const data = isRecord(raw) && isRecord(raw['data']) ? raw['data'] : null;
  if (!data) return null;
  const id = data['id'];
  const username = data['username'];
  if ((typeof id !== 'number' && typeof id !== 'string') || typeof username !== 'string' || !username) return null;
  const user: C2User = { id: String(id), username };
  if (typeof data['profile_image'] === 'string' && data['profile_image']) user.avatarUrl = data['profile_image'];
  return user;
}

const identityOf = (user: C2User): PartnerIdentity =>
  user.avatarUrl ? { id: user.id, name: user.username, avatarUrl: user.avatarUrl } : { id: user.id, name: user.username };

const c2UserOf = (identity: PartnerIdentity): C2User =>
  identity.avatarUrl ? { id: identity.id, username: identity.name, avatarUrl: identity.avatarUrl } : { id: identity.id, username: identity.name };

export class C2AuthService {
  #deps: C2AuthServiceDeps;

  constructor(deps: C2AuthServiceDeps) {
    this.#deps = deps;
  }

  /** True when the SPA has `VITE_API_BASE_URL` wired (otherwise everything is a no-op). */
  get isEnabled(): boolean {
    return this.#deps.apiBaseUrl !== null;
  }

  get isLinked(): boolean {
    return this.getUser() !== null;
  }

  getUser(): C2User | null {
    const identity = this.#deps.links.get('c2').user;
    return identity ? c2UserOf(identity) : null;
  }

  /** Access token the Logbook `/results` endpoint needs. Phase 5 push reads this. */
  getAccessToken(): string | null {
    return this.#deps.links.get('c2').accessToken;
  }

  /**
   * An access token the Logbook should still take: the held one while it is
   * not near its expiry, otherwise a refreshed one. Null when there is no
   * link or the refresh fails (the rower must reconnect). 01-01: the push
   * used to send whatever the tab held, days after Concept2 stopped taking it.
   */
  freshAccessToken(): Promise<string | null> {
    const { accessToken, expiresAt } = this.#deps.links.get('c2');
    if (accessToken && (expiresAt === null || expiresAt - EXPIRY_MARGIN_MS > this.#now())) {
      return Promise.resolve(accessToken);
    }
    return this.refreshAccessToken();
  }

  /**
   * Trade the refresh token (this tab's, else the account's D1 copy) for a new
   * access token, and keep the result. Null when there is none or Concept2
   * refuses it. The push calls this when the Logbook answers 401.
   */
  refreshAccessToken(): Promise<string | null> {
    const held = this.#deps.links.get('c2').refreshToken;
    const source = held ? Promise.resolve<string | null>(held) : this.#deps.links.storedRefreshToken('c2');
    return source
      .then((refreshToken) =>
        refreshToken ? this.#link(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })) : null,
      )
      .then((user) => (user ? this.#deps.links.get('c2').accessToken : null))
      .catch(() => null);
  }

  /**
   * Check with Concept2 that the link still works, refreshing when it refuses
   * the held token (expired or not). Run in the background once a row starts
   * (01-01, the owner), so the upload at the summary has a token it will
   * take. False when not linked or no refresh helps. Never throws.
   */
  revalidate(): Promise<boolean> {
    if (!this.isLinked) return Promise.resolve(false);
    return this.freshAccessToken()
      .then((token) => (token ? this.#fetchUser(token) : null))
      .then((user) => (user ? true : this.refreshAccessToken().then((token) => token !== null)))
      .catch(() => false);
  }

  /** Begin the OAuth flow by redirecting to log.concept2.com. Refused while signed out (#1707 AC5). */
  startLogin(): void {
    if (typeof window === 'undefined') return;
    const clientId = getClientId();
    if (!clientId) throw new Error('VITE_C2_CLIENT_ID is not set');
    const state = (this.#deps.generateState ?? generateDefaultState)();
    if (!this.#deps.links.setOAuthState('c2', state)) throw new Error(C2_SIGN_IN_FIRST);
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
   * Exchange the callback code for tokens, fetch the user, and keep the link
   * (the store mirrors the refresh token into D1). Returns the linked user,
   * or null when the flow fails or the rower is signed out.
   */
  handleCallback(code: string, state: string): Promise<C2User | null> {
    const links = this.#deps.links;
    if (links.account() === null) return Promise.resolve(null);
    const stored = links.takeOAuthState('c2');
    if (!stored || stored !== state || !this.#deps.apiBaseUrl) return Promise.resolve(null);
    const redirect = this.#deps.getRedirectUri?.() ?? defaultRedirectUri();
    return this.#link(new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirect }));
  }

  /** Clear the stored link: this tab's copy and the D1 row. */
  disconnect(): Promise<void> {
    return this.#deps.links.forget('c2');
  }

  /**
   * Recover the link from the account's D1 copy: on sign-in (so another
   * device's link picks up here) or when this tab holds none. Returns the
   * user on success. A link this tab already holds is kept as it is.
   */
  hydrateFromStore(): Promise<C2User | null> {
    const held = this.getUser();
    if (held) return Promise.resolve(held);
    return this.#deps.links
      .storedRefreshToken('c2')
      .then((refreshToken) =>
        refreshToken ? this.#link(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken })) : null,
      );
  }

  // ─── internals ───────────────────────────────────────────────────────────

  /** One token call, then the user it belongs to; both kept in the store. */
  #link(body: URLSearchParams): Promise<C2User | null> {
    return this.#callTokenEndpoint(body).then((tokens) => {
      if (!tokens) return null;
      return this.#fetchUser(tokens.accessToken).then((user) => {
        if (!user) return null;
        this.#deps.links.save('c2', {
          user: identityOf(user),
          accessToken: tokens.accessToken,
          expiresAt: tokens.expiresIn === null ? null : this.#now() + tokens.expiresIn * 1000,
          ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
        });
        return user;
      });
    });
  }

  #now(): number {
    return (this.#deps.now ?? Date.now)();
  }

  #base(): string {
    return (this.#deps.apiBaseUrl ?? '').replace(/\/+$/, '');
  }

  #json(url: string, init: RequestInit): Promise<unknown> {
    const doFetch = this.#deps.fetch ?? ((input, options) => fetch(input, options));
    return doFetch(url, init)
      .then((res): Promise<unknown> | null => (res.ok ? res.json() : null))
      .catch(() => null);
  }

  #callTokenEndpoint(body: URLSearchParams): Promise<TokenResponse | null> {
    if (!this.#deps.apiBaseUrl) return Promise.resolve(null);
    return this.#json(`${this.#base()}/proxy/c2/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    }).then(tokenResponseOf);
  }

  #fetchUser(accessToken: string): Promise<C2User | null> {
    if (!this.#deps.apiBaseUrl) return Promise.resolve(null);
    return this.#json(`${this.#base()}/proxy/c2/users/me`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).then(userOf);
  }
}

function getClientId(): string | undefined {
  const value: unknown = import.meta.env['VITE_C2_CLIENT_ID'];
  return typeof value === 'string' ? value : undefined;
}

function defaultRedirectUri(): string {
  if (typeof window === 'undefined') return '';
  const base = import.meta.env.BASE_URL.replace(/\/$/, '') + '/';
  return window.location.origin + base + 'auth/c2/callback/';
}

function generateDefaultState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Lazily-constructed singleton used by the Svelte shell. */
let singleton: C2AuthService | null = null;

/** The app's one Concept2 link, over the app's one partner store. */
export function getC2AuthService(links: PartnerLinkPort, apiBaseUrl: string | null): C2AuthService {
  if (singleton) return singleton;
  singleton = new C2AuthService({ links, apiBaseUrl });
  return singleton;
}

/** Test seam — clear the singleton so each test starts fresh. */
export function __resetC2AuthServiceSingletonForTests(): void {
  singleton = null;
}
