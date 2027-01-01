// Cloudflare Worker entry point for virtualrow's server-side persistence.
// See issues #670 (foundation) and #37 (auth + profile API).
import { handleChallengesProxy } from './challengesProxy';
import { createAthleteVerifier, fetchIntervalsAthlete, localTestAthlete, type Athlete, type FetchAthlete } from './auth';
import { allowedOrigin, preflight, withCors } from './cors';
import { getField, isProfileField, putField, upsertUser } from './profile';
import { createRateLimiter, ingestProblemReport, ingestTelemetry, runRetention } from './telemetry';
import { getStats, ingestGameSession, runGameSessionsRetention } from './gameTelemetry';
import { getTopRoutes } from './topRoutes';
import {
  BAKE_ROUTE,
  BUILT_COURSES_ROUTE,
  MY_BUNDLE_ROUTE,
  bakeAuthorised,
  bakeQueue,
  builtCourseStatus,
  importBuiltCourse,
  readMyBundle,
  recordBakeFailure,
  removeBuiltCourse,
  runBuiltCourseRetention,
  storeBakedBundle,
  type BundleStore,
} from './builtCourses';
import { kvBundleStore, type BundleKv } from './kvBundleStore';
import { deleteToken, getToken, isTokenProvider, putToken, tokenKeyProblem } from './tokens';
import { handleC2Proxy } from './c2Proxy';
import { handleStravaProxy } from './stravaProxy';
import { MEDIA_GET_ROUTE, MEDIA_UPLOAD_ROUTE, getMedia, putSessionMedia, runMediaRetention } from './media';
import { getPresenceCounts } from './presence/counts';
import { derivePlayerId } from './presence/playerId';
export { RouteRoom } from './presence/routeRoom';
export { RaceRoom } from './race/raceRoom';
import { refuseSocket } from './race/raceRoom';
import { RACE_ID, createRace, getRace, joinRace, listMyRaces, listOpenRaces } from './race/races';
import { advanceEvent, createEvent, drawEvent, enterEvent, getEvent, listMyEvents, listOpenEvents } from './race/events';
import { deleteMembership, getMembership, getTable, putMembership, submitEntry } from './rankings';
import { DEFAULT_LANDSCAPE_INDEX_URL, ROTW_ROUTE, fetchIndexFrom, getArchive, getCurrent, getLeaderboard, postEntry, type FetchIndex } from './routeOfTheWeek';

