// Cloudflare Worker entry point for virtualrow's server-side persistence.
// See issues #670 (foundation) and #37 (auth + profile API).
import { handleChallengesProxy } from './challengesProxy';
import { createAthleteVerifier, fetchIntervalsAthlete, localTestAthlete, type Athlete, type FetchAthlete } from './auth';
import { allowedOrigin, preflight, withCors } from './cors';
import { getField, isProfileField, putField, upsertUser } from './profile';
import { createRateLimiter, ingestProblemReport, ingestTelemetry, runRetention } from './telemetry';
import { getStats, ingestGameSession, runGameSessionsRetention } from './gameTelemetry';
import { getTopRoutes } from './topRoutes';
import { deleteToken, getToken, isTokenProvider, putToken } from './tokens';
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
    const ok = row?.ok === 1;
    const body: HealthResponse = ok ? { ok: true } : { ok: false, error: 'unexpected-result' };
    return Response.json(body, { status: ok ? 200 : 500 });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return Response.json({ ok: false, error: message } satisfies HealthResponse, { status: 500 });
  }
}

const PROFILE_ROUTE = /^\/api\/profile\/([a-z]+)$/;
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

export function createHandler(deps: HandlerDeps) {
  const verifyIntervals = createAthleteVerifier(deps.fetchAthlete, deps.now);
  const allowIngest = createRateLimiter(deps.now);

  async function route(request: Request, env: Env): Promise<Response> {
    // A local test sign-in (npm run race:local) first; it is null on any deployed Worker.
    const verify = async (r: Request): Promise<Athlete | null> =>
      localTestAthlete(r, env.LOCAL_TEST_AUTH) ?? verifyIntervals(r);
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health/db') return handleHealth(env);

    // #438 FR6 — public lobby counts (unauth; D4). Snapshot is written by
    // the RouteRoom DO every 15 s; stale rows are handled client-side.
    if (url.pathname === '/api/presence/counts') {
      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
      }
      return getPresenceCounts(env.DB);
    }

    // #1425 (RR-27) FR1 — who is on a route now, for the route dialog's
    // "Start alongside". Signed-in rowers only; the asker is left out.
    if (url.pathname.startsWith('/api/presence/roster/')) {
      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
      }
      if (!env.PRESENCE_ID_KEY || !env.ROUTE_ROOM) {
        return Response.json({ error: 'presence-disabled' }, { status: 503 });
      }
      const routeId = url.pathname.slice('/api/presence/roster/'.length);
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(routeId)) {
        return Response.json({ error: 'unknown-route' }, { status: 404 });
      }
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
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
    if (url.pathname.startsWith('/api/presence/ws/')) {
      if (request.headers.get('Upgrade') !== 'websocket') {
        return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
      }
      if (!env.PRESENCE_ID_KEY || !env.ROUTE_ROOM) {
        return Response.json({ error: 'presence-disabled' }, { status: 503 });
      }
      const routeId = url.pathname.slice('/api/presence/ws/'.length);
      if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(routeId)) {
        return Response.json({ error: 'unknown-route' }, { status: 404 });
      }
      // Browsers can't set Authorization on a WebSocket; the client sends
      // the bearer as a `bearer.<token>` entry in Sec-WebSocket-Protocol.
      // We rewrite the request so the existing verifier works unchanged.
      const protocols = (request.headers.get('Sec-WebSocket-Protocol') ?? '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      const bearerEntry = protocols.find((p) => p.startsWith('bearer.'));
      const authHeaders = new Headers(request.headers);
      if (bearerEntry) authHeaders.set('Authorization', `Bearer ${bearerEntry.slice('bearer.'.length)}`);
      const athlete = await verify(new Request(request.url, { headers: authHeaders }));
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const playerId = await derivePlayerId(athlete.id, env.PRESENCE_ID_KEY);
      const roomId = env.ROUTE_ROOM.idFromName(routeId);
      const stub = env.ROUTE_ROOM.get(roomId);
      const roomUrl = new URL('https://route-room.internal/connect');
      roomUrl.searchParams.set('playerId', playerId);
      roomUrl.searchParams.set('routeId', routeId);
      const forwardHeaders = new Headers({ Upgrade: 'websocket' });
      // Echo the bearer subprotocol back so the browser handshake completes.
      if (bearerEntry) forwardHeaders.set('Sec-WebSocket-Protocol', bearerEntry);
      return stub.fetch(roomUrl.toString(), { headers: forwardHeaders });
    }

    // #1432 (RR-15c) FR1 — the signed-in rower's past races.
    if (url.pathname === '/api/races/mine' && request.method === 'GET') {
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const userId = await upsertUser(env.DB, athlete, deps.now());
      return listMyRaces(env.DB, userId, url.searchParams.get('page'));
    }

    // #1143 — races: signed-in rowers only (maintainer 12-12).
    const raceMatch = RACE_ROUTE.exec(url.pathname);
    if (raceMatch) {
      const raceId = raceMatch[1];
      const sub = raceMatch[2];
      if (sub === '/ws') {
        if (request.headers.get('Upgrade') !== 'websocket') {
          return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
        }
        if (!env.RACE_ROOM || !raceId || !RACE_ID.test(raceId)) return Response.json({ error: 'races-disabled' }, { status: 503 });
        const { headers, entry } = bearerFromProtocols(request);
        const athlete = await verify(new Request(request.url, { headers }));
        // #1399 FR2 — a close code the client reads as "stop retrying, sign in again".
        if (!athlete) return refuseSocket(4401, 'unauthorized', entry ?? null);
        const userId = await upsertUser(env.DB, athlete, deps.now());
        const stub = env.RACE_ROOM.get(env.RACE_ROOM.idFromName(raceId));
        const roomUrl = new URL('https://race-room.internal/connect');
        roomUrl.searchParams.set('raceId', raceId);
        roomUrl.searchParams.set('userId', userId);
        const forward = new Headers({ Upgrade: 'websocket' });
        if (entry) forward.set('Sec-WebSocket-Protocol', entry);
        return stub.fetch(roomUrl.toString(), { headers: forward });
      }
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const now = deps.now();
      const userId = await upsertUser(env.DB, athlete, now);
      // #1430 FR1 — the open public races.
      if (!raceId && !sub && request.method === 'GET') {
        return url.searchParams.get('state') === 'open' ? listOpenRaces(env.DB, now) : Response.json({ error: 'invalid-state' }, { status: 400 });
      }
      if (!raceId && !sub && request.method === 'POST') {
        const res = await createRace(env.DB, userId, request, now);
        // #1430 FR2 — a scheduled race: the room sets its alarm now, before anyone connects.
        if (res.status === 201 && env.RACE_ROOM) await pokeScheduledRoom(env.RACE_ROOM, res);
        return res;
      }
      if (raceId && !sub && request.method === 'GET') return getRace(env.DB, userId, raceId, now);
      if (raceId && sub === '/entries' && request.method === 'POST') {
        const res = await joinRace(env.DB, userId, athlete.name, raceId, request, now);
        // #1402 (RR-05) FR1 — tell the room, so the lobby lists the new crew at once.
        if (res.ok && env.RACE_ROOM) {
          const stub = env.RACE_ROOM.get(env.RACE_ROOM.idFromName(raceId));
          const poke = new URL('https://race-room.internal/entries');
          poke.searchParams.set('raceId', raceId);
          try {
            await stub.fetch(poke.toString(), { method: 'POST' });
          } catch {
            // The join stands; the lobby catches up on the room's next snapshot.
          }
        }
        return res;
      }
      return new Response('Method Not Allowed', { status: 405 });
    }

    // #1431 (RR-15b) — regatta events: signed-in rowers only, like races.
    const eventMatch = EVENT_ROUTE.exec(url.pathname);
    if (eventMatch) {
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const now = deps.now();
      const userId = await upsertUser(env.DB, athlete, now);
      const eventId = eventMatch[1];
      const sub = eventMatch[2];
      // #1526 (UX-18) FR1 / FR3 — the open public events, and the ones I entered.
      if (eventId === 'mine') return !sub && request.method === 'GET' ? listMyEvents(env.DB, userId) : new Response('Method Not Allowed', { status: 405 });
      if (!eventId && !sub && request.method === 'GET') return listOpenEvents(env.DB, now);
      if (!eventId && !sub && request.method === 'POST') return createEvent(env.DB, userId, request, now);
      if (eventId && !sub && request.method === 'GET') return getEvent(env.DB, userId, eventId);
      if (eventId && sub === '/entries' && request.method === 'POST') return enterEvent(env.DB, userId, athlete.name, eventId, request, now);
      if (eventId && sub === '/draw' && request.method === 'POST') return drawEvent(env.DB, userId, eventId, now);
      if (eventId && sub === '/advance' && request.method === 'POST') return advanceEvent(env.DB, userId, eventId, now);
      return new Response('Method Not Allowed', { status: 405 });
    }

    // #1337 — rankings: the table is public; opting in and submitting need a sign-in.
    if (url.pathname === '/api/rankings' && request.method === 'GET') return getTable(env.DB, url);
    if (url.pathname === '/api/rankings/me' || url.pathname === '/api/rankings/entries') {
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const now = deps.now();
      const userId = await upsertUser(env.DB, athlete, now);
      if (url.pathname === '/api/rankings/entries') {
        return request.method === 'POST' ? submitEntry(env.DB, userId, request, now) : new Response('Method Not Allowed', { status: 405 });
      }
      if (request.method === 'GET') return getMembership(env.DB, userId);
      if (request.method === 'PUT') return putMembership(env.DB, userId, request, now);
      if (request.method === 'DELETE') return deleteMembership(env.DB, userId);
      return new Response('Method Not Allowed', { status: 405 });
    }

    // #1654 — route of the week: the week, the archive and the leaderboard are
    // public; posting a time needs a sign-in (D4-a).
    const rotw = ROTW_ROUTE.exec(url.pathname);
    if (rotw) {
      const [, weekParam, sub] = rotw;
      const now = deps.now();
      const fetchIndex = deps.fetchLandscapeIndex ?? fetchIndexFrom(env.LANDSCAPE_INDEX_URL ?? DEFAULT_LANDSCAPE_INDEX_URL);
      if (!weekParam && !sub) {
        return request.method === 'GET' ? getCurrent(env.DB, now, fetchIndex) : new Response('Method Not Allowed', { status: 405 });
      }
      if (weekParam === 'weeks' && !sub) {
        return request.method === 'GET' ? getArchive(env.DB, now) : new Response('Method Not Allowed', { status: 405 });
      }
      if (weekParam && weekParam !== 'weeks' && sub === '/leaderboard' && request.method === 'GET') {
        const athlete = request.headers.has('Authorization') ? await verify(request) : null;
        const userId = athlete ? await upsertUser(env.DB, athlete, now) : null;
        return getLeaderboard(env.DB, weekParam, now, userId);
      }
      if (weekParam && weekParam !== 'weeks' && sub === '/entries') {
        if (request.method !== 'POST') return new Response('Method Not Allowed', { status: 405 });
        const athlete = await verify(request);
        if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
        const userId = await upsertUser(env.DB, athlete, now);
        return postEntry(env.DB, userId, weekParam, request, now);
      }
      return new Response('Not Found', { status: 404 });
    }

    // #999 Phase 4 — Concept2 Logbook OAuth proxy. Injects client_secret
    // server-side so the SPA bundle never carries it. Unauth proxy by design:
    // the authorization_code and refresh_token flows carry their own proof
    // (the code or the refresh token); results endpoints will arrive in
    // Phase 5 and will pass the athlete's bearer through.
    if (url.pathname.startsWith('/proxy/c2/')) {
      return handleC2Proxy(request, url, {
        clientId: env.C2_CLIENT_ID,
        clientSecret: env.C2_CLIENT_SECRET,
      });
    }

    // #1578 — end-of-row screenshots: the athlete uploads one per row, and
    // the public link goes in the Strava activity's description.
    const mediaGet = MEDIA_GET_ROUTE.exec(url.pathname);
    if (mediaGet?.[1]) {
      if (request.method !== 'GET') return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET' } });
      return getMedia(env.DB, mediaGet[1]);
    }
    const mediaPut = MEDIA_UPLOAD_ROUTE.exec(url.pathname);
    if (mediaPut?.[1]) {
      if (request.method !== 'PUT') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'PUT, OPTIONS' } });
      }
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const now = deps.now();
      const userId = await upsertUser(env.DB, athlete, now);
      return putSessionMedia(env.DB, userId, mediaPut[1], request, url.origin, now);
    }

    // #417 — Strava OAuth + upload proxy, same pattern as /proxy/c2/*: the
    // secret is injected here; uploads carry the athlete's Strava bearer.
    if (url.pathname.startsWith('/proxy/strava/')) {
      return handleStravaProxy(request, url, {
        clientId: env.STRAVA_CLIENT_ID,
        clientSecret: env.STRAVA_CLIENT_SECRET,
      });
    }

    if (url.pathname === '/api/telemetry' || url.pathname === '/api/problem-reports') {
      if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST, OPTIONS' } });
      }
      if (!allowIngest(request.headers.get('CF-Connecting-IP') ?? 'unknown')) {
        return Response.json({ error: 'rate-limited' }, { status: 429, headers: { 'Retry-After': '60' } });
      }
      return url.pathname === '/api/telemetry'
        ? ingestTelemetry(env.DB, request, deps.now())
        : ingestProblemReport(env.DB, request, deps.now());
    }

    // #1086 — session-level game telemetry (one row per rowing session).
    if (url.pathname === '/api/telemetry/session') {
      if (request.method !== 'POST') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'POST, OPTIONS' } });
      }
      if (!allowIngest(request.headers.get('CF-Connecting-IP') ?? 'unknown')) {
        return Response.json({ error: 'rate-limited' }, { status: 429, headers: { 'Retry-After': '60' } });
      }
      return ingestGameSession(env.DB, request, deps.now());
    }

    // #1512 UX-04 — rownative's Speed Orders, read through the Worker (CORS).
    if (url.pathname === '/api/challenges' || url.pathname.startsWith('/api/challenges/')) {
      return handleChallengesProxy(request, url);
    }

    if (url.pathname === '/api/routes/top') {
      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
      }
      return getTopRoutes(env.DB, url, deps.now());
    }

    if (url.pathname === '/api/telemetry/stats') {
      if (request.method !== 'GET') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, OPTIONS' } });
      }
      return getStats(env.DB, request, env);
    }

    const tokensMatch = TOKENS_ROUTE.exec(url.pathname);
    if (tokensMatch?.[1]) {
      if (!env.TOKEN_ENCRYPTION_KEY) {
        return Response.json({ error: 'token-storage-disabled' }, { status: 503 });
      }
      if (!isTokenProvider(tokensMatch[1])) return Response.json({ error: 'unknown-provider' }, { status: 404 });
      if (request.method !== 'GET' && request.method !== 'PUT' && request.method !== 'DELETE') {
        return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, PUT, DELETE, OPTIONS' } });
      }
      const athlete = await verify(request);
      if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
      const now = deps.now();
      const userId = await upsertUser(env.DB, athlete, now);
      if (request.method === 'GET') return getToken(env.DB, userId, tokensMatch[1], env.TOKEN_ENCRYPTION_KEY);
      if (request.method === 'DELETE') return deleteToken(env.DB, userId, tokensMatch[1]);
      return putToken(env.DB, userId, tokensMatch[1], request, env.TOKEN_ENCRYPTION_KEY, now);
    }

    const match = PROFILE_ROUTE.exec(url.pathname);
    if (!match?.[1]) return new Response('Not Found', { status: 404 });
    if (request.method !== 'GET' && request.method !== 'PUT') {
      return new Response('Method Not Allowed', { status: 405, headers: { Allow: 'GET, PUT, OPTIONS' } });
    }
    const athlete = await verify(request);
    if (!athlete) return Response.json({ error: 'unauthorized' }, { status: 401 });
    const field = match[1];
    if (!isProfileField(field)) return Response.json({ error: 'unknown-field' }, { status: 404 });

    const now = deps.now();
    const userId = await upsertUser(env.DB, athlete, now);
    return request.method === 'GET'
      ? getField(env.DB, userId, field)
      : putField(env.DB, userId, field, request, now);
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
    },
  } satisfies ExportedHandler<Env>;
}

export default createHandler({ fetchAthlete: fetchIntervalsAthlete, now: Date.now });
