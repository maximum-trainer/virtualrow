// #1424 (RR-26) FR1 — a route's live-presence room as a pure step: the
// sockets connected to it in, one event (connect, message, close), and out
// the room's next peers and what it sends or closes. The Worker's RouteRoom
// Durable Object and the browser's local room (`localRouteRoom.ts`) both run
// it, so a room played with no server keeps the server's rules.
import {
  parseHello,
  parsePublish,
  type PresenceAppearance,
  type PresenceDirection,
  type PresenceRowState,
  type ServerLeave,
  type ServerRoster,
} from './presenceWire';

/** FR10 (#438) cap: the 21st socket on a route is refused. */
export const MAX_ROUTE_ROOM_SIZE = 20;
/** #1417 (RR-19) FR5 — a socket silent this long is closed (`idle`). */
export const PRESENCE_IDLE_MS = 30_000;
/** #1417 FR5 / FR6 close codes. */
export const CLOSE_IDLE = 4002;
export const CLOSE_REPLACED = 4003;
/** #1422 (RR-24) FR3 — too many bad frames: `BAD_FRAME_LIMIT` in `BAD_FRAME_WINDOW_MS`. */
export const CLOSE_BAD_FRAMES = 4004;
/** #1422 FR5 — the route's room is full; the socket is accepted, then closed with this. */
export const CLOSE_FULL = 4005;
export const BAD_FRAME_LIMIT = 5;
export const BAD_FRAME_WINDOW_MS = 10_000;

/** One socket in the room and the rower's last publish. */
export interface RoomPeer {
  readonly socketId: string;
  readonly playerId: string;
  readonly routeId: string;
  readonly distanceM: number;
  readonly speedMps: number;
  readonly hueDeg: number;
  readonly strokeRate?: number;
  readonly strokePhase?: number;
  readonly driveRatio?: number;
  readonly appearance?: PresenceAppearance;
  /** Server time of the connect or the last publish, ms. */
  readonly tMs: number;
  /** #1417 FR3 — has published at least once; until then it is in no roster or count. */
  readonly published?: boolean;
  /** #1422 FR6 — the rower's own state, as last published. */
  readonly state?: PresenceRowState;
  /** #1419 (RR-21) FR2 — the name the rower's hello gave, cleaned. */
  readonly name?: string;
  /** #1418 (RR-20) FR1 — route position and direction, as last published. */
  readonly routeM?: number;
  readonly dir?: PresenceDirection;
  /** #1422 FR3 — times of recent bad frames, ms (only the last `BAD_FRAME_WINDOW_MS`). */
  readonly badFramesMs?: readonly number[];
}

export type RoomEvent =
  | { readonly kind: 'connect'; readonly socketId: string; readonly playerId: string; readonly routeId: string }
  /** A text frame (`data`), or `binary` for anything else. */
  | { readonly kind: 'message'; readonly socketId: string; readonly data: string | null }
  | { readonly kind: 'close'; readonly socketId: string }
  /** #1417 FR5 — the room's clock: sockets silent for `PRESENCE_IDLE_MS` go. */
  | { readonly kind: 'tick' };

export type RoomFrame = ServerRoster | ServerLeave;

export type RoomOutput =
  | { readonly kind: 'send'; readonly socketId: string; readonly frame: RoomFrame }
  | { readonly kind: 'close'; readonly socketId: string; readonly code: number; readonly reason: string };

export interface RoomStep {
  readonly peers: readonly RoomPeer[];
  readonly out: readonly RoomOutput[];
}

const rosterRow = (p: RoomPeer): ServerRoster['rowers'][number] => ({
  playerId: p.playerId,
  tMs: p.tMs,
  distanceM: p.distanceM,
  speedMps: p.speedMps,
  hueDeg: p.hueDeg,
  ...(p.strokeRate === undefined ? {} : { strokeRate: p.strokeRate }),
  ...(p.strokePhase === undefined ? {} : { strokePhase: p.strokePhase }),
  ...(p.driveRatio === undefined ? {} : { driveRatio: p.driveRatio }),
  ...(p.appearance === undefined ? {} : { appearance: p.appearance }),
  ...(p.state === undefined ? {} : { state: p.state }),
  ...(p.name === undefined ? {} : { name: p.name }),
  // #1418 (RR-20) FR2 — an older client's publish reads as a forward row.
  routeM: p.routeM ?? p.distanceM,
  dir: p.dir ?? 1,
});

