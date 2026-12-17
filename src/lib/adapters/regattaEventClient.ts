/**
 * #1431 (RR-15b) — regatta events on the virtualrow Worker: an event of more
 * than six crews is raced through heats (and semi-finals) to a six-lane
 * final. Create one on a route, enter it (with an optional 2,000 m time for
 * the seeding), and, as its host, draw the heats and advance the rounds.
 * Every answer is read defensively (#892): a malformed one is a tagged
 * error, never a throw into render.
 */
import { Effect } from 'effect';
import type { RoundKind } from '../domain/regatta';
import { RaceRejected, raceRequest, type RaceApiClientOptions, type RaceApiError, type RaceState } from './raceApiClient';

export type EventRound = 'entries' | RoundKind | 'done';

export interface EventCrew {
  readonly id: string;
  readonly name: string;
  readonly lane: number | null;
  readonly place: number | null;
  readonly finishSeconds: number | null;
  readonly status: string | null;
}

export interface EventRace {
  readonly id: string;
  readonly index: number;
  readonly state: RaceState;
  readonly crews: readonly EventCrew[];
}

export interface RegattaEvent {
  readonly id: string;
  readonly name: string;
  readonly regattaName: string;
  readonly hostId: string;
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly round: EventRound;
  readonly entries: readonly { readonly id: string; readonly name: string; readonly seedSeconds: number | null }[];
  readonly rounds: readonly { readonly kind: RoundKind; readonly races: readonly EventRace[] }[];
  readonly you: string;
  /** #1526 (UX-18) FR1 — listed on the Race page while entries are open. */
  readonly public: boolean;
  /** #1526 FR2 — entries close at this time, ms; null: when the host draws. */
  readonly entriesCloseAtMs: number | null;
}

/** #1526 (UX-18) FR1 — an event open for entries, as the Race page lists it. */
export interface OpenEvent {
  readonly id: string;
  readonly name: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly entries: number;
  readonly maxEntries: number;
  readonly entriesCloseAtMs: number | null;
}

/** #1526 FR3 — an event I entered, and where I am in it. */
export interface MyEvent {
  readonly id: string;
  readonly name: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly round: EventRound;
  readonly raceId: string | null;
  readonly raceRound: RoundKind | null;
  readonly raceIndex: number | null;
  readonly lane: number | null;
}

export interface CreateEventInput {
  readonly routeId: string;
  readonly routeName: string;
  readonly distanceM: number;
  readonly routeLengthM?: number;
  readonly name?: string;
  /** #1526 (UX-18) FR2 — list it publicly; close the entries at a time. */
  readonly public?: boolean;
  readonly entriesCloseAtMs?: number;
}

export interface EnterEventInput {
  readonly displayName?: string;
  readonly seedSeconds?: number;
}

