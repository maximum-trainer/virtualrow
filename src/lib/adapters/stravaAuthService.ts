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
 * #1707 — the link's identity and tokens live in the partner store
 * (`partnerLinkStore.ts`), keyed to the signed-in account and reset on
 * sign-out; this service keeps only Strava's flow. Linking needs a sign-in.
 *
 * Environment variables:
 *   VITE_STRAVA_CLIENT_ID — public client id from strava.com/settings/api
 *   VITE_API_BASE_URL     — the Worker; without it the feature is disabled.
 */

import { Data, Effect } from 'effect';
import type { PartnerLinkPort } from './partnerLinkStore';

const STRAVA_AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
/** `activity:write` uploads rows; `read` is what `/athlete` needs. */
export const STRAVA_SCOPES = ['read', 'activity:write'] as const;

/** Shown when a link is attempted signed out (#1707). */
export const STRAVA_SIGN_IN_FIRST = 'Sign in first, then link Strava.';

/** Refresh this long before Strava's expiry so an upload never races it. */
const EXPIRY_MARGIN_MS = 5 * 60 * 1000;

export interface StravaUser {
  id: string;
  name: string;
  avatarUrl?: string;
}

/** Why a link did not complete. `message` is shown to the athlete as-is. */
export class StravaLinkFailed extends Data.TaggedError('StravaLinkFailed')<{ readonly message: string }> {}

export interface StravaAuthServiceDeps {
  /** #1707 — where the link lives: the partner store, over the D1 mirror. */
  links: PartnerLinkPort;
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
    return this.#deps.links.get('strava').user;
  }

  /** Send the athlete to Strava's consent page. Throws without a Worker or while signed out. */
  startLogin(): void {
    if (this.#deps.apiBaseUrl === null) throw new Error('Strava linking needs the VirtualRow Worker (VITE_API_BASE_URL)');
    const state = (this.#deps.generateState ?? generateDefaultState)();
    if (!this.#deps.links.setOAuthState('strava', state)) throw new Error(STRAVA_SIGN_IN_FIRST);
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
      if (this.#deps.links.account() === null) {
        return Effect.fail(new StravaLinkFailed({ message: STRAVA_SIGN_IN_FIRST }));
      }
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
              this.#accept(tokens, user);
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
      const { accessToken: held, expiresAt } = this.#deps.links.get('strava');
      if (held && expiresAt !== null && expiresAt - EXPIRY_MARGIN_MS > this.#now()) {
        return Effect.succeed<string | null>(held);
      }
      return this.refreshAccessToken();
    });
  }

  /**
   * Trade the refresh token (this tab's, else the D1 copy) for a new access
   * token, whatever the held one's expiry. `null` when there is none or
   * Strava refuses it. The push calls this when an upload answers 401.
   */
  refreshAccessToken(): Effect.Effect<string | null> {
    return this.#refreshTokenSource().pipe(
      Effect.flatMap((refreshToken) =>
        refreshToken
          ? this.#callTokenEndpoint(new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }))
          : Effect.succeed(null),
      ),
      Effect.map((tokens) => {
        if (!tokens?.access_token) return null;
        this.#accept(tokens);
        return this.#deps.links.get('strava').accessToken;
      }),
    );
  }

  /**
   * Check with Strava that the link still works, refreshing when it refuses
   * the held token. Run in the background once a row starts (01-01, the
   * owner). False when not linked or no refresh helps.
   */
  revalidate(): Effect.Effect<boolean> {
    return Effect.suspend(() => {
      if (!this.getUser()) return Effect.succeed(false);
      return this.getFreshAccessToken().pipe(
        Effect.flatMap((token) => (token ? this.#fetchAthlete(token) : Effect.succeed(null))),
        Effect.flatMap((athlete) =>
          athlete ? Effect.succeed(true) : this.refreshAccessToken().pipe(Effect.map((token) => token !== null)),
        ),
        Effect.orElseSucceed(() => false),
      );
    });
  }

  /** Recover a link made on another device from the D1 mirror. */
  hydrateFromStore(): Effect.Effect<StravaUser | null> {
    return Effect.suspend(() => {
      const known = this.getUser();
      if (known) return Effect.succeed<StravaUser | null>(known);
      if (this.#deps.links.account() === null) return Effect.succeed<StravaUser | null>(null);
      return this.getFreshAccessToken().pipe(
        Effect.flatMap((token) => (token ? this.#fetchAthlete(token) : Effect.succeed(null))),
        Effect.tap((user) => {
          if (user) this.#deps.links.save('strava', { user });
        }),
      );
    });
  }

  /** Revoke the grant on Strava, then forget every copy here and in D1. */
  disconnect(): Effect.Effect<void> {
    return Effect.suspend(() => {
      const token = this.#deps.links.get('strava').accessToken;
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

  /** The held refresh token, else the D1 copy a link on another device left. */
  #refreshTokenSource(): Effect.Effect<string | null> {
    const held = this.#deps.links.get('strava').refreshToken;
    if (held) return Effect.succeed<string | null>(held);
    return Effect.promise(() => this.#deps.links.storedRefreshToken('strava'));
  }

  /**
   * Keep a token response. Strava rotates refresh tokens: the store mirrors a
   * new one into D1 so the next device's refresh does not fail.
   */
  #accept(tokens: RawTokenResponse, user?: StravaUser): void {
    const expiresAt =
      typeof tokens.expires_at === 'number'
        ? tokens.expires_at * 1000
        : typeof tokens.expires_in === 'number'
          ? this.#now() + tokens.expires_in * 1000
          : null;
    this.#deps.links.save('strava', {
      ...(user ? { user } : {}),
      accessToken: tokens.access_token ?? null,
      expiresAt,
      ...(tokens.refresh_token ? { refreshToken: tokens.refresh_token } : {}),
    });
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

/** The app's one Strava link, over the app's one partner store. */
export function getStravaAuthService(links: PartnerLinkPort, apiBaseUrl: string | null): StravaAuthService {
  if (singleton) return singleton;
  singleton = new StravaAuthService({ links, apiBaseUrl });
  return singleton;
}

export function __resetStravaAuthServiceSingletonForTests(): void {
  singleton = null;
}