export interface Env {
  DB: D1Database;
  /** Comma-separated browser origins allowed to call /api/*. */
  ALLOWED_ORIGINS?: string;
  /**
   * Base64-encoded 32-byte AES-GCM key used to encrypt OAuth refresh tokens
   * before they hit D1 (#999 FR5 / NFR4). Set via
   * `wrangler secret put TOKEN_ENCRYPTION_KEY --env <env>`.
   */
  TOKEN_ENCRYPTION_KEY?: string;
  /**
   * #438 Phase 3 — 32-byte secret used to derive the opaque `playerId`
   * from a signed-in athlete's intervals.icu id (FR8). Set via
   * `wrangler secret put PRESENCE_ID_KEY --env <env>`. When absent, the
   * Worker refuses presence connections with 503, same pattern as
   * TOKEN_ENCRYPTION_KEY.
   */
  PRESENCE_ID_KEY?: string;
  /**
   * Durable Object binding for one room per route (#438 FR1). Optional
   * because the Phase 3a Worker never dereferences it — the WebSocket
   * upgrade route lands in Phase 3b. Tests omit it; prod wrangler.toml
   * supplies it.
   */
  ROUTE_ROOM?: DurableObjectNamespace;
  /** #1143 — one Durable Object per race (start, readings, results). */
  RACE_ROOM?: DurableObjectNamespace;
  /**
   * #999 Phase 4 — Concept2 Logbook OAuth client. `C2_CLIENT_ID` is the
   * public id; `C2_CLIENT_SECRET` is the server-side secret the Worker
   * injects when exchanging codes and refresh tokens so the browser never
   * sees it (D6 fallback). Set via `wrangler secret put C2_CLIENT_ID --env
   * <env>` and the same for `C2_CLIENT_SECRET`. Without both, `/proxy/c2/*`
   * returns 503 and the Connect button stays disabled.
   */
  C2_CLIENT_ID?: string;
  C2_CLIENT_SECRET?: string;
  /**
   * #417 — Strava OAuth client. The Worker injects `STRAVA_CLIENT_SECRET`
   * when exchanging codes and refresh tokens. Set both via `wrangler secret
   * put STRAVA_CLIENT_ID --env <env>` and `... STRAVA_CLIENT_SECRET`.
   * Without both, `/proxy/strava/*` returns 503 and Connect stays disabled.
   */
  STRAVA_CLIENT_ID?: string;
  STRAVA_CLIENT_SECRET?: string;
  /**
   * #1086 — bearer token for the read-only game-telemetry stats endpoint.
   * Set via `wrangler secret put TELEMETRY_READ_KEY --env <env>`. Without
   * it, `GET /api/telemetry/stats` returns 503.
   */
  TELEMETRY_READ_KEY?: string;
  /**
   * '1' only under `npm run race:local` (`wrangler dev --local --var`): accept
   * `local-test.*` sign-ins on localhost (auth.ts `localTestAthlete`). No
   * wrangler.toml environment sets it.
   */
  LOCAL_TEST_AUTH?: string;
  /** #1654 — the published landscape bundle index the route-of-the-week pool reads. Defaults to the Pages URL. */
  LANDSCAPE_INDEX_URL?: string;
  /**
   * #1713 — the Workers KV namespace holding built courses' private landscape
   * bundles (D2 decided 2026-12-30: KV, free plan; `virtualrow-user-bundles-dev`
   * / `virtualrow-user-bundles`). Without it the built-course routes answer 503.
   */
  USER_BUNDLES?: BundleKv;
  /**
   * #1713 FR3 — bearer token for `/api/bake/*`, shared with the
   * `user-bundles.yml` workflow as the `USER_BUNDLES_BAKE_TOKEN` repo secret.
   * Set via `wrangler secret put BAKE_TOKEN --env <env>`. Without it the bake
   * routes answer 503.
   */
  BAKE_TOKEN?: string;
}

export interface HealthResponse {
  ok: boolean;
  error?: string;
}

export interface HandlerDeps {
  fetchAthlete: FetchAthlete;
  now: () => number;
  /** #1654 — reads the landscape bundle index; tests pass a stub. Defaults to fetching `LANDSCAPE_INDEX_URL`. */
  fetchLandscapeIndex?: FetchIndex;
}

async function handleHealth(env: Env): Promise<Response> {
  try {
    const row = await env.DB.prepare('SELECT 1 AS ok').first<{ ok: number }>();
    if (row?.ok !== 1) return Response.json({ ok: false, error: 'unexpected-result' } satisfies HealthResponse, { status: 500 });
    const keyProblem = tokenKeyProblem(env.TOKEN_ENCRYPTION_KEY);
    if (keyProblem) return Response.json({ ok: false, error: keyProblem } satisfies HealthResponse, { status: 500 });
    return Response.json({ ok: true } satisfies HealthResponse);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ ok: false, error: message } satisfies HealthResponse, { status: 500 });
  }
}

// Field names hold digits and underscores too (c2, heart_rate); isProfileField
// still gates which ones exist.
const PROFILE_ROUTE = /^\/api\/profile\/([a-z0-9_]+)$/;
const TOKENS_ROUTE = /^\/api\/tokens\/([a-z0-9]+)$/;
const RACE_ROUTE = /^\/api\/races(?:\/([0-9a-f-]{36}))?(\/entries|\/ws)?$/;
// #1431 (RR-15b) — regatta events: heats, semi-finals and finals.
const EVENT_ROUTE = /^\/api\/events(?:\/([0-9a-f-]{36}|mine))?(\/entries|\/draw|\/advance)?$/;

/** #1430 (RR-15a) FR2 — tell a scheduled race's room about it, so its alarm is set before anyone connects. */
async function pokeScheduledRoom(rooms: DurableObjectNamespace, created: Response): Promise<void> {
  const race = (await created.clone().json()) as { id?: unknown; scheduledAtMs?: unknown };
  if (typeof race.id !== 'string' || typeof race.scheduledAtMs !== 'number') return;
  const poke = new URL('https://race-room.internal/entries');
  poke.searchParams.set('raceId', race.id);
  try {
    await rooms.get(rooms.idFromName(race.id)).fetch(poke.toString(), { method: 'POST' });
  } catch {
    // The race stands; the room arms itself when the first crew joins or connects.
  }
}