export interface RegattaEventClient {
  create(input: CreateEventInput): Effect.Effect<RegattaEvent, RaceApiError>;
  get(eventId: string): Effect.Effect<RegattaEvent, RaceApiError>;
  enter(eventId: string, input: EnterEventInput): Effect.Effect<RegattaEvent, RaceApiError>;
  draw(eventId: string): Effect.Effect<RegattaEvent, RaceApiError>;
  advance(eventId: string): Effect.Effect<RegattaEvent, RaceApiError>;
  /** #1526 (UX-18) FR1 — the public events open for entries. */
  listOpen(): Effect.Effect<readonly OpenEvent[], RaceApiError>;
  /** #1526 FR3 — the events I entered. */
  mine(): Effect.Effect<readonly MyEvent[], RaceApiError>;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const numOrNull = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ROUNDS: readonly EventRound[] = ['entries', 'heat', 'semi', 'final', 'done'];
const KINDS: readonly RoundKind[] = ['heat', 'semi', 'final'];
const STATES: readonly RaceState[] = ['open', 'racing', 'finished', 'abandoned'];
const pick = <T extends string>(list: readonly T[], v: unknown): T | null => list.find((x) => x === v) ?? null;

const parseCrew = (v: unknown): EventCrew | null => {
  if (!isRecord(v) || typeof v['id'] !== 'string' || typeof v['name'] !== 'string') return null;
  return {
    id: v['id'],
    name: v['name'],
    lane: numOrNull(v['lane']),
    place: numOrNull(v['place']),
    finishSeconds: numOrNull(v['finishSeconds']),
    status: typeof v['status'] === 'string' ? v['status'] : null,
  };
};

const parseRace = (v: unknown): EventRace | null => {
  if (!isRecord(v) || typeof v['id'] !== 'string' || typeof v['index'] !== 'number') return null;
  const state = pick(STATES, v['state']);
  if (!state || !Array.isArray(v['crews'])) return null;
  return { id: v['id'], index: v['index'], state, crews: v['crews'].map(parseCrew).filter((c) => c !== null) };
};

/** Read an event answer, or null when it is not one. */
export const parseRegattaEvent = (body: unknown): RegattaEvent | null => {
  if (!isRecord(body)) return null;
  const { id, name, regattaName, hostId, routeId, routeName, distanceM, you } = body;
  if (typeof id !== 'string' || typeof name !== 'string' || typeof hostId !== 'string' || typeof routeId !== 'string') return null;
  if (typeof routeName !== 'string' || typeof distanceM !== 'number' || typeof you !== 'string') return null;
  const round = pick(ROUNDS, body['round']);
  if (!round || !Array.isArray(body['entries']) || !Array.isArray(body['rounds'])) return null;
  const entries = body['entries'].flatMap((e) =>
    isRecord(e) && typeof e['id'] === 'string' && typeof e['name'] === 'string'
      ? [{ id: e['id'], name: e['name'], seedSeconds: numOrNull(e['seedSeconds']) }]
      : [],
  );
  const rounds = body['rounds'].flatMap((r) => {
    if (!isRecord(r) || !Array.isArray(r['races'])) return [];
    const kind = pick(KINDS, r['kind']);
    return kind ? [{ kind, races: r['races'].map(parseRace).filter((x) => x !== null) }] : [];
  });
  return {
    id,
    name,
    regattaName: typeof regattaName === 'string' ? regattaName : name,
    hostId,
    routeId,
    routeName,
    distanceM,
    round,
    entries,
    rounds,
    you,
    public: body['public'] === true,
    entriesCloseAtMs: numOrNull(body['entriesCloseAtMs']),
  };
};

const eventsOf = (body: unknown): readonly unknown[] => (isRecord(body) && Array.isArray(body['events']) ? body['events'] : []);

/** #1526 (UX-18) FR1 — the open list, a malformed row left out. */
export const parseOpenEvents = (body: unknown): OpenEvent[] =>
  eventsOf(body).flatMap((v) => {
    if (!isRecord(v)) return [];
    const { id, name, routeName, distanceM, entries, maxEntries } = v;
    if (typeof id !== 'string' || typeof name !== 'string' || typeof routeName !== 'string') return [];
    if (typeof distanceM !== 'number' || typeof entries !== 'number' || typeof maxEntries !== 'number') return [];
    return [{ id, name, routeName, distanceM, entries, maxEntries, entriesCloseAtMs: numOrNull(v['entriesCloseAtMs']) }];
  });

/** #1526 FR3 — my events, a malformed row left out. */
export const parseMyEvents = (body: unknown): MyEvent[] =>
  eventsOf(body).flatMap((v) => {
    if (!isRecord(v)) return [];
    const { id, name, routeName, distanceM } = v;
    const round = pick(ROUNDS, v['round']);
    if (typeof id !== 'string' || typeof name !== 'string' || typeof routeName !== 'string' || typeof distanceM !== 'number' || !round) return [];
    return [{
      id,
      name,
      routeName,
      distanceM,
      round,
      raceId: typeof v['raceId'] === 'string' ? v['raceId'] : null,
      raceRound: pick(KINDS, v['raceRound']),
      raceIndex: numOrNull(v['raceIndex']),
      lane: numOrNull(v['lane']),
    }];
  });

export const createRegattaEventClient = (options: RaceApiClientOptions): RegattaEventClient => {
  const request = raceRequest(options);
  const call = (path: string, init: RequestInit): Effect.Effect<RegattaEvent, RaceApiError> =>
    request(path, init).pipe(
      Effect.flatMap((body) => {
        const event = parseRegattaEvent(body);
        return event ? Effect.succeed(event) : Effect.fail(new RaceRejected({ status: 502, code: 'malformed-event' }));
      }),
    );
  const at = (id: string, tail = '') => `/api/events/${encodeURIComponent(id)}${tail}`;
  return {
    create: (input) => call('/api/events', { method: 'POST', body: JSON.stringify(input) }),
    get: (id) => call(at(id), { method: 'GET' }),
    enter: (id, input) => call(at(id, '/entries'), { method: 'POST', body: JSON.stringify(input) }),
    draw: (id) => call(at(id, '/draw'), { method: 'POST', body: '{}' }),
    advance: (id) => call(at(id, '/advance'), { method: 'POST', body: '{}' }),
    listOpen: () => request('/api/events', { method: 'GET' }).pipe(Effect.map(parseOpenEvents)),
    mine: () => request('/api/events/mine', { method: 'GET' }).pipe(Effect.map(parseMyEvents)),
  };
};

/** "Heat 2", "Semi-final 1", "Final": a round's race as a rower reads it. */
export const roundLabel = (kind: RoundKind, index: number, races: number): string => {
  if (kind === 'final') return 'Final';
  const word = kind === 'heat' ? 'Heat' : 'Semi-final';
  return races > 1 ? `${word} ${index + 1}` : word;
};
