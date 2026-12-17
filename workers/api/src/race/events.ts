// #1431 (RR-15b) — regatta events in D1: an event of more than six crews is
// raced through heats (and semi-finals) to a six-lane final. The rules are
// the pure ones in src/lib/domain/regatta.ts; this file stores the event,
// its entries and the races of each round (ordinary `races` rows, linked to
// the event, with their lanes drawn), and reads the results back.

import { RACE_DEFAULT_METRES } from '../../../../src/lib/domain/race';
import {
  MAX_EVENT_ENTRIES,
  firstRound,
  nextRound,
  type PlannedRound,
  type RoundKind,
  type RoundResult,
} from '../../../../src/lib/domain/regatta';
import { ROUTE_ID, cleanName, readBody, type EntryRow, type RaceRow, type RaceState } from './races';

export type EventRound = 'entries' | RoundKind | 'done';

interface RegattaRow {
  id: string;
  name: string;
  host_user_id: string;
  created_at: number;
}

interface EventRow {
  id: string;
  regatta_id: string;
  name: string;
  route_id: string;
  route_name: string;
  distance_m: number;
  route_length_m: number | null;
  round: EventRound;
  created_at: number;
}

interface EventEntryRow {
  event_id: string;
  user_id: string;
  display_name: string;
  seed_s: number | null;
  joined_at: number;
}

export interface EventCrewView {
  id: string;
  name: string;
  lane: number | null;
  /** 1.. for a finisher, null for DNS, DNF, excluded or not yet rowed. */
  place: number | null;
  finishSeconds: number | null;
  status: string | null;
}

export interface EventRaceView {
  id: string;
  index: number;
  state: RaceState;
  crews: EventCrewView[];
}

export interface EventView {
  id: string;
  name: string;
  regattaId: string;
  regattaName: string;
  hostId: string;
  routeId: string;
  routeName: string;
  distanceM: number;
  routeLengthM: number | null;
  round: EventRound;
  entries: { id: string; name: string; seedSeconds: number | null }[];
  rounds: { kind: RoundKind; races: EventRaceView[] }[];
  you: string;
}

/** A 2,000 m time for the seeding: 4:00 to 20:00, seconds. */
const isSeed = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 240 && v <= 1200;
const ROUND_ORDER: readonly RoundKind[] = ['heat', 'semi', 'final'];

async function loadEvent(db: D1Database, eventId: string) {
  const event = await db.prepare('SELECT * FROM regatta_events WHERE id = ?').bind(eventId).first<EventRow>();
  if (!event) return null;
  const regatta = await db.prepare('SELECT * FROM regattas WHERE id = ?').bind(event.regatta_id).first<RegattaRow>();
  if (!regatta) return null;
  const { results: entries } = await db
    .prepare('SELECT * FROM regatta_event_entries WHERE event_id = ? ORDER BY joined_at, user_id')
    .bind(eventId)
    .all<EventEntryRow>();
  const { results: races } = await db
    .prepare('SELECT * FROM races WHERE event_id = ? ORDER BY round_index, id')
    .bind(eventId)
    .all<RaceRow>();
  const { results: raceEntries } = await db
    .prepare('SELECT e.* FROM race_entries e JOIN races r ON r.id = e.race_id WHERE r.event_id = ? ORDER BY e.lane, e.user_id')
    .bind(eventId)
    .all<EntryRow>();
  return { event, regatta, entries, races, raceEntries };
}
type LoadedEvent = NonNullable<Awaited<ReturnType<typeof loadEvent>>>;

/** A race's crews with their places: finishers by time, the rest unplaced. */
const crewsOf = (entries: readonly EntryRow[]): EventCrewView[] => {
  const finishers = entries
    .filter((e) => e.finish_s !== null && e.excluded !== 1 && (e.status ?? 'finished') === 'finished')
    .sort((a, b) => (a.finish_s ?? 0) - (b.finish_s ?? 0));
  return entries.map((e) => {
    const i = finishers.indexOf(e);
    return { id: e.user_id, name: e.display_name, lane: e.lane, place: i < 0 ? null : i + 1, finishSeconds: e.finish_s, status: e.status ?? null };
  });
};

