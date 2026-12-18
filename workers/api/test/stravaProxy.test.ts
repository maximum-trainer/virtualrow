import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

/**
 * #417 — Strava proxy. The Worker injects the client secret at the edge, so
 * the SPA never carries it; uploads and status polls pass the athlete's own
 * Strava bearer through. Forwarded fields are a load-bearing contract (the
 * mt-intervals-proxy field-drop that broke PKCE, #398).
 */

const ORIGIN = 'https://maximum-trainer.github.io';

let env: Env;
let handler: ReturnType<typeof createHandler>;
let upstream: ReturnType<typeof vi.fn>;

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Origin', ORIGIN);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

beforeEach(() => {
  env = {
    DB: migratedDb().d1,
    ALLOWED_ORIGINS: ORIGIN,
    STRAVA_CLIENT_ID: 'strava-id',
    STRAVA_CLIENT_SECRET: 'strava-secret',
  };
  upstream = vi.fn(async () => Response.json({ access_token: 'a', refresh_token: 'r', expires_at: 2 }, { status: 200 }));
  (globalThis as unknown as { fetch: typeof fetch }).fetch = upstream as unknown as typeof fetch;
  handler = createHandler({ fetchAthlete: async () => null, now: () => 1_000 });
});

describe('/proxy/strava/oauth/token', () => {
  it('injects client_id + client_secret and forwards only the grant fields', async () => {
    const res = await call('/proxy/strava/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: 'c', client_secret: 'evil', extra: 'x' }).toString(),
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe(ORIGIN);
    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.strava.com/oauth/token');
    const sent = new URLSearchParams(init.body as string);
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code')).toBe('c');
    expect(sent.get('client_id')).toBe('strava-id');
    expect(sent.get('client_secret')).toBe('strava-secret');
    expect(sent.has('extra')).toBe(false);
  });

  it('forwards refresh_token and refuses other grants', async () => {
    await call('/proxy/strava/oauth/token', {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'rt' }).toString(),
    });
    const sent = new URLSearchParams((upstream.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);
    expect(sent.get('refresh_token')).toBe('rt');
    const bad = await call('/proxy/strava/oauth/token', { method: 'POST', body: 'grant_type=password' });
    expect(bad.status).toBe(400);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('is 503 when the secrets are unset, so no request reaches Strava', async () => {
    delete env.STRAVA_CLIENT_SECRET;
    const res = await call('/proxy/strava/oauth/token', { method: 'POST', body: 'grant_type=refresh_token' });
    expect(res.status).toBe(503);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('/proxy/strava uploads and athlete', () => {
  it('passes a multipart upload through with the bearer, untouched', async () => {
    upstream.mockResolvedValueOnce(Response.json({ id: 7, status: 'processing' }, { status: 201 }));
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array([1, 2, 3])]), 'row.fit');
    form.append('data_type', 'fit');
    const req = new Request('https://api.test/proxy/strava/uploads', {
      method: 'POST',
      headers: { Authorization: 'Bearer athlete', Origin: ORIGIN },
      body: form,
    });
    const res = await handler.fetch(req, env);
    expect(res.status).toBe(201);
    const [url, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://www.strava.com/api/v3/uploads');
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer athlete');
    expect(headers.get('Content-Type')).toMatch(/^multipart\/form-data; boundary=/);
    const echoed = await new Request('https://x', { method: 'POST', headers, body: init.body as ArrayBuffer }).formData();
    expect(echoed.get('data_type')).toBe('fit');
  });

  it('refuses an upload without a bearer or that is not multipart', async () => {
    expect((await call('/proxy/strava/uploads', { method: 'POST', body: 'x' })).status).toBe(401);
    const notForm = await call('/proxy/strava/uploads', {
      method: 'POST',
      headers: { Authorization: 'Bearer a', 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(notForm.status).toBe(415);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('polls an upload, reads the athlete, deauthorizes, and 404s the rest', async () => {
    const auth = { Authorization: 'Bearer a' };
    await call('/proxy/strava/uploads/123', { headers: auth });
    await call('/proxy/strava/athlete', { headers: auth });
    await call('/proxy/strava/oauth/deauthorize', { method: 'POST', headers: auth });
    expect(upstream.mock.calls.map((c) => (c as unknown as [string])[0])).toEqual([
      'https://www.strava.com/api/v3/uploads/123',
      'https://www.strava.com/api/v3/athlete',
      'https://www.strava.com/oauth/deauthorize',
    ]);
    expect((await call('/proxy/strava/activities', { headers: auth })).status).toBe(404);
    expect((await call('/proxy/strava/uploads/abc', { headers: auth })).status).toBe(404);
  });
});

describe('Strava in the token store and profile (#417)', () => {
  it('stores a strava refresh token row and a strava profile field', async () => {
    const raw = migratedDb().raw;
    raw.exec(`INSERT INTO users (id, intervals_icu_id, display_name, email, created_at, updated_at) VALUES ('u', 'i1', 'A', NULL, 1, 1)`);
    raw.exec(`INSERT INTO oauth_tokens (user_id, provider, refresh_token_ciphertext, refresh_token_iv, updated_at) VALUES ('u', 'strava', x'00', x'00', 1)`);
    expect(() =>
      raw.exec(`INSERT INTO oauth_tokens (user_id, provider, refresh_token_ciphertext, refresh_token_iv, updated_at) VALUES ('u', 'garmin', x'00', x'00', 1)`),
    ).toThrow();
    raw.exec(`INSERT INTO user_profile (user_id, strava, strava_updated_at, updated_at) VALUES ('u', '{"enabled":true}', 5, 5)`);
    const row = raw.prepare(`SELECT strava FROM user_profile WHERE user_id = 'u'`).get() as { strava: string };
    expect(JSON.parse(row.strava)).toEqual({ enabled: true });
  });
});