/** #1417 FR3 — the rows a roster lists: rowers who have published. */
const publishedRows = (peers: readonly RoomPeer[]): ServerRoster['rowers'] =>
  peers.filter((p) => p.published === true).map(rosterRow);

const rosterFor = (rows: ServerRoster['rowers'], to: RoomPeer, nowMs: number): RoomOutput => ({
  kind: 'send',
  socketId: to.socketId,
  frame: { kind: 'roster', tMs: nowMs, rowers: rows.filter((r) => r.playerId !== to.playerId) },
});

/** A roster to every other socket, each without its own rower. */
const fanOutRoster = (peers: readonly RoomPeer[], fromPlayerId: string, nowMs: number): RoomOutput[] => {
  const rows = publishedRows(peers);
  return peers.filter((p) => p.playerId !== fromPlayerId).map((p) => rosterFor(rows, p, nowMs));
};

/**
 * #1417 FR6 — a leave goes out only when the player's last socket has gone,
 * and only to sockets that could have seen them (they had published).
 */
const leaveFor = (rest: readonly RoomPeer[], gone: RoomPeer): RoomOutput[] =>
  gone.published !== true || rest.some((p) => p.playerId === gone.playerId)
    ? []
    : rest.map((p) => ({ kind: 'send', socketId: p.socketId, frame: { kind: 'leave', playerId: gone.playerId } }));

/** A socket the room closes leaves it, and the others hear it go. */
const closeAndLeave = (peers: readonly RoomPeer[], peer: RoomPeer, code: number, reason: string): RoomStep => {
  const rest = peers.filter((p) => p.socketId !== peer.socketId);
  return { peers: rest, out: [{ kind: 'close', socketId: peer.socketId, code, reason }, ...leaveFor(rest, peer)] };
};

/** #1419 — the peer with its name set, or with none (Guest). */
const withName = (peer: RoomPeer, name: string | null): RoomPeer => {
  const named: { -readonly [K in keyof RoomPeer]: RoomPeer[K] } = { ...peer };
  if (name === null) delete named.name;
  else named.name = name;
  return named;
};

const parseJson = (data: string): unknown => {
  try {
    const value: unknown = JSON.parse(data);
    return value;
  } catch {
    return undefined;
  }
};

/**
 * #1422 (RR-24) FR3 — a bad frame (binary, not JSON, outside the publish
 * shape) is ignored; the socket is closed (4004) only at the
 * `BAD_FRAME_LIMIT`th inside `BAD_FRAME_WINDOW_MS`.
 */
const badFrame = (peers: readonly RoomPeer[], peer: RoomPeer, nowMs: number): RoomStep => {
  const recent = [...(peer.badFramesMs ?? []).filter((t) => nowMs - t < BAD_FRAME_WINDOW_MS), nowMs];
  if (recent.length >= BAD_FRAME_LIMIT) return closeAndLeave(peers, peer, CLOSE_BAD_FRAMES, 'bad-frames');
  const next: RoomPeer = { ...peer, badFramesMs: recent };
  return { peers: peers.map((p) => (p.socketId === peer.socketId ? next : p)), out: [] };
};

