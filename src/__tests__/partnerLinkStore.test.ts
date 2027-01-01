import { describe, it, expect, vi, beforeEach } from 'vitest';
import fc from 'fast-check';
import {
  PartnerLinkStore,
  PARTNER_IDS,
  LEGACY_PARTNER_LOCAL_KEYS,
  LEGACY_PARTNER_SESSION_KEYS,
  partnerSessionKey,
  type PartnerLinkStoreDeps,
} from '../lib/adapters/partnerLinkStore';
import type { TokensApiClient } from '../lib/adapters/tokensApiClient';
import type { ProfileApiClient, ProfileField, StoredProfileValue } from '../lib/adapters/profileApiClient';

// #1707 — one store for every partner link (Strava, Concept2 Logbook): the
// identity, tokens and push setting, cached per browser session and keyed to
// the signed-in account, over the D1 token mirror and the profile fields.

function tokens(stored: Record<string, string> = {}) {
  return {
    get: vi.fn(async (p: string) => (stored[p] ? { refreshToken: stored[p], expiresAt: null, updatedAt: 1 } : null)),
    put: vi.fn(async () => null),
    delete: vi.fn(async () => true),
  } satisfies TokensApiClient;
}

function profile(server: Record<string, { value: unknown; updatedAt: number | null }> = {}) {
  const get: ProfileApiClient['get'] = <T,>(field: ProfileField) =>
    Promise.resolve((server[field] ?? { value: null, updatedAt: null }) as StoredProfileValue<T>);
  const put = vi.fn((_field: ProfileField, _value: unknown, _at: number) => Promise.resolve(null));
  return { get, put };
}

const ADA = { id: '99', name: 'Ada Row' };