/** Browsers can't set Authorization on a WebSocket: the bearer rides in Sec-WebSocket-Protocol. */
function bearerFromProtocols(request: Request): { headers: Headers; entry: string | undefined } {
  const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const entry = protocols.find((p) => p.startsWith('bearer.'));
  const headers = new Headers(request.headers);
  if (entry) headers.set('Authorization', `Bearer ${entry.slice('bearer.'.length)}`);
  return { headers, entry };
}

/** Everything a route handler needs about the request it is answering. */
interface RouteContext {
  request: Request;
  url: URL;
  env: Env;
  deps: HandlerDeps;
  verify: (request: Request) => Promise<Athlete | null>;
  allowIngest: (key: string) => boolean;
}

/**
 * A handler answers the paths it owns and returns null for any other. It
 * decides synchronously: an `async` handler would hand back a Promise (never
 * null) for a path it does not own, so the async work lives in a helper.
 */
type RouteHandler = (ctx: RouteContext) => Promise<Response> | Response | null;

/** A route id as the rooms key them: lower-case, digits and dashes. */
const ROUTE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

function methodNotAllowed(allow?: string): Response {
  return new Response('Method Not Allowed', allow ? { status: 405, headers: { Allow: allow } } : { status: 405 });
}

function unauthorized(): Response {
  return Response.json({ error: 'unauthorized' }, { status: 401 });
}

function upgradeRequired(): Response {
  return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
}

function isWebSocketUpgrade(request: Request): boolean {
  return request.headers.get('Upgrade') === 'websocket';
}

interface SignedIn {
  athlete: Athlete;
  userId: string;
  now: number;
}

/** The signed-in rower and their user row, or the 401 to answer with. */
async function signIn(ctx: RouteContext, request: Request = ctx.request): Promise<SignedIn | Response> {
  const athlete = await ctx.verify(request);
  if (!athlete) return unauthorized();
  const now = ctx.deps.now();
  const userId = await upsertUser(ctx.env.DB, athlete, now);
  return { athlete, userId, now };
}

/** Answers with `handler` once the ingest rate limit for the caller's address allows it. */
function rateLimitedIngest(ctx: RouteContext, handler: () => Promise<Response>): Promise<Response> | Response {
  if (ctx.request.method !== 'POST') return methodNotAllowed('POST, OPTIONS');
  if (!ctx.allowIngest(ctx.request.headers.get('CF-Connecting-IP') ?? 'unknown')) {
    return Response.json({ error: 'rate-limited' }, { status: 429, headers: { 'Retry-After': '60' } });
  }
  return handler();
}

/** Answers `path` with `handler` for GET only; null for any other path. */
function getOnly(ctx: RouteContext, path: string, handler: () => Promise<Response>): Promise<Response> | Response | null {
  if (ctx.url.pathname !== path) return null;
  return ctx.request.method === 'GET' ? handler() : methodNotAllowed('GET, OPTIONS');
}

const handleHealthRoute: RouteHandler = ({ request, url, env }) =>
  request.method === 'GET' && url.pathname === '/health/db' ? handleHealth(env) : null;

// #438 FR6 — public lobby counts (unauth; D4). Snapshot is written by
// the RouteRoom DO every 15 s; stale rows are handled client-side.
const handlePresenceCounts: RouteHandler = (ctx) =>
  getOnly(ctx, '/api/presence/counts', () => getPresenceCounts(ctx.env.DB));

// #1425 (RR-27) FR1 — who is on a route now, for the route dialog's
// "Start alongside". Signed-in rowers only; the asker is left out.
const handlePresenceRoster: RouteHandler = (ctx) => {
  const prefix = '/api/presence/roster/';
  if (!ctx.url.pathname.startsWith(prefix)) return null;
  if (ctx.request.method !== 'GET') return methodNotAllowed('GET, OPTIONS');
  return rosterOf(ctx, ctx.url.pathname.slice(prefix.length));
};

