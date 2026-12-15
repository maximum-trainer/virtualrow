// #1424 (RR-26) FR2 — free-row presence with no Worker: a WebSocket stand-in
// that the real `WsPresenceService` drives, backed by the same pure room
// (`presenceRoomStep`) the Worker's RouteRoom runs. Tabs of one browser share
// the room over a BroadcastChannel, so two pages on one route see each other
// and a simulator bot is just another socket.
//
// Each tab keeps a replica of every room it has heard of. An event (connect,
// message, close) is stamped with its time, posted to the other tabs and
// applied locally; every tab steps its replica with it and delivers the
// outputs addressed to its own sockets. A tab that starts late asks (`sync?`)
// and every tab replays a connect and the last publish of each socket it
// holds; a connect the room already has is ignored.
import { presenceRoomStep, type RoomEvent, type RoomOutput, type RoomPeer } from '../domain/presenceRoom';
import { botStateAt, type BotScript } from '../domain/presenceBots';
import type { WebSocketLike } from './wsPresenceService';

/** How often a simulator bot publishes, ms (a rower's publisher sends every 500 ms). */
export const BOT_TICK_MS = 500;
/** #1417 (RR-19) FR5 — how often the local room looks for silent sockets, ms. */
export const ROOM_TICK_MS = 5_000;

export const LOCAL_PRESENCE_CHANNEL = 'virtualrow-presence-local';

/** The part of BroadcastChannel the room uses, so tests can hand in a bus. */
export interface PresenceBus {
  postMessage(message: unknown): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
  close(): void;
}

type BusMessage =
  | { readonly type: 'event'; readonly routeId: string; readonly event: RoomEvent; readonly nowMs: number }
  | { readonly type: 'sync?' };

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === 'object' && v !== null;

const readRoomEvent = (v: unknown): RoomEvent | null => {
  if (!isRecord(v)) return null;
  if (v['kind'] === 'tick') return { kind: 'tick' };
  const socketId = v['socketId'];
  if (typeof socketId !== 'string') return null;
  if (v['kind'] === 'close') return { kind: 'close', socketId };
  if (v['kind'] === 'message') {
    const data = v['data'];
    return typeof data === 'string' || data === null ? { kind: 'message', socketId, data } : null;
  }
  const playerId = v['playerId'];
  const routeId = v['routeId'];
  if (v['kind'] === 'connect' && typeof playerId === 'string' && typeof routeId === 'string') {
    return { kind: 'connect', socketId, playerId, routeId };
  }
  return null;
};

const readBusMessage = (raw: unknown): BusMessage | null => {
  if (!isRecord(raw)) return null;
  if (raw['type'] === 'sync?') return { type: 'sync?' };
  const routeId = raw['routeId'];
  const nowMs = raw['nowMs'];
  const event = readRoomEvent(raw['event']);
  if (raw['type'] !== 'event' || typeof routeId !== 'string' || typeof nowMs !== 'number' || !event) return null;
  return { type: 'event', routeId, nowMs, event };
};

export interface LocalRouteRoomOptions {
  readonly bus?: PresenceBus | null;
  readonly now?: () => number;
  /** Deliveries are async like a real socket; tests may run them at once. */
  readonly defer?: (fn: () => void) => void;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (h: ReturnType<typeof setInterval>) => void;
}

/** Deterministic hull hue for a bot's name, [0, 360). */
const hueFor = (name: string): number => {
  let h = 0;
  for (const ch of name) h = (h * 31 + (ch.codePointAt(0) ?? 0)) % 360;
  return h;
};

/** One event shape for every kind, so one listener list type serves all. */
interface LocalEvent {
  readonly data: unknown;
  readonly code: number;
  readonly reason: string;
}
type LocalListener = (ev: LocalEvent) => void;
type EventKind = 'open' | 'message' | 'close' | 'error';

export class LocalRouteRoom {
  readonly #rooms = new Map<string, readonly RoomPeer[]>();
  readonly #sockets = new Map<string, LocalSocket>();
  readonly #bus: PresenceBus | null;
  readonly #now: () => number;
  readonly #defer: (fn: () => void) => void;
  readonly #tab = Math.random().toString(36).slice(2, 8);
  readonly #setInterval: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly #clearInterval: (h: ReturnType<typeof setInterval>) => void;
  readonly #botSockets = new Set<string>();
  #seq = 0;

  constructor(options: LocalRouteRoomOptions = {}) {
    this.#bus = options.bus === undefined ? openChannel() : options.bus;
    this.#now = options.now ?? (() => Date.now());
    this.#defer = options.defer ?? ((fn) => queueMicrotask(fn));
    this.#setInterval = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
    this.#clearInterval = options.clearInterval ?? ((h) => clearInterval(h));
    this.#bus?.addEventListener('message', (ev) => this.#onBus(ev.data));
    this.#bus?.postMessage({ type: 'sync?' });
    this.#roomTick = this.#setInterval(() => this.tick(), ROOM_TICK_MS);
  }

