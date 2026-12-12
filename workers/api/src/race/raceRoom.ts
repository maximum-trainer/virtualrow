// #1143 (RV-24) — the `RaceRoom` Durable Object: one per race. It runs the
// start sequence on server time, takes every crew's readings, judges false
// starts and finishes (raceSession.ts), fans out the live standings and
// writes the outcome to D1 (FR5: server authority).
//
// Hibernatable WebSockets like RouteRoom: the session lives in DO storage,
// so a cold wake carries on where it left off.

/// <reference types="@cloudflare/workers-types" />

import { loadRace, recordCrew, recordGoAt, recordStart, recordState } from './races';
import { applyReading, newSession, snapshot, startRace, type RaceEvent, type RaceSession } from './raceSession';

export interface RaceRoomEnv {
  DB?: D1Database;
}

interface Attachment {
  readonly userId: string;
  readonly raceId: string;
}

/** Client → room. */
export type RaceClientMessage =
  | { kind: 'ping'; sentMs: number }
  | { kind: 'start' }
  | { kind: 'reading'; metres: number; paceSPer500: number | null };

export const parseClientMessage = (v: unknown): RaceClientMessage | null => {
  if (!v || typeof v !== 'object') return null;
  const m = v as Record<string, unknown>;
  if (m['kind'] === 'ping' && typeof m['sentMs'] === 'number' && Number.isFinite(m['sentMs'])) return { kind: 'ping', sentMs: m['sentMs'] };
  if (m['kind'] === 'start') return { kind: 'start' };
  if (m['kind'] === 'reading' && typeof m['metres'] === 'number' && Number.isFinite(m['metres']) && m['metres'] >= 0) {
    const pace = m['paceSPer500'];
    return { kind: 'reading', metres: m['metres'], paceSPer500: typeof pace === 'number' && Number.isFinite(pace) ? pace : null };
  }
  return null;
};

const SESSION_KEY = 'session';

export class RaceRoom {
  readonly #state: DurableObjectState;
  readonly #env: RaceRoomEnv;
  readonly #now: () => number;

  constructor(state: DurableObjectState, env: RaceRoomEnv, now: () => number = () => Date.now()) {
    this.#state = state;
    this.#env = env;
    this.#now = now;
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response('Upgrade Required', { status: 426, headers: { Upgrade: 'websocket' } });
    }
    const url = new URL(request.url);
    const userId = url.searchParams.get('userId');
    const raceId = url.searchParams.get('raceId');
    if (!userId || !raceId) return new Response('Bad Request', { status: 400 });
    const client = await this.handleUpgrade(userId, raceId);
    if (client === 'unknown') return Response.json({ error: 'unknown-race' }, { status: 404 });
    if (client === 'not-entered') return Response.json({ error: 'not-entered' }, { status: 403 });
    const headers = new Headers();
    const protocol = request.headers.get('Sec-WebSocket-Protocol');
    if (protocol) headers.set('Sec-WebSocket-Protocol', protocol);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return new Response(null, { status: 101, webSocket: client, headers } as any);
  }

  /** Test seam: accept a crew (or the host) into the room. */
  async handleUpgrade(userId: string, raceId: string): Promise<WebSocket | 'unknown' | 'not-entered'> {
    const session = await this.#loadSession(raceId);
    if (!session) return 'unknown';
    if (session.hostId !== userId && !session.crews.some((c) => c.id === userId)) return 'not-entered';
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    server.serializeAttachment({ userId, raceId } satisfies Attachment);
    this.#state.acceptWebSocket(server, [userId]);
    this.#send(server, snapshot(session, this.#now()));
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
    const message = parseClientMessage(parsed);
    const att = ws.deserializeAttachment() as Attachment | null;
    if (!message || !att) {
      ws.close(1008, 'invalid-message');
      return;
    }
    const now = this.#now();
    // FR1 — the clock probe the client uses to line its "Go" up with server time.
    if (message.kind === 'ping') {
      this.#send(ws, { kind: 'pong', sentMs: message.sentMs, serverMs: now });
      return;
    }
    const session = await this.#loadSession(att.raceId);
    if (!session) return;
    if (message.kind === 'start') {
      if (att.userId !== session.hostId || session.goAtMs !== null || session.crews.length === 0) return;
      const started = startRace(session, now);
      await this.#save(started);
      if (this.#env.DB && started.goAtMs !== null) {
        await recordStart(
          this.#env.DB,
          started.raceId,
          started.goAtMs,
          started.crews.map((c) => ({ userId: c.id, lane: c.lane, startOrder: c.startOrder })),
        );
      }
      this.#broadcast(snapshot(started, now));
      return;
    }
    const { session: next, events } = applyReading(session, att.userId, now, message.metres, message.paceSPer500);
    if (next === session) return;
    await this.#save(next);
    await this.#persist(next, events);
    for (const e of events) {
      if (e.kind === 'rejected') this.#send(ws, e);
      else this.#broadcast(e);
    }
    this.#broadcast(snapshot(next, now));
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // already closed
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    try {
      ws.close(1011, 'error');
    } catch {
      // already closed
    }
  }

  async #loadSession(raceId: string): Promise<RaceSession | null> {
    const stored = await this.#state.storage.get<RaceSession>(SESSION_KEY);
    // Before the start, re-read the entries so late joiners are in the draw.
    if (stored && stored.goAtMs !== null) return stored;
    if (!this.#env.DB) return stored ?? null;
    const loaded = await loadRace(this.#env.DB, raceId);
    if (!loaded) return null;
    const session = newSession(
      {
        raceId,
        kind: loaded.race.kind,
        distanceM: loaded.race.distance_m,
        handicaps: loaded.race.handicaps === 1,
        hostId: loaded.race.host_user_id,
      },
      loaded.entries.map((e) => ({ id: e.user_id, name: e.display_name, scullClass: e.scull_class, category: e.category })),
    );
    await this.#save(session);
    return session;
  }

  async #save(session: RaceSession): Promise<void> {
    await this.#state.storage.put(SESSION_KEY, session);
  }

  async #persist(session: RaceSession, events: readonly RaceEvent[]): Promise<void> {
    const db = this.#env.DB;
    if (!db) return;
    for (const e of events) {
      if (e.kind === 'rejected') continue;
      if (e.kind === 'race-finished') {
        await recordState(db, session.raceId, 'finished');
        continue;
      }
      if (e.kind === 'false-start') await recordGoAt(db, session.raceId, e.goAtMs);
      const crew = session.crews.find((c) => c.id === e.crewId);
      if (!crew) continue;
      await recordCrew(db, session.raceId, crew.id, {
        falseStarts: crew.falseStart.falseStarts,
        excluded: crew.excluded,
        finishSeconds: crew.finishSeconds,
        adjustedSeconds: crew.adjustedSeconds,
      });
    }
  }

  #broadcast(msg: unknown): void {
    for (const ws of this.#state.getWebSockets()) this.#send(ws, msg);
  }

  #send(ws: WebSocket, msg: unknown): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // Socket is closing; webSocketClose cleans up.
    }
  }
}
