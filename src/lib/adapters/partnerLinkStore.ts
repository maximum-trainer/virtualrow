/**
 * #1707 — the one place partner links live: Strava and the Concept2 Logbook.
 *
 * A link is the partner identity plus its tokens. It is kept in two places:
 *  - the account's encrypted D1 token row (`/api/tokens/{partner}`), the
 *    copy that follows the athlete to every browser they sign in from;
 *  - a per-tab browser cache (sessionStorage `vr_{partner}_link` plus memory),
 *    stamped with the signed-in account's id, so a reload keeps the link
 *    without a round trip.
 *
 * A cached link is only ever answered for the account that wrote it, so a
 * signed-out browser has no partner identity or token to show. Sign-out calls
 * {@link PartnerLinkStore.resetLocal}, which removes every cached link, OAuth
 * state and partner preference from browser storage and memory; the D1 copies
 * stay, so the next sign-in brings them back. Only Disconnect deletes the D1
 * row ({@link PartnerLinkStore.forget}).
 */
import type { TokensApiClient } from './tokensApiClient';

export const PARTNERS = ['strava', 'c2'] as const;
export type PartnerId = (typeof PARTNERS)[number];

/** One partner link. `user` is null while tokens are known but the identity is still being read. */
export interface PartnerLink<U> {
  readonly user: U | null;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  /** Epoch ms the access token expires, when the partner says. */
  readonly expiresAt: number | null;
}

/** The browser-cache key for a partner's link. */
export const linkKey = (partner: PartnerId): string => `vr_${partner}_link`;
/** The OAuth `state` a partner's consent round trip carries (CSRF check). */
export const oauthStateKey = (partner: PartnerId): string => `vr_${partner}_oauth_state`;

/**
 * Partner preferences cached in localStorage (the "push my rows" yes/no
 * settings and their last-write stamps). The profile fields `strava` and
 * `c2` hold the account's copy.
 */
export const PARTNER_PREFERENCE_KEYS = [
  'virtualrow:stravaPushEnabled',
  'virtualrow:stravaPushEnabled:updatedAt',
  'virtualrow:c2PushEnabled',
  'virtualrow:c2PushEnabled:updatedAt',
] as const;

/** Keys each service wrote on its own before #1707. Removed on sight. */
export const LEGACY_PARTNER_KEYS = [
  'vr_c2_user',
  'vr_c2_access_token',
  'vr_c2_refresh_token',
  'vr_strava_user',
  'vr_strava_access_token',
  'vr_strava_expires_at',
  'vr_strava_refresh_token',
] as const;

export interface PartnerLinkStore {
  /** True when links can be mirrored to the account (a Worker and a token client). */
  readonly hasMirror: boolean;
  /** The signed-in account a link belongs to, or null when signed out. */
  accountId(): string | null;
  /** The signed-in account's link to `partner`, or null. `isUser` vets the cached identity. */
  read<U>(partner: PartnerId, isUser: (value: unknown) => value is U): PartnerLink<U> | null;
  /** Cache a link for the signed-in account. Refused (false) while signed out. */
  write<U>(partner: PartnerId, link: PartnerLink<U>): boolean;
  /** The refresh token in the account's D1 copy, or null (signed out, none, or offline). */
  mirrored(partner: PartnerId): Promise<string | null>;
  /** Write a refresh token to the account's D1 copy. Soft-fails: this tab still holds it. */
  mirror(partner: PartnerId, refreshToken: string, expiresAt: number | null): void;
  /** Disconnect: drop this tab's copy and delete the D1 row. */
  forget(partner: PartnerId): Promise<void>;
  /** Remember the OAuth `state` sent with a consent redirect. */
  beginOAuth(partner: PartnerId, state: string): void;
  /** The remembered OAuth `state`, removed as it is read. */
  takeOAuthState(partner: PartnerId): string | null;
  /** Sign-out: forget every partner link, OAuth state and preference in this browser. */
  resetLocal(): void;
  /** Called after any link changes or the local copy is reset. */
  subscribe(listener: () => void): () => void;
}

export interface PartnerLinkStoreOptions {
  /** The account's D1 token store; null without a Worker. */
  readonly tokensClient: TokensApiClient | null;
  /** The signed-in account's id, or null. */
  readonly accountId: () => string | null;
  readonly session?: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  readonly local?: Pick<Storage, 'removeItem'> | null;
}

interface CachedLink {
  readonly accountId: string;
  readonly user: unknown;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  readonly expiresAt: number | null;
}