async function rosterOf(ctx: RouteContext, routeId: string): Promise<Response> {
  const { env } = ctx;
  if (!env.PRESENCE_ID_KEY || !env.ROUTE_ROOM) return Response.json({ error: 'presence-disabled' }, { status: 503 });
  if (!ROUTE_ID.test(routeId)) return Response.json({ error: 'unknown-route' }, { status: 404 });
  const athlete = await ctx.verify(ctx.request);
  if (!athlete) return unauthorized();
  const playerId = await derivePlayerId(athlete.id, env.PRESENCE_ID_KEY);
  const stub = env.ROUTE_ROOM.get(env.ROUTE_ROOM.idFromName(routeId));
  const rosterUrl = new URL('https://route-room.internal/roster');
  rosterUrl.searchParams.set('exclude', playerId);
  return stub.fetch(rosterUrl.toString());
}

// #438 FR3 — authenticated WebSocket upgrade into a per-route room.
// Shape: /api/presence/ws/<routeId>. The athlete's intervals.icu id
// is hashed with PRESENCE_ID_KEY (D3) before entering the DO so the
// room — and other peers — never see the raw id.
const handlePresenceSocket: RouteHandler = (ctx) => {
  const prefix = '/api/presence/ws/';
  if (!ctx.url.pathname.startsWith(prefix)) return null;
  if (!isWebSocketUpgrade(ctx.request)) return upgradeRequired();
  return connectToRouteRoom(ctx, ctx.url.pathname.slice(prefix.length));
};

async function connectToRouteRoom(ctx: RouteContext, routeId: string): Promise<Response> {
  const { env, request } = ctx;
  if (!env.PRESENCE_ID_KEY || !env.ROUTE_ROOM) return Response.json({ error: 'presence-disabled' }, { status: 503 });
  if (!ROUTE_ID.test(routeId)) return Response.json({ error: 'unknown-route' }, { status: 404 });
  // Browsers can't set Authorization on a WebSocket; the client sends the
  // bearer as a `bearer.<token>` entry in Sec-WebSocket-Protocol, rewritten
  // here so the existing verifier works unchanged.
  const { headers, entry } = bearerFromProtocols(request);
  const athlete = await ctx.verify(new Request(request.url, { headers }));
  if (!athlete) return unauthorized();
  const playerId = await derivePlayerId(athlete.id, env.PRESENCE_ID_KEY);
  const stub = env.ROUTE_ROOM.get(env.ROUTE_ROOM.idFromName(routeId));
  const roomUrl = new URL('https://route-room.internal/connect');
  roomUrl.searchParams.set('playerId', playerId);
  roomUrl.searchParams.set('routeId', routeId);
  return stub.fetch(roomUrl.toString(), { headers: socketForwardHeaders(entry) });
}

/** The upgrade headers sent on to a room, echoing the bearer subprotocol so the browser handshake completes. */
function socketForwardHeaders(bearerEntry: string | undefined): Headers {
  const headers = new Headers({ Upgrade: 'websocket' });
  if (bearerEntry) headers.set('Sec-WebSocket-Protocol', bearerEntry);
  return headers;
}

// #1432 (RR-15c) FR1 — the signed-in rower's past races.
const handleMyRaces: RouteHandler = (ctx) =>
  ctx.url.pathname === '/api/races/mine' && ctx.request.method === 'GET' ? myRaces(ctx) : null;

async function myRaces(ctx: RouteContext): Promise<Response> {
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  return listMyRaces(ctx.env.DB, user.userId, ctx.url.searchParams.get('page'));
}

// #1143 — races: signed-in rowers only (maintainer 12-12).
const handleRaces: RouteHandler = (ctx) => {
  const match = RACE_ROUTE.exec(ctx.url.pathname);
  if (!match) return null;
  const [, raceId, sub] = match;
  return sub === '/ws' ? connectToRaceRoom(ctx, raceId) : raceRequest(ctx, raceId, sub);
};

