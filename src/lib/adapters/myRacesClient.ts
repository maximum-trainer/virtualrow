/**
 * #1432 (RR-15c) — My races: the signed-in rower's past races from the
 * Worker, newest first, 50 a page. Read defensively (#892): a malformed row
 * is left out, never thrown into render.
 */
import { Effect } from 'effect';
import { raceRequest, type RaceApiClientOptions, type RaceApiError, type RaceKind, type RaceState } from './raceApiClient';

export type MyRaceStatus = 'finished' | 'dns' | 'dnf' | 'excluded';

export interface MyRace {
  readonly id: string;
  readonly kind: RaceKind;
  readonly routeName: string;
  readonly distanceM: number;
  readonly handicaps: boolean;
  readonly state: RaceState;
  readonly atMs: number;
  readonly place: number | null;
  readonly crews: number;
  readonly finishSeconds: number | null;
  readonly adjustedSeconds: number | null;
  readonly status: MyRaceStatus | null;
  readonly underReview: boolean;
}

export interface MyRacesPage {
  readonly races: readonly MyRace[];
  readonly page: number;
  readonly nextPage: number | null;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const STATUSES: readonly MyRaceStatus[] = ['finished', 'dns', 'dnf', 'excluded'];
const STATES: readonly RaceState[] = ['open', 'racing', 'finished', 'abandoned'];

export const parseMyRaces = (body: unknown): MyRacesPage => {
  const rows = isRecord(body) && Array.isArray(body['races']) ? body['races'] : [];
  const races: MyRace[] = [];
  for (const r of rows) {
    if (!isRecord(r)) continue;
    const { id, kind, routeName, distanceM, atMs, crews } = r;
    const state = STATES.find((s) => s === r['state']);
    if (typeof id !== 'string' || (kind !== 'regatta' && kind !== 'head' && kind !== 'trial') || typeof routeName !== 'string' || !state) continue;
    if (typeof distanceM !== 'number' || typeof atMs !== 'number' || typeof crews !== 'number') continue;
    races.push({
      id,
      kind,
      routeName,
      distanceM,
      handicaps: r['handicaps'] === true,
      state,
      atMs,
      place: numOrNull(r['place']),
      crews,
      finishSeconds: numOrNull(r['finishSeconds']),
      adjustedSeconds: numOrNull(r['adjustedSeconds']),
      status: STATUSES.find((s) => s === r['status']) ?? null,
      underReview: r['underReview'] === true,
    });
  }
  const page = isRecord(body) && typeof body['page'] === 'number' ? body['page'] : 1;
  const nextPage = isRecord(body) ? numOrNull(body['nextPage']) : null;
  return { races, page, nextPage };
};

export const createMyRacesClient = (options: RaceApiClientOptions) => {
  const request = raceRequest(options);
  return {
    list: (page = 1): Effect.Effect<MyRacesPage, RaceApiError> =>
      request(`/api/races/mine${page > 1 ? `?page=${page}` : ''}`, { method: 'GET' }).pipe(Effect.map(parseMyRaces)),
  };
};

export type MyRacesClient = ReturnType<typeof createMyRacesClient>;
