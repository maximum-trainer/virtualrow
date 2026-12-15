/**
 * Real WebSocket presence adapter (issue #438, Phase 2d / FR3, FR7).
 *
 * Opens a WSS to `<api>/api/presence/ws/<routeId>` with the intervals.icu
 * bearer in the `bearer.<token>` subprotocol, decodes `roster` / `leave`
 * frames from the `RouteRoom` DO, and fans them out through the same
 * `PresenceSession` shape the Phase 1 stub exposes — so the rune store,
 * the port contract and every call-site stay unchanged.
 *
 * Reconnects on close with capped exponential backoff. Every failure is
 * surfaced as a tagged Effect error (#892); nothing throws into render.
 */
import { Data, Effect } from 'effect';
import {
  PresenceAuthFailed,
  PresenceOffline,
  type PresenceAppearance,
  type PresenceBoat,
  type PresenceAuth,
  type PresenceError,
  type PresenceSession,
  type PresenceSessionStatus,
  type PresenceUpdate,
  type RemoteRower,
} from './presenceService';
import {
  PRESENCE_ROW_STATES,
  WIRE_BOUNDS,
  readDirection,
  type PresenceDirection,
  type PresenceRowState,
} from '../domain/presenceWire';
import { GUEST_NAME, sanitizePresenceName } from '../domain/presenceName';

export const WS_INITIAL_BACKOFF_MS = 1_000;
export const WS_MAX_BACKOFF_MS = 30_000;
/** #1422 (RR-24) FR5 — a full route is tried again this often. */
export const WS_FULL_RETRY_MS = 60_000;

/** #1422 (RR-24) close codes the room sends (see `presenceRoom.ts`). */
const CLOSE_AUTH = 1008;
const CLOSE_AUTH_LEGACY = 4001;
const CLOSE_REPLACED = 4003;
const CLOSE_FULL = 4005;

const clamp = (v: number, b: { readonly min: number; readonly max: number }): number =>
  v < b.min ? b.min : v > b.max ? b.max : v;

type WsCtor = new (url: string, protocols?: string | string[]) => WebSocketLike;

export interface WebSocketLike {
  readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  addEventListener(type: 'open', listener: () => void): void;
  addEventListener(type: 'message', listener: (ev: { data: unknown }) => void): void;
  addEventListener(type: 'close', listener: (ev: { code: number; reason: string }) => void): void;
  addEventListener(type: 'error', listener: () => void): void;
}

export interface WsPresenceServiceOptions {
  readonly baseUrl: string;
  readonly WebSocketCtor?: WsCtor;
  readonly now?: () => number;
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (h: ReturnType<typeof setTimeout>) => void;
}

interface RosterFrame {
  readonly kind: 'roster';
  readonly tMs: number;
  readonly rowers: ReadonlyArray<{
    readonly playerId: string;
    /** #1417 (RR-19) FR1 — server time of this rower's last publish. */
    readonly tMs: number;
    readonly distanceM: number;
    readonly speedMps: number;
    readonly hueDeg: number;
    readonly strokeRate?: number;
    readonly strokePhase?: number;
    readonly driveRatio?: number;
    readonly appearance?: PresenceAppearance;
    readonly state?: PresenceRowState;
    readonly name?: string;
    /** #1418 (RR-20) FR2 — route position and direction (an older row: `distanceM`, 1). */
    readonly routeM: number;
    readonly dir: PresenceDirection;
  }>;
}

interface LeaveFrame {
  readonly kind: 'leave';
  readonly playerId: string;
}

type ServerFrame = RosterFrame | LeaveFrame;

type Listener = (rowers: readonly RemoteRower[]) => void;

interface WsSession extends PresenceSession {
  socket: WebSocketLike | null;
  /** #1419 (RR-21) FR2 — the name sent in the hello on each open; null sends none (Guest). */
  readonly helloName: string | null;
  readonly listeners: Set<Listener>;
  readonly rowers: Map<string, RemoteRower>;
  reconnectHandle: ReturnType<typeof setTimeout> | null;
  backoff: number;
  closedByUs: boolean;
  /** #1422 FR1 */
  current: PresenceSessionStatus;
  readonly statusListeners: Set<(status: PresenceSessionStatus) => void>;
}

