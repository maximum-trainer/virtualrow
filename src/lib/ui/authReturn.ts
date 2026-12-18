/**
 * #1515 (UX-07) FR2 — signing in from a page returns to that page, query
 * string included, so `/race?id=...` reopens that race. Pure.
 */
export const RETURN_KEY = 'vr_auth_return_to';

/** Only a path on this site: one leading slash, never `//` or `/\`. */
export const isSafeReturnPath = (path: string): boolean => /^\/(?![/\\])[^\s\\]*$/.test(path);

/** The page to come back to, or null for an OAuth callback. */
export const returnPathOf = (loc: { readonly pathname: string; readonly search: string; readonly hash: string }): string | null => {
  if (/\/auth\/callback\/?$/.test(loc.pathname)) return null;
  const params = new URLSearchParams(loc.search);
  if (params.has('code') || params.has('state')) return null;
  const path = `${loc.pathname}${loc.search}${loc.hash}`;
  return isSafeReturnPath(path) ? path : null;
};