async function connectToRaceRoom(ctx: RouteContext, raceId: string | undefined): Promise<Response> {
  const { env, request } = ctx;
  if (!isWebSocketUpgrade(request)) return upgradeRequired();
  if (!env.RACE_ROOM || !raceId || !RACE_ID.test(raceId)) return Response.json({ error: 'races-disabled' }, { status: 503 });
  const { headers, entry } = bearerFromProtocols(request);
  const athlete = await ctx.verify(new Request(request.url, { headers }));
  // #1399 FR2 — a close code the client reads as "stop retrying, sign in again".
  if (!athlete) return refuseSocket(4401, 'unauthorized', entry ?? null);
  const userId = await upsertUser(env.DB, athlete, ctx.deps.now());
  const stub = env.RACE_ROOM.get(env.RACE_ROOM.idFromName(raceId));
  const roomUrl = new URL('https://race-room.internal/connect');
  roomUrl.searchParams.set('raceId', raceId);
  roomUrl.searchParams.set('userId', userId);
  return stub.fetch(roomUrl.toString(), { headers: socketForwardHeaders(entry) });
}

async function raceRequest(ctx: RouteContext, raceId: string | undefined, sub: string | undefined): Promise<Response> {
  const { env, request, url } = ctx;
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  const { athlete, userId, now } = user;
  const method = request.method;
  // #1430 FR1 — the open public races.
  if (!raceId && !sub && method === 'GET') {
    return url.searchParams.get('state') === 'open' ? listOpenRaces(env.DB, now) : Response.json({ error: 'invalid-state' }, { status: 400 });
  }
  if (!raceId && !sub && method === 'POST') {
    const res = await createRace(env.DB, userId, request, now);
    // #1430 FR2 — a scheduled race: the room sets its alarm now, before anyone connects.
    if (res.status === 201 && env.RACE_ROOM) await pokeScheduledRoom(env.RACE_ROOM, res);
    return res;
  }
  if (raceId && !sub && method === 'GET') return getRace(env.DB, userId, raceId, now);
  if (raceId && sub === '/entries' && method === 'POST') {
    const res = await joinRace(env.DB, userId, athlete.name, raceId, request, now);
    // #1402 (RR-05) FR1 — tell the room, so the lobby lists the new crew at once.
    if (res.ok && env.RACE_ROOM) await pokeRoomAboutEntry(env.RACE_ROOM, raceId);
    return res;
  }
  return methodNotAllowed();
}

async function pokeRoomAboutEntry(rooms: DurableObjectNamespace, raceId: string): Promise<void> {
  const poke = new URL('https://race-room.internal/entries');
  poke.searchParams.set('raceId', raceId);
  try {
    await rooms.get(rooms.idFromName(raceId)).fetch(poke.toString(), { method: 'POST' });
  } catch {
    // The join stands; the lobby catches up on the room's next snapshot.
  }
}

// #1431 (RR-15b) — regatta events: signed-in rowers only, like races.
const handleEvents: RouteHandler = (ctx) => {
  const match = EVENT_ROUTE.exec(ctx.url.pathname);
  if (!match) return null;
  const [, eventId, sub] = match;
  return eventRequest(ctx, eventId, sub);
};

async function eventRequest(ctx: RouteContext, eventId: string | undefined, sub: string | undefined): Promise<Response> {
  const { env, request } = ctx;
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  const { athlete, userId, now } = user;
  const method = request.method;
  // #1526 (UX-18) FR1 / FR3 — the open public events, and the ones I entered.
  if (eventId === 'mine') return !sub && method === 'GET' ? listMyEvents(env.DB, userId) : methodNotAllowed();
  if (!eventId && !sub && method === 'GET') return listOpenEvents(env.DB, now);
  if (!eventId && !sub && method === 'POST') return createEvent(env.DB, userId, request, now);
  if (eventId && !sub && method === 'GET') return getEvent(env.DB, userId, eventId);
  if (eventId && sub === '/entries' && method === 'POST') return enterEvent(env.DB, userId, athlete.name, eventId, request, now);
  if (eventId && sub === '/draw' && method === 'POST') return drawEvent(env.DB, userId, eventId, now);
  if (eventId && sub === '/advance' && method === 'POST') return advanceEvent(env.DB, userId, eventId, now);
  return methodNotAllowed();
}

// #1337 — rankings: the table is public; opting in and submitting need a sign-in.
const handleRankings: RouteHandler = (ctx) => {
  const { pathname } = ctx.url;
  if (pathname === '/api/rankings' && ctx.request.method === 'GET') return getTable(ctx.env.DB, ctx.url);
  if (pathname !== '/api/rankings/me' && pathname !== '/api/rankings/entries') return null;
  return rankingsRequest(ctx);
};

