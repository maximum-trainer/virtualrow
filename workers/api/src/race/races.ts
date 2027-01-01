// #1143 (RV-24) — races in D1: create, read, join, and record results.
// Signed-in rowers only (maintainer 12-12): every handler takes the caller's
// internal user id, resolved by the Worker from the intervals.icu bearer.

import { MAX_HEAD_ENTRIES, MAX_LANES, RACE_DEFAULT_METRES } from '../../../../src/lib/domain/race';

export { MAX_HEAD_ENTRIES };
import {
  HANDICAP_TABLE_VERSION,
  isMastersCategory,
  isScullClass,
} from '../../../../src/lib/domain/mastersHandicap';
import { parseAppearance, type PresenceAppearance } from '../presence/wireFormat';

/** As stored: a time trial is a 'head' row with trial = 1 (#1433). */
export type RaceKind = 'regatta' | 'head';
/** As the API and the room read it (#1433 RR-15d). */
export type RaceFormat = RaceKind | 'trial';
export type RaceState = 'open' | 'racing' | 'finished' | 'abandoned';

const MAX_BODY_BYTES = 4 * 1024;

export interface RaceRow {
  id: string;
  kind: RaceKind;
  route_id: string;
  route_name: string;
  distance_m: number;
  host_user_id: string;
  handicaps: number;
  handicap_version: string | null;
  state: RaceState;
  go_at_ms: number | null;
  created_at: number;
  /** #1404 (RR-07) FR4 — the lanes that fit the route, NULL for the format's limit. */
  max_crews?: number | null;
  /** #1410 (RR-13) FR1 — the route's length as the host's client measured it, metres. */
  route_length_m?: number | null;
  /** #1413 (RR-16) FR3. */
  pursuit?: number;
  /** #1430 (RR-15a) FR1 — 1 when listed in the open races, 0 for link-only. */
  public?: number;
  /** #1430 FR2 — server time the room starts the race itself, NULL for a host's start. */
  scheduled_at_ms?: number | null;
  /** #1431 (RR-15b) FR4 — a race of an event's round. */
  event_id?: string | null;
  round?: 'heat' | 'semi' | 'final' | null;
  round_index?: number | null;
  /** #1433 (RR-15d) — 1 for a time trial (stored with kind 'head'). */
  trial?: number;
  /** #1433 FR2 — a one-at-a-time trial takes new starts until this server time. */
  closes_at_ms?: number | null;
}

/** #1433 — the format a row stands for. */
export const formatOf = (race: Pick<RaceRow, 'kind' | 'trial'>): RaceFormat => (race.trial === 1 ? 'trial' : race.kind);

/** #1433 FR2 — a one-at-a-time trial still taking new crews and starts at `now`. */
export const trialTakesStarts = (race: Pick<RaceRow, 'trial' | 'closes_at_ms' | 'state'>, now: number): boolean =>
  race.trial === 1 && typeof race.closes_at_ms === 'number' && race.closes_at_ms > now && (race.state === 'open' || race.state === 'racing');

export interface EntryRow {
  race_id: string;
  user_id: string;
  display_name: string;
  scull_class: string | null;
  category: string | null;
  lane: number | null;
  start_order: number | null;
  false_starts: number;
  excluded: number;
  finish_s: number | null;
  adjusted_s: number | null;
  joined_at: number;
  /** #1398 — 'finished' | 'dns' | 'dnf' | 'excluded', NULL while racing. */
  status?: string | null;
  /** #1401 — 1 when the result is unverified. */
  under_review?: number;
  /** #1407 (RR-10) FR2 — the crew's kit as JSON, NULL for none. */
  appearance?: string | null;
  /** #1525 (UX-17) FR1 — at the finish: seconds per 500 m and mean stroke rate. */
  avg_split_s?: number | null;
  avg_rate?: number | null;
}

