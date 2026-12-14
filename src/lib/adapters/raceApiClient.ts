/**
 * #1143 (RV-24) — the races API on the virtualrow Worker: create a race on
 * any route, read it, join it. Signed-in rowers only (Dan 12-12): the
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

export type RaceKind = 'regatta' | 'head';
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
  readonly you: string;
}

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
}

export interface RaceApiClientOptions {
  readonly baseUrl: string;
  readonly getToken: () => string | null | Promise<string | null>;
  readonly fetch?: typeof fetch;
}

export const createRaceApiClient = (options: RaceApiClientOptions): RaceApiClient => {
  const base = options.baseUrl.replace(/\/+$/, '');
  const doFetch = options.fetch ?? ((input: RequestInfo | URL, init?: RequestInit) => fetch(input, init));

  const call = (path: string, init: RequestInit): Effect.Effect<Race, RaceApiError> =>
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
      return body as Race;
    });

  return {
    create: (input) => call('/api/races', { method: 'POST', body: JSON.stringify(input) }),
    get: (raceId) => call(`/api/races/${encodeURIComponent(raceId)}`, { method: 'GET' }),
    join: (raceId, input) => call(`/api/races/${encodeURIComponent(raceId)}/entries`, { method: 'POST', body: JSON.stringify(input) }),
  };
};