async function rankingsRequest(ctx: RouteContext): Promise<Response> {
  const { env, request, url } = ctx;
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  const { userId, now } = user;
  if (url.pathname === '/api/rankings/entries') {
    return request.method === 'POST' ? submitEntry(env.DB, userId, request, now) : methodNotAllowed();
  }
  if (request.method === 'GET') return getMembership(env.DB, userId);
  if (request.method === 'PUT') return putMembership(env.DB, userId, request, now);
  if (request.method === 'DELETE') return deleteMembership(env.DB, userId);
  return methodNotAllowed();
}

// #1654 — route of the week: the week, the archive and the leaderboard are
// public; posting a time needs a sign-in (D4-a).
const handleRouteOfTheWeek: RouteHandler = (ctx) => {
  const match = ROTW_ROUTE.exec(ctx.url.pathname);
  if (!match) return null;
  const [, weekParam, sub] = match;
  return routeOfTheWeekRequest(ctx, weekParam, sub);
};

async function routeOfTheWeekRequest(ctx: RouteContext, weekParam: string | undefined, sub: string | undefined): Promise<Response> {
  const { env, request, deps } = ctx;
  const now = deps.now();
  const isGet = request.method === 'GET';
  if (!weekParam && !sub) {
    const fetchIndex = deps.fetchLandscapeIndex ?? fetchIndexFrom(env.LANDSCAPE_INDEX_URL ?? DEFAULT_LANDSCAPE_INDEX_URL);
    return isGet ? getCurrent(env.DB, now, fetchIndex) : methodNotAllowed();
  }
  if (weekParam === 'weeks' && !sub) return isGet ? getArchive(env.DB, now) : methodNotAllowed();
  const week = weekParam && weekParam !== 'weeks' ? weekParam : undefined;
  if (week && sub === '/leaderboard' && isGet) {
    const athlete = request.headers.has('Authorization') ? await ctx.verify(request) : null;
    const userId = athlete ? await upsertUser(env.DB, athlete, now) : null;
    return getLeaderboard(env.DB, week, now, userId);
  }
  if (week && sub === '/entries') {
    if (request.method !== 'POST') return methodNotAllowed();
    const athlete = await ctx.verify(request);
    if (!athlete) return unauthorized();
    const userId = await upsertUser(env.DB, athlete, now);
    return postEntry(env.DB, userId, week, request, now);
  }
  return new Response('Not Found', { status: 404 });
}

// #999 Phase 4 — Concept2 Logbook OAuth proxy. Injects client_secret
// server-side so the SPA bundle never carries it. Unauth proxy by design:
// the authorization_code and refresh_token flows carry their own proof
// (the code or the refresh token); results endpoints will arrive in
// Phase 5 and will pass the athlete's bearer through.
const handleC2: RouteHandler = ({ request, url, env }) =>
  url.pathname.startsWith('/proxy/c2/')
    ? handleC2Proxy(request, url, { clientId: env.C2_CLIENT_ID, clientSecret: env.C2_CLIENT_SECRET })
    : null;

// #1578 — end-of-row screenshots: the athlete uploads one per row, and
// the public link goes in the Strava activity's description.
const handleMedia: RouteHandler = (ctx) => {
  const { request, url, env } = ctx;
  const mediaId = MEDIA_GET_ROUTE.exec(url.pathname)?.[1];
  if (mediaId) return request.method === 'GET' ? getMedia(env.DB, mediaId) : methodNotAllowed('GET');
  const sessionId = MEDIA_UPLOAD_ROUTE.exec(url.pathname)?.[1];
  if (!sessionId) return null;
  if (request.method !== 'PUT') return methodNotAllowed('PUT, OPTIONS');
  return uploadSessionMedia(ctx, sessionId);
};

async function uploadSessionMedia(ctx: RouteContext, sessionId: string): Promise<Response> {
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  return putSessionMedia(ctx.env.DB, user.userId, sessionId, ctx.request, ctx.url.origin, user.now);
}

// #417 — Strava OAuth + upload proxy, same pattern as /proxy/c2/*: the
// secret is injected here; uploads carry the athlete's Strava bearer.
const handleStrava: RouteHandler = ({ request, url, env }) =>
  url.pathname.startsWith('/proxy/strava/')
    ? handleStravaProxy(request, url, { clientId: env.STRAVA_CLIENT_ID, clientSecret: env.STRAVA_CLIENT_SECRET })
    : null;

