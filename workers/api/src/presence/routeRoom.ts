// #438 Phase 3b — the `RouteRoom` Durable Object (FR1, FR3, FR7).
//
// One DO per route id. Uses Cloudflare's hibernatable WebSocket API:
// `state.acceptWebSocket(ws, tags)` lets the DO sleep between events and
// the runtime wakes it with `webSocketMessage` / `webSocketClose`.
// Peer attributes travel as attachment data (see `attach()`), so a
// cold wake rebuilds the roster without replaying client frames.
//
// Fan-out is linear over the open sockets — the DO's cap (16 MB attachment,
// a few hundred live sockets) is well above FR10's 20 per route.
//
// The 15 s `route_presence_counts` snapshot (FR6) is written via a
// DO alarm, so a busy room never writes more often than once every 15 s;
// the last socket out writes the zero at once (#1423, RR-25), from the
// route id kept in DO storage.

/// <reference types="@cloudflare/workers-types" />

import {
  MAX_ROUTE_ROOM_SIZE,
  presenceRoomStep,
  roomCount,
  roomRoster,
  type RoomEvent,
  type RoomOutput,
  type RoomFrame,
  type RoomPeer,
} from '../../../../src/lib/domain/presenceRoom';

export { MAX_ROUTE_ROOM_SIZE };

export const SNAPSHOT_INTERVAL_MS = 15_000;
/** #1423 (RR-25) FR1 — Durable Object storage key for the room's route id. */
export const ROUTE_ID_KEY = 'routeId';

export interface RouteRoomEnv {
  DB?: D1Database;
  /** Optional so unit tests can skip D1 writes. */
}

/**
 * #1424 (RR-26) — each socket's attachment is its `RoomPeer`, and the rules
 * live in the pure `presenceRoomStep` the browser's local room also runs.
 * A socket the room has closed carries a null attachment, so a late
 * `webSocketClose` for it changes nothing.
 */
const peerOf = (ws: WebSocket): RoomPeer | null => {
  const att: unknown = ws.deserializeAttachment();
  return att && typeof att === 'object' && 'socketId' in att ? (att as RoomPeer) : null;
};

let socketSeq = 0;
const nextSocketId = (): string => `s${Date.now().toString(36)}-${(socketSeq += 1).toString(36)}`;

export class RouteRoom {
  readonly #state: DurableObjectState;
  readonly #env: RouteRoomEnv;
  readonly #now: () => number;