/** The room's response to one event at server time `nowMs`. */
export const presenceRoomStep = (peers: readonly RoomPeer[], event: RoomEvent, nowMs: number): RoomStep => {
  if (event.kind === 'tick') {
    // #1417 FR5 — drop sockets that have gone quiet, one close and leave each.
    return peers
      .filter((p) => nowMs - p.tMs >= PRESENCE_IDLE_MS)
      .reduce<RoomStep>(
        (acc, idle) => {
          const s = closeAndLeave(acc.peers, idle, CLOSE_IDLE, 'idle');
          return { peers: s.peers, out: [...acc.out, ...s.out] };
        },
        { peers, out: [] },
      );
  }
  if (event.kind === 'connect') {
    // A replayed connect (a late tab of the local room) changes nothing.
    if (peers.some((p) => p.socketId === event.socketId)) return { peers, out: [] };
    // #1417 FR6 — the player's new socket replaces the old one, with no leave.
    const replaced = peers.filter((p) => p.playerId === event.playerId);
    const kept = peers.filter((p) => p.playerId !== event.playerId);
    if (kept.length >= MAX_ROUTE_ROOM_SIZE) {
      // #1422 FR5 — accepted, then closed with a code the client can read.
      return { peers, out: [{ kind: 'close', socketId: event.socketId, code: CLOSE_FULL, reason: 'full' }] };
    }
    const previous = replaced[replaced.length - 1];
    const peer: RoomPeer = {
      ...(previous?.published === true ? previous : {}),
      socketId: event.socketId,
      playerId: event.playerId,
      routeId: event.routeId,
      distanceM: previous?.distanceM ?? 0,
      speedMps: previous?.speedMps ?? 0,
      hueDeg: previous?.hueDeg ?? 0,
      tMs: previous?.published === true ? previous.tMs : nowMs,
    };
    const next = [...kept, peer];
    return {
      peers: next,
      out: [
        ...replaced.map((p): RoomOutput => ({ kind: 'close', socketId: p.socketId, code: CLOSE_REPLACED, reason: 'replaced' })),
        // #1417 FR4 — the newcomer hears who is already rowing.
        rosterFor(publishedRows(next), peer, nowMs),
      ],
    };
  }
  const peer = peers.find((p) => p.socketId === event.socketId);
  if (!peer) return { peers, out: [] };
  if (event.kind === 'close') {
    const rest = peers.filter((p) => p.socketId !== peer.socketId);
    return { peers: rest, out: leaveFor(rest, peer) };
  }
  const json = event.data === null ? undefined : parseJson(event.data);
  // #1419 (RR-21) FR2 / FR6 — a hello names the rower; an unusable name is
  // dropped (Guest), never counted against the socket.
  const hello = parseHello(json);
  if (hello) {
    const named: RoomPeer = withName(peer, hello.name);
    const nextPeers = peers.map((p) => (p.socketId === peer.socketId ? named : p));
    return { peers: nextPeers, out: named.published === true ? fanOutRoster(nextPeers, named.playerId, nowMs) : [] };
  }
  const publish = event.data === null ? null : parsePublish(json);
  if (!publish) return badFrame(peers, peer, nowMs);
  const next: RoomPeer = {
    socketId: peer.socketId,
    playerId: peer.playerId,
    routeId: peer.routeId,
    distanceM: publish.distanceM,
    speedMps: publish.speedMps,
    hueDeg: publish.hueDeg,
    tMs: nowMs,
    published: true,
    ...(publish.strokeRate === undefined ? {} : { strokeRate: publish.strokeRate }),
    ...(publish.strokePhase === undefined ? {} : { strokePhase: publish.strokePhase }),
    ...(publish.driveRatio === undefined ? {} : { driveRatio: publish.driveRatio }),
    ...(publish.appearance === undefined ? {} : { appearance: publish.appearance }),
    ...(publish.state === undefined ? {} : { state: publish.state }),
    ...(publish.routeM === undefined ? {} : { routeM: publish.routeM }),
    ...(publish.dir === undefined ? {} : { dir: publish.dir }),
    ...(peer.name === undefined ? {} : { name: peer.name }),
    ...(peer.badFramesMs === undefined ? {} : { badFramesMs: peer.badFramesMs }),
  };
  const nextPeers = peers.map((p) => (p.socketId === peer.socketId ? next : p));
  return { peers: nextPeers, out: fanOutRoster(nextPeers, next.playerId, nowMs) };
};

/**
 * #1425 (RR-27) FR1 — the read-only roster the route dialog lists: rowers who
 * have published in the last `PRESENCE_IDLE_MS` and are rowing or paused
 * (not waiting at the start, not finished), one row per player (their
 * latest), without `exclude` (the asker).
 */
export const roomRoster = (peers: readonly RoomPeer[], nowMs: number, exclude?: string): ServerRoster['rowers'] => {
  const latest = new Map<string, RoomPeer>();
  for (const p of peers) {
    if (p.published !== true || nowMs - p.tMs >= PRESENCE_IDLE_MS || p.playerId === exclude) continue;
    if (p.state === 'waiting' || p.state === 'finished') continue;
    const had = latest.get(p.playerId);
    if (!had || p.tMs > had.tMs) latest.set(p.playerId, p);
  }
  return [...latest.values()].map(rosterRow);
};

/**
 * The count a route card shows: distinct rowers who have published in the
 * last `PRESENCE_IDLE_MS` (#1417 FR3, #1423 FR2). A second tab of one rower,
 * a socket that never published and a silent one do not count.
 */
export const roomCount = (peers: readonly RoomPeer[], nowMs: number): number =>
  new Set(peers.filter((p) => p.published === true && nowMs - p.tMs < PRESENCE_IDLE_MS).map((p) => p.playerId)).size;