export class WsPresenceService {
  readonly #baseUrl: string;
  readonly #WsCtor: WsCtor;
  readonly #now: () => number;
  readonly #setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly #clearTimeout: (h: ReturnType<typeof setTimeout>) => void;

  constructor(options: WsPresenceServiceOptions) {
    this.#baseUrl = options.baseUrl.replace(/\/+$/, '');
    this.#WsCtor = options.WebSocketCtor ?? (globalThis.WebSocket as unknown as WsCtor);
    this.#now = options.now ?? (() => Date.now());
    this.#setTimeout = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
    this.#clearTimeout = options.clearTimeout ?? ((h) => clearTimeout(h));
  }

  connect(routeId: string, auth: PresenceAuth): Effect.Effect<PresenceSession, PresenceError> {
    return Effect.suspend(() => {
      const token = auth.getAccessToken();
      if (!token) return Effect.fail(new PresenceAuthFailed({ message: 'No access token.' }));
      const name = auth.getDisplayName();
      const session = this.#makeSession(routeId, token, name);
      this.#open(session, token);
      return Effect.succeed(session);
    });
  }

  publish(session: PresenceSession, update: PresenceUpdate): Effect.Effect<void, PresenceError> {
    return Effect.suspend(() => {
      const s = session as WsSession;
      if (s.closedByUs) return Effect.fail(new PresenceOffline({ message: 'Session is closed.' }));
      if (update.routeId !== s.routeId) {
        return Effect.fail(new PresenceOffline({ message: 'Route mismatch.' }));
      }
      if (!s.socket || s.socket.readyState !== 1 /* OPEN */) {
        // Drop silently while disconnected — the session will reconnect and
        // the next publish will send the fresh state.
        return Effect.void;
      }
      // #1422 (RR-24) FR2 — held inside the wire bounds, so the rower's own
      // data (a sprint read as 21 m/s, a glitched rate) never gets them closed.
      const strokePhase = update.strokePhase;
      const payload = {
        kind: 'publish' as const,
        distanceM: clamp(Number.isFinite(update.distanceM) ? update.distanceM : 0, WIRE_BOUNDS.distanceM),
        speedMps: clamp(Number.isFinite(update.speedMps) ? update.speedMps : 0, WIRE_BOUNDS.speedMps),
        hueDeg: hashHue(s.playerId),
        ...(update.strokeRate === undefined || !Number.isFinite(update.strokeRate)
          ? {}
          : { strokeRate: clamp(update.strokeRate, WIRE_BOUNDS.strokeRate) }),
        ...(strokePhase === undefined || !Number.isFinite(strokePhase)
          ? {}
          : { strokePhase: ((strokePhase % 1) + 1) % 1 }),
        ...(update.driveRatio === undefined || !Number.isFinite(update.driveRatio)
          ? {}
          : { driveRatio: clamp(update.driveRatio, WIRE_BOUNDS.driveRatio) }),
        ...(update.appearance === undefined ? {} : { appearance: update.appearance }),
        ...(update.state === undefined ? {} : { state: update.state }),
        // #1418 (RR-20) FR1 — where on the route, and which way.
        ...(update.routeM === undefined || !Number.isFinite(update.routeM)
          ? {}
          : { routeM: clamp(update.routeM, WIRE_BOUNDS.routeM) }),
        ...(update.dir === undefined ? {} : { dir: update.dir }),
      };
      try {
        s.socket.send(JSON.stringify(payload));
      } catch (err) {
        return Effect.fail(new PresenceOffline({ message: String(err) }));
      }
      return Effect.void;
    });
  }

  remoteRowers$(session: PresenceSession): {
    getSnapshot(): readonly RemoteRower[];
    subscribe(listener: Listener): () => void;
  } {
    return {
      getSnapshot: () => session.getSnapshot(),
      subscribe: (listener) => session.subscribe(listener),
    };
  }