const view = (loaded: LoadedEvent, you: string): EventView => {
  const { event, regatta, entries, races, raceEntries } = loaded;
  const rounds = ROUND_ORDER.map((kind) => ({
    kind,
    races: races
      .filter((r) => r.round === kind)
      .map((r) => ({ id: r.id, index: r.round_index ?? 0, state: r.state, crews: crewsOf(raceEntries.filter((e) => e.race_id === r.id)) })),
  })).filter((round) => round.races.length > 0);
  return {
    id: event.id,
    name: event.name,
    regattaId: regatta.id,
    regattaName: regatta.name,
    hostId: regatta.host_user_id,
    routeId: event.route_id,
    routeName: event.route_name,
    distanceM: event.distance_m,
    routeLengthM: event.route_length_m,
    round: event.round,
    entries: entries.map((e) => ({ id: e.user_id, name: e.display_name, seedSeconds: e.seed_s })),
    rounds,
    you,
  };
};

/** POST /api/events — a host makes an event (and the regatta it belongs to) on a route. */
export async function createEvent(db: D1Database, userId: string, request: Request, now: number): Promise<Response> {
  const body = await readBody(request);
  if (!body) return Response.json({ error: 'invalid-body' }, { status: 400 });
  const routeId = body['routeId'];
  if (typeof routeId !== 'string' || !ROUTE_ID.test(routeId)) return Response.json({ error: 'invalid-route' }, { status: 400 });
  const distance = body['distanceM'] ?? RACE_DEFAULT_METRES;
  if (typeof distance !== 'number' || !Number.isInteger(distance) || distance < 100 || distance > 42195) {
    return Response.json({ error: 'invalid-distance' }, { status: 400 });
  }
  const rawLength = body['routeLengthM'] ?? null;
  if (rawLength !== null && (typeof rawLength !== 'number' || !Number.isFinite(rawLength) || rawLength < 100 || rawLength > 1_000_000)) {
    return Response.json({ error: 'invalid-route-length' }, { status: 400 });
  }
  const routeLength = rawLength === null ? null : Math.floor(rawLength);
  if (routeLength !== null && distance > routeLength) {
    return Response.json({ error: 'distance-exceeds-route', routeLengthM: routeLength }, { status: 400 });
  }
  const name = cleanName(body['name'], `${distance} m single sculls`);
  const regattaId = crypto.randomUUID();
  const eventId = crypto.randomUUID();
  await db
    .prepare('INSERT INTO regattas (id, name, host_user_id, created_at) VALUES (?, ?, ?, ?)')
    .bind(regattaId, cleanName(body['regattaName'], name), userId, now)
    .run();
  await db
    .prepare('INSERT INTO regatta_events (id, regatta_id, name, route_id, route_name, distance_m, route_length_m, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(eventId, regattaId, name, routeId, cleanName(body['routeName'], routeId), distance, routeLength, now)
    .run();
  const loaded = await loadEvent(db, eventId);
  return Response.json(view(loaded!, userId), { status: 201 });
}

/** GET /api/events/<id> — the event, its entries and every round's races and results. */
export async function getEvent(db: D1Database, userId: string, eventId: string): Promise<Response> {
  const loaded = await loadEvent(db, eventId);
  if (!loaded) return Response.json({ error: 'unknown-event' }, { status: 404 });
  return Response.json(view(loaded, userId));
}

/** POST /api/events/<id>/entries — enter (or update an entry) before the draw, with an optional 2,000 m time. */
export async function enterEvent(db: D1Database, userId: string, fallbackName: string, eventId: string, request: Request, now: number): Promise<Response> {
  const loaded = await loadEvent(db, eventId);
  if (!loaded) return Response.json({ error: 'unknown-event' }, { status: 404 });
  if (loaded.event.round !== 'entries') return Response.json({ error: 'event-drawn' }, { status: 409 });
  const body = await readBody(request);
  if (!body) return Response.json({ error: 'invalid-body' }, { status: 400 });
  const seed = body['seedSeconds'] ?? null;
  if (seed !== null && !isSeed(seed)) return Response.json({ error: 'invalid-seed' }, { status: 400 });
  const already = loaded.entries.some((e) => e.user_id === userId);
  if (!already && loaded.entries.length >= MAX_EVENT_ENTRIES) return Response.json({ error: 'event-full' }, { status: 409 });
  await db
    .prepare(
      'INSERT INTO regatta_event_entries (event_id, user_id, display_name, seed_s, joined_at) VALUES (?, ?, ?, ?, ?) ' +
        'ON CONFLICT(event_id, user_id) DO UPDATE SET display_name = excluded.display_name, seed_s = excluded.seed_s',
    )
    .bind(eventId, userId, cleanName(body['displayName'], fallbackName), seed, now)
    .run();
  const after = await loadEvent(db, eventId);
  return Response.json(view(after!, userId), { status: already ? 200 : 201 });
}

/** Store a planned round: one race per heat (or semi-final, or the final), its crews in their lanes. */
async function storeRound(db: D1Database, loaded: LoadedEvent, round: PlannedRound, now: number): Promise<void> {
  const { event, regatta, entries } = loaded;
  const names = new Map(entries.map((e) => [e.user_id, e.display_name]));
  for (const [index, race] of round.races.entries()) {
    const raceId = crypto.randomUUID();
    await db
      .prepare(
        'INSERT INTO races (id, kind, route_id, route_name, distance_m, host_user_id, handicaps, created_at, max_crews, route_length_m, event_id, round, round_index) ' +
          "VALUES (?, 'regatta', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)",
      )
      .bind(raceId, event.route_id, event.route_name, event.distance_m, regatta.host_user_id, now, race.lanes.size, event.route_length_m, event.id, round.kind, index)
      .run();
    for (const [userId, lane] of race.lanes) {
      await db
        .prepare('INSERT INTO race_entries (race_id, user_id, display_name, lane, joined_at) VALUES (?, ?, ?, ?, ?)')
        .bind(raceId, userId, names.get(userId) ?? 'Crew', lane, now)
        .run();
    }
  }
  await db.prepare('UPDATE regatta_events SET round = ? WHERE id = ?').bind(round.kind, event.id).run();
}

/** POST /api/events/<id>/draw — the host closes the entries: heats (or a final) are drawn. */
export async function drawEvent(db: D1Database, userId: string, eventId: string, now: number): Promise<Response> {
  const loaded = await loadEvent(db, eventId);
  if (!loaded) return Response.json({ error: 'unknown-event' }, { status: 404 });
  if (loaded.regatta.host_user_id !== userId) return Response.json({ error: 'not-host' }, { status: 403 });
  if (loaded.event.round !== 'entries') return Response.json({ error: 'event-drawn' }, { status: 409 });
  if (loaded.entries.length < 2) return Response.json({ error: 'too-few-entries' }, { status: 409 });
  const round = firstRound(
    loaded.entries.map((e) => ({ id: e.user_id, seedSeconds: e.seed_s })),
    eventId,
  );
  if (!round) return Response.json({ error: 'too-many-entries' }, { status: 409 });
  await storeRound(db, loaded, round, now);
  const after = await loadEvent(db, eventId);
  return Response.json(view(after!, userId));
}

/**
 * POST /api/events/<id>/advance — once every race of the round is over, the
 * qualifiers go on to the next round (semi-finals or the final), their lanes
 * by place then time; after the final the event is done.
 */
export async function advanceEvent(db: D1Database, userId: string, eventId: string, now: number): Promise<Response> {
  const loaded = await loadEvent(db, eventId);
  if (!loaded) return Response.json({ error: 'unknown-event' }, { status: 404 });
  if (loaded.regatta.host_user_id !== userId) return Response.json({ error: 'not-host' }, { status: 403 });
  const kind = loaded.event.round;
  if (kind === 'entries' || kind === 'done') return Response.json({ error: 'nothing-to-advance' }, { status: 409 });
  const races = loaded.races.filter((r) => r.round === kind);
  if (races.some((r) => r.state !== 'finished' && r.state !== 'abandoned')) {
    return Response.json({ error: 'round-not-finished' }, { status: 409 });
  }
  const results: RoundResult[][] = races.map((r) =>
    crewsOf(loaded.raceEntries.filter((e) => e.race_id === r.id)).map((c) => ({ id: c.id, place: c.place, timeSeconds: c.finishSeconds })),
  );
  const next = nextRound(kind, results);
  // A round nobody finished has no one to send on: the event ends there.
  if (!next || next.races.some((r) => r.lanes.size === 0)) {
    await db.prepare("UPDATE regatta_events SET round = 'done' WHERE id = ?").bind(eventId).run();
  } else {
    await storeRound(db, loaded, next, now);
  }
  const after = await loadEvent(db, eventId);
  return Response.json(view(after!, userId));
}
