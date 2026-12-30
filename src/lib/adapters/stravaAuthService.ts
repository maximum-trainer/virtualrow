/**
 * Strava OAuth 2.0 authorization-code flow (#417).
 *
 * Same shape as the Concept2 Logbook link (`c2AuthService.ts`): the browser
 * never sees the client secret, because the virtualrow-api Worker exchanges
 * the code and refreshes tokens at `/proxy/strava/oauth/token` with
 * `STRAVA_CLIENT_SECRET` injected server-side. The refresh token is mirrored
 * into the encrypted D1 token store (`/api/tokens/strava`), so the link
 * follows the athlete to every browser they sign in from.
 *
 * Strava specifics:
 *  - Access tokens last six hours; `getFreshAccessToken()` refreshes first
 *    when the held one is about to expire.
 *  - Refresh tokens rotate: every refresh returns a new one, which replaces
 *    the stored copy.
 *  - The athlete can untick "Upload activities" on Strava's consent screen;
 *    the callback's `scope` then lacks `activity:write` and the link is
 *    refused with a message rather than half-made.
 *
 * Environment variables:
 *   VITE_STRAVA_CLIENT_ID — public client id from strava.com/settings/api
 *   VITE_API_BASE_URL     — the Worker; without it the feature is disabled.
 */

import { Data, Effect } from 'effect';
import { readApiBaseUrl } from './apiBaseUrl';
import type { PartnerLink, PartnerLinkStore } from './partnerLinkStore';

const STRAVA_AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
/** `activity:write` uploads rows; `read` is what `/athlete` needs. */
export const STRAVA_SCOPES = ['read', 'activity:write'] as const;

/** Refresh this long before Strava's expiry so an upload never races it. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export interface StravaUser {
  id: string;
  name: string;
  avatarUrl?: string;
}

export const isStravaUser = (value: unknown): value is StravaUser =>
  typeof value === 'object' &&
  value !== null &&
  'id' in value &&
  typeof value.id === 'string' &&
  'name' in value &&
  typeof value.name === 'string';

/** Why a link did not complete. `message` is shown to the athlete as-is. */
export class StravaLinkFailed extends Data.TaggedError('StravaLinkFailed')<{ readonly message: string }> {}

export interface StravaAuthServiceDeps {
  /**
   * #1707 — where the link lives: the account's D1 token row and the tab's
   * cache, keyed to the signed-in account. The service keeps no copy.
   */
  links: PartnerLinkStore;
  apiBaseUrl: string | null;
  /** Left out, read from `VITE_STRAVA_CLIENT_ID`. */
  clientId?: string | undefined;
  fetch?: typeof fetch;
  redirect?: (url: string) => void;
  generateState?: () => string;
  getRedirectUri?: () => string;
  now?: () => number;
}

interface RawTokenResponse {
  access_token?: string;
  refresh_token?: string;
  /** Epoch **seconds**. */
  expires_at?: number;
  expires_in?: number;
  athlete?: RawAthlete;
}

interface RawAthlete {
  id?: number | string;
  firstname?: string;
  lastname?: string;
  username?: string | null;
  profile_medium?: string;
}

