/** #1515 (UX-07) FR2 — which paths a sign-in may return to. */
import { describe, expect, it } from 'vitest';
import { isSafeReturnPath, returnPathOf } from '../lib/ui/authReturn';

describe('authReturn (#1515 UX-07 FR2)', () => {
  it('keeps the page and its query string', () => {
    expect(returnPathOf({ pathname: '/virtualrow/app/race', search: '?id=1', hash: '' })).toBe('/virtualrow/app/race?id=1');
  });

  it('does not keep an OAuth callback', () => {
    expect(returnPathOf({ pathname: '/virtualrow/app/', search: '?code=a&state=b', hash: '' })).toBeNull();
    expect(returnPathOf({ pathname: '/virtualrow/app/auth/callback/', search: '', hash: '' })).toBeNull();
  });

  it('only returns to a path on this site', () => {
    expect(isSafeReturnPath('/virtualrow/app/race?id=1')).toBe(true);
    expect(isSafeReturnPath('//evil.example/x')).toBe(false);
    expect(isSafeReturnPath('/\\evil.example')).toBe(false);
    expect(isSafeReturnPath('https://evil.example/')).toBe(false);
    expect(isSafeReturnPath('')).toBe(false);
  });
});
