// #1707 AC6 — the contract every partner-link store meets. Partner state
// (identity, tokens, push setting) goes through this one port; the OAuth
// services hold none of their own.

import { describe, expect, it, vi } from 'vitest';
import type { PartnerLinkPort } from '../../lib/adapters/partnerLinkStore';

export interface PartnerLinkHarness {
  readonly port: PartnerLinkPort;
  /** Sign in as `id`, or sign out with null. */
  signIn(id: string | null): void;
  /** The D1 refresh tokens, by partner. */
  readonly d1: Map<string, string>;
  /** Everything the store left in browser storage. */
  browserKeys(): string[];
}

const ADA = { id: '7', name: 'Ada' };

export function describePartnerLinkPortContract(name: string, make: () => PartnerLinkHarness): void {
  describe(`PartnerLinkPort contract: ${name}`, () => {
    it('holds nothing and accepts nothing while signed out', () => {
      const h = make();
      h.signIn(null);
      expect(h.port.save('strava', { user: ADA })).toBe(false);
      expect(h.port.setPushEnabled('c2', true)).toBe(false);
      expect(h.port.get('strava').user).toBeNull();
      expect(h.port.pushEnabled('c2')).toBe(false);
      expect(h.browserKeys()).toEqual([]);
    });

    it('reads back what it saved for the signed-in account, and mirrors the refresh token to D1', () => {
      const h = make();
      h.signIn('acct-1');
      h.port.save('c2', { user: ADA, accessToken: 'a', refreshToken: 'r', expiresAt: 1 });
      expect(h.port.get('c2')).toEqual({ user: ADA, accessToken: 'a', refreshToken: 'r', expiresAt: 1 });
      expect(h.d1.get('c2')).toBe('r');
    });

    it('does not show one account the links of another', () => {
      const h = make();
      h.signIn('acct-1');
      h.port.save('strava', { user: ADA });
      h.signIn('acct-2');
      expect(h.port.get('strava').user).toBeNull();
    });

    it('reset leaves no partner state in the browser or memory, and keeps D1', async () => {
      const h = make();
      h.signIn('acct-1');
      h.port.save('strava', { user: ADA, refreshToken: 'rs' });
      h.port.save('c2', { user: ADA, refreshToken: 'rc' });
      h.port.setPushEnabled('strava', false);
      const heard = vi.fn();
      h.port.subscribe(heard);
      h.port.reset();
      expect(heard).toHaveBeenCalled();
      expect(h.port.get('strava').user).toBeNull();
      // Back to the default for a signed-in account: on (2026-12-30).
      expect(h.port.pushEnabled('strava')).toBe(true);
      expect(h.browserKeys()).toEqual([]);
      expect(await h.port.storedRefreshToken('strava')).toBe('rs');
      expect(await h.port.storedRefreshToken('c2')).toBe('rc');
    });

    it('forget removes the link here and in D1', async () => {
      const h = make();
      h.signIn('acct-1');
      h.port.save('c2', { user: ADA, refreshToken: 'rc' });
      await h.port.forget('c2');
      expect(h.port.get('c2').user).toBeNull();
      expect(await h.port.storedRefreshToken('c2')).toBeNull();
    });

    it('keeps each partner\u2019s push setting apart', () => {
      const h = make();
      h.signIn('acct-1');
      h.port.setPushEnabled('c2', false);
      expect(h.port.pushEnabled('c2')).toBe(false);
      expect(h.port.pushEnabled('strava')).toBe(true);
    });

    it('uploads by default once signed in, until the user turns it off (2026-12-30)', () => {
      const h = make();
      h.signIn('acct-1');
      expect(h.port.pushEnabled('strava')).toBe(true);
      expect(h.port.pushEnabled('c2')).toBe(true);
      h.port.setPushEnabled('strava', false);
      expect(h.port.pushEnabled('strava')).toBe(false);
    });
  });
}
