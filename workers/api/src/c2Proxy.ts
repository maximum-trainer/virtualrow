/**
 * Concept2 Logbook OAuth proxy (#999 Phase 4 / D6 fallback).
 *
 * The Worker injects `C2_CLIENT_SECRET` at the edge so the browser never sees
 * it. Two endpoints are proxied:
 *
 *   POST /proxy/c2/oauth/access_token
 *     Body is `application/x-www-form-urlencoded`. The client sends the
 *     RFC 6749 token-exchange fields it has (`grant_type`, `code`,
 *     `redirect_uri` for authorization_code, or `grant_type`, `refresh_token`
 *     for refresh_token). The Worker injects `client_id` + `client_secret`
 *     and forwards to <https://log.concept2.com/oauth/access_token>.
 *
 *   GET /proxy/c2/users/me
 *     Pass-through to <https://log.concept2.com/api/users/me> with the
 *     caller's `Authorization: Bearer <access_token>` header.
 *
 * Any other path under `/proxy/c2/*` returns 404 so the surface stays
 * explicit — Phase 5 will add the `results` endpoints the push toggle
 * needs, one at a time.
 *
 * When either `C2_CLIENT_ID` or `C2_CLIENT_SECRET` is unset, every request
 * resolves to 503 `{ error: "c2-oauth-disabled" }` — same contract the token
 * store uses for an unset `TOKEN_ENCRYPTION_KEY`.
 */

const C2_TOKEN_URL = 'https://log.concept2.com/oauth/access_token';
const C2_USER_URL = 'https://log.concept2.com/api/users/me';
const C2_RESULTS_URL = 'https://log.concept2.com/api/users/me/results';

/**
 * Cap on a single pushed-row body. It has to carry per-stroke data for a 50 km
 * row (~6,000 strokes, ~300 KB of JSON); the old 32 KB cap refused a 4.3 km row
 * (2026-12-31). 2 MB leaves headroom and still stops a runaway body. If Logbook
 * itself refuses the size, the browser retries with the summary only.
 */
const MAX_RESULTS_BODY_BYTES = 2 * 1024 * 1024;

/** Form fields the proxy forwards verbatim. Anything else is dropped. */
const FORWARDED_TOKEN_FIELDS: readonly string[] = [
  'grant_type',
  'code',
  'refresh_token',
  'redirect_uri',
  'scope',
];

const MAX_BODY_BYTES = 8 * 1024;

export interface C2ProxyDeps {
  /** Injection point for the upstream call — tests swap in a fake. */
  fetchUpstream?: typeof fetch;
}

export interface C2ProxyConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
}

export async function handleC2Proxy(
  request: Request,
  url: URL,
  config: C2ProxyConfig,
  deps: C2ProxyDeps = {},
): Promise<Response> {
  if (!config.clientId || !config.clientSecret) {
    return Response.json({ error: 'c2-oauth-disabled' }, { status: 503 });
  }
  const doFetch = deps.fetchUpstream ?? fetch;
  const path = url.pathname.slice('/proxy/c2'.length);

  if (path === '/oauth/access_token') {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST, OPTIONS' } });
    }
    return exchangeToken(request, config, doFetch);
  }
  if (path === '/users/me') {
    if (request.method !== 'GET') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
    }
    return passThroughBearer(request, C2_USER_URL, doFetch);
  }
  if (path === '/users/me/results') {
    if (request.method !== 'POST') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST, OPTIONS' } });
    }
    return pushResult(request, doFetch);
  }
  return Response.json({ error: 'not-found' }, { status: 404 });
}

async function pushResult(request: Request, doFetch: typeof fetch): Promise<Response> {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_RESULTS_BODY_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  // Guardrail: the body must be a JSON object. We do not interpret or rewrite
  // the fields — Logbook is the authority on which are valid — but we reject
  // non-JSON up front so a browser bug cannot ship binary at Logbook's API.
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return Response.json({ error: 'expected-json-object' }, { status: 400 });
    }
  } catch {
    return Response.json({ error: 'invalid-json' }, { status: 400 });
  }
  const upstream = await doFetch(C2_RESULTS_URL, {
    method: 'POST',
    headers: {
      Authorization: auth,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: text,
  });
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    },
  });
}

async function exchangeToken(
  request: Request,
  config: C2ProxyConfig,
  doFetch: typeof fetch,
): Promise<Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  let incoming: URLSearchParams;
  try {
    incoming = new URLSearchParams(text);
  } catch {
    return Response.json({ error: 'invalid-body' }, { status: 400 });
  }

  const grant = incoming.get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') {
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400 });
  }

  const outgoing = new URLSearchParams();
  for (const field of FORWARDED_TOKEN_FIELDS) {
    const value = incoming.get(field);
    if (value !== null) outgoing.set(field, value);
  }
  // Server-side secret injection — the client never sees it (#999 D6 fallback).
  // Concept2 Logbook expects both `client_id` and `client_secret` in the body
  // of the token request (not Basic auth).
  outgoing.set('client_id', config.clientId!);
  outgoing.set('client_secret', config.clientSecret!);

  const upstream = await doFetch(C2_TOKEN_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: outgoing.toString(),
  });

  // Pass through the response body + status. Strip hop-by-hop headers by
  // rebuilding the Response around only the content type.
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    },
  });
}

async function passThroughBearer(
  request: Request,
  target: string,
  doFetch: typeof fetch,
): Promise<Response> {
  const auth = request.headers.get('Authorization');
  if (!auth || !auth.startsWith('Bearer ')) {
    return Response.json({ error: 'unauthorized' }, { status: 401 });
  }
  const upstream = await doFetch(target, {
    method: 'GET',
    headers: { Authorization: auth, Accept: 'application/json' },
  });
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: {
      'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json',
    },
  });
}
