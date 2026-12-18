/**
 * Strava OAuth + upload proxy (#417).
 *
 * The Worker injects `STRAVA_CLIENT_SECRET` at the edge so the browser never
 * sees it (Strava has no PKCE for public clients). Same shape as the Concept2
 * Logbook proxy in `c2Proxy.ts`:
 *
 *   GET /proxy/strava/oauth/authorize?redirect_uri=…&state=…
 *     A top-level navigation, not a fetch. 302 to Strava's consent page with
 *     the Worker's `client_id` and the fixed scopes, so a build without
 *     `VITE_STRAVA_CLIENT_ID` can still link (the dev site is built by main's
 *     workflow copy). `redirect_uri` must be https (or http on localhost);
 *     Strava itself checks it against the app's callback domain.
 *
 *   POST /proxy/strava/oauth/token
 *     Form body. The client sends `grant_type` plus `code` (authorization_code)
 *     or `refresh_token` (refresh_token). The Worker adds `client_id` and
 *     `client_secret` and forwards to <https://www.strava.com/oauth/token>.
 *     Strava rotates refresh tokens: the response's `refresh_token` replaces
 *     the old one.
 *
 *   POST /proxy/strava/oauth/deauthorize
 *     Bearer pass-through to <https://www.strava.com/oauth/deauthorize>, so
 *     Disconnect revokes the grant on Strava's side too.
 *
 *   GET /proxy/strava/athlete
 *     Bearer pass-through to <https://www.strava.com/api/v3/athlete>.
 *
 *   POST /proxy/strava/uploads
 *     Bearer + multipart pass-through to <https://www.strava.com/api/v3/uploads>
 *     (the FIT file, `data_type=fit`, `external_id`, `name`, ...).
 *
 *   GET /proxy/strava/uploads/<id>
 *     Bearer pass-through to the upload status endpoint, which the client
 *     polls until Strava has made the activity.
 *
 * Any other path under `/proxy/strava/*` is 404. When `STRAVA_CLIENT_ID` or
 * `STRAVA_CLIENT_SECRET` is unset, every request is 503
 * `{ error: "strava-oauth-disabled" }`.
 */

const STRAVA_AUTHORIZE_URL = 'https://www.strava.com/oauth/authorize';
/** Must match `STRAVA_SCOPES` in the SPA's stravaAuthService. */
const STRAVA_SCOPES = 'read,activity:write';
const STATE_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const STRAVA_TOKEN_URL = 'https://www.strava.com/oauth/token';
const STRAVA_DEAUTHORIZE_URL = 'https://www.strava.com/oauth/deauthorize';
const STRAVA_ATHLETE_URL = 'https://www.strava.com/api/v3/athlete';
const STRAVA_UPLOADS_URL = 'https://www.strava.com/api/v3/uploads';

/** Form fields the proxy forwards verbatim. Anything else is dropped. */
const FORWARDED_TOKEN_FIELDS: readonly string[] = ['grant_type', 'code', 'refresh_token'];

const MAX_TOKEN_BODY_BYTES = 8 * 1024;
/** A FIT file for a long row is a few hundred KB; Strava's own cap is far higher. */
export const MAX_UPLOAD_BYTES = 8 * 1024 * 1024;

const UPLOAD_STATUS_PATH = /^\/uploads\/([0-9]{1,20})$/;

export interface StravaProxyConfig {
  clientId: string | undefined;
  clientSecret: string | undefined;
}

export interface StravaProxyDeps {
  fetchUpstream?: typeof fetch;
}

function methodNotAllowed(allow: string): Response {
  return new Response('Method Not Allowed', { status: 405, headers: { Allow: `${allow}, OPTIONS` } });
}