function make(over: Partial<PartnerLinkStoreDeps> = {}, account: { id: string | null } = { id: 'i1' }) {
  const deps: PartnerLinkStoreDeps = {
    account: () => account.id,
    tokens: tokens(),
    profile: profile(),
    session: sessionStorage,
    local: localStorage,
    now: () => 5_000,
    ...over,
  };
  return { store: new PartnerLinkStore(deps), deps, account };
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('PartnerLinkStore (#1707)', () => {
  it('saves a link while signed in and reads it back from a fresh store on the same tab', () => {
    const { store } = make();
    expect(store.save('strava', { user: ADA, accessToken: 'acc', refreshToken: 'ref', expiresAt: 10 })).toBe(true);
    const again = make().store;
    expect(again.get('strava')).toEqual({ user: ADA, accessToken: 'acc', refreshToken: 'ref', expiresAt: 10 });
    expect(again.get('c2').user).toBeNull();
  });

  it('refuses to save anything while signed out (AC1, AC5)', () => {
    const { store } = make({}, { id: null });
    expect(store.save('c2', { user: ADA })).toBe(false);
    expect(store.setOAuthState('c2', 's')).toBe(false);
    expect(store.setPushEnabled('c2', true)).toBe(false);
    expect(store.get('c2').user).toBeNull();
    expect(sessionStorage.length).toBe(0);
  });

  it('ignores a cached link that belongs to another account', () => {
    make().store.save('c2', { user: ADA, accessToken: 'acc' });
    const other = make({}, { id: 'i2' }).store;
    expect(other.get('c2').user).toBeNull();
    expect(sessionStorage.getItem(partnerSessionKey('c2'))).toBeNull();
  });

  it('reads the D1 refresh token for a link made on another device', async () => {
    const { store } = make({ tokens: tokens({ c2: 'from-d1' }) });
    expect(await store.storedRefreshToken('c2')).toBe('from-d1');
    expect(await make({}, { id: null }).store.storedRefreshToken('c2')).toBeNull();
  });

  it('hands out an OAuth state once', () => {
    const { store } = make();
    store.setOAuthState('strava', 'st');
    expect(store.takeOAuthState('strava')).toBe('st');
    expect(store.takeOAuthState('strava')).toBeNull();
  });

  it('forget drops the local link and deletes the D1 row (disconnect)', async () => {
    const t = tokens();
    const { store } = make({ tokens: t });
    store.save('c2', { user: ADA, refreshToken: 'r' });
    await store.forget('c2');
    expect(store.get('c2').user).toBeNull();
    expect(t.delete).toHaveBeenCalledWith('c2');
  });

  it('reset clears every partner key from both storages and memory, and keeps D1 (AC2)', () => {
    const t = tokens();
    const p = profile();
    const { store } = make({ tokens: t, profile: p });
    store.save('strava', { user: ADA, accessToken: 'a', refreshToken: 'r', expiresAt: 1 });
    store.save('c2', { user: ADA, accessToken: 'a', refreshToken: 'r' });
    store.setPushEnabled('c2', false);
    for (const key of LEGACY_PARTNER_SESSION_KEYS) sessionStorage.setItem(key, 'x');
    for (const key of LEGACY_PARTNER_LOCAL_KEYS) localStorage.setItem(key, 'true');
    const heard = vi.fn();
    store.subscribe(heard);

    store.reset();

    expect(store.get('strava').user).toBeNull();
    expect(store.get('c2').accessToken).toBeNull();
    expect(store.pushEnabled('c2')).toBe(true); // the explicit off is gone: back to the default
    const leftovers = [...Object.keys(sessionStorage), ...Object.keys(localStorage)].filter((k) =>
      /strava|c2|C2/.test(k),
    );
    expect(leftovers).toEqual([]);
    expect(t.delete).not.toHaveBeenCalled();
    expect(heard).toHaveBeenCalled();
  });

  // 01-01: a link made while the Worker could not store tokens never reached
  // D1, because only a changed refresh token was sent. Every token response
  // now goes up, so the next one repairs the mirror.
  it('mirrors the refresh token to D1 on every token response, even an unchanged one', () => {
    const t = tokens();
    const { store } = make({ tokens: t });
    store.save('c2', { accessToken: 'a1', refreshToken: 'same', expiresAt: 10 });
    store.save('c2', { accessToken: 'a2', refreshToken: 'same', expiresAt: 20 });
    expect(t.put).toHaveBeenCalledTimes(2);
    expect(t.put).toHaveBeenLastCalledWith('c2', 'same', 20);
    store.save('c2', { user: ADA });
    expect(t.put).toHaveBeenCalledTimes(2);
  });

  it('purges the pre-#1707 unkeyed copies when it starts', () => {
    sessionStorage.setItem('vr_strava_user', JSON.stringify(ADA));
    sessionStorage.setItem('vr_c2_refresh_token', 'old');
    make();
    expect(sessionStorage.getItem('vr_strava_user')).toBeNull();
    expect(sessionStorage.getItem('vr_c2_refresh_token')).toBeNull();
  });

  it('a push setting is stamped and pushed to its profile field (AC7)', () => {
    const p = profile();
    const { store } = make({ profile: p });
    expect(store.pushEnabled('c2')).toBe(true);
    store.setPushEnabled('c2', false);
    expect(store.pushEnabled('c2')).toBe(false);
    expect(p.put).toHaveBeenCalledWith('c2', { enabled: false }, 5_000);
    store.setPushEnabled('strava', true);
    expect(p.put).toHaveBeenCalledWith('strava', { enabled: true }, 5_000);
  });

  it('syncPush takes the newer server copy (another device) and tells listeners (AC4)', async () => {
    const p = profile({ strava: { value: { enabled: true }, updatedAt: 9_000 } });
    const { store } = make({ profile: p });
    const heard = vi.fn();
    store.subscribe(heard);
    await store.syncPush('strava');
    expect(store.pushEnabled('strava')).toBe(true);
    expect(heard).toHaveBeenCalled();
    expect(p.put).not.toHaveBeenCalled();
  });

  it('syncPush pushes the local copy when it is newer, or when the server has none', async () => {
    const p = profile({ c2: { value: { enabled: false }, updatedAt: 1_000 } });
    const { store } = make({ profile: p });
    store.setPushEnabled('c2', true);
    p.put.mockClear();
    await store.syncPush('c2');
    expect(store.pushEnabled('c2')).toBe(true);
    expect(p.put).toHaveBeenCalledWith('c2', { enabled: true }, 5_000);
  });

  it('adopts a pre-#1707 Concept2 setting the server has never seen', async () => {
    localStorage.setItem('virtualrow:c2PushEnabled', 'true');
    const p = profile();
    // Signed in: the legacy local setting waits for the first sync.
    const { store } = make({ profile: p });
    await store.syncPush('c2');
    expect(store.pushEnabled('c2')).toBe(true);
    expect(p.put).toHaveBeenCalledWith('c2', { enabled: true }, 5_000);
    expect(localStorage.getItem('virtualrow:c2PushEnabled')).toBeNull();
  });

  it('signed out at start, the legacy local settings are dropped at once', () => {
    localStorage.setItem('virtualrow:stravaPushEnabled', 'true');
    make({}, { id: null });
    expect(localStorage.getItem('virtualrow:stravaPushEnabled')).toBeNull();
  });

  it('works without a Worker: nothing is mirrored and sync is a no-op', async () => {
    const { store } = make({ tokens: null, profile: null });
    store.save('c2', { user: ADA, refreshToken: 'r' });
    await store.syncPush('c2');
    expect(await store.storedRefreshToken('c2')).toBeNull();
    expect(store.get('c2').user).toEqual(ADA);
  });

  it('survives storage that throws', () => {
    const broken = {
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
    };
    const { store } = make({ session: broken, local: broken });
    expect(store.save('strava', { user: ADA })).toBe(true);
    expect(store.get('strava').user).toEqual(ADA);
    store.reset();
    expect(store.get('strava').user).toBeNull();
  });
});

describe('PartnerLinkStore law (#1707 AC1/AC2)', () => {
  type Step =
    | { kind: 'as'; who: string | null }
    | { kind: 'save'; partner: 'strava' | 'c2' }
    | { kind: 'push'; partner: 'strava' | 'c2'; on: boolean }
    | { kind: 'oauth'; partner: 'strava' | 'c2' };
  const partner = fc.constantFrom<'strava' | 'c2'>(...PARTNER_IDS);
  const step: fc.Arbitrary<Step> = fc.oneof(
    fc.record({ kind: fc.constant('as' as const), who: fc.constantFrom('i1', 'i2', null) }),
    fc.record({ kind: fc.constant('save' as const), partner }),
    fc.record({ kind: fc.constant('push' as const), partner, on: fc.boolean() }),
    fc.record({ kind: fc.constant('oauth' as const), partner }),
  );
  const SECRETS = ['acc-secret', 'ref-secret', 'Ada Row', 'oauth-secret'];

  it('after a sign-out reset nothing partner-related is left in browser storage or memory, whatever came before', () => {
    fc.assert(
      fc.property(fc.array(step, { maxLength: 12 }), fc.constantFrom('i1', 'i2', null), (steps, after) => {
        sessionStorage.clear();
        localStorage.clear();
        const account: { id: string | null } = { id: 'i1' };
        const { store } = make({}, account);
        for (const s of steps) {
          if (s.kind === 'as') account.id = s.who;
          else if (s.kind === 'save') store.save(s.partner, { user: ADA, accessToken: 'acc-secret', refreshToken: 'ref-secret', expiresAt: 10 });
          else if (s.kind === 'push') store.setPushEnabled(s.partner, s.on);
          else store.setOAuthState(s.partner, 'oauth-secret');
        }
        store.reset();
        account.id = after;
        const stored = JSON.stringify({ ...sessionStorage, ...localStorage });
        const fresh = make({}, account).store;
        return (
          SECRETS.every((secret) => !stored.includes(secret)) &&
          PARTNER_IDS.every(
            (p) =>
              store.get(p).user === null &&
              store.get(p).accessToken === null &&
              store.get(p).refreshToken === null &&
              fresh.get(p).user === null &&
              store.takeOAuthState(p) === null &&
              store.pushEnabled(p) === (after !== null),
          )
        );
      }),
    );
  });
});
