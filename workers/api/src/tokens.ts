/**
 * Encrypted-at-rest OAuth refresh token storage (#999 FR5 / NFR4).
 *
 * The Worker holds a 256-bit symmetric key in the `TOKEN_ENCRYPTION_KEY`
 * secret; refresh tokens are AES-GCM encrypted before they hit D1 and
 * decrypted before being handed back to the client. The key never leaves
 * the Worker, so raw tokens cannot be read from the database alone — a dump
 * of `oauth_tokens` is just ciphertext + IV + updated_at.
 *
 * Shape of the stored row is defined in `db/migrations/0004_oauth_tokens.sql`.
 */

const PROVIDERS = ['intervals', 'c2', 'strava'] as const;
export type TokenProvider = (typeof PROVIDERS)[number];

export function isTokenProvider(name: string): name is TokenProvider {
  return (PROVIDERS as readonly string[]).includes(name);
}

/** Wire shape the client sees. The ciphertext never leaves the Worker. */
export interface StoredToken {
  refreshToken: string;
  expiresAt: number | null;
  updatedAt: number;
}

const MAX_TOKEN_BYTES = 8 * 1024;
const IV_BYTES = 12;

/**
 * Why tokens can't be stored, or null when the key is usable (#1707). The
 * health check reports it, so a missing or malformed secret fails the deploy
 * instead of every link quietly staying on one device.
 */
export function tokenKeyProblem(secretBase64: string | undefined): 'token-storage-disabled' | 'token-key-malformed' | null {
  if (!secretBase64) return 'token-storage-disabled';
  try {
    return atob(secretBase64).length === 32 ? null : 'token-key-malformed';
  } catch {
    return 'token-key-malformed';
  }
}

async function loadKey(secretBase64: string): Promise<CryptoKey> {
  // The secret is base64(32 random bytes). Anything else is a misconfig.
  const bytes = Uint8Array.from(atob(secretBase64), (c) => c.charCodeAt(0));
  if (bytes.length !== 32) {
    throw new Error('TOKEN_ENCRYPTION_KEY must decode to 32 bytes');
  }
  return crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

async function encrypt(plaintext: string, keySecret: string): Promise<{ ciphertext: Uint8Array; iv: Uint8Array }> {
  const key = await loadKey(keySecret);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const data = new TextEncoder().encode(plaintext);
  const buffer = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  return { ciphertext: new Uint8Array(buffer), iv };
}

async function decrypt(ciphertext: Uint8Array, iv: Uint8Array, keySecret: string): Promise<string> {
  const key = await loadKey(keySecret);
  const buffer = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
  return new TextDecoder().decode(buffer);
}

export async function getToken(
  db: D1Database,
  userId: string,
  provider: TokenProvider,
  keySecret: string,
): Promise<Response> {
  const row = await db
    .prepare(
      'SELECT refresh_token_ciphertext AS ct, refresh_token_iv AS iv, expires_at AS expires_at, updated_at AS updated_at FROM oauth_tokens WHERE user_id = ? AND provider = ?',
    )
    .bind(userId, provider)
    .first<{ ct: ArrayBuffer; iv: ArrayBuffer; expires_at: number | null; updated_at: number }>();
  if (!row) return Response.json({ value: null }, { status: 200 });
  const refreshToken = await decrypt(new Uint8Array(row.ct), new Uint8Array(row.iv), keySecret);
  const value: StoredToken = { refreshToken, expiresAt: row.expires_at, updatedAt: row.updated_at };
  return Response.json({ value });
}

export async function putToken(
  db: D1Database,
  userId: string,
  provider: TokenProvider,
  request: Request,
  keySecret: string,
  now: number,
): Promise<Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_TOKEN_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  let body: { refreshToken?: unknown; expiresAt?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return Response.json({ error: 'invalid-json' }, { status: 400 });
  }
  if (typeof body.refreshToken !== 'string' || body.refreshToken.length === 0) {
    return Response.json({ error: 'expected { refreshToken, expiresAt? }' }, { status: 400 });
  }
  const expiresAt =
    body.expiresAt === undefined || body.expiresAt === null
      ? null
      : typeof body.expiresAt === 'number' && Number.isFinite(body.expiresAt)
        ? body.expiresAt
        : null;
  const { ciphertext, iv } = await encrypt(body.refreshToken, keySecret);

  await db
    .prepare(
      `INSERT INTO oauth_tokens (user_id, provider, refresh_token_ciphertext, refresh_token_iv, expires_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id, provider) DO UPDATE SET
         refresh_token_ciphertext = excluded.refresh_token_ciphertext,
         refresh_token_iv = excluded.refresh_token_iv,
         expires_at = excluded.expires_at,
         updated_at = excluded.updated_at`,
    )
    .bind(userId, provider, ciphertext, iv, expiresAt, now)
    .run();
  return Response.json({ value: { refreshToken: body.refreshToken, expiresAt, updatedAt: now } satisfies StoredToken });
}

export async function deleteToken(
  db: D1Database,
  userId: string,
  provider: TokenProvider,
): Promise<Response> {
  await db
    .prepare('DELETE FROM oauth_tokens WHERE user_id = ? AND provider = ?')
    .bind(userId, provider)
    .run();
  return new Response(null, { status: 204 });
}

// Exported for the encryption round-trip test.
export const __test = { encrypt, decrypt };
