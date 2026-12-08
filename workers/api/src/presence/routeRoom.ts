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
// DO alarm so a quiet room still emits a zero row within the TTL, and
// a busy room never writes more often than once every 15 s.

/// <reference types="@cloudflare/workers-types" />

import type { PresenceAppearance, ServerLeave, ServerRoster } from './wireFormat';
import { parsePublish } from './wireFormat';

export const SNAPSHOT_INTERVAL_MS = 15_000;
/** FR10 cap: refuse the 21st socket to protect the DO. */
export const MAX_ROUTE_ROOM_SIZE = 20;

export interface RouteRoomEnv {
  DB?: D1Database;
  /** Optional so unit tests can skip D1 writes. */
}

interface PeerAttachment {
  readonly playerId: string;
  readonly routeId: string;
  distanceM: number;
  speedMps: number;
  hueDeg: number;
  strokeRate?: number;
  /** #1083 D1 — stroke-cycle fraction at the last publish (0 = catch). */
  strokePhase?: number;
  /** #1083 D1 — drive fraction of the stroke cycle. */
  driveRatio?: number;
  /** #1083 D5 — rower appearance so peers render the right kit + crew. */
  appearance?: PresenceAppearance;
  tMs: number;
}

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
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const playerId = url.searchParams.get('playerId');
    const routeId = url.searchParams.get('routeId');
    if (!playerId || !routeId) return new Response('Bad Request', { status: 400 });

    const client = await this.handleUpgrade(playerId, routeId);
    if (client === 'full') {
      return new Response('Room Full', { status: 503, headers: { 'Retry-After': '30' } });
    }
    const headers = new Headers();
    const protocol = request.headers.get('Sec-WebSocket-Protocol');
    if (protocol) headers.set('Sec-WebSocket-Protocol', protocol);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Response(null, { status: 101, webSocket: client, headers } as any);
  }

  /** Test seam: the pure DO-side work of accepting a connection. */
  async handleUpgrade(playerId: string, routeId: string): Promise<WebSocket | 'full'> {
    if (this.#state.getWebSockets().length >= MAX_ROUTE_ROOM_SIZE) return 'full';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const attachment: PeerAttachment = {
      playerId,
      routeId,
      distanceM: 0,
      speedMps: 0,
      hueDeg: 0,
      tMs: this.#now(),
    };
    server.serializeAttachment(attachment);
    this.#state.acceptWebSocket(server, [playerId]);
    await this.#ensureAlarm();
    return client;
  }

  async webSocketMessage(ws: WebSocket, msg: string | ArrayBuffer): Promise<void> {
    if (typeof msg !== 'string') {
      ws.close(1003, 'binary-unsupported');
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(msg);
    } catch {
      ws.close(1007, 'invalid-json');
      return;
    }
    const publish = parsePublish(parsed);
    if (!publish) {
      ws.close(1008, 'invalid-publish');
      return;
    }
    const current = ws.deserializeAttachment() as PeerAttachment | null;
    if (!current) {
      ws.close(1011, 'no-attachment');
      return;
    }
    const next: PeerAttachment = {
      ...current,
      distanceM: publish.distanceM,
      speedMps: publish.speedMps,
      hueDeg: publish.hueDeg,
      tMs: this.#now(),
      ...(publish.strokeRate === undefined ? {} : { strokeRate: publish.strokeRate }),
      ...(publish.strokePhase === undefined ? {} : { strokePhase: publish.strokePhase }),
      ...(publish.driveRatio === undefined ? {} : { driveRatio: publish.driveRatio }),
      ...(publish.appearance === undefined ? {} : { appearance: publish.appearance }),
    };
    ws.serializeAttachment(next);
    this.#fanOutRoster(next.playerId);
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean): Promise<void> {
    const att = ws.deserializeAttachment() as PeerAttachment | null;
    // Best-effort — closing twice is fine, the runtime dedupes.
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
    if (att) this.#broadcastLeave(att.playerId);
    void wasClean;
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    const att = ws.deserializeAttachment() as PeerAttachment | null;
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
    if (att) this.#broadcastLeave(att.playerId);
  }

  /** Alarm: write the counts snapshot, then re-arm while the room is occupied. */
  async alarm(): Promise<void> {
    const peers = this.#peers();
    const routeId = peers[0]?.routeId;
    if (routeId && this.#env.DB) {
      await this.#env.DB
        .prepare(
          'INSERT INTO route_presence_counts (route_id, count, updated_at) VALUES (?, ?, ?) ' +
            'ON CONFLICT(route_id) DO UPDATE SET count = excluded.count, updated_at = excluded.updated_at',
        )
        .bind(routeId, peers.length, this.#now())
        .run();
    }
    if (peers.length > 0) await this.#state.storage.setAlarm(this.#now() + SNAPSHOT_INTERVAL_MS);
  }

  #peers(): PeerAttachment[] {
    const out: PeerAttachment[] = [];
    for (const ws of this.#state.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (att) out.push(att);
    }
    return out;
  }

  #fanOutRoster(excludePlayerId: string): void {
    const tMs = this.#now();
    const peers = this.#peers();
    const rowers = peers.map((p) => ({
      playerId: p.playerId,
      distanceM: p.distanceM,
      speedMps: p.speedMps,
      hueDeg: p.hueDeg,
      ...(p.strokeRate === undefined ? {} : { strokeRate: p.strokeRate }),
      ...(p.strokePhase === undefined ? {} : { strokePhase: p.strokePhase }),
      ...(p.driveRatio === undefined ? {} : { driveRatio: p.driveRatio }),
      ...(p.appearance === undefined ? {} : { appearance: p.appearance }),
    }));
    for (const ws of this.#state.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (!att || att.playerId === excludePlayerId) continue;
      const msg: ServerRoster = {
        kind: 'roster',
        tMs,
        rowers: rowers.filter((r) => r.playerId !== att.playerId),
      };
      this.#safeSend(ws, msg);
    }
  }

  #broadcastLeave(playerId: string): void {
    const msg: ServerLeave = { kind: 'leave', playerId };
    for (const ws of this.#state.getWebSockets()) {
      const att = ws.deserializeAttachment() as PeerAttachment | null;
      if (!att || att.playerId === playerId) continue;
      this.#safeSend(ws, msg);
    }
  }

  #safeSend(ws: WebSocket, msg: ServerRoster | ServerLeave): void {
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