export async function handleStravaProxy(
  request: Request,
  url: URL,
  config: StravaProxyConfig,
  deps: StravaProxyDeps = {},
): Promise<Response> {
  if (!config.clientId || !config.clientSecret) {
    return Response.json({ error: 'strava-oauth-disabled' }, { status: 503 });
  }
  const doFetch = deps.fetchUpstream ?? fetch;
  const path = url.pathname.slice('/proxy/strava'.length);

  if (path === '/oauth/authorize') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return authorizeRedirect(url, config.clientId);
  }
  if (path === '/oauth/token') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return exchangeToken(request, config.clientId, config.clientSecret, doFetch);
  }
  if (path === '/oauth/deauthorize') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return passThroughBearer(request, STRAVA_DEAUTHORIZE_URL, 'POST', doFetch);
  }
  if (path === '/athlete') {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return passThroughBearer(request, STRAVA_ATHLETE_URL, 'GET', doFetch);
  }
  if (path === '/uploads') {
    if (request.method !== 'POST') return methodNotAllowed('POST');
    return upload(request, doFetch);
  }
  const status = UPLOAD_STATUS_PATH.exec(path);
  if (status?.[1]) {
    if (request.method !== 'GET') return methodNotAllowed('GET');
    return passThroughBearer(request, `${STRAVA_UPLOADS_URL}/${status[1]}`, 'GET', doFetch);
  }
  return Response.json({ error: 'not-found' }, { status: 404 });
}

function isCallbackUri(value: string | null): value is string {
  if (!value) return false;
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  if (parsed.protocol === 'https:') return true;
  return parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1');
}

function authorizeRedirect(url: URL, clientId: string): Response {
  const redirectUri = url.searchParams.get('redirect_uri');
  const state = url.searchParams.get('state');
  if (!isCallbackUri(redirectUri) || !state || !STATE_PATTERN.test(state)) {
    return Response.json({ error: 'expected redirect_uri (https) and state' }, { status: 400 });
  }
  const target = new URL(STRAVA_AUTHORIZE_URL);
  target.search = new URLSearchParams({
    client_id: clientId,
    response_type: 'code',
    redirect_uri: redirectUri,
    approval_prompt: 'auto',
    scope: STRAVA_SCOPES,
    state,
  }).toString();
  return new Response(null, { status: 302, headers: { Location: target.toString(), 'Cache-Control': 'no-store' } });
}

function bearerOf(request: Request): string | null {
  const auth = request.headers.get('Authorization');
  return auth && auth.startsWith('Bearer ') && auth.length > 'Bearer '.length ? auth : null;
}

async function relay(upstream: Response): Promise<Response> {
  const body = await upstream.text();
  return new Response(body, {
    status: upstream.status,
    headers: { 'Content-Type': upstream.headers.get('Content-Type') ?? 'application/json' },
  });
}

async function exchangeToken(
  request: Request,
  clientId: string,
  clientSecret: string,
  doFetch: typeof fetch,
): Promise<Response> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_TOKEN_BODY_BYTES) {
    return Response.json({ error: 'too-large' }, { status: 413 });
  }
  const incoming = new URLSearchParams(text);
  const grant = incoming.get('grant_type');
  if (grant !== 'authorization_code' && grant !== 'refresh_token') {
    return Response.json({ error: 'unsupported_grant_type' }, { status: 400 });
  }
  const outgoing = new URLSearchParams();
  for (const field of FORWARDED_TOKEN_FIELDS) {
    const value = incoming.get(field);
    if (value !== null) outgoing.set(field, value);
  }
  outgoing.set('client_id', clientId);
  outgoing.set('client_secret', clientSecret);
  const upstream = await doFetch(STRAVA_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
    body: outgoing.toString(),
  });
  return relay(upstream);
}

async function passThroughBearer(
  request: Request,
  target: string,
  method: 'GET' | 'POST',
  doFetch: typeof fetch,
): Promise<Response> {
  const auth = bearerOf(request);
  if (!auth) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const upstream = await doFetch(target, { method, headers: { Authorization: auth, Accept: 'application/json' } });
  return relay(upstream);
}

async function upload(request: Request, doFetch: typeof fetch): Promise<Response> {
  const auth = bearerOf(request);
  if (!auth) return Response.json({ error: 'unauthorized' }, { status: 401 });
  const contentType = request.headers.get('Content-Type') ?? '';
  if (!contentType.startsWith('multipart/form-data')) {
    return Response.json({ error: 'expected-multipart' }, { status: 415 });
  }
  const declared = Number(request.headers.get('Content-Length') ?? '0');
  if (declared > MAX_UPLOAD_BYTES) return Response.json({ error: 'too-large' }, { status: 413 });
  const body = await request.arrayBuffer();
  if (body.byteLength > MAX_UPLOAD_BYTES) return Response.json({ error: 'too-large' }, { status: 413 });
  const upstream = await doFetch(STRAVA_UPLOADS_URL, {
    method: 'POST',
    headers: { Authorization: auth, 'Content-Type': contentType, Accept: 'application/json' },
    body,
  });
  return relay(upstream);
}
