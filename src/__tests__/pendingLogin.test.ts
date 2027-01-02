/**
 * An intervals.icu sign-in that comes back in another tab (Android app links).
 *
 * With the intervals.icu app installed, Android opens the authorize link in
 * that app, and the redirect back to VirtualRow opens a new browser tab. Each
 * tab's sessionStorage is its own, so the state and PKCE verifier saved by the
 * tab that started sign-in are not there. A short-lived copy in localStorage,
 * keyed by the state value and taken once, lets the new tab finish.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import {
  PENDING_LOGIN_TTL_MS,
  savePendingLogin,
  takePendingLogin,
} from '../lib/adapters/pendingLogin';

const T0 = 1_800_000_000_000;

describe('pending intervals.icu sign-in handoff', () => {
  beforeEach(() => localStorage.clear());

  it('returns the verifier saved for this state', () => {
    savePendingLogin(localStorage, 'state-a', 'verifier-a', T0);
    expect(takePendingLogin(localStorage, 'state-a', T0 + 1000)).toBe('verifier-a');
  });

  it('is taken once', () => {
    savePendingLogin(localStorage, 'state-a', 'verifier-a', T0);
    takePendingLogin(localStorage, 'state-a', T0);
    expect(takePendingLogin(localStorage, 'state-a', T0)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('gives nothing for a state it never saw', () => {
    savePendingLogin(localStorage, 'state-a', 'verifier-a', T0);
    expect(takePendingLogin(localStorage, 'state-b', T0)).toBeNull();
  });

  it('gives nothing once the sign-in is older than the time limit', () => {
    savePendingLogin(localStorage, 'state-a', 'verifier-a', T0);
    expect(takePendingLogin(localStorage, 'state-a', T0 + PENDING_LOGIN_TTL_MS + 1)).toBeNull();
    expect(localStorage.length).toBe(0);
  });

  it('keeps two tabs signing in at once apart', () => {
    savePendingLogin(localStorage, 'state-a', 'verifier-a', T0);
    savePendingLogin(localStorage, 'state-b', 'verifier-b', T0);
    expect(takePendingLogin(localStorage, 'state-b', T0)).toBe('verifier-b');
    expect(takePendingLogin(localStorage, 'state-a', T0)).toBe('verifier-a');
  });

  it('clears stale entries left by abandoned sign-ins when saving', () => {
    savePendingLogin(localStorage, 'old', 'verifier-old', T0);
    savePendingLogin(localStorage, 'new', 'verifier-new', T0 + PENDING_LOGIN_TTL_MS + 1);
    expect(localStorage.length).toBe(1);
  });

  it('ignores a malformed entry', () => {
    localStorage.setItem('vr_auth_pending:state-a', '{not json');
    expect(takePendingLogin(localStorage, 'state-a', T0)).toBeNull();
  });

  it('does not throw when storage is unavailable', () => {
    const broken = {
      get length(): number { throw new Error('denied'); },
      key: () => { throw new Error('denied'); },
      getItem: () => { throw new Error('denied'); },
      setItem: () => { throw new Error('denied'); },
      removeItem: () => { throw new Error('denied'); },
      clear: () => { throw new Error('denied'); },
    } satisfies Storage;
    expect(() => savePendingLogin(broken, 's', 'v', T0)).not.toThrow();
    expect(takePendingLogin(broken, 's', T0)).toBeNull();
  });
});
