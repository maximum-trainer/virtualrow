/**
 * #1764 Phase 2 — the room contracts as data.
 *
 * The browser's local rooms and the Worker's Durable Objects must treat the
 * same script the same way (#1414 RR-17 races, #1424 RR-26 FR5 free rows). While
 * both lived in one repo a test ran them side by side. Once the Worker moves to
 * its own repo (maximum-trainer/virtualrow-api) neither side can import the
 * other, so the script and what every rower must hear are kept here, in the
 * shared package: the app's suite checks its local rooms against these
 * transcripts and the Worker's suite checks its rooms against the same ones.
 * If both match the transcript, they match each other.
 *
 * The transcripts are in `roomContractTranscripts.ts`, recorded from the two
 * rooms while they still agreed side by side. Change one only with a deliberate
 * change to the rooms' rules, and bump this package's version.
 */
import type { CrewEntry } from './raceSession';

// ---------------------------------------------------------------- free rows

/** One step of a free-row script: a rower joins, sends a frame, or leaves. */
export type RouteRoomStep =
  | { readonly kind: 'join'; readonly who: string }
  | { readonly kind: 'say'; readonly who: string; readonly data: string }
  | { readonly kind: 'leave'; readonly who: string };

/** What each rower heard, with player ids replaced by the script's names. */
export type RouteRoomHeard = Record<string, { frames: unknown[]; closed: number | null }>;

/** The clock both rooms run on during the script, ms. */
export const ROUTE_ROOM_NOW = 50_000;

/** The route the script rows on. */
export const ROUTE_ROOM_ID = 'r1';

const publish = (distanceM: number, speedMps = 4): string =>
  JSON.stringify({ kind: 'publish', distanceM, speedMps, hueDeg: 200, strokeRate: 24 });

/**
 * Joins, publishes, five bad frames from one rower (closed with 4004, #1422
 * FR3; one more is ignored), an out-of-range publish, a late joiner and a leave.
 */
export const ROUTE_ROOM_SCRIPT: readonly RouteRoomStep[] = [
  { kind: 'join', who: 'ann' },
  { kind: 'join', who: 'ben' },
  { kind: 'say', who: 'ann', data: publish(100) },
  { kind: 'join', who: 'cat' },
  { kind: 'say', who: 'ben', data: publish(120, 4.5) },
  { kind: 'say', who: 'cat', data: publish(80) },
  { kind: 'say', who: 'cat', data: '{oops' },
  { kind: 'say', who: 'cat', data: '{oops' },
  { kind: 'say', who: 'cat', data: '[]' },
  { kind: 'say', who: 'cat', data: JSON.stringify({ kind: 'publish', distanceM: -1, speedMps: 1, hueDeg: 1 }) },
  { kind: 'say', who: 'cat', data: '{oops' },
  { kind: 'say', who: 'ann', data: publish(110) },
  { kind: 'say', who: 'ben', data: JSON.stringify({ kind: 'publish', distanceM: 1, speedMps: 999, hueDeg: 1 }) },
  { kind: 'join', who: 'dan' },
  { kind: 'say', who: 'dan', data: publish(5, 3) },
  { kind: 'leave', who: 'ann' },
];

/** A frame as a rower heard it, with player ids mapped to the script's names. */
export const normaliseRoomFrame = (raw: string, names: ReadonlyMap<string, string>): unknown =>
  JSON.parse(raw, (key, value: unknown) => (key === 'playerId' && typeof value === 'string' ? names.get(value) ?? value : value));

// -------------------------------------------------------------------- races

/** A race reading: [ms after Go, crew, monitor metres, pace s/500 m]. */
export type RaceRoomReading = readonly [number, string, number, number | null];

/** The clock when the race script starts, ms. */
export const RACE_ROOM_START_NOW = 5_000_000;

export const RACE_ROOM_ID = '00000000-0000-4000-8000-000000000001';

export const RACE_ROOM_ENTRIES: readonly CrewEntry[] = [
  { id: 'bot:1', name: 'Ada', scullClass: null, category: null },
  { id: 'bot:2', name: 'Bo', scullClass: null, category: null },
  { id: 'h', name: 'Host', scullClass: null, category: null },
];

/**
 * Standing-start readings (#1411 FR5), an impossible distance (rejected), two
 * finishes over 100 m and the host's late reading. Both rooms draw the
 * "Attention" to "Go" interval from random() = 0.5 (#1411).
 */
export const RACE_ROOM_SCRIPT: readonly RaceRoomReading[] = [
  [-1500, 'bot:1', 0, null],
  [-1500, 'bot:2', 3, null],
  [-1200, 'h', 10, null],
  [1000, 'bot:1', 2.5, 100],
  [1000, 'bot:2', 5.5, 110],
  [1100, 'h', 12.5, 120],
  [2000, 'bot:1', 10, 100],
  [2050, 'bot:2', 12, 110],
  [3000, 'bot:1', 900, 100],
  [20_000, 'bot:1', 99, 100],
  [20_400, 'bot:1', 104, 100],
  [21_000, 'bot:2', 90, 110],
  [23_000, 'bot:2', 104, 110],
  [24_000, 'h', 120, 120],
];