export interface RaceView {
  id: string;
  kind: RaceFormat;
  routeId: string;
  routeName: string;
  distanceM: number;
  hostId: string;
  handicaps: boolean;
  handicapVersion: string | null;
  state: RaceState;
  goAtMs: number | null;
  entries: EntryView[];
  /** #1404 FR4 — the most crews this race takes, null for the format's limit. */
  maxCrews: number | null;
  /** #1410 (RR-13) FR1. */
  routeLengthM: number | null;
  /** #1413 FR3 — a handicapped regatta started in pursuit. */
  pursuit: boolean;
  /** #1430 FR1 — listed in the open races. */
  public: boolean;
  /** #1430 FR2 — when the room starts the race itself, null for a host's start. */
  scheduledAtMs: number | null;
  /** #1431 FR4 — the event, round and race in the round this race is, null for a race of its own. */
  event: { id: string; round: 'heat' | 'semi' | 'final'; index: number } | null;
  /** #1433 FR2 — a one-at-a-time trial's closing time, null otherwise. */
  closesAtMs: number | null;
  /** The caller's own crew id, so the client can find itself. */
  you: string;
}

export interface EntryView {
  id: string;
  name: string;
  /** #1407 FR2 — the crew's kit, absent when it joined without one. */
  appearance?: PresenceAppearance;
  scullClass: string | null;
  category: string | null;
  lane: number | null;
  startOrder: number | null;
  falseStarts: number;
  excluded: boolean;
  finishSeconds: number | null;
  adjustedSeconds: number | null;
  /** #1398 — 'finished' | 'dns' | 'dnf' | 'excluded', null while racing. */
  status: EntryStatus | null;
  /** #1401 FR3 — the result is unverified. */
  underReview: boolean;
  /** #1525 (UX-17) FR1 — at the finish: seconds per 500 m and mean stroke rate (null before). */
  avgSplitSeconds: number | null;
  avgRate: number | null;
}

export type EntryStatus = 'finished' | 'dns' | 'dnf' | 'excluded';
const isEntryStatus = (v: unknown): v is EntryStatus => v === 'finished' || v === 'dns' || v === 'dnf' || v === 'excluded';

export const ROUTE_ID = /^[A-Za-z0-9][A-Za-z0-9:_-]{0,79}$/;
export const RACE_ID = /^[0-9a-f-]{36}$/;

