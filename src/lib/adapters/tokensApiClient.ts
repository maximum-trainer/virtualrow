/**
 * Client for the virtualrow Worker's encrypted-at-rest OAuth token store
 * (#999 FR5). Lives beside `profileApiClient.ts` and uses the same bearer-
 * token-over-fetch pattern: the athlete's intervals.icu access token is the
 * only auth to `/api/tokens/{provider}`.
 *
 * Every failure (no bearer, network, 401, 5xx) resolves to `null` so callers
 * fall back to sessionStorage — guests have no D1 row, and a signed-in client
 * that briefly can't reach the Worker still rows.
 */
export type TokenProvider = 'intervals' | 'c2' | 'strava';

export interface StoredToken {
  refreshToken: string;
  /** Milliseconds since epoch when the access token issued with this refresh token expires. */
  expiresAt: number | null;
  updatedAt: number;
}

export interface TokensApiClient {
  get(provider: TokenProvider): Promise<StoredToken | null>;
  put(provider: TokenProvider, refreshToken: string, expiresAt: number | null): Promise<StoredToken | null>;
  delete(provider: TokenProvider): Promise<boolean>;
}

export interface TokensApiClientOptions {
  baseUrl: string;
  getToken: () => string | null | Promise<string | null>;
  fetch?: typeof fetch;
}

export function createTokensApiClient(options: TokensApiClientOptions): TokensApiClient {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? ((input, init) => fetch(input, init));

  async function authed(path: string, init: RequestInit): Promise<Response | null> {
    const token = await options.getToken();
    if (!token) return null;
    try {
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      return await doFetch(`${base}${path}`, { ...init, headers });
    } catch {
      return null;
    }
  }

  return {
    async get(provider) {
      const res = await authed(`/api/tokens/${provider}`, { method: 'GET' });
      if (!res || !res.ok) return null;
      const body = (await res.json()) as { value: StoredToken | null };
      return body.value ?? null;
    },
    async put(provider, refreshToken, expiresAt) {
      const res = await authed(`/api/tokens/${provider}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken, expiresAt }),
      });
      if (!res || !res.ok) return null;
      const body = (await res.json()) as { value: StoredToken };
      return body.value;
    },
    async delete(provider) {
      const res = await authed(`/api/tokens/${provider}`, { method: 'DELETE' });
      return res !== null && res.ok;
    },
  };
}
