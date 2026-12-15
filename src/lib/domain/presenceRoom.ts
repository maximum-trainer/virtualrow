// #1424 (RR-26) FR1 — a route's live-presence room as a pure step: the
// sockets connected to it in, one event (connect, message, close), and out
// the room's next peers and what it sends or closes. The Worker's RouteRoom
// Durable Object and the browser's local room (`localRouteRoom.ts`) both run
// it, so a room played with no server keeps the server's rules.
import { parsePublish, type PresenceAppearance, type ServerLeave, type ServerRoster } from './presenceWire';

/** FR10 (#438) cap: the 21st socket on a route is refused. */
export const MAX_ROUTE_ROOM_SIZE = 20;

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
}

export type RoomEvent =
  | { readonly kind: 'connect'; readonly socketId: string; readonly playerId: string; readonly routeId: string }
  /** A text frame (`data`), or `binary` for anything else. */
  | { readonly kind: 'message'; readonly socketId: string; readonly data: string | null }
  | { readonly kind: 'close'; readonly socketId: string };

export type RoomFrame = ServerRoster | ServerLeave;

export type RoomOutput =
  | { readonly kind: 'send'; readonly socketId: string; readonly frame: RoomFrame }
  | { readonly kind: 'close'; readonly socketId: string; readonly code: number; readonly reason: string }
  | { readonly kind: 'refuse'; readonly socketId: string; readonly reason: 'full' };

export interface RoomStep {
  readonly peers: readonly RoomPeer[];
  readonly out: readonly RoomOutput[];
}

const rosterRow = (p: RoomPeer): ServerRoster['rowers'][number] => ({
  playerId: p.playerId,
  distanceM: p.distanceM,
  speedMps: p.speedMps,
  hueDeg: p.hueDeg,
  ...(p.strokeRate === undefined ? {} : { strokeRate: p.strokeRate }),
  ...(p.strokePhase === undefined ? {} : { strokePhase: p.strokePhase }),
  ...(p.driveRatio === undefined ? {} : { driveRatio: p.driveRatio }),
  ...(p.appearance === undefined ? {} : { appearance: p.appearance }),
});

/** A roster to every other socket, each without its own rower. */
const fanOutRoster = (peers: readonly RoomPeer[], fromPlayerId: string, nowMs: number): RoomOutput[] => {
  const rows = peers.map(rosterRow);
  return peers
    .filter((p) => p.playerId !== fromPlayerId)
    .map((p) => ({
      kind: 'send',
      socketId: p.socketId,
      frame: { kind: 'roster', tMs: nowMs, rowers: rows.filter((r) => r.playerId !== p.playerId) },
    }));
};

const leaveFor = (peers: readonly RoomPeer[], playerId: string): RoomOutput[] =>
  peers
    .filter((p) => p.playerId !== playerId)
    .map((p) => ({ kind: 'send', socketId: p.socketId, frame: { kind: 'leave', playerId } }));

/** A socket the room closes leaves it, and the others hear it go. */
const closeAndLeave = (peers: readonly RoomPeer[], peer: RoomPeer, code: number, reason: string): RoomStep => {
  const rest = peers.filter((p) => p.socketId !== peer.socketId);
  return { peers: rest, out: [{ kind: 'close', socketId: peer.socketId, code, reason }, ...leaveFor(rest, peer.playerId)] };
};

const parseJson = (data: string): { readonly ok: true; readonly value: unknown } | { readonly ok: false } => {
  try {
    const value: unknown = JSON.parse(data);
    return { ok: true, value };
  } catch {
    return { ok: false };
  }
};

/** The room's response to one event at server time `nowMs`. */
export const presenceRoomStep = (peers: readonly RoomPeer[], event: RoomEvent, nowMs: number): RoomStep => {
  if (event.kind === 'connect') {
    // A replayed connect (a late tab of the local room) changes nothing.
    if (peers.some((p) => p.socketId === event.socketId)) return { peers, out: [] };
    if (peers.length >= MAX_ROUTE_ROOM_SIZE) {
      return { peers, out: [{ kind: 'refuse', socketId: event.socketId, reason: 'full' }] };
    }
    const peer: RoomPeer = {
      socketId: event.socketId,
      playerId: event.playerId,
      routeId: event.routeId,
      distanceM: 0,
      speedMps: 0,
      hueDeg: 0,
      tMs: nowMs,
    };
    return { peers: [...peers, peer], out: [] };
  }
  const peer = peers.find((p) => p.socketId === event.socketId);
  if (!peer) return { peers, out: [] };
  if (event.kind === 'close') {
    const rest = peers.filter((p) => p.socketId !== peer.socketId);
    return { peers: rest, out: leaveFor(rest, peer.playerId) };
  }
  if (event.data === null) return closeAndLeave(peers, peer, 1003, 'binary-unsupported');
  const json = parseJson(event.data);
  if (!json.ok) return closeAndLeave(peers, peer, 1007, 'invalid-json');
  const publish = parsePublish(json.value);
  if (!publish) return closeAndLeave(peers, peer, 1008, 'invalid-publish');
  const next: RoomPeer = {
    socketId: peer.socketId,
    playerId: peer.playerId,
    routeId: peer.routeId,
    distanceM: publish.distanceM,
    speedMps: publish.speedMps,
    hueDeg: publish.hueDeg,
    tMs: nowMs,
    ...(publish.strokeRate === undefined ? {} : { strokeRate: publish.strokeRate }),
    ...(publish.strokePhase === undefined ? {} : { strokePhase: publish.strokePhase }),
    ...(publish.driveRatio === undefined ? {} : { driveRatio: publish.driveRatio }),
    ...(publish.appearance === undefined ? {} : { appearance: publish.appearance }),
  };
  const nextPeers = peers.map((p) => (p.socketId === peer.socketId ? next : p));
  return { peers: nextPeers, out: fanOutRoster(nextPeers, next.playerId, nowMs) };
};

/** The count a route card shows. */
export const roomCount = (peers: readonly RoomPeer[]): number => peers.length;