export async function readBody(request: Request): Promise<Record<string, unknown> | null> {
  const text = await request.text();
  if (new TextEncoder().encode(text).byteLength > MAX_BODY_BYTES) return null;
  try {
    const v: unknown = JSON.parse(text || '{}');
    return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export const cleanName = (v: unknown, fallback: string): string => {
  const s = typeof v === 'string' ? v.replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40) : '';
  return s || fallback;
};

export const entryView = (e: EntryRow): EntryView => ({
  id: e.user_id,
  name: e.display_name,
  scullClass: e.scull_class,
  category: e.category,
  lane: e.lane,
  startOrder: e.start_order,
  falseStarts: e.false_starts,
  excluded: e.excluded === 1,
  finishSeconds: e.finish_s,
  adjustedSeconds: e.adjusted_s,
  status: isEntryStatus(e.status) ? e.status : null,
  underReview: e.under_review === 1,
  avgSplitSeconds: e.avg_split_s ?? null,
  avgRate: e.avg_rate ?? null,
  ...entryAppearance(e),
});

/** #1407 FR2 — the stored kit, re-validated on the way out (null and junk read as none). */
export const appearanceOf = (e: Pick<EntryRow, 'appearance'>): PresenceAppearance | null => {
  if (!e.appearance) return null;
  try {
    return parseAppearance(JSON.parse(e.appearance));
  } catch {
    return null;
  }
};
const entryAppearance = (e: EntryRow): { appearance?: PresenceAppearance } => {
  const a = appearanceOf(e);
  return a ? { appearance: a } : {};
};

export async function loadRace(db: D1Database, raceId: string): Promise<{ race: RaceRow; entries: EntryRow[] } | null> {
  const race = await db.prepare('SELECT * FROM races WHERE id = ?').bind(raceId).first<RaceRow>();
  if (!race) return null;
  const { results } = await db
    .prepare('SELECT * FROM race_entries WHERE race_id = ? ORDER BY joined_at, user_id')
    .bind(raceId)
    .all<EntryRow>();
  return { race, entries: results };
}

const view = (race: RaceRow, entries: EntryRow[], you: string, now: number): RaceView => ({
  id: race.id,
  kind: formatOf(race),
  routeId: race.route_id,
  routeName: race.route_name,
  distanceM: race.distance_m,
  hostId: race.host_user_id,
  handicaps: race.handicaps === 1,
  handicapVersion: race.handicap_version,
  state: race.state,
  // #1411 (RR-14) FR3 — "Go" is told only as it is set: not ahead through the API either.
  goAtMs: race.go_at_ms !== null && race.go_at_ms > now ? null : race.go_at_ms,
  // #1413 FR1 — in a handicapped race an entry with a class and no category is Open.
  entries: entries.map((e) => {
    const v = entryView(e);
    return race.handicaps === 1 && v.scullClass !== null && v.category === null ? { ...v, category: 'Open' } : v;
  }),
  maxCrews: race.max_crews ?? null,
  routeLengthM: race.route_length_m ?? null,
  pursuit: race.pursuit === 1,
  public: race.public === 1,
  scheduledAtMs: race.state === 'open' ? race.scheduled_at_ms ?? null : null,
  event: race.event_id && race.round ? { id: race.event_id, round: race.round, index: race.round_index ?? 0 } : null,
  closesAtMs: race.trial === 1 ? race.closes_at_ms ?? null : null,
  you,
});

/** #1430 FR1 — one open public race in the list. "Go" is never in it. */
export interface OpenRaceView {
  id: string;
  kind: RaceFormat;
  routeId: string;
  routeName: string;
  distanceM: number;
  handicaps: boolean;
  entries: number;
  maxCrews: number;
  scheduledAtMs: number | null;
  createdAt: number;
}

/** #1430 FR1 — how long an open race with no schedule stays in the list. */
export const OPEN_RACE_LIST_MS = 24 * 3600_000;
/** #1430 FR2 — how far ahead a start may be scheduled. */
export const MAX_SCHEDULE_AHEAD_MS = 30 * 24 * 3600_000;
const OPEN_LIST_LIMIT = 50;

/**
 * #1430 FR1 — GET /api/races?state=open: the open public races, soonest
 * scheduled start first, then the newest. An unscheduled race drops out
 * after a day, and a scheduled one once its time has passed by an hour
 * (the room has started it, or told the host it could not).
 */
export async function listOpenRaces(db: D1Database, now: number): Promise<Response> {
  const { results } = await db
    .prepare(
      `SELECT r.*, (SELECT COUNT(*) FROM race_entries e WHERE e.race_id = r.id) AS entry_count FROM races r
       WHERE r.state = 'open' AND r.public = 1
         AND ((r.scheduled_at_ms IS NULL AND r.created_at >= ?) OR (r.scheduled_at_ms IS NOT NULL AND r.scheduled_at_ms >= ?))
       ORDER BY r.scheduled_at_ms IS NULL, r.scheduled_at_ms, r.created_at DESC LIMIT ?`,
    )
    .bind(now - OPEN_RACE_LIST_MS, now - 3600_000, OPEN_LIST_LIMIT)
    .all<RaceRow & { entry_count: number }>();
  const races = results.map((r): OpenRaceView => ({
    id: r.id,
    kind: formatOf(r),
    routeId: r.route_id,
    routeName: r.route_name,
    distanceM: r.distance_m,
    handicaps: r.handicaps === 1,
    entries: r.entry_count,
    maxCrews: Math.min(r.kind === 'regatta' ? MAX_LANES : MAX_HEAD_ENTRIES, r.max_crews ?? Infinity),
    scheduledAtMs: r.scheduled_at_ms ?? null,
    createdAt: r.created_at,
  }));
  return Response.json({ races });
}

/** POST /api/races — the host creates a race on any route (maintainer 12-12). */
export async function createRace(db: D1Database, userId: string, request: Request, now: number): Promise<Response> {
  const body = await readBody(request);
  if (!body) return Response.json({ error: 'invalid-body' }, { status: 400 });
  const format = body['kind'] ?? 'regatta';
  if (format !== 'regatta' && format !== 'head' && format !== 'trial') return Response.json({ error: 'invalid-kind' }, { status: 400 });
  // #1433 — a trial is stored as a head row (the column's CHECK predates it).
  const kind: RaceKind = format === 'trial' ? 'head' : format;
  const routeId = body['routeId'];
  if (typeof routeId !== 'string' || !ROUTE_ID.test(routeId)) return Response.json({ error: 'invalid-route' }, { status: 400 });
  const distance = body['distanceM'] ?? RACE_DEFAULT_METRES;
  if (typeof distance !== 'number' || !Number.isInteger(distance) || distance < 100 || distance > 42195) {
    return Response.json({ error: 'invalid-distance' }, { status: 400 });
  }
  // #1410 FR1 — the course must fit the route: no finish out past its end.
  const rawLength = body['routeLengthM'] ?? null;
  if (rawLength !== null && (typeof rawLength !== 'number' || !Number.isFinite(rawLength) || rawLength < 100 || rawLength > 1_000_000)) {
    return Response.json({ error: 'invalid-route-length' }, { status: 400 });
  }
  const routeLength = rawLength === null ? null : Math.floor(rawLength);
  if (routeLength !== null && distance > routeLength) {
    return Response.json({ error: 'distance-exceeds-route', routeLengthM: routeLength }, { status: 400 });
  }
  const handicaps = body['handicaps'] === true;
  // #1413 FR3 — pursuit only for a handicapped regatta; ignored otherwise.
  const pursuit = handicaps && kind === 'regatta' && body['pursuit'] === true;
  // #1404 FR4 — the host's client measured the lanes that fit the route.
  const maxCrews = body['maxCrews'] ?? null;
  const formatCap = kind === 'regatta' ? MAX_LANES : MAX_HEAD_ENTRIES;
  if (maxCrews !== null && (typeof maxCrews !== 'number' || !Number.isInteger(maxCrews) || maxCrews < 1 || maxCrews > formatCap)) {
    return Response.json({ error: 'invalid-max-crews' }, { status: 400 });
  }
  // #1430 FR1 — link-only unless the host lists it.
  const listed = body['public'] === true;
  // #1430 FR2 — a scheduled start, in the future and within a month.
  const scheduledAt = body['scheduledAtMs'] ?? null;
  if (
    scheduledAt !== null &&
    (typeof scheduledAt !== 'number' || !Number.isInteger(scheduledAt) || scheduledAt <= now || scheduledAt > now + MAX_SCHEDULE_AHEAD_MS)
  ) {
    return Response.json({ error: 'invalid-schedule' }, { status: 400 });
  }
  // #1433 FR2 — a trial rowed one at a time closes at a time after its start, within a month.
  const closesAt = format === 'trial' ? (body['closesAtMs'] ?? null) : null;
  if (
    closesAt !== null &&
    (typeof closesAt !== 'number' || !Number.isInteger(closesAt) || closesAt <= Math.max(now, typeof scheduledAt === 'number' ? scheduledAt : 0) || closesAt > now + MAX_SCHEDULE_AHEAD_MS)
  ) {
    return Response.json({ error: 'invalid-close' }, { status: 400 });
  }
  const id = crypto.randomUUID();
  await db
    .prepare(
      'INSERT INTO races (id, kind, route_id, route_name, distance_m, host_user_id, handicaps, handicap_version, created_at, max_crews, route_length_m, pursuit, public, scheduled_at_ms, trial, closes_at_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(id, kind, routeId, cleanName(body['routeName'], routeId), distance, userId, handicaps ? 1 : 0, handicaps ? HANDICAP_TABLE_VERSION : null, now, maxCrews, routeLength, pursuit ? 1 : 0, listed ? 1 : 0, scheduledAt, format === 'trial' ? 1 : 0, closesAt)
    .run();
  const loaded = await loadRace(db, id);
  return Response.json(view(loaded!.race, loaded!.entries, userId, now), { status: 201 });
}

/** GET /api/races/<id>. */
export async function getRace(db: D1Database, userId: string, raceId: string, now: number): Promise<Response> {
  const loaded = await loadRace(db, raceId);
  if (!loaded) return Response.json({ error: 'unknown-race' }, { status: 404 });
  return Response.json(view(loaded.race, loaded.entries, userId, now));
}

/**
 * POST /api/races/<id>/entries — join (or update an entry) while the race
 * is open. The masters category is picked here (maintainer 12-12), and is needed
 * only when the race has handicaps on.
 */
export async function joinRace(db: D1Database, userId: string, fallbackName: string, raceId: string, request: Request, now: number): Promise<Response> {
  const loaded = await loadRace(db, raceId);
  if (!loaded) return Response.json({ error: 'unknown-race' }, { status: 404 });
  // #1433 FR2 — a one-at-a-time trial takes new crews until it closes.
  if (loaded.race.state !== 'open' && !trialTakesStarts(loaded.race, now)) return Response.json({ error: 'race-closed' }, { status: 409 });
  // #1431 FR1 — a round of an event is rowed by the crews the round drew, no one else.
  if (loaded.race.event_id && !loaded.entries.some((e) => e.user_id === userId)) {
    return Response.json({ error: 'event-race' }, { status: 403 });
  }
  const body = await readBody(request);
  if (!body) return Response.json({ error: 'invalid-body' }, { status: 400 });
  const scullClass = body['scullClass'] ?? null;
  const category = body['category'] ?? null;
  if (scullClass !== null && !isScullClass(scullClass)) return Response.json({ error: 'invalid-class' }, { status: 400 });
  if (category !== null && !isMastersCategory(category)) return Response.json({ error: 'invalid-category' }, { status: 400 });
  if (loaded.race.handicaps === 1 && (scullClass === null || category === null)) {
    return Response.json({ error: 'category-required' }, { status: 400 });
  }
  // #1407 FR2 — the kit the other crews will see, in the presence wire shape.
  const rawAppearance = body['appearance'] ?? null;
  const appearance = rawAppearance === null ? null : parseAppearance(rawAppearance);
  if (rawAppearance !== null && appearance === null) return Response.json({ error: 'invalid-appearance' }, { status: 400 });
  const already = loaded.entries.some((e) => e.user_id === userId);
  const cap = Math.min(loaded.race.kind === 'regatta' ? MAX_LANES : MAX_HEAD_ENTRIES, loaded.race.max_crews ?? Infinity);
  if (!already && loaded.entries.length >= cap) return Response.json({ error: 'race-full' }, { status: 409 });
  await db
    .prepare(
      'INSERT INTO race_entries (race_id, user_id, display_name, scull_class, category, joined_at, appearance) VALUES (?, ?, ?, ?, ?, ?, ?) ' +
        'ON CONFLICT(race_id, user_id) DO UPDATE SET display_name = excluded.display_name, scull_class = excluded.scull_class, category = excluded.category, appearance = excluded.appearance',
    )
    // #1413 (RR-16) FR1 — "Open" is stored as no category (allowance 0): the
    // column's CHECK predates it, and a rebuild of the table is not worth it.
    .bind(raceId, userId, cleanName(body['displayName'], fallbackName), scullClass, category === 'Open' ? null : category, now, appearance ? JSON.stringify(appearance) : null)
    .run();
  const after = await loadRace(db, raceId);
  return Response.json(view(after!.race, after!.entries, userId, now), { status: already ? 200 : 201 });
}

/** The race room writes the draw and the start when the host starts. */
export async function recordStart(
  db: D1Database,
  raceId: string,
  goAtMs: number,
  placings: readonly { userId: string; lane: number | null; startOrder: number | null }[],
): Promise<void> {
  await db.prepare("UPDATE races SET state = 'racing', go_at_ms = ? WHERE id = ?").bind(goAtMs, raceId).run();
  for (const p of placings) {
    await db
      .prepare('UPDATE race_entries SET lane = ?, start_order = ? WHERE race_id = ? AND user_id = ?')
      .bind(p.lane, p.startOrder, raceId, p.userId)
      .run();
  }
}

/** The race room writes each crew's outcome as it happens (FR5: the server's record). */
export async function recordCrew(
  db: D1Database,
  raceId: string,
  userId: string,
  outcome: {
    falseStarts: number;
    excluded: boolean;
    finishSeconds: number | null;
    adjustedSeconds: number | null;
    status: EntryStatus | null;
    underReview: boolean;
    /** #1525 (UX-17) FR1. */
    avgSplitSeconds: number | null;
    avgRate: number | null;
  },
): Promise<void> {
  await db
    .prepare(
      'UPDATE race_entries SET false_starts = ?, excluded = ?, finish_s = ?, adjusted_s = ?, status = ?, under_review = ?, avg_split_s = ?, avg_rate = ? WHERE race_id = ? AND user_id = ?',
    )
    .bind(outcome.falseStarts, outcome.excluded ? 1 : 0, outcome.finishSeconds, outcome.adjustedSeconds, outcome.status, outcome.underReview ? 1 : 0, outcome.avgSplitSeconds, outcome.avgRate, raceId, userId)
    .run();
}

/** A re-called start (false start) moves "Go". */
/** #1411 FR8 — the host was away before the start: the race changed hands. */
export async function recordHost(db: D1Database, raceId: string, hostId: string): Promise<void> {
  await db.prepare('UPDATE races SET host_user_id = ? WHERE id = ?').bind(hostId, raceId).run();
}

/** #1430 FR2 — the scheduled time came with too few crews ready: the host starts it now. */
export async function recordScheduleMissed(db: D1Database, raceId: string): Promise<void> {
  await db.prepare('UPDATE races SET scheduled_at_ms = NULL WHERE id = ?').bind(raceId).run();
}

export async function recordGoAt(db: D1Database, raceId: string, goAtMs: number | null): Promise<void> {
  await db.prepare('UPDATE races SET go_at_ms = ? WHERE id = ?').bind(goAtMs, raceId).run();
}

export async function recordState(db: D1Database, raceId: string, state: RaceState): Promise<void> {
  await db.prepare('UPDATE races SET state = ? WHERE id = ?').bind(state, raceId).run();
}

/** #1432 (RR-15c) FR1 — one past race of the signed-in rower. */
export interface MyRaceView {
  id: string;
  kind: RaceFormat;
  routeId: string;
  routeName: string;
  distanceM: number;
  handicaps: boolean;
  state: RaceState;
  /** "Go", or when the race was made if it never started, ms. */
  atMs: number;
  /** 1.. among the finishers, on the time the race was decided on; null otherwise. */
  place: number | null;
  crews: number;
  finishSeconds: number | null;
  adjustedSeconds: number | null;
  status: EntryStatus | null;
  underReview: boolean;
}

/** #1432 FR3 — races on a page of My races. */
export const MY_RACES_PAGE = 50;

/**
 * #1432 FR1 — GET /api/races/mine?page=N: the races the rower entered that
 * are over (finished or called off), newest first, 50 a page. The place is
 * worked out as the results table does (#1403): finishers ordered by the
 * adjusted time in a handicapped race, by the raw time otherwise.
 */
export async function listMyRaces(db: D1Database, userId: string, pageParam: string | null): Promise<Response> {
  const page = pageParam === null ? 1 : Number(pageParam);
  if (!Number.isInteger(page) || page < 1 || page > 10_000) return Response.json({ error: 'invalid-page' }, { status: 400 });
  const decided = (t: string) => `(CASE WHEN r.handicaps = 1 AND ${t}.adjusted_s IS NOT NULL THEN ${t}.adjusted_s ELSE ${t}.finish_s END)`;
  const { results } = await db
    .prepare(
      `SELECT r.id, r.kind, r.trial, r.route_id, r.route_name, r.distance_m, r.handicaps, r.state, COALESCE(r.go_at_ms, r.created_at) AS at_ms,
              e.finish_s, e.adjusted_s, e.status, e.under_review,
              (SELECT COUNT(*) FROM race_entries o WHERE o.race_id = r.id) AS crews,
              (SELECT COUNT(*) FROM race_entries o WHERE o.race_id = r.id AND o.status = 'finished' AND ${decided('o')} < ${decided('e')}) AS ahead
       FROM race_entries e JOIN races r ON r.id = e.race_id
       WHERE e.user_id = ? AND r.state IN ('finished', 'abandoned')
       ORDER BY at_ms DESC, r.id LIMIT ? OFFSET ?`,
    )
    .bind(userId, MY_RACES_PAGE + 1, (page - 1) * MY_RACES_PAGE)
    .all<{
      id: string; kind: RaceKind; trial: number; route_id: string; route_name: string; distance_m: number; handicaps: number; state: RaceState; at_ms: number;
      finish_s: number | null; adjusted_s: number | null; status: string | null; under_review: number | null; crews: number; ahead: number;
    }>();
  const races = results.slice(0, MY_RACES_PAGE).map((r): MyRaceView => {
    const status = isEntryStatus(r.status) ? r.status : null;
    return {
      id: r.id,
      kind: formatOf(r),
      routeId: r.route_id,
      routeName: r.route_name,
      distanceM: r.distance_m,
      handicaps: r.handicaps === 1,
      state: r.state,
      atMs: r.at_ms,
      place: status === 'finished' ? r.ahead + 1 : null,
      crews: r.crews,
      finishSeconds: r.finish_s,
      adjustedSeconds: r.adjusted_s,
      status,
      underReview: r.under_review === 1,
    };
  });
  return Response.json({ races, page, nextPage: results.length > MY_RACES_PAGE ? page + 1 : null });
}