  #makeSession(routeId: string, token: string, name: string | null): WsSession {
    const playerId = `pending:${routeId}:${token.slice(0, 8)}`;
    const listeners = new Set<Listener>();
    const rowers = new Map<string, RemoteRower>();
    const snapshot = (): readonly RemoteRower[] => Array.from(rowers.values());
    const notify = (): void => {
      const current = snapshot();
      for (const l of listeners) {
        try {
          l(current);
        } catch (err) {
          console.warn('[WsPresenceService] Listener threw:', err);
        }
      }
    };
    const s: WsSession = {
      playerId,
      routeId,
      displayName: name ?? GUEST_NAME,
      helloName: name,
      socket: null,
      listeners,
      rowers,
      reconnectHandle: null,
      backoff: WS_INITIAL_BACKOFF_MS,
      closedByUs: false,
      current: 'connecting',
      statusListeners: new Set(),
      status: () => s.current,
      subscribeStatus: (listener) => {
        s.statusListeners.add(listener);
        return () => {
          s.statusListeners.delete(listener);
        };
      },
      getSnapshot: snapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      close: () => {
        s.closedByUs = true;
        if (s.reconnectHandle) {
          this.#clearTimeout(s.reconnectHandle);
          s.reconnectHandle = null;
        }
        if (s.socket) {
          try {
            s.socket.close(1000, 'client-close');
          } catch {
            // already closed
          }
          s.socket = null;
        }
        listeners.clear();
        rowers.clear();
        s.statusListeners.clear();
      },
      _simulate: (rower) => {
        if (s.closedByUs) return;
        if (rower.routeId !== routeId) return;
        rowers.set(rower.playerId, { ...rower, tReceived: this.#now() });
        notify();
      },
      _simulateLeave: (id) => {
        if (s.closedByUs) return;
        if (rowers.delete(id)) notify();
      },
    };
    return s;
  }

  #open(session: WsSession, token: string): void {
    if (session.closedByUs) return;
    const url = `${this.#baseUrl}/api/presence/ws/${encodeURIComponent(session.routeId)}`;
    let socket: WebSocketLike;
    try {
      socket = new this.#WsCtor(url, [`bearer.${token}`]);
    } catch (err) {
      this.#scheduleReconnect(session, token);
      console.warn('[WsPresenceService] Connect threw:', err);
      return;
    }
    session.socket = socket;
    socket.addEventListener('open', () => {
      session.backoff = WS_INITIAL_BACKOFF_MS;
      // #1419 (RR-21) FR2 — the name others see, once per connection.
      if (session.helloName !== null) {
        try {
          socket.send(JSON.stringify({ kind: 'hello', name: session.helloName }));
        } catch (err) {
          console.warn('[WsPresenceService] Hello failed:', err);
        }
      }
      this.#setStatus(session, 'live');
    });
    socket.addEventListener('message', (ev) => this.#onMessage(session, ev.data));
    socket.addEventListener('close', (ev) => {
      session.socket = null;
      if (session.closedByUs) return;
      // Auth refused: don't hammer. #1417 (RR-19) FR6 — 4003: this rower's
      // newer socket (another tab or device) took over; reconnecting would
      // just take it back. Every other close (4002 idle, 4004 bad frames,
      // a drop) reconnects with backoff.
      if (ev.code === CLOSE_AUTH || ev.code === CLOSE_AUTH_LEGACY || ev.code === CLOSE_REPLACED) {
        session.closedByUs = true;
        this.#setStatus(session, ev.code === CLOSE_REPLACED ? 'replaced' : 'signed-out');
        return;
      }
      if (ev.code === CLOSE_FULL) {
        // #1422 FR5 — 20 rowing: draw no one and try again in a minute.
        if (session.rowers.size > 0) {
          session.rowers.clear();
          this.#notify(session);
        }
        this.#setStatus(session, 'full');
        this.#scheduleReconnect(session, token, WS_FULL_RETRY_MS);
        return;
      }
      this.#setStatus(session, 'reconnecting');
      this.#scheduleReconnect(session, token);
    });
    socket.addEventListener('error', () => {
      // 'error' is always followed by 'close'; backoff happens there.
    });
  }

  #onMessage(session: WsSession, raw: unknown): void {
    if (typeof raw !== 'string') return;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return;
    }
    const frame = asFrame(parsed);
    if (!frame) return;
    if (frame.kind === 'leave') {
      if (session.rowers.delete(frame.playerId)) this.#notify(session);
      return;
    }
    const now = this.#now();
    const seen = new Set<string>();
    for (const r of frame.rowers) {
      seen.add(r.playerId);
      const existing = session.rowers.get(r.playerId);
      // #1417 (RR-19) FR2 — a row is as old as its own publish, not the
      // roster: a silent rower ages (and fades), and another rower's update
      // never re-stamps it. Only a newer sample replaces the stored one.
      if (existing && existing.tClient >= r.tMs) continue;
      const remote: RemoteRower = {
        playerId: r.playerId,
        // #1419 (RR-21) FR2 — the name they chose; the id is never shown.
        displayName: r.name ?? GUEST_NAME,
        routeId: session.routeId,
        // #1418 (RR-20) FR3 — the boat is drawn where it is on the route.
        distanceM: r.routeM,
        speedMps: r.speedMps,
        dir: r.dir,
        tClient: r.tMs,
        tReceived: now - Math.max(0, frame.tMs - r.tMs),
        ...(r.strokeRate === undefined ? {} : { strokeRate: r.strokeRate }),
        ...(r.strokePhase === undefined ? {} : { strokePhase: r.strokePhase }),
        ...(r.driveRatio === undefined ? {} : { driveRatio: r.driveRatio }),
        ...(r.appearance === undefined ? {} : { appearance: r.appearance }),
        ...(r.state === undefined ? {} : { state: r.state }),
      };
      session.rowers.set(r.playerId, remote);
    }
    // Reconcile: drop rowers the server didn't mention on this roster.
    for (const id of Array.from(session.rowers.keys())) {
      if (!seen.has(id)) session.rowers.delete(id);
    }
    this.#notify(session);
  }

  #notify(session: WsSession): void {
    const snap = Array.from(session.rowers.values());
    for (const l of session.listeners) {
      try {
        l(snap);
      } catch (err) {
        console.warn('[WsPresenceService] Listener threw:', err);
      }
    }
  }

  #setStatus(session: WsSession, status: PresenceSessionStatus): void {
    if (session.current === status) return;
    session.current = status;
    for (const l of session.statusListeners) l(status);
  }

  #scheduleReconnect(session: WsSession, token: string, fixedDelayMs?: number): void {
    if (session.reconnectHandle) this.#clearTimeout(session.reconnectHandle);
    const delay = fixedDelayMs ?? Math.min(session.backoff, WS_MAX_BACKOFF_MS);
    session.reconnectHandle = this.#setTimeout(() => {
      session.reconnectHandle = null;
      this.#open(session, token);
    }, delay);
    if (fixedDelayMs === undefined) session.backoff = Math.min(session.backoff * 2, WS_MAX_BACKOFF_MS);
  }
}

