/**
 * #1512 UX-04 (D1) — read-only proxy for rownative's Speed Orders API.
 *
 * `rownative.icu/api/challenges` only grants CORS to `https://rownative.icu`,
 * so the deployed site cannot call it from the browser. The Worker forwards
 * the two reads the app makes — the list by status and one challenge's
 * results — and nothing else. Answers are cached five minutes at the edge
 * and in the browser; an upstream failure is a 502, so the app can say the
 * feature is unavailable instead of showing an empty list.
 */

const UPSTREAM = 'https://rownative.icu/api/challenges';
const STATUSES = new Set(['active', 'upcoming', 'past']);
const RESULTS_PATH = /^\/api\/challenges\/([A-Za-z0-9_-]{1,64})\/results$/;
const TTL_SECONDS = 300;
/** rownative refuses a fetch that does not say who it is (403 on the dev deploy, 17 Dec 2026). */
const USER_AGENT = 'virtualrow-api (+https://github.com/maximum-trainer/virtualrow)';

function upstreamUrl(url: URL): string | Response {
  if (url.pathname === '/api/challenges') {
    const status = url.searchParams.get('status') ?? '';
    if (!STATUSES.has(status)) return Response.json({ error: 'unknown status' }, { status: 400 });
    return `${UPSTREAM}?status=${status}`;
  }
  const match = RESULTS_PATH.exec(url.pathname);
  if (match) return `${UPSTREAM}/${match[1]}/results`;
  return Response.json({ error: 'not found' }, { status: 404 });
}

export async function handleChallengesProxy(request: Request, url: URL): Promise<Response> {
  if (request.method !== 'GET') {
    return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
  }
  const target = upstreamUrl(url);
  if (target instanceof Response) return target;
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      headers: { Accept: 'application/json', 'User-Agent': USER_AGENT },
      cf: { cacheTtl: TTL_SECONDS, cacheEverything: true },
    });
  } catch {
    return Response.json({ error: 'upstream-unreachable' }, { status: 502 });
  }
  if (!upstream.ok) {
    // Seen in `wrangler tail`: what the upstream said, so a refusal can be told from an outage.
    console.warn(`[challenges] upstream ${upstream.status} for ${target}`);
    return Response.json({ error: 'upstream-error', status: upstream.status }, { status: 502 });
  }
  return new Response(upstream.body, {
    status: 200,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
      'Cache-Control': `public, max-age=${TTL_SECONDS}`,
    },
  });
}