const handleTelemetryIngest: RouteHandler = (ctx) => {
  const { request, url, env, deps } = ctx;
  switch (url.pathname) {
    case '/api/telemetry':
      return rateLimitedIngest(ctx, () => ingestTelemetry(env.DB, request, deps.now()));
    case '/api/problem-reports':
      return rateLimitedIngest(ctx, () => ingestProblemReport(env.DB, request, deps.now()));
    // #1086 — session-level game telemetry (one row per rowing session).
    case '/api/telemetry/session':
      return rateLimitedIngest(ctx, () => ingestGameSession(env.DB, request, deps.now()));
    default:
      return null;
  }
};

// #1512 UX-04 — rownative's Speed Orders, read through the Worker (CORS).
const handleChallenges: RouteHandler = ({ request, url }) =>
  url.pathname === '/api/challenges' || url.pathname.startsWith('/api/challenges/') ? handleChallengesProxy(request, url) : null;

const handleTopRoutes: RouteHandler = (ctx) =>
  getOnly(ctx, '/api/routes/top', () => getTopRoutes(ctx.env.DB, ctx.url, ctx.deps.now()));

const handleTelemetryStats: RouteHandler = (ctx) =>
  getOnly(ctx, '/api/telemetry/stats', () => getStats(ctx.env.DB, ctx.request, ctx.env));

const handleTokens: RouteHandler = (ctx) => {
  const provider = TOKENS_ROUTE.exec(ctx.url.pathname)?.[1];
  return provider ? tokenRequest(ctx, provider) : null;
};

async function tokenRequest(ctx: RouteContext, provider: string): Promise<Response> {
  const { env, request } = ctx;
  const key = env.TOKEN_ENCRYPTION_KEY;
  if (!key) return Response.json({ error: 'token-storage-disabled' }, { status: 503 });
  if (!isTokenProvider(provider)) return Response.json({ error: 'unknown-provider' }, { status: 404 });
  if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'DELETE') {
    return methodNotAllowed('GET, PUT, DELETE, OPTIONS');
  }
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  if (request.method === 'GET') return getToken(env.DB, user.userId, provider, key);
  if (request.method === 'DELETE') return deleteToken(env.DB, user.userId, provider);
  return putToken(env.DB, user.userId, provider, request, key, user.now);
}

// #1713 — built courses: a signed-in rower's imports, the sign-in check and
// their private bundles; the bake routes are for user-bundles.yml only.
const builtCoursesDisabled = () => Response.json({ error: 'built-courses-disabled' }, { status: 503 });

const handleBuiltCourses: RouteHandler = (ctx) => {
  const match = BUILT_COURSES_ROUTE.exec(ctx.url.pathname);
  if (!match) return null;
  return builtCoursesRequest(ctx, match[1]);
};

/** The bundle store over the KV binding, or null when the Worker has none. */
const bundleStoreOf = (env: Env): BundleStore | null => (env.USER_BUNDLES ? kvBundleStore(env.USER_BUNDLES) : null);

async function builtCoursesRequest(ctx: RouteContext, sub: string | undefined): Promise<Response> {
  const { env, request } = ctx;
  const store = bundleStoreOf(env);
  if (!store) return builtCoursesDisabled();
  const method = request.method;
  const allowed = !sub ? method === 'POST' : sub === 'status' ? method === 'GET' : method === 'DELETE';
  if (!allowed) return methodNotAllowed();
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  if (!sub) return importBuiltCourse(env.DB, user.userId, request, user.now);
  if (sub === 'status') return builtCourseStatus(env.DB, user.userId, user.now);
  return removeBuiltCourse(env.DB, store, user.userId, sub);
}

const handleMyBundles: RouteHandler = (ctx) => {
  const match = MY_BUNDLE_ROUTE.exec(ctx.url.pathname);
  if (!match?.[1]) return null;
  if (ctx.request.method !== 'GET') return methodNotAllowed('GET, OPTIONS');
  return myBundle(ctx, match[1], match[2] === undefined ? null : Number(match[2]));
};