  constructor(state: DurableObjectState, env: RouteRoomEnv, now: () => number = () => Date.now()) {
    this.#state = state;
    this.#env = env;
    this.#now = now;
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    // #1425 (RR-27) FR1 — the read-only roster the route dialog lists.
    if (request.method === 'GET' && url.pathname === '/roster') {
      const nowMs = this.#now();
      return Response.json({ serverNowMs: nowMs, rowers: roomRoster(this.#room().peers, nowMs, url.searchParams.get('exclude') ?? undefined) });
    }
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const playerId = url.searchParams.get('playerId');
    const routeId = url.searchParams.get('routeId');
    if (!playerId || !routeId) return new Response('Bad Request', { status: 400 });

    const client = await this.handleUpgrade(playerId, routeId);
    const headers = new Headers();
    const protocol = request.headers.get('Sec-WebSocket-Protocol');
    if (protocol) headers.set('Sec-WebSocket-Protocol', protocol);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Response(null, { status: 101, webSocket: client, headers } as any);
  }

  /** Test seam: the pure DO-side work of accepting a connection. */
  async handleUpgrade(playerId: string, routeId: string): Promise<WebSocket> {
    const socketId = nextSocketId();
    const { peers, sockets } = this.#room();
    const step = presenceRoomStep(peers, { kind: 'connect', socketId, playerId, routeId }, this.#now());
    // A full room (#1422 FR5) accepts the socket and closes it with 4005.
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.serializeAttachment(step.peers.find((p) => p.socketId === socketId) ?? null);
    this.#state.acceptWebSocket(server, [playerId]);
    sockets.set(socketId, server);
    // #1417 (RR-19) — the newcomer's roster (FR4), and the close of a socket
    // the player's new one replaces (FR6); or #1422 (RR-24) FR5's 4005 `full`.
    for (const out of step.out) this.#carryOut(out, sockets);
    // #1423 (RR-25) FR1 — the room remembers its route, so an empty room can
    // still write its zero.
    await this.#state.storage.put(ROUTE_ID_KEY, routeId);
    await this.#ensureAlarm();
    return client;
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    const peer = peerOf(ws);
    if (!peer) {
      ws.close(1011, 'no-attachment');
      return;
    }
    this.#apply(ws, peer, { kind: 'message', socketId: peer.socketId, data: typeof msg === 'string' ? msg : null });
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): Promise<void> {
    // Best-effort — closing twice is fine, the runtime dedupes.
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    const peer = peerOf(ws);
    if (peer) this.#apply(ws, peer, { kind: 'close', socketId: peer.socketId });
    void wasClean;
    // #1423 FR1 — the last rower out writes the zero at once.
    if (peer && this.#room().peers.length === 0) await this.#writeCount([]);
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
    const peer = peerOf(ws);
    if (peer) this.#apply(ws, peer, { kind: 'close', socketId: peer.socketId });
    if (peer && this.#room().peers.length === 0) await this.#writeCount([]);
  }

  /** Alarm: write the counts snapshot, then re-arm while the room is occupied. */
  async alarm(): Promise<void> {
    // #1417 (RR-19) FR5 — close sockets silent for 30 s, and tell the others.
    const before = this.#room();
    const tick = presenceRoomStep(before.peers, { kind: 'tick' }, this.#now());
    for (const out of tick.out) this.#carryOut(out, before.sockets);
    const { peers } = this.#room();
    await this.#writeCount(peers);
    if (peers.length > 0) await this.#state.storage.setAlarm(this.#now() + SNAPSHOT_INTERVAL_MS);
  }

  /** #1423 FR1 / FR2 — upsert this route's count, zero included. */
  async #writeCount(peers: readonly RoomPeer[]): Promise<void> {
    if (!this.#env.DB) return;
    const stored = await this.#state.storage.get<string>(ROUTE_ID_KEY);
    const routeId = stored ?? peers[0]?.routeId;
    if (!routeId) return;
    const now = this.#now();
    await this.#env.DB
      .prepare(
        'INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES (?, ?, ?) ' +
          'ON CONFLICT(route_id) DO UPDATE SET count = excluded.count, updated_at = excluded.updated_at',
      )
      .bind(routeId, roomCount(peers, now), now)
      .run();
  }

  /** The room as the pure step sees it: open sockets with a peer. */
  #room(): { peers: RoomPeer[]; sockets: Map<string, WebSocket> } {
    const peers: RoomPeer[] = [];
    const sockets = new Map<string, WebSocket>();
    for (const ws of this.#state.getWebSockets()) {
      const peer = peerOf(ws);
      if (!peer) continue;
      peers.push(peer);
      sockets.set(peer.socketId, ws);
    }
    return { peers, sockets };
  }

  /** Run one event through the pure room and carry out what it says. */
  #apply(ws: WebSocket, peer: RoomPeer, event: RoomEvent): void {
    const { peers, sockets } = this.#room();
    // A socket the runtime already dropped is no longer listed; it still
    // takes part in its own close.
    if (!sockets.has(peer.socketId)) {
      peers.push(peer);
      sockets.set(peer.socketId, ws);
    }
    const step = presenceRoomStep(peers, event, this.#now());
    const after = step.peers.find((p) => p.socketId === peer.socketId) ?? null;
    ws.serializeAttachment(after);
    for (const out of step.out) this.#carryOut(out, sockets);
  }

  #carryOut(out: RoomOutput, sockets: ReadonlyMap<string, WebSocket>): void {
    const ws = sockets.get(out.socketId);
    if (!ws) return;
    if (out.kind === 'send') {
      this.#safeSend(ws, out.frame);
    } else {
      ws.serializeAttachment(null);
      try {
        ws.close(out.code, out.reason);
      } catch {
        // already closed
      }
    }
  }

  #safeSend(ws: WebSocket, msg: RoomFrame): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket is closing; the webSocketClose handler will clean up.
    }
  }

  async #ensureAlarm(): Promise<void> {
    const existing = await this.#state.storage.getAlarm();
    if (existing !== null) return;
    await this.#state.storage.setAlarm(this.#now() + SNAPSHOT_INTERVAL_MS);
  }
}