export function toStravaUser(raw: RawAthlete | undefined | null): StravaUser | null {
  if (!raw || raw.id === undefined) return null;
  const name =
    [raw.firstname, raw.lastname].filter(Boolean).join(' ').trim() || raw.username || `Athlete ${raw.id}`;
  const user: StravaUser = { id: String(raw.id), name };
  // Strava's placeholder avatar is a relative "avatar/athlete/large.png".
  if (raw.profile_medium && /^https:\/\//.test(raw.profile_medium)) user.avatarUrl = raw.profile_medium;
  return user;
}

function parseJson<T>(text: string): T | null {
  try {
    const value: T = JSON.parse(text);
    return value;
  } catch {
    return null;
  }
}

/** One JSON round-trip; any failure (network, non-2xx, bad body) is `null`. */
function fetchJson<T>(doFetch: typeof fetch, url: string, init: RequestInit): Effect.Effect<T | null> {
  return Effect.tryPromise(() => doFetch(url, init)).pipe(
    Effect.flatMap((res) =>
      res.ok ? Effect.tryPromise(() => res.text()).pipe(Effect.map((text) => parseJson<T>(text))) : Effect.succeed(null),
    ),
    Effect.orElseSucceed(() => null),
  );
}

const NO_LINK: PartnerLink<StravaUser> = { user: null, accessToken: null, refreshToken: null, expiresAt: null };

export class StravaAuthService {
  #deps: StravaAuthServiceDeps;

  constructor(deps: StravaAuthServiceDeps) {
    this.#deps = deps;
  }

  /**
   * True when this build has a Worker. The client id comes from the build
   * when it has one, else from the Worker's authorize route (the dev site is
   * built by main's workflow copy, which may not pass `VITE_STRAVA_CLIENT_ID`).
   */
  get isEnabled(): boolean {
    return this.#deps.apiBaseUrl !== null;
  }

  get isLinked(): boolean {
    return this.getUser() !== null;
  }

  getUser(): StravaUser | null {
    return this.#link().user;
  }

  /**
   * Send the athlete to Strava's consent page. Throws when the build has no
   * Worker, or nobody is signed in (#1707: the link belongs to an account).
   */
  startLogin(): void {
    if (this.#deps.apiBaseUrl === null) throw new Error('Strava linking needs the VirtualRow Worker (VITE_API_BASE_URL)');
    if (this.#deps.links.accountId() === null) throw new Error('Sign in with intervals.icu first, then link Strava.');
    const state = (this.#deps.generateState ?? generateDefaultState)();
    this.#deps.links.beginOAuth('strava', state);
    const go = this.#deps.redirect ?? ((u: string) => { window.location.href = u; });
    const clientId = this.#clientId();
    if (!clientId) {
      // The Worker holds the client id and 302s on to the same consent page.
      const viaWorker = new URLSearchParams({ redirect_uri: this.#redirectUri(), state });
      go(`${this.#base()}/proxy/strava/oauth/authorize?${viaWorker.toString()}`);
      return;
    }
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: this.#redirectUri(),
      approval_prompt: 'auto',
      scope: STRAVA_SCOPES.join(','),
      state,
    });
    go(`${STRAVA_AUTHORIZE_URL}?${params.toString()}`);
  }

  /** Finish the link from the callback page's query string. */
  handleCallback(params: URLSearchParams): Effect.Effect<StravaUser, StravaLinkFailed> {
    return Effect.suspend(() => {
      const stored = this.#deps.links.takeOAuthState('strava');
      const error = params.get('error');
      if (error) {
        return Effect.fail(
          new StravaLinkFailed({
            message: error === 'access_denied' ? 'You cancelled the Strava link.' : `Strava declined the request: ${error}`,
          }),
        );
      }
      const code = params.get('code');
      const state = params.get('state');
      if (!code || !state || !stored || stored !== state) {
        return Effect.fail(new StravaLinkFailed({ message: 'The Strava link expired. Please try again.' }));
      }
      if (this.#deps.links.accountId() === null) {
        return Effect.fail(new StravaLinkFailed({ message: 'Sign in with intervals.icu first, then link Strava.' }));
      }
      const granted = (params.get('scope') ?? '').split(',');
      if (!granted.includes('activity:write')) {
        return Effect.fail(
          new StravaLinkFailed({
            message:
              'VirtualRow needs permission to upload your activities. Link again and leave "Upload your activities" ticked.',
          }),
        );
      }
      return this.#callTokenEndpoint(new URLSearchParams({ grant_type: 'authorization_code', code })).pipe(
        Effect.flatMap((tokens) => {
          const access = tokens?.access_token;
          if (!tokens || !access) {
            return Effect.fail(new StravaLinkFailed({ message: 'VirtualRow could not link your Strava account. Please retry.' }));
          }
          const fromExchange = toStravaUser(tokens.athlete);
          const userEffect = fromExchange ? Effect.succeed<StravaUser | null>(fromExchange) : this.#fetchAthlete(access);
          return userEffect.pipe(
            Effect.flatMap((user) => {
              if (!user) {
                return Effect.fail(new StravaLinkFailed({ message: 'VirtualRow could not read your Strava profile. Please retry.' }));
              }
              if (!this.#accept(tokens, user)) {
                return Effect.fail(new StravaLinkFailed({ message: 'Sign in with intervals.icu first, then link Strava.' }));
              }
              return Effect.succeed(user);
            }),
          );
        }),
      );
    });
  }

  /**
   * A valid access token for an upload, refreshing first when the held one
   * has expired or is about to. `null` when not linked or the refresh fails.
   */
  getFreshAccessToken(): Effect.Effect<string | null> {
    return Effect.suspend(() => {
      const link = this.#link();
      const held = link.accessToken;
      if (held && link.expiresAt !== null && link.expiresAt - EXPIRY_MARGIN_MS > this.#now()) {
        return Effect.succeed<string | null>(held);
      }
      return this.#refreshTokenSource().pipe(
        Effect.flatMap((refreshToken) =>
          refreshToken
            ? this.#callTokenEndpoint(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }))
            : Effect.succeed(null),
        ),
        Effect.map((tokens) => {
          if (!tokens?.access_token) return null;
          return this.#accept(tokens, this.#link().user) ? tokens.access_token : null;
        }),
      );
    });
  }

  /** Recover a link made on another device (or before a sign-out) from the D1 mirror. */
  hydrateFromStore(): Effect.Effect<StravaUser | null> {
    return Effect.suspend(() => {
      const known = this.getUser();
      if (known) return Effect.succeed<StravaUser | null>(known);
      return this.getFreshAccessToken().pipe(
        Effect.flatMap((token) => (token ? this.#fetchAthlete(token) : Effect.succeed(null))),
        Effect.map((user) => (user && this.#deps.links.write('strava', { ...this.#link(), user }) ? user : null)),
      );
    });
  }

  /** Revoke the grant on Strava, then forget every copy here and in D1. */
  disconnect(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const token = this.#link().accessToken;
      const revoke =
        token && this.#deps.apiBaseUrl
          ? fetchJson<unknown>(this.#fetch(), `${this.#base()}/proxy/strava/oauth/deauthorize`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}` },
            })
          : Effect.succeed(null);
      return revoke.pipe(
        Effect.flatMap(() => Effect.promise(() => this.#deps.links.forget('strava'))),
        Effect.asVoid,
      );
    });
  }

  // ─── internals ───────────────────────────────────────────────────────────

  /** This account's link, or an empty one. */
  #link(): PartnerLink<StravaUser> {
    return this.#deps.links.read('strava', isStravaUser) ?? NO_LINK;
  }

  #refreshTokenSource(): Effect.Effect<string | null> {
    const held = this.#link().refreshToken;
    if (held) return Effect.succeed<string | null>(held);
    return Effect.promise(() => this.#deps.links.mirrored('strava'));
  }

  /**
   * Take a token response into the link. Strava rotates refresh tokens: a
   * new one goes to the D1 copy too, or the next device's refresh fails.
   * False when nobody is signed in to hold it.
   */
  #accept(tokens: RawTokenResponse, user: StravaUser | null): boolean {
    const previous = this.#link();
    const expiresAt =
      typeof tokens.expires_at === 'number'
        ? tokens.expires_at * 1000
        : typeof tokens.expires_in === 'number'
          ? this.#now() + tokens.expires_in * 1000
          : null;
    const refreshToken = tokens.refresh_token ?? previous.refreshToken;
    const saved = this.#deps.links.write('strava', {
      user,
      accessToken: tokens.access_token ?? null,
      refreshToken,
      expiresAt,
    });
    if (saved && refreshToken && refreshToken !== previous.refreshToken) {
      this.#deps.links.mirror('strava', refreshToken, expiresAt);
    }
    return saved;
  }

  #clientId(): string | undefined {
    if ('clientId' in this.#deps) return this.#deps.clientId;
    const fromEnv: unknown = import.meta.env['VITE_STRAVA_CLIENT_ID'];
    return typeof fromEnv === 'string' && fromEnv ? fromEnv : undefined;
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  #fetch(): typeof fetch {
    return this.#deps.fetch ?? ((input, init) => fetch(input, init));
  }

  #base(): string {
    return (this.#deps.apiBaseUrl ?? '').replace(/\/+$/, '');
  }

  #redirectUri(): string {
    if (this.#deps.getRedirectUri) return this.#deps.getRedirectUri();
    const base = import.meta.env.BASE_URL.replace(/\/$/, '') + '/';
    return window.location.origin + base + 'auth/strava/callback/';
  }

  #callTokenEndpoint(body: URLSearchParams): Effect.Effect<RawTokenResponse | null> {
    if (!this.#deps.apiBaseUrl) return Effect.succeed(null);
    return fetchJson<RawTokenResponse>(this.#fetch(), `${this.#base()}/proxy/strava/oauth/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
  }

  #fetchAthlete(accessToken: string): Effect.Effect<StravaUser | null> {
    if (!this.#deps.apiBaseUrl) return Effect.succeed(null);
    return fetchJson<RawAthlete>(this.#fetch(), `${this.#base()}/proxy/strava/athlete`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }).pipe(Effect.map(toStravaUser));
  }
}

function generateDefaultState(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

let singleton: StravaAuthService | null = null;

/** The app's one Strava link, over the shared partner link store. */
export function getStravaAuthService(links: PartnerLinkStore): StravaAuthService {
  if (singleton) return singleton;
  singleton = new StravaAuthService({ links, apiBaseUrl: readApiBaseUrl() });
  return singleton;
}

export function __resetStravaAuthServiceSingletonForTests(): void {
  singleton = null;
}
