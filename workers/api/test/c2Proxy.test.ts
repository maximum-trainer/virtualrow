import { describe, it, expect, beforeEach, vi } from 'vitest';
import { createHandler, type Env } from '../src/worker';
import { migratedDb } from './helpers/sqliteD1';

/**
 * Concept2 Logbook OAuth proxy — the Worker injects `client_secret` at the
 * edge so the SPA bundle never carries it (#999 Phase 4, D6 fallback). These
 * tests pin the forwarded fields and the 503 behaviour when the secret is
 * unset — the mt-intervals-proxy precedent (field-dropping that broke PKCE
 * in #398) means the forwarded-field list is a load-bearing contract.
 */

const ORIGIN = 'https://maximum-trainer.github.io';
const C2_CLIENT_ID = 'c2-test-client';
const C2_CLIENT_SECRET = 'c2-test-secret';

let env: Env;
let handler: ReturnType<typeof createHandler>;
let upstream: ReturnType<typeof vi.fn>;

function call(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Origin', ORIGIN);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

beforeEach(() => {
  const db = migratedDb();
  env = {
    DB: db.d1,
    ALLOWED_ORIGINS: ORIGIN,
    C2_CLIENT_ID,
    C2_CLIENT_SECRET,
  };
  upstream = vi.fn(async () => new Response(JSON.stringify({ access_token: 'c2-access', refresh_token: 'c2-refresh', expires_in: 3600, token_type: 'Bearer' }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
  (globalThis as unknown as { fetch: typeof fetch }).fetch = upstream as unknown as typeof fetch;
  handler = createHandler({ fetchAthlete: async () => null, now: () => 1_000 });
});

describe('/proxy/c2/oauth/access_token', () => {
  it('injects client_id + client_secret and forwards authorization_code', async () => {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: 'the-code',
      redirect_uri: 'https://maximum-trainer.github.io/virtualrow/app/auth/c2/callback/',
    });
    const res = await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    expect(res.status).toBe(200);

    expect(upstream).toHaveBeenCalledOnce();
    const [targetUrl, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(targetUrl).toBe('https://log.concept2.com/oauth/access_token');
    const sent = new URLSearchParams((init.body as string) ?? '');
    expect(sent.get('grant_type')).toBe('authorization_code');
    expect(sent.get('code')).toBe('the-code');
    expect(sent.get('redirect_uri')).toBe('https://maximum-trainer.github.io/virtualrow/app/auth/c2/callback/');
    expect(sent.get('client_id')).toBe(C2_CLIENT_ID);
    expect(sent.get('client_secret')).toBe(C2_CLIENT_SECRET);
  });

  it('forwards refresh_token grant and injects the secret', async () => {
    const body = new URLSearchParams({ grant_type: 'refresh_token', refresh_token: 'rt-1' });
    await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const [, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    const sent = new URLSearchParams((init.body as string) ?? '');
    expect(sent.get('grant_type')).toBe('refresh_token');
    expect(sent.get('refresh_token')).toBe('rt-1');
    expect(sent.get('client_secret')).toBe(C2_CLIENT_SECRET);
  });

  it('drops unknown body fields (never forwards client_secret from the client)', async () => {
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code: 'c',
      // An attacker-shaped client passing its own secret must not be forwarded.
      client_secret: 'attacker-chosen',
      evil_field: 'x',
    });
    await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    const [, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    const sent = new URLSearchParams((init.body as string) ?? '');
    expect(sent.get('client_secret')).toBe(C2_CLIENT_SECRET);
    expect(sent.get('evil_field')).toBeNull();
  });

  it('rejects an unsupported grant_type with 400', async () => {
    const body = new URLSearchParams({ grant_type: 'password', username: 'x', password: 'y' });
    const res = await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('returns 503 when the OAuth client is not configured', async () => {
    env = { ...env, C2_CLIENT_SECRET: undefined };
    const res = await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=x',
    });
    expect(res.status).toBe(503);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('c2-oauth-disabled');
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the upstream status through on an error', async () => {
    upstream.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400, headers: { 'Content-Type': 'application/json' } }),
    );
    const res = await call('/proxy/c2/oauth/access_token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'grant_type=authorization_code&code=expired',
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('invalid_grant');
  });
});

describe('/proxy/c2/users/me', () => {
  it('proxies with the caller\'s bearer', async () => {
    upstream.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 42, username: 'rowerdan' } }), { status: 200, headers: { 'Content-Type': 'application/json' } }),
    );
    const res = await call('/proxy/c2/users/me', {
      method: 'GET',
      headers: { Authorization: 'Bearer c2-access' },
    });
    expect(res.status).toBe(200);
    const [targetUrl, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(targetUrl).toBe('https://log.concept2.com/api/users/me');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer c2-access');
  });

  it('refuses without a bearer with 401', async () => {
    const res = await call('/proxy/c2/users/me', { method: 'GET' });
    expect(res.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });
});