async function myBundle(ctx: RouteContext, key: string, chunk: number | null): Promise<Response> {
  const { env } = ctx;
  const store = bundleStoreOf(env);
  if (!store) return builtCoursesDisabled();
  const user = await signIn(ctx);
  if (user instanceof Response) return user;
  return readMyBundle(env.DB, store, user.userId, key, chunk, user.now);
}

const handleBake: RouteHandler = (ctx) => {
  const match = BAKE_ROUTE.exec(ctx.url.pathname);
  if (!match) return null;
  const { env, request, url, deps } = ctx;
  const [, queue, bundleKey, chunk, failedKey] = match;
  const store = bundleStoreOf(env);
  if (!store || !env.BAKE_TOKEN) return builtCoursesDisabled();
  if (!bakeAuthorised(request, env.BAKE_TOKEN)) return unauthorized();
  if (queue) return request.method === 'GET' ? bakeQueue(env.DB, url) : methodNotAllowed('GET');
  if (bundleKey) {
    if (request.method !== 'PUT') return methodNotAllowed('PUT');
    return storeBakedBundle(env.DB, store, bundleKey, chunk === undefined ? null : Number(chunk), request, deps.now());
  }
  if (failedKey) return request.method === 'POST' ? recordBakeFailure(env.DB, failedKey, request, deps.now()) : methodNotAllowed('POST');
  return null;
};

const handleProfile: RouteHandler = (ctx) => {
  const field = PROFILE_ROUTE.exec(ctx.url.pathname)?.[1];
  return field ? profileRequest(ctx, field) : null;
};

async function profileRequest(ctx: RouteContext, field: string): Promise<Response> {
  const { env, request } = ctx;
  if (request.method !== 'GET' && request.method !== 'PUT') return methodNotAllowed('GET, PUT, OPTIONS');
  const athlete = await ctx.verify(request);
  if (!athlete) return unauthorized();
  if (!isProfileField(field)) return Response.json({ error: 'unknown-field' }, { status: 404 });
  const now = ctx.deps.now();
  const userId = await upsertUser(env.DB, athlete, now);
  return request.method === 'GET' ? getField(env.DB, userId, field) : putField(env.DB, userId, field, request, now);
}

/** The handlers in the order they are asked; the first that owns the path answers. */
const ROUTES: readonly RouteHandler[] = [
  handleHealthRoute,
  handlePresenceCounts,
  handlePresenceRoster,
  handlePresenceSocket,
  handleMyRaces,
  handleRaces,
  handleEvents,
  handleRankings,
  handleRouteOfTheWeek,
  handleC2,
  handleMedia,
  handleStrava,
  handleTelemetryIngest,
  handleChallenges,
  handleTopRoutes,
  handleTelemetryStats,
  handleTokens,
  handleBuiltCourses,
  handleMyBundles,
  handleBake,
  handleProfile,
];

export function createHandler(deps: HandlerDeps) {
  const verifyIntervals = createAthleteVerifier(deps.fetchAthlete, deps.now);
  const allowIngest = createRateLimiter(deps.now);

  async function route(request: Request, env: Env): Promise<Response> {
    const ctx: RouteContext = {
      request,
      url: new URL(request.url),
      env,
      deps,
      // A local test sign-in (npm run race:local) first; it is null on any deployed Worker.
      verify: async (r) => localTestAthlete(r, env.LOCAL_TEST_AUTH) ?? verifyIntervals(r),
      allowIngest,
    };
    for (const handler of ROUTES) {
      const response = handler(ctx);
      if (response) return response;
    }
    return new Response('Not Found', { status: 404 });
  }

  return {
    async fetch(request: Request, env: Env): Promise<Response> {
      const origin = allowedOrigin(request, env.ALLOWED_ORIGINS);
      if (request.method === 'OPTIONS') return preflight(origin);
      return withCors(await route(request, env), origin);
    },
    /** #421 + #1086 daily retention (cron in wrangler.toml). */
    async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
      await runRetention(env.DB, deps.now());
      await runGameSessionsRetention(env.DB, deps.now());
      await runMediaRetention(env.DB, deps.now());
      await runBuiltCourseRetention(env.DB, bundleStoreOf(env) ?? undefined, deps.now());
    },
  } satisfies ExportedHandler<Env>;
}

export default createHandler({ fetchAthlete: fetchIntervalsAthlete, now: Date.now });
