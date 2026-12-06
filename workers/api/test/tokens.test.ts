import { describe, it, expect, beforeEach, vi, type Mock } from 'vitest';
import type { FetchAthlete } from '../src/auth';
import { createHandler, type Env } from '../src/worker';
import { __test } from '../src/tokens';
import { migratedDb } from './helpers/sqliteD1';

/**
 * Round-trip + authorisation + encryption-at-rest checks for the Worker's
 * oauth token endpoint (#999 FR5 / NFR4).
 */

const ORIGIN = 'https://maximum-trainer.github.io';
const TOKENS: Record<string, { id: string; name: string; email: string }> = {
  'tok-a': { id: '111', name: 'Ada', email: 'ada@example.test' },
  'tok-b': { id: '222', name: 'Bo', email: 'bo@example.test' },
};

// Base64("0123456789abcdef0123456789abcdef") — 32 bytes.
const ENCRYPTION_KEY = btoa('0123456789abcdef0123456789abcdef');

let env: Env;
let handler: ReturnType<typeof createHandler>;
let fetchAthlete: Mock<FetchAthlete>;

function call(path: string, init: RequestInit & { token?: string } = {}) {
  const headers = new Headers(init.headers);
  headers.set('Origin', ORIGIN);
  if (init.token) headers.set('Authorization', `Bearer ${init.token}`);
  return handler.fetch(new Request(`https://api.test${path}`, { ...init, headers }), env);
}

function put(path: string, token: string, body: unknown) {
  return call(path, {
    method: 'PUT',
    token,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  const db = migratedDb();
  env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN, TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY };
  fetchAthlete = vi.fn(async (token: string) => TOKENS[token] ?? null);
  handler = createHandler({ fetchAthlete, now: () => 2_000 });
});

describe('oauth token API', () => {
  it('stores and reads back a refresh token round-trip', async () => {
    const put1 = await put('/api/tokens/intervals', 'tok-a', { refreshToken: 'r-one', expiresAt: 9_999 });
    expect(put1.status).toBe(200);
    const get1 = await call('/api/tokens/intervals', { token: 'tok-a' });
    expect(get1.status).toBe(200);
    const body = (await get1.json()) as { value: { refreshToken: string; expiresAt: number; updatedAt: number } | null };
    expect(body.value).toEqual({ refreshToken: 'r-one', expiresAt: 9_999, updatedAt: 2_000 });
  });

  it('replaces the stored token on a second PUT', async () => {
    await put('/api/tokens/intervals', 'tok-a', { refreshToken: 'r-one', expiresAt: 9_000 });
    await put('/api/tokens/intervals', 'tok-a', { refreshToken: 'r-two', expiresAt: 10_000 });
    const res = await call('/api/tokens/intervals', { token: 'tok-a' });
    const body = (await res.json()) as { value: { refreshToken: string } | null };
    expect(body.value?.refreshToken).toBe('r-two');
  });

  it('returns null for a user with no stored token', async () => {
    const res = await call('/api/tokens/intervals', { token: 'tok-a' });
    const body = (await res.json()) as { value: unknown };
    expect(body.value).toBeNull();
  });

  it('isolates tokens between athletes', async () => {
    await put('/api/tokens/intervals', 'tok-a', { refreshToken: 'secret-ada' });
    const res = await call('/api/tokens/intervals', { token: 'tok-b' });
    const body = (await res.json()) as { value: unknown };
    expect(body.value).toBeNull();
  });

  it('deletes a stored token on DELETE', async () => {
    await put('/api/tokens/intervals', 'tok-a', { refreshToken: 'r-one' });
    const del = await call('/api/tokens/intervals', { method: 'DELETE', token: 'tok-a' });
    expect(del.status).toBe(204);
    const get = await call('/api/tokens/intervals', { token: 'tok-a' });
    const body = (await get.json()) as { value: unknown };
    expect(body.value).toBeNull();
  });

  it('refuses an unknown provider with 404', async () => {
    const res = await put('/api/tokens/garmin', 'tok-a', { refreshToken: 'x' });
    expect(res.status).toBe(404);
  });

  it('refuses a request without a bearer with 401', async () => {
    const res = await call('/api/tokens/intervals');
    expect(res.status).toBe(401);
  });

  it('refuses a request with no encryption key configured', async () => {
    env = { ...env, TOKEN_ENCRYPTION_KEY: undefined };
    const res = await call('/api/tokens/intervals', { token: 'tok-a' });
    expect(res.status).toBe(503);
  });

  it('rejects a malformed PUT body with 400', async () => {
    const res = await put('/api/tokens/intervals', 'tok-a', { refreshToken: 42 });
    expect(res.status).toBe(400);
  });

  it('stores only ciphertext in D1 — the raw token is not readable from the row', async () => {
    const db = migratedDb();
    const envLocal: Env = { DB: db.d1, ALLOWED_ORIGINS: ORIGIN, TOKEN_ENCRYPTION_KEY: ENCRYPTION_KEY };
    const h = createHandler({ fetchAthlete, now: () => 2_000 });
    await h.fetch(
      new Request('https://api.test/api/tokens/intervals', {
        method: 'PUT',
        headers: { Origin: ORIGIN, Authorization: 'Bearer tok-a', 'Content-Type': 'application/json' },
        body: JSON.stringify({ refreshToken: 'the-secret-token' }),
      }),
      envLocal,
    );
    const row = db.raw.prepare('SELECT refresh_token_ciphertext AS ct FROM oauth_tokens').get() as { ct: Uint8Array };
    const asString = new TextDecoder().decode(row.ct);
    expect(asString.includes('the-secret-token')).toBe(false);
  });

  it('encrypts under AES-GCM — the key decrypts the bytes back to the plaintext', async () => {
    const { ciphertext, iv } = await __test.encrypt('plain', ENCRYPTION_KEY);
    const plain = await __test.decrypt(ciphertext, iv, ENCRYPTION_KEY);
    expect(plain).toBe('plain');
  });
});