describe('/proxy/c2/users/me/results', () => {
  it('posts the JSON row to Logbook with the caller\'s bearer', async () => {
    upstream.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 777 } }), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    );
    const payload = { type: 'rower', date: '2026-12-05 09:00:00', distance: 5000, time: 12000, workout_type: 'other' };
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    expect(res.status).toBe(201);
    const [targetUrl, init] = upstream.mock.calls[0] as unknown as [string, RequestInit];
    expect(targetUrl).toBe('https://log.concept2.com/api/users/me/results');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('Authorization')).toBe('Bearer c2-access');
    expect(JSON.parse(init.body as string)).toEqual(payload);
  });

  // A 4.3 km row (834 strokes) came back "too-large" against the old 32 KB cap
  // (2026-12-31). The product has to carry stroke data for rows up to 50 km.
  it('forwards a 50 km row with stroke data for every stroke', async () => {
    upstream.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 778 } }), { status: 201, headers: { 'Content-Type': 'application/json' } }),
    );
    // ~4 h at 24 spm: 6,000 strokes with heart rate, the worst case per stroke.
    const stroke_data = Array.from({ length: 6_000 }, (_, i) => ({ t: 144_000 + i, d: 500_000 + i, p: 1_234, spm: 24, hr: 150 }));
    const body = JSON.stringify({ type: 'rower', date: '2026-12-31 07:40:00', distance: 50_000, time: 144_000, workout_type: 'other', stroke_data });
    expect(body.length).toBeGreaterThan(250_000);
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body,
    });
    expect(res.status).toBe(201);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('still refuses an absurd body (over 2 MB) with 413 and sends nothing on', async () => {
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body: JSON.stringify({ type: 'rower', pad: 'x'.repeat(2 * 1024 * 1024) }),
    });
    expect(res.status).toBe(413);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('refuses without a bearer with 401', async () => {
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects a non-JSON body with 400', async () => {
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body: 'not-json',
    });
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('rejects a JSON array body (must be an object)', async () => {
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body: '[]',
    });
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it('passes the upstream 409 duplicate through', async () => {
    upstream.mockResolvedValueOnce(
      new Response(JSON.stringify({ data: { id: 777 } }), { status: 409, headers: { 'Content-Type': 'application/json' } }),
    );
    const res = await call('/proxy/c2/users/me/results', {
      method: 'POST',
      headers: { Authorization: 'Bearer c2-access', 'Content-Type': 'application/json' },
      body: '{"type":"rower"}',
    });
    expect(res.status).toBe(409);
  });
});

describe('/proxy/c2/* surface', () => {
  it('returns 404 for an un-mapped path', async () => {
    const res = await call('/proxy/c2/results', {
      method: 'GET',
      headers: { Authorization: 'Bearer c2-access' },
    });
    expect(res.status).toBe(404);
    expect(upstream).not.toHaveBeenCalled();
  });
});
