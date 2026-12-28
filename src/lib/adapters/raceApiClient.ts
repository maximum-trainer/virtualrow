/**
 * #1143 (RV-24) — the races API on the virtualrow Worker: create a race on
 * any route, read it, join it. Signed-in rowers only (maintainer 12-12): the
 * intervals.icu bearer is the only auth. Every failure is a tagged Effect
 * error (#892), never a throw into render.
 */
import { Data, Effect } from 'effect';
import type { MastersCategory, ScullClass } from '../domain/mastersHandicap';
import type { PresenceAppearance } from './presenceService';

export class RaceAuthRequired extends Data.TaggedError('RaceAuthRequired')<Record<never, never>> {}
export class RaceUnreachable extends Data.TaggedError('RaceUnreachable')<{ readonly cause: unknown }> {}
export class RaceRejected extends Data.TaggedError('RaceRejected')<{ readonly status: number; readonly code: string }> {}
export type RaceApiError = RaceAuthRequired | RaceUnreachable | RaceRejected;

export type RaceKind = 'regatta' | 'head' | 'trial';

/** #1433 (RR-15d) — the format as a rower reads it. */
export const raceKindLabel = (kind: RaceKind): string => (kind === 'regatta' ? 'Regatta' : kind === 'head' ? 'Head race' : 'Time trial');
export type RaceState = 'open' | 'racing' | 'finished' | 'abandoned';

export interface RaceEntry {
  readonly id: string;
  readonly name: string;
  readonly scullClass: ScullClass | null;
  readonly category: MastersCategory | null;
  readonly lane: number | null;
  readonly startOrder: number | null;
  readonly falseStarts: number;
  readonly excluded: boolean;
  readonly finishSeconds: number | null;
  readonly adjustedSeconds: number | null;
  /** #1398 (RR-01) — 'finished' | 'dns' | 'dnf' | 'excluded', null while racing. */
  readonly status?: 'finished' | 'dns' | 'dnf' | 'excluded' | null;
  /** #1401 (RR-04) FR3 — the result is unverified. */
  readonly underReview?: boolean;
  /** #1407 (RR-10) FR2 — the kit the crew joined with. */
  readonly appearance?: PresenceAppearance;
  /** #1525 (UX-17) FR1 — the room's figures at the finish: seconds per 500 m and mean stroke rate. */
  readonly avgSplitSeconds?: number | null;
  readonly avgRate?: number | null;
}

export interface Race {
  readonly id: string;
  readonly kind: RaceKind;
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly hostId: string;
  readonly handicaps: boolean;
  readonly handicapVersion: string | null;
  readonly state: RaceState;
  readonly goAtMs: number | null;
  readonly entries: readonly RaceEntry[];
  /** #1404 (RR-07) FR4 — the most crews the race takes (lanes that fit the route); null for the format's limit. */
  readonly maxCrews?: number | null;
  /** #1410 (RR-13) FR1 — the route's length when the race was made, metres. */
  readonly routeLengthM?: number | null;
  /** #1413 (RR-16) FR3 — a handicapped regatta started in pursuit. */
  readonly pursuit?: boolean;
  /** #1430 (RR-15a) FR1 — listed in the open races. */
  readonly public?: boolean;
  /** #1430 FR2 — when the room starts the race itself, null for a host's start. */
  readonly scheduledAtMs?: number | null;
  /** #1433 (RR-15d) FR2 — a one-at-a-time time trial takes no new start after this; null otherwise. */
  readonly closesAtMs?: number | null;
  /** #1431 (RR-15b) — the regatta event round this race belongs to. */
  readonly event?: { readonly id: string; readonly round: 'heat' | 'semi' | 'final'; readonly index: number } | null;
  readonly you: string;
}

