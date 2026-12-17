export interface Athlete {
  id: string;
  name: string;
  email: string;
}

export type FetchAthlete = (token: string) => Promise<Athlete | null>;

const INTERVALS_PROFILE_URL = 'https://intervals.icu/api/v1/athlete/0';

// intervals.icu resolves /athlete/0 to the athlete that owns the bearer token.
export const fetchIntervalsAthlete: FetchAthlete = async (token) => {
  const res = await fetch(INTERVALS_PROFILE_URL, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) return null;
  const raw = (await res.json()) as { id?: string | number; name?: string; email?: string };
  if (raw.id == null) return null;
  return { id: String(raw.id), name: raw.name?.trim() || `Athlete ${raw.id}`, email: raw.email ?? '' };
};

async function tokenKey(token: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Per-isolate cache so each token costs one intervals.icu round trip per TTL.
// Keys are token hashes, so a heap dump never holds a usable token.
export function createAthleteVerifier(fetchAthlete: FetchAthlete, now: () => number, ttlMs = 10 * 60_000) {
  const cache = new Map<string, { athlete: Athlete; expires: number }>();
  return async function verify(request: Request): Promise<Athlete | null> {
    const header = request.headers.get('Authorization') ?? '';
    const match = /^Bearer\s+(\S+)$/.exec(header);
    if (!match?.[1]) return null;
    const key = await tokenKey(match[1]);
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.athlete;
    const athlete = await fetchAthlete(match[1]);
    if (athlete) cache.set(key, { athlete, expires: now() + ttlMs });
    else cache.delete(key);
    return athlete;
  };
}

/**
 * Local test sign-ins for `npm run race:local` (scripts/local-race-worker.mjs):
 * a `local-test.<id>.<url-encoded name>` bearer stands in for the
 * intervals.icu lookup, so a regatta can be rowed on a laptop against
 * `wrangler dev --local` with the host and its opponents signed in as
 * different athletes.
 *
 * It can never apply to a deployed Worker. It needs LOCAL_TEST_AUTH=1, a var
 * only the local script passes (`wrangler dev --var`); no wrangler.toml
 * environment sets it. It also needs a request addressed to localhost
 * or 127.0.0.1. Anything else falls through to the real lookup, which
 * rejects the token.
 */
export const LOCAL_TEST_TOKEN = /^local-test\.([A-Za-z0-9_-]{1,40})\.(\S{1,160})$/;
const LOCAL_HOSTS: ReadonlySet<string> = new Set(['localhost', '127.0.0.1', '[::1]']);

export function localTestAthlete(request: Request, localTestAuth: string | undefined): Athlete | null {
  if (localTestAuth !== '1') return null;
  if (!LOCAL_HOSTS.has(new URL(request.url).hostname)) return null;
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/.exec(header);
  const token = match?.[1] ? LOCAL_TEST_TOKEN.exec(match[1]) : null;
  if (!token?.[1] || !token[2]) return null;
  let name: string;
  try {
    name = decodeURIComponent(token[2]);
  } catch {
    return null;
  }
  return { id: `local-test-${token[1]}`, name, email: `${token[1]}@local.test` };
}