/** Export for the Phase 1 stub's shape to inherit a stable error. */
export class WsPresenceClosed extends Data.TaggedError('WsPresenceClosed')<{
  readonly message: string;
}> {}

function asFrame(raw: unknown): ServerFrame | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (v['kind'] === 'leave' && typeof v['playerId'] === 'string') {
    return { kind: 'leave', playerId: v['playerId'] };
  }
  if (v['kind'] === 'roster' && Array.isArray(v['rowers']) && typeof v['tMs'] === 'number') {
    const rowers: Array<RosterFrame['rowers'][number]> = [];
    for (const r of v['rowers']) {
      if (typeof r !== 'object' || r === null) continue;
      const row = r as Record<string, unknown>;
      if (typeof row['playerId'] !== 'string') continue;
      if (typeof row['distanceM'] !== 'number' || !Number.isFinite(row['distanceM'])) continue;
      if (typeof row['speedMps'] !== 'number' || !Number.isFinite(row['speedMps'])) continue;
      if (typeof row['hueDeg'] !== 'number' || !Number.isFinite(row['hueDeg'])) continue;
      const name = sanitizePresenceName(row['name']);
      const base = {
        playerId: row['playerId'],
        // A row without its own time (an older Worker) reads as published now.
        tMs: typeof row['tMs'] === 'number' && Number.isFinite(row['tMs']) ? row['tMs'] : v['tMs'],
        distanceM: row['distanceM'],
        speedMps: row['speedMps'],
        hueDeg: row['hueDeg'],
        // #1419 (RR-21) FR2 / FR6 — a name, cleaned again here; unusable = Guest.
        ...(name === null ? {} : { name }),
        // #1418 (RR-20) FR2 — a row without them is a forward row at `distanceM`.
        routeM:
          typeof row['routeM'] === 'number' && Number.isFinite(row['routeM']) ? row['routeM'] : row['distanceM'],
        dir: readDirection(row['dir']) ?? 1,
      };
      const strokeRate = row['strokeRate'];
      const strokePhase = row['strokePhase'];
      const driveRatio = row['driveRatio'];
      let entry: RosterFrame['rowers'][number] = base;
      if (typeof strokeRate === 'number' && Number.isFinite(strokeRate)) {
        entry = { ...entry, strokeRate };
      }
      if (
        typeof strokePhase === 'number' &&
        Number.isFinite(strokePhase) &&
        strokePhase >= 0 &&
        strokePhase < 1
      ) {
        entry = { ...entry, strokePhase };
      }
      if (
        typeof driveRatio === 'number' &&
        Number.isFinite(driveRatio) &&
        driveRatio >= 0.2 &&
        driveRatio <= 0.6
      ) {
        entry = { ...entry, driveRatio };
      }
      const appearance = asAppearance(row['appearance']);
      if (appearance) entry = { ...entry, appearance };
      const state = PRESENCE_ROW_STATES.find((st) => st === row['state']);
      if (state) entry = { ...entry, state };
      rowers.push(entry);
    }
    return { kind: 'roster', tMs: v['tMs'], rowers };
  }
  return null;
}