/** #1430 FR1 — one open public race in the list (no "Go", no entries' names). */
export interface OpenRace {
  readonly id: string;
  readonly kind: RaceKind;
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly handicaps: boolean;
  readonly entries: number;
  readonly maxCrews: number;
  readonly scheduledAtMs: number | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** #1430 FR1 — read the list defensively: a malformed row is left out, never thrown into render. */
export const parseOpenRaces = (body: unknown): OpenRace[] => {
  const rows = isRecord(body) && Array.isArray(body['races']) ? body['races'] : [];
  const out: OpenRace[] = [];
  for (const r of rows) {
    if (!isRecord(r)) continue;
    const { id, kind, routeId, routeName, distanceM, handicaps, entries, maxCrews, scheduledAtMs } = r;
    if (typeof id !== 'string' || (kind !== 'regatta' && kind !== 'head' && kind !== 'trial') || typeof routeId !== 'string' || typeof routeName !== 'string') continue;
    if (typeof distanceM !== 'number' || typeof entries !== 'number' || typeof maxCrews !== 'number') continue;
    out.push({
      id,
      kind,
      routeId,
      routeName,
      distanceM,
      handicaps: handicaps === true,
      entries,
      maxCrews,
      scheduledAtMs: typeof scheduledAtMs === 'number' ? scheduledAtMs : null,
    });
  }
  return out;
};

export interface CreateRaceInput {
  readonly kind: RaceKind;
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly handicaps: boolean;
  /** #1404 FR4 — cap a regatta at the lanes that fit the route. */
  readonly maxCrews?: number;
  /** #1410 FR1 — the route's length; the server refuses a longer race. */
  readonly routeLengthM?: number;
  /** #1413 FR3 — start a handicapped regatta in pursuit (ignored otherwise). */
  readonly pursuit?: boolean;
  /** #1430 FR1 — list it in the open races (link-only when absent). */
  readonly public?: boolean;
  /** #1430 FR2 — the room starts it itself at this server time. */
  readonly scheduledAtMs?: number;
  /** #1433 FR2 — a time trial rowed one at a time, open for new starts until this time. */
  readonly closesAtMs?: number;
}

export interface JoinRaceInput {
  readonly displayName?: string;
  readonly scullClass?: ScullClass;
  readonly category?: MastersCategory;
  /** #1407 FR2 — the rower's kit, hull and blades, so the other crews draw them. */
  readonly appearance?: PresenceAppearance;
}

export interface RaceApiClient {
  create(input: CreateRaceInput): Effect.Effect<Race, RaceApiError>;
  get(raceId: string): Effect.Effect<Race, RaceApiError>;
  join(raceId: string, input: JoinRaceInput): Effect.Effect<Race, RaceApiError>;
  /** #1430 FR1 — the open public races. */
  listOpen(): Effect.Effect<OpenRace[], RaceApiError>;
}

export interface RaceApiClientOptions {
  readonly baseUrl: string;
  readonly getToken: () => string | null | Promise<string | null>;
  readonly fetch?: typeof fetch;
}

/** #1431 — one signed-in JSON request to the Worker, shared by the races and regatta-event clients. */
export const raceRequest = (options: RaceApiClientOptions) => {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  const request = (path: string, init: RequestInit): Effect.Effect<unknown, RaceApiError> =>
    Effect.gen(function* () {
      const token = yield* Effect.promise(async () => options.getToken());
      if (!token) return yield* Effect.fail(new RaceAuthRequired());
      const headers = new Headers(init.headers);
      headers.set('Authorization', `Bearer ${token}`);
      if (init.body !== undefined) headers.set('Content-Type', 'application/json');
      const res = yield* Effect.tryPromise({
        try: () => doFetch(`${base}${path}`, { ...init, headers }),
        catch: (cause) => new RaceUnreachable({ cause }),
      });
      if (res.status === 401) return yield* Effect.fail(new RaceAuthRequired());
      const body = yield* Effect.tryPromise({
        try: () => res.json() as Promise<unknown>,
        catch: (cause) => new RaceUnreachable({ cause }),
      });
      if (!res.ok) {
        const code = body && typeof body === 'object' && typeof (body as { error?: unknown }).error === 'string'
          ? (body as { error: string }).error
          : 'error';
        return yield* Effect.fail(new RaceRejected({ status: res.status, code }));
      }
      return body;
    });
  return request;
};

export const createRaceApiClient = (options: RaceApiClientOptions): RaceApiClient => {
  const request = raceRequest(options);
  const call = (path: string, init: RequestInit): Effect.Effect<Race, RaceApiError> =>
    request(path, init).pipe(Effect.map((body) => body as Race));

  return {
    create: (input) => call('/api/races', { method: 'POST', body: JSON.stringify(input) }),
    get: (raceId) => call(`/api/races/${encodeURIComponent(raceId)}`, { method: 'GET' }),
    join: (raceId, input) => call(`/api/races/${encodeURIComponent(raceId)}/entries`, { method: 'POST', body: JSON.stringify(input) }),
    listOpen: () => request('/api/races?state=open', { method: 'GET' }).pipe(Effect.map(parseOpenRaces)),
  };
};
