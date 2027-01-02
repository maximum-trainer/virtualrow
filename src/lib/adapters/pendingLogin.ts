/**
 * The intervals.icu sign-in handoff between tabs.
 *
 * With the intervals.icu app installed on Android, the authorize link opens in
 * that app and the redirect back opens VirtualRow in a new browser tab. That
 * tab has none of the starting tab's sessionStorage, so the state and PKCE
 * verifier are missing and sign-in fails as "session expired". The starting tab
 * also writes them here, to localStorage (shared by the browser's tabs), keyed
 * by the state value, good for ten minutes and taken once.
 *
 * Every call swallows storage errors (private windows, blocked storage): the
 * handoff is a fallback, and the sessionStorage path still works without it.
 */
export const PENDING_LOGIN_TTL_MS = 10 * 60 * 1000;

const KEY_PREFIX = 'vr_auth_pending:';

interface PendingLogin {
  readonly verifier: string;
  readonly expiresAt: number;
}

function parsePending(raw: string | null): PendingLogin | null {
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const verifier: unknown = Reflect.get(value, 'verifier');
    const expiresAt: unknown = Reflect.get(value, 'expiresAt');
    return typeof verifier === 'string' && verifier.length > 0 && typeof expiresAt === 'number'
      ? { verifier, expiresAt }
      : null;
  } catch {
    return null;
  }
}

function pendingKeys(storage: Storage): string[] {
  const keys: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (key?.startsWith(KEY_PREFIX)) keys.push(key);
  }
  return keys;
}

/** Drop handoffs from sign-ins that were started and never finished. */
function pruneExpired(storage: Storage, now: number): void {
  for (const key of pendingKeys(storage)) {
    const pending = parsePending(storage.getItem(key));
    if (pending === null || pending.expiresAt < now) storage.removeItem(key);
  }
}

export function savePendingLogin(storage: Storage, state: string, verifier: string, now: number): void {
  try {
    pruneExpired(storage, now);
    const pending: PendingLogin = { verifier, expiresAt: now + PENDING_LOGIN_TTL_MS };
    storage.setItem(KEY_PREFIX + state, JSON.stringify(pending));
  } catch {
    // Storage unavailable: the same-tab path still works.
  }
}

/** The verifier saved for `state`, removed as it is read; null if none or expired. */
export function takePendingLogin(storage: Storage, state: string, now: number): string | null {
  try {
    const key = KEY_PREFIX + state;
    const pending = parsePending(storage.getItem(key));
    storage.removeItem(key);
    return pending !== null && pending.expiresAt >= now ? pending.verifier : null;
  } catch {
    return null;
  }
}