const APPEARANCE_ID_MAX = 32;
const asRgb = (v: unknown): readonly [number, number, number] | null => {
  if (!Array.isArray(v) || v.length !== 3) return null;
  const [r, g, b] = v as unknown[];
  const ok = (c: unknown): c is number =>
    typeof c === 'number' && Number.isFinite(c) && c >= 0 && c <= 1;
  if (!ok(r) || !ok(g) || !ok(b)) return null;
  return [r, g, b];
};

/** #1407 (RR-10) — also reads the kits a race snapshot carries. */
export const asAppearance = (raw: unknown): PresenceAppearance | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (v['crew'] !== 'male' && v['crew'] !== 'female') return null;
  const top = asRgb(v['top']);
  const shorts = asRgb(v['shorts']);
  const shoes = asRgb(v['shoes']);
  const hair = asRgb(v['hair']);
  const hat = asRgb(v['hat']);
  if (!top || !shorts || !shoes || !hair || !hat) return null;
  let out: PresenceAppearance = { crew: v['crew'], top, shorts, shoes, hair, hat };
  const hairstyle = v['hairstyle'];
  if (typeof hairstyle === 'string' && hairstyle.length > 0 && hairstyle.length <= APPEARANCE_ID_MAX) {
    out = { ...out, hairstyle };
  }
  const hatStyle = v['hatStyle'];
  if (typeof hatStyle === 'string' && hatStyle.length > 0 && hatStyle.length <= APPEARANCE_ID_MAX) {
    out = { ...out, hatStyle };
  }
  const boat = asBoat(v['boat']);
  if (boat) out = { ...out, boat };
  return out;
};

/** #1142 FR3 / FR4 — a peer's hull and blades; anything malformed is dropped, not the rower. */
const asBoat = (raw: unknown): PresenceBoat | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  const hull = asRgb(v['hull']);
  const blade = asRgb(v['blade']);
  const bladeAccent = asRgb(v['bladeAccent']);
  const bladePattern = v['bladePattern'];
  if (!hull || !blade || !bladeAccent) return null;
  if (typeof bladePattern !== 'string' || bladePattern.length === 0 || bladePattern.length > APPEARANCE_ID_MAX) return null;
  return { hull, blade, bladeAccent, bladePattern };
};

/** 0–359 tint the local rower broadcasts for others. Matches `remoteBoatTint`. */
function hashHue(playerId: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < playerId.length; i += 1) {
    h = Math.imul(h ^ playerId.charCodeAt(i), 16777619) >>> 0;
  }
  return h % 360;
}