  readonly #roomTick: ReturnType<typeof setInterval>;

  /** #1417 FR5 — the room's clock, as the Worker's alarm: silent sockets go. */
  tick(): void {
    for (const routeId of Array.from(this.#rooms.keys())) this.#emit(routeId, { kind: 'tick' });
  }

  /** A `WebSocket` constructor for `WsPresenceService({ WebSocketCtor })`. */
  readonly WebSocketCtor = ((room: LocalRouteRoom) =>
    class implements WebSocketLike {
      readonly #socket: LocalSocket;
      constructor(url: string) {
        this.#socket = room.#open(url);
      }
      get readyState(): number {
        return this.#socket.readyState;
      }
      send(data: string): void {
        this.#socket.send(data);
      }
      close(code?: number, reason?: string): void {
        this.#socket.close(code, reason);
      }
      addEventListener(type: 'open', listener: () => void): void;
      addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
      addEventListener(type: 'close', listener: (ev: { code: number; reason: string }) => void): void;
      addEventListener(type: 'error', listener: () => void): void;
      addEventListener(type: EventKind, listener: LocalListener): void {
        this.#socket.on(type, listener);
      }
    })(this);

  /** Rowers in a route's room, as this tab sees it. */
  count(routeId: string): number {
    return this.#rooms.get(routeId)?.length ?? 0;
  }

  peers(routeId: string): readonly RoomPeer[] {
    return this.#rooms.get(routeId) ?? [];
  }

  /** Routes this tab's own rower (not a bot) is connected to. */
  rowerRoutes(): string[] {
    const routes = new Set<string>();
    for (const sock of this.#sockets.values()) if (!this.#botSockets.has(sock.socketId)) routes.add(sock.routeId);
    return Array.from(routes);
  }

  /** This tab's rower's last published route position, m; undefined until it has published. */
  rowerPosition(routeId: string): number | undefined {
    const own = new Set<string>();
    for (const sock of this.#sockets.values()) {
      if (sock.routeId === routeId && !this.#botSockets.has(sock.socketId)) own.add(sock.socketId);
    }
    // A socket that has connected but not yet published sits at 0 m in the
    // room: that is not where the rower is.
    const peer = this.peers(routeId).find((p) => own.has(p.socketId) && p.published === true);
    return peer === undefined ? undefined : (peer.routeM ?? peer.distanceM);
  }

  /**
   * #1424 FR3 — bots that join `routeId` as sockets of this room and publish
   * their script every `BOT_TICK_MS`, so they reach every tab through the
   * same path a second rower's boat takes. Returns a stop that closes them.
   */
  startBots(routeId: string, bots: readonly BotScript[]): () => void {
    const startedMs = this.#now();
    const live = bots.map((bot) => {
      const socket = this.#open(`local:///api/presence/ws/${encodeURIComponent(routeId)}`);
      this.#botSockets.add(socket.socketId);
      return { bot, socket };
    });
    const tick = (): void => {
      const tS = (this.#now() - startedMs) / 1000;
      for (const { bot, socket } of live) {
        const state = botStateAt(bot, tS);
        if (state.gone) socket.close(1000, 'bot-left');
        if (state.silent) continue;
        socket.send(
          JSON.stringify({
            kind: 'publish',
            distanceM: state.distanceM,
            speedMps: state.speedMps,
            // #1418 (RR-20) — a bot rowing down the route says so.
            routeM: state.distanceM,
            dir: state.direction === 'up' ? 1 : -1,
            hueDeg: hueFor(bot.name),
            strokeRate: state.strokeRate,
            strokePhase: ((tS * state.strokeRate) / 60) % 1,
          }),
        );
      }
    };
    tick();
    const handle = this.#setInterval(tick, BOT_TICK_MS);
    return () => {
      this.#clearInterval(handle);
      for (const { socket } of live) {
        this.#botSockets.delete(socket.socketId);
        socket.close(1000, 'bot-stopped');
      }
    };
  }

  /** Close every socket this tab holds (page hide). */
  dispose(): void {
    for (const s of Array.from(this.#sockets.values())) s.close(1001, 'going-away');
    this.#clearInterval(this.#roomTick);
    this.#bus?.close();
  }

  #open(url: string): LocalSocket {
    const routeId = decodeURIComponent(url.split('/').pop() ?? '');
    this.#seq += 1;
    const socketId = `${this.#tab}-${this.#seq}`;
    const socket = new LocalSocket(socketId, routeId, this.#defer, (data) => {
      socket.lastSentAtMs = this.#now();
      this.#emit(routeId, { kind: 'message', socketId, data });
    }, () => {
      this.#sockets.delete(socketId);
      this.#botSockets.delete(socketId);
      this.#emit(routeId, { kind: 'close', socketId });
    });
    this.#sockets.set(socketId, socket);
    // Open before the room answers, so the newcomer's roster (#1417 FR4)
    // reaches it; a refusal then closes it.
    socket.opened();
    this.#emit(routeId, { kind: 'connect', socketId, playerId: `local:${socketId}`, routeId });
    return socket;
  }

  #emit(routeId: string, event: RoomEvent): void {
    const nowMs = this.#now();
    this.#bus?.postMessage({ type: 'event', routeId, event, nowMs });
    this.#apply(routeId, event, nowMs);
  }

  #apply(routeId: string, event: RoomEvent, nowMs: number): void {
    const step = presenceRoomStep(this.#rooms.get(routeId) ?? [], event, nowMs);
    if (step.peers.length === 0) this.#rooms.delete(routeId);
    else this.#rooms.set(routeId, step.peers);
    for (const out of step.out) this.#deliver(out);
  }

  #deliver(out: RoomOutput): void {
    const socket = this.#sockets.get(out.socketId);
    if (!socket) return;
    // A roster frame says when it left the room, and each row when the room
    // took it. Every tab shares one clock, so stamp the frame on delivery:
    // a bus message that reached this tab late (an occluded tab, laptop run
    // 15 Dec 2026) then keeps its true age instead of reading as fresh.
    if (out.kind === 'send') socket.receive(JSON.stringify(out.frame.kind === 'roster' ? { ...out.frame, tMs: this.#now() } : out.frame));
    else {
      this.#sockets.delete(out.socketId);
      socket.closedBy(out.code, out.reason);
    }
  }

  #onBus(raw: unknown): void {
    const msg = readBusMessage(raw);
    if (!msg) return;
    if (msg.type === 'event') this.#apply(msg.routeId, msg.event, msg.nowMs);
    else this.#replay();
  }

  /** Tell a late tab about this tab's sockets. */
  #replay(): void {
    for (const s of this.#sockets.values()) {
      const connect: RoomEvent = { kind: 'connect', socketId: s.socketId, playerId: `local:${s.socketId}`, routeId: s.routeId };
      this.#bus?.postMessage({ type: 'event', routeId: s.routeId, event: connect, nowMs: this.#now() });
      if (s.lastSent !== null) {
        // At the time it was sent, not now: a position seconds old (a
        // background tab sends only its 5 s keep-alive) must not read as
        // fresh, or the late tab never reckons it forward (laptop run 4,
        // 15 Dec 2026: drawn 3-14 m short for the first second).
        const message: RoomEvent = { kind: 'message', socketId: s.socketId, data: s.lastSent };
        this.#bus?.postMessage({ type: 'event', routeId: s.routeId, event: message, nowMs: s.lastSentAtMs });
      }
    }
  }
}

class LocalSocket {
  readyState = 0;
  readonly #handlers: Record<EventKind, LocalListener[]> = { open: [], message: [], close: [], error: [] };
  readonly socketId: string;
  readonly routeId: string;
  readonly defer: (fn: () => void) => void;
  readonly onSend: (data: string) => void;
  readonly onClose: () => void;

  constructor(
    socketId: string,
    routeId: string,
    defer: (fn: () => void) => void,
    onSend: (data: string) => void,
    onClose: () => void,
  ) {
    this.socketId = socketId;
    this.routeId = routeId;
    this.defer = defer;
    this.onSend = onSend;
    this.onClose = onClose;
  }

  on(type: EventKind, listener: LocalListener): void {
    this.#handlers[type].push(listener);
  }

  opened(): void {
    this.readyState = 1;
    this.defer(() => {
      for (const l of this.#handlers.open) l({ data: null, code: 0, reason: '' });
    });
  }

  lastSent: string | null = null;
  /** The room's clock when `lastSent` went out. */
  lastSentAtMs = 0;

  send(data: string): void {
    if (this.readyState !== 1) return;
    this.lastSent = data;
    this.onSend(data);
  }

  receive(data: string): void {
    if (this.readyState !== 1) return;
    this.defer(() => {
      for (const l of this.#handlers.message) l({ data, code: 0, reason: '' });
    });
  }

  /** Our side hangs up. */
  close(code = 1000, reason = ''): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.onClose();
    this.#fireClose(code, reason);
  }

  /** The room hangs up on us. */
  closedBy(code: number, reason: string): void {
    if (this.readyState >= 2) return;
    this.readyState = 3;
    this.#fireClose(code, reason);
  }

  #fireClose(code: number, reason: string): void {
    this.defer(() => {
      for (const l of this.#handlers.close) l({ data: null, code, reason });
    });
  }
}

const openChannel = (): PresenceBus | null =>
  typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(LOCAL_PRESENCE_CHANNEL);
