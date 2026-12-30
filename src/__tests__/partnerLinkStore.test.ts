import { describe, it, expect, vi, beforeEach } from 'vitest';
import fc from 'fast-check';
import {
  createPartnerLinkStore,
  LEGACY_PARTNER_KEYS,
  PARTNER_PREFERENCE_KEYS,
  PARTNERS,
  linkKey,
  oauthStateKey,
  type PartnerId,
} from '../lib/adapters/partnerLinkStore';
import type { TokensApiClient } from '../lib/adapters/tokensApiClient';

// #1707 — partner links (Strava, Concept2) live in one store, keyed to the
// signed-in account; sign-out empties the browser copy, D1 keeps its own.

interface User {
  id: string;
}
const isUser = (value: unknown): value is User =>
  typeof value === 'object' && value !== null && 'id' in value && typeof value.id === 'string';

function client(stored: string | null = null) {
  return {
    get: vi.fn(async () => (stored ? { refreshToken: stored, expiresAt: null, updatedAt: 1 } : null)),
    put: vi.fn(async () => null),
    delete: vi.fn(async () => true),
  } satisfies TokensApiClient;
}

function make(account: { id: string | null }, tokens: TokensApiClient | null = client()) {
  return createPartnerLinkStore({ tokensClient: tokens, accountId: () => account.id });
}

const link = { user: { id: 'p1' }, accessToken: 'acc', refreshToken: 'ref', expiresAt: 5 };

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

describe('partnerLinkStore (#1707)', () => {
  it('keeps a link for the signed-in account across a reload', () => {
    const account = { id: 'i1' };
    expect(make(account).write('strava', link)).toBe(true);
    expect(make(account).read('strava', isUser)).toEqual(link);
  });

  it('refuses to write while signed out and answers nothing', () => {
    const store = make({ id: null });
    expect(store.write('c2', link)).toBe(false);
    expect(store.read('c2', isUser)).toBeNull();
    expect(sessionStorage.getItem(linkKey('c2'))).toBeNull();
  });

  it('never answers another account’s link, and drops it', () => {
    const account: { id: string | null } = { id: 'i1' };
    const store = make(account);
    store.write('c2', link);
    account.id = 'i2';
    expect(store.read('c2', isUser)).toBeNull();
    expect(sessionStorage.getItem(linkKey('c2'))).toBeNull();
    account.id = null;
    expect(make(account).read('c2', isUser)).toBeNull();
  });

  it('resetLocal removes every link, OAuth state and partner preference, and tells subscribers', () => {
    const store = make({ id: 'i1' });
    for (const partner of PARTNERS) {
      store.write(partner, link);
      store.beginOAuth(partner, 's');
    }
    for (const key of PARTNER_PREFERENCE_KEYS) localStorage.setItem(key, 'true');
    localStorage.setItem('virtualrow:appearance:v2', '{}');
    const listener = vi.fn();
    store.subscribe(listener);
    store.resetLocal();
    expect(listener).toHaveBeenCalled();
    for (const partner of PARTNERS) expect(store.read(partner, isUser)).toBeNull();
    const left = [...Array(sessionStorage.length).keys()].map((i) => sessionStorage.key(i));
    expect(left.filter((k) => /^vr_(strava|c2)_/.test(k ?? ''))).toEqual([]);
    for (const key of PARTNER_PREFERENCE_KEYS) expect(localStorage.getItem(key)).toBeNull();
    // Not a partner setting: untouched.
    expect(localStorage.getItem('virtualrow:appearance:v2')).toBe('{}');
  });

  it('resetLocal leaves the D1 copies alone', () => {
    const tokens = client();
    make({ id: 'i1' }, tokens).resetLocal();
    expect(tokens.delete).not.toHaveBeenCalled();
  });

  it('removes the keys each service used to write on its own', () => {
    for (const key of LEGACY_PARTNER_KEYS) sessionStorage.setItem(key, 'x');
    make({ id: null });
    for (const key of LEGACY_PARTNER_KEYS) expect(sessionStorage.getItem(key)).toBeNull();
  });

  it('forget drops the local copy and deletes the D1 row', async () => {
    const tokens = client();
    const store = make({ id: 'i1' }, tokens);
    store.write('strava', link);
    await store.forget('strava');
    expect(store.read('strava', isUser)).toBeNull();
    expect(tokens.delete).toHaveBeenCalledWith('strava');
  });

  it('reads and writes the D1 mirror only for a signed-in account', async () => {
    const account: { id: string | null } = { id: 'i1' };
    const tokens = client('stored-ref');
    const store = make(account, tokens);
    expect(await store.mirrored('c2')).toBe('stored-ref');
    store.mirror('c2', 'r2', 9);
    expect(tokens.put).toHaveBeenCalledWith('c2', 'r2', 9);
    account.id = null;
    tokens.put.mockClear();
    expect(await store.mirrored('c2')).toBeNull();
    store.mirror('c2', 'r3', null);
    expect(tokens.put).not.toHaveBeenCalled();
  });

  it('soft-fails a D1 outage', async () => {
    const tokens = client();
    tokens.get.mockRejectedValue(new Error('offline'));
    tokens.delete.mockRejectedValue(new Error('offline'));
    const store = make({ id: 'i1' }, tokens);
    expect(await store.mirrored('strava')).toBeNull();
    await expect(store.forget('strava')).resolves.toBeUndefined();
  });

  it('hands back an OAuth state once', () => {
    const store = make({ id: 'i1' });
    store.beginOAuth('c2', 'abc');
    expect(sessionStorage.getItem(oauthStateKey('c2'))).toBe('abc');
    expect(store.takeOAuthState('c2')).toBe('abc');
    expect(store.takeOAuthState('c2')).toBeNull();
  });

  it('a cached identity that no longer parses reads as tokens without a user', () => {
    const store = make({ id: 'i1' });
    store.write('c2', { ...link, user: { nope: true } });
    expect(store.read('c2', isUser)?.user).toBeNull();
    sessionStorage.setItem(linkKey('strava'), 'not json');
    expect(make({ id: 'i1' }).read('strava', isUser)).toBeNull();
  });

  it('without a token client there is no mirror', async () => {
    const store = make({ id: 'i1' }, null);
    expect(store.hasMirror).toBe(false);
    expect(await store.mirrored('c2')).toBeNull();
    await expect(store.forget('c2')).resolves.toBeUndefined();
  });

  it('law: after resetLocal no partner reads back, whatever was written by whom', () => {
    const partner = fc.constantFrom<PartnerId>(...PARTNERS);
    fc.assert(
      fc.property(
        fc.array(fc.tuple(partner, fc.constantFrom('i1', 'i2', null)), { maxLength: 8 }),
        fc.constantFrom('i1', 'i2', null),
        (writes, after) => {
          sessionStorage.clear();
          const account: { id: string | null } = { id: null };
          const store = make(account);
          for (const [p, who] of writes) {
            account.id = who;
            store.write(p, link);
          }
          store.resetLocal();
          account.id = after;
          return PARTNERS.every((p) => store.read(p, isUser) === null && make(account).read(p, isUser) === null);
        },
      ),
    );
  });
});
