/**
 * #1707 — the one store for partner links: Strava (#417) and the Concept2
 * Logbook (#999). Each link's identity, tokens and expiry, and its yes/no
 * push setting, are held one way:
 *
 *  - **D1 is the account's copy.** The refresh token is mirrored into the
 *    encrypted token store (`/api/tokens/{partner}`), the push setting into
 *    the profile field of the same name (`/api/profile/{partner}`, last write
 *    wins). Both follow the rower to every device they sign in on.
 *  - **One per-session browser cache**, one sessionStorage entry per partner
 *    (`vr_<partner>_link`), stamped with the signed-in account it belongs to.
 *    An entry for another account, or any entry while signed out, is dropped.
 *
 * Nothing is written while signed out: a link needs an account to mirror to.
 * `reset()` (sign-out) clears the cache, memory and every older key, and
 * leaves D1 alone so the next sign-in brings the links back; `forget()`
 * (Disconnect) also deletes the D1 row.
 *
 * The OAuth services (`c2AuthService`, `stravaAuthService`) keep the
 * partner-specific flows and hold no state of their own: they read and write
 * through this store.
 */
import type { ProfileApiClient } from './profileApiClient';
import type { TokensApiClient } from './tokensApiClient';

export type PartnerId = 'strava' | 'c2';
export const PARTNER_IDS: readonly PartnerId[] = ['strava', 'c2'];

export interface PartnerIdentity {
  readonly id: string;
  readonly name: string;
  readonly avatarUrl?: string;
}

/** A partner's link as this tab knows it. `user` null → not linked. */
export interface PartnerLink {
  readonly user: PartnerIdentity | null;
  readonly accessToken: string | null;
  readonly refreshToken: string | null;
  /** Epoch ms when `accessToken` expires, when the partner says. */
  readonly expiresAt: number | null;
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface PartnerLinkStoreDeps {
  /** The signed-in account (intervals.icu athlete id), or null signed out. */
  account: () => string | null;
  /** `null` → no Worker: no D1 mirror. */
  tokens: TokensApiClient | null;
  /** `null` → no Worker: push settings stay on this tab. */
  profile: Pick<ProfileApiClient, 'get' | 'put'> | null;
  session?: StorageLike | null;
  /** Only read to clear and adopt the pre-#1707 push settings. */
  local?: StorageLike | null;
  now?: () => number;
}

/** What a partner store must do (`src/__tests__/contracts/PartnerLinkPort.contract.ts`). */
export interface PartnerLinkPort {
  account(): string | null;
  get(partner: PartnerId): PartnerLink;
  save(partner: PartnerId, patch: Partial<PartnerLink>): boolean;
  storedRefreshToken(partner: PartnerId): Promise<string | null>;
  forget(partner: PartnerId): Promise<void>;
  setOAuthState(partner: PartnerId, state: string): boolean;
  takeOAuthState(partner: PartnerId): string | null;
  pushEnabled(partner: PartnerId): boolean;
  setPushEnabled(partner: PartnerId, enabled: boolean): boolean;
  syncPush(partner: PartnerId): Promise<void>;
  reset(): void;
  subscribe(listener: () => void): () => void;
}

export const partnerSessionKey = (partner: PartnerId): string => `vr_${partner}_link`;

/** Pre-#1707 sessionStorage keys, each service's own and unkeyed to an account. */
export const LEGACY_PARTNER_SESSION_KEYS: readonly string[] = [
  'vr_c2_oauth_state',
  'vr_c2_user',
  'vr_c2_access_token',
  'vr_c2_refresh_token',
  'vr_strava_oauth_state',
  'vr_strava_user',
  'vr_strava_access_token',
  'vr_strava_expires_at',
  'vr_strava_refresh_token',
];

const LEGACY_C2_PUSH_KEY = 'virtualrow:c2PushEnabled';
/** Pre-#1707 localStorage push settings (and the Strava one's sync stamp). */
export const LEGACY_PARTNER_LOCAL_KEYS: readonly string[] = [
  LEGACY_C2_PUSH_KEY,
  'virtualrow:stravaPushEnabled',
  'virtualrow:stravaPushEnabled:updatedAt',
];

interface PushSetting {
  readonly enabled: boolean;
  readonly updatedAt: number;
}

interface Entry {
  readonly account: string;
  readonly link: PartnerLink;
  readonly push: PushSetting | null;
  readonly oauthState: string | null;
}

const EMPTY_LINK: PartnerLink = { user: null, accessToken: null, refreshToken: null, expiresAt: null };

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const stringOrNull = (value: unknown): string | null => (typeof value === 'string' ? value : null);
const numberOrNull = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

function identityOf(value: unknown): PartnerIdentity | null {
  if (!isRecord(value)) return null;
  const { id, name, avatarUrl } = value;
  if (typeof id !== 'string' || typeof name !== 'string') return null;
  return typeof avatarUrl === 'string' ? { id, name, avatarUrl } : { id, name };
}

function pushOf(value: unknown): PushSetting | null {
  if (!isRecord(value) || typeof value['enabled'] !== 'boolean') return null;
  const updatedAt = numberOrNull(value['updatedAt']);
  return updatedAt === null ? null : { enabled: value['enabled'], updatedAt };
}

function entryOf(text: string | null): Entry | null {
  if (text === null) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(raw) || typeof raw['account'] !== 'string') return null;
  const link = isRecord(raw['link']) ? raw['link'] : {};
  return {
    account: raw['account'],
    link: {
      user: identityOf(link['user']),
      accessToken: stringOrNull(link['accessToken']),
      refreshToken: stringOrNull(link['refreshToken']),
      expiresAt: numberOrNull(link['expiresAt']),
    },
    push: pushOf(raw['push']),
    oauthState: stringOrNull(raw['oauthState']),
  };
}