const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function parseCached(text: string | null): CachedLink | null {
  if (!text) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null || !('accountId' in raw) || typeof raw.accountId !== 'string') return null;
  return {
    accountId: raw.accountId,
    user: 'user' in raw ? raw.user : null,
    accessToken: 'accessToken' in raw ? stringOrNull(raw.accessToken) : null,
    refreshToken: 'refreshToken' in raw ? stringOrNull(raw.refreshToken) : null,
    expiresAt: 'expiresAt' in raw ? numberOrNull(raw.expiresAt) : null,
  };
}

function browserStorage(pick: () => Storage): Storage | null {
  try {
    return pick();
  } catch {
    return null;
  }
}

/** Storage that throws (private mode, full quota) is treated as absent: memory still holds the link. */
function safely(run: () => void): void {
  try {
    run();
  } catch {
    // The in-memory copy still works for this page view.
  }
}

export function createPartnerLinkStore(options: PartnerLinkStoreOptions): PartnerLinkStore {
  const session = options.session === undefined ? browserStorage(() => sessionStorage) : options.session;
  const local = options.local === undefined ? browserStorage(() => localStorage) : options.local;
  const client = options.tokensClient;
  const memory = new Map<PartnerId, CachedLink>();
  const listeners = new Set<() => void>();

  const readKey = (key: string): string | null => {
    try {
      return session?.getItem(key) ?? null;
    } catch {
      return null;
    }
  };
  const notify = (): void => {
    for (const listener of listeners) safely(listener);
  };
  const dropLocal = (partner: PartnerId): void => {
    memory.delete(partner);
    safely(() => session?.removeItem(linkKey(partner)));
  };
  for (const key of LEGACY_PARTNER_KEYS) safely(() => session?.removeItem(key));

  const cached = (partner: PartnerId, accountId: string | null): CachedLink | null => {
    let entry = memory.get(partner) ?? null;
    if (!entry) {
      entry = parseCached(readKey(linkKey(partner)));
      if (entry) memory.set(partner, entry);
    }
    if (entry && entry.accountId !== accountId) {
      // Another account's link, or one left from before a sign-out.
      dropLocal(partner);
      return null;
    }
    return entry;
  };

  return {
    hasMirror: client !== null,
    accountId: () => options.accountId(),
    read<U>(partner: PartnerId, isUser: (value: unknown) => value is U): PartnerLink<U> | null {
      const entry = cached(partner, options.accountId());
      if (!entry) return null;
      const user = entry.user !== null && isUser(entry.user) ? entry.user : null;
      return { user, accessToken: entry.accessToken, refreshToken: entry.refreshToken, expiresAt: entry.expiresAt };
    },
    write<U>(partner: PartnerId, link: PartnerLink<U>): boolean {
      const accountId = options.accountId();
      if (accountId === null) return false;
      const entry: CachedLink = { accountId, ...link };
      memory.set(partner, entry);
      safely(() => session?.setItem(linkKey(partner), JSON.stringify(entry)));
      notify();
      return true;
    },
    mirrored(partner: PartnerId): Promise<string | null> {
      if (!client || options.accountId() === null) return Promise.resolve(null);
      return client
        .get(partner)
        .then((stored) => stored?.refreshToken ?? null)
        .catch(() => null);
    },
    mirror(partner: PartnerId, refreshToken: string, expiresAt: number | null): void {
      if (!client || options.accountId() === null) return;
      void client.put(partner, refreshToken, expiresAt).catch(() => null);
    },
    forget(partner: PartnerId): Promise<void> {
      dropLocal(partner);
      notify();
      if (!client) return Promise.resolve();
      return client
        .delete(partner)
        .then(() => undefined)
        .catch(() => undefined);
    },
    beginOAuth(partner: PartnerId, state: string): void {
      safely(() => session?.setItem(oauthStateKey(partner), state));
    },
    takeOAuthState(partner: PartnerId): string | null {
      const state = readKey(oauthStateKey(partner));
      safely(() => session?.removeItem(oauthStateKey(partner)));
      return state;
    },
    resetLocal(): void {
      for (const partner of PARTNERS) {
        dropLocal(partner);
        safely(() => session?.removeItem(oauthStateKey(partner)));
      }
      for (const key of LEGACY_PARTNER_KEYS) safely(() => session?.removeItem(key));
      for (const key of PARTNER_PREFERENCE_KEYS) safely(() => local?.removeItem(key));
      notify();
    },
    subscribe(listener: () => void): () => void {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}