const enabledOf = (value: unknown): boolean | null =>
  isRecord(value) && typeof value['enabled'] === 'boolean' ? value['enabled'] : null;

function defaultStorage(kind: 'session' | 'local'): StorageLike | null {
  try {
    if (kind === 'session') return typeof sessionStorage === 'undefined' ? null : sessionStorage;
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export class PartnerLinkStore implements PartnerLinkPort {
  readonly #deps: PartnerLinkStoreDeps;
  readonly #session: StorageLike | null;
  readonly #local: StorageLike | null;
  readonly #entries = new Map<PartnerId, Entry>();
  readonly #listeners = new Set<() => void>();

  constructor(deps: PartnerLinkStoreDeps) {
    this.#deps = deps;
    this.#session = deps.session === undefined ? defaultStorage('session') : deps.session;
    this.#local = deps.local === undefined ? defaultStorage('local') : deps.local;
    for (const key of LEGACY_PARTNER_SESSION_KEYS) this.#remove(this.#session, key);
    const account = deps.account();
    if (account === null) for (const key of LEGACY_PARTNER_LOCAL_KEYS) this.#remove(this.#local, key);
    for (const partner of PARTNER_IDS) {
      const entry = entryOf(this.#read(this.#session, partnerSessionKey(partner)));
      if (entry && entry.account === account) this.#entries.set(partner, entry);
      else this.#remove(this.#session, partnerSessionKey(partner));
    }
  }

  account(): string | null {
    return this.#deps.account();
  }

  get(partner: PartnerId): PartnerLink {
    return this.#entry(partner)?.link ?? EMPTY_LINK;
  }

  save(partner: PartnerId, patch: Partial<PartnerLink>): boolean {
    const before = this.#entryOrNew(partner);
    if (!before) return false;
    const link: PartnerLink = { ...before.link, ...patch };
    this.#put(partner, { ...before, link });
    // Every token response goes to D1, changed or not (01-01): a link made
    // while the Worker could not store tokens otherwise never reaches it.
    const sent = patch.refreshToken;
    const client = this.#deps.tokens;
    if (client && sent) {
      // Soft-fail: this tab still holds it, and the next token response retries.
      void client.put(partner, sent, link.expiresAt).catch(() => null);
    }
    return true;
  }

  storedRefreshToken(partner: PartnerId): Promise<string | null> {
    const client = this.#deps.tokens;
    if (!client || this.account() === null) return Promise.resolve(null);
    return client
      .get(partner)
      .then((stored) => stored?.refreshToken ?? null)
      .catch(() => null);
  }

  forget(partner: PartnerId): Promise<void> {
    const before = this.#entry(partner);
    if (before) this.#put(partner, { ...before, link: EMPTY_LINK });
    const client = this.#deps.tokens;
    if (!client) return Promise.resolve();
    return client
      .delete(partner)
      .then(() => undefined)
      .catch(() => undefined);
  }

  setOAuthState(partner: PartnerId, state: string): boolean {
    const before = this.#entryOrNew(partner);
    if (!before) return false;
    this.#put(partner, { ...before, oauthState: state }, false);
    return true;
  }

  takeOAuthState(partner: PartnerId): string | null {
    const before = this.#entry(partner);
    if (!before) return null;
    if (before.oauthState !== null) this.#put(partner, { ...before, oauthState: null }, false);
    return before.oauthState;
  }

  // D decided (2026-12-30): a linked account uploads by default. Only an
  // explicit off, here or on the server, stops it. Signed out: never.
  pushEnabled(partner: PartnerId): boolean {
    if (this.account() === null) return false;
    return this.#entry(partner)?.push?.enabled ?? true;
  }

  setPushEnabled(partner: PartnerId, enabled: boolean): boolean {
    const before = this.#entryOrNew(partner);
    if (!before) return false;
    const updatedAt = this.#now();
    this.#put(partner, { ...before, push: { enabled, updatedAt } });
    this.#pushToServer(partner, enabled, updatedAt);
    return true;
  }

  syncPush(partner: PartnerId): Promise<void> {
    const client = this.#deps.profile;
    if (!client || this.account() === null) return Promise.resolve();
    this.#adoptLegacyPush(partner);
    return client
      .get<unknown>(partner)
      .catch(() => null)
      .then((server) => {
        const local = this.#entry(partner)?.push ?? null;
        const serverEnabled = server ? enabledOf(server.value) : null;
        const serverAt = server?.updatedAt ?? null;
        if (serverEnabled !== null && serverAt !== null && (local === null || serverAt > local.updatedAt)) {
          const before = this.#entryOrNew(partner);
          if (before) this.#put(partner, { ...before, push: { enabled: serverEnabled, updatedAt: serverAt } });
          return;
        }
        if (server && local && (serverAt === null || serverEnabled === null || local.updatedAt > serverAt)) {
          this.#pushToServer(partner, local.enabled, local.updatedAt);
        }
      });
  }

  reset(): void {
    this.#entries.clear();
    for (const partner of PARTNER_IDS) this.#remove(this.#session, partnerSessionKey(partner));
    for (const key of LEGACY_PARTNER_SESSION_KEYS) this.#remove(this.#session, key);
    for (const key of LEGACY_PARTNER_LOCAL_KEYS) this.#remove(this.#local, key);
    this.#notify();
  }

  subscribe(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  // ─── internals ───────────────────────────────────────────────────────────

  /** The entry for the signed-in account; another account's is dropped. */
  #entry(partner: PartnerId): Entry | null {
    const entry = this.#entries.get(partner) ?? null;
    if (entry === null) return null;
    if (entry.account === this.account()) return entry;
    this.#entries.delete(partner);
    this.#remove(this.#session, partnerSessionKey(partner));
    return null;
  }

  #entryOrNew(partner: PartnerId): Entry | null {
    const account = this.account();
    if (account === null) return null;
    return this.#entry(partner) ?? { account, link: EMPTY_LINK, push: null, oauthState: null };
  }

  #put(partner: PartnerId, entry: Entry, notify = true): void {
    this.#entries.set(partner, entry);
    this.#write(this.#session, partnerSessionKey(partner), JSON.stringify(entry));
    if (notify) this.#notify();
  }

  /** A pre-#1707 Concept2 setting lived only in this browser: carry it over once. */
  #adoptLegacyPush(partner: PartnerId): void {
    if (partner !== 'c2') return;
    const raw = this.#read(this.#local, LEGACY_C2_PUSH_KEY);
    this.#remove(this.#local, LEGACY_C2_PUSH_KEY);
    if (raw !== 'true' && raw !== 'false') return;
    const before = this.#entryOrNew(partner);
    if (before && before.push === null) this.#put(partner, { ...before, push: { enabled: raw === 'true', updatedAt: this.#now() } });
  }

  #pushToServer(partner: PartnerId, enabled: boolean, updatedAt: number): void {
    const client = this.#deps.profile;
    if (client) void client.put(partner, { enabled }, updatedAt).catch(() => null);
  }

  #notify(): void {
    for (const listener of this.#listeners) {
      try {
        listener();
      } catch (err) {
        console.warn('[PartnerLinkStore] Listener threw:', err);
      }
    }
  }

  #now(): number {
    return this.#deps.now?.() ?? Date.now();
  }

  #read(storage: StorageLike | null, key: string): string | null {
    try {
      return storage?.getItem(key) ?? null;
    } catch {
      return null;
    }
  }

  #write(storage: StorageLike | null, key: string, value: string): void {
    try {
      storage?.setItem(key, value);
    } catch {
      // Private mode or a full quota: memory still holds it for this page view.
    }
  }

  #remove(storage: StorageLike | null, key: string): void {
    try {
      storage?.removeItem(key);
    } catch {
      // Nothing to clear when storage is blocked.
    }
  }
}

/** The yes/no push setting of one partner, in the shape the UI binds to. */
export interface PartnerPushPreference {
  isEnabled(): boolean;
  setEnabled(value: boolean): void;
  subscribe(listener: (next: boolean) => void): () => void;
}

export function partnerPushPreference(links: () => PartnerLinkPort, partner: PartnerId): PartnerPushPreference {
  return {
    isEnabled: () => links().pushEnabled(partner),
    setEnabled: (value) => {
      links().setPushEnabled(partner, value);
    },
    subscribe: (listener) => links().subscribe(() => listener(links().pushEnabled(partner))),
  };
}
