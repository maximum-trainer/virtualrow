/**
 * #1143 (RV-24) — the live race connection: a WSS to
 * `<api>/api/races/<id>/ws` with the intervals.icu bearer in the
 * `bearer.<token>` subprotocol (as presence does). It probes the server
 * clock so "Go" fires on server time (FR1, ≤ 100 ms skew), sends the
 * rower's monitor readings (FR5: the server judges them), and hands the
 * room's state and events to listeners.
 */
import { estimateClockOffset, type ClockProbe, type Standing } from '../domain/race';
import type { WebSocketLike } from './wsPresenceService';

export const CLOCK_PROBES_ON_CONNECT = 5;
export const CLOCK_PROBE_INTERVAL_MS = 10_000;
/** Readings go up at most this often; the monitor reports about once a second. */
export const READING_INTERVAL_MS = 500;
const MAX_PROBES_KEPT = 12;

export interface RaceCrewSnapshot {
  readonly id: string;
  readonly name: string;
  readonly lane: number | null;
  readonly startOrder: number | null;
  readonly metres: number;
  readonly finishSeconds: number | null;
  readonly adjustedSeconds: number | null;
  readonly falseStarts: number;
  readonly excluded: boolean;
  /** #1398 (RR-01) — did not start / did not finish. */
  readonly outcome?: 'dns' | 'dnf' | null;
}

export interface RaceRoomState {
  readonly serverMs: number;
  readonly goAtMs: number | null;
  readonly finished: boolean;
  /** #1398 FR6 — the host called the race off. */
  readonly abandoned?: boolean;
  readonly crews: readonly RaceCrewSnapshot[];
  readonly standings: readonly Standing[];
}

export type RaceRoomEvent =
  | { readonly kind: 'false-start'; readonly crewId: string; readonly count: number; readonly excluded: boolean; readonly goAtMs: number | null }
  | { readonly kind: 'rejected'; readonly crewId: string; readonly reason: string }
  | { readonly kind: 'finish'; readonly crewId: string; readonly finishSeconds: number; readonly adjustedSeconds: number | null }
  | { readonly kind: 'race-finished' }
  | { readonly kind: 'dns'; readonly crewId: string }
  | { readonly kind: 'dnf'; readonly crewId: string }
  | { readonly kind: 'race-abandoned' };

type WsCtor = new (url: string, protocols?: string | string[]) => WebSocketLike;

export interface RaceRoomClientOptions {
  readonly baseUrl: string;
  readonly token: string;
  readonly raceId: string;
  readonly WebSocketCtor?: WsCtor;
  /** Local clock (ms). */
  readonly now?: () => number;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (h: ReturnType<typeof setInterval>) => void;
}

export interface RaceRoomConnection {
  onState(listener: (s: RaceRoomState) => void): () => void;
  onEvent(listener: (e: RaceRoomEvent) => void): () => void;
  /** Server time now, from the best clock probe; local time until one answers. */
  serverNow(): number;
  /** Half the best probe's round trip: the most the start can be off by. */
  clockErrorMs(): number | null;
  sendReading(metres: number, paceSPer500: number | null): void;
  start(): void;
  /** #1398 FR6 — the host calls the race off. */
  abandon(): void;
  close(): void;
}

const RACE_EVENT_KINDS: ReadonlySet<unknown> = new Set(['false-start', 'rejected', 'finish', 'race-finished', 'dns', 'dnf', 'race-abandoned']);

const isState = (v: Record<string, unknown>): boolean => v['kind'] === 'state' && Array.isArray(v['crews']);

export const connectRaceRoom = (options: RaceRoomClientOptions): RaceRoomConnection => {
  const Ws = options.WebSocketCtor ?? (globalThis.WebSocket as unknown as WsCtor);
  const now = options.now ?? (() => Date.now());
  const every = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stopEvery = options.clearInterval ?? ((h) => clearInterval(h));
  const base = options.baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws');
  const socket = new Ws(`${base}/api/races/${encodeURIComponent(options.raceId)}/ws`, [`bearer.${options.token}`]);

  const stateListeners = new Set<(s: RaceRoomState) => void>();
  const eventListeners = new Set<(e: RaceRoomEvent) => void>();
  const probes: ClockProbe[] = [];
  let offset: { offsetMs: number; errorMs: number } | null = null;
  let lastReadingAt = -Infinity;
  let closed = false;

  const send = (msg: unknown): void => {
    if (closed || socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // closing; the close handler stops everything
    }
  };
  const probe = (): void => send({ kind: 'ping', sentMs: now() });

  socket.addEventListener('open', () => {
    for (let i = 0; i < CLOCK_PROBES_ON_CONNECT; i++) probe();
  });
  const timer = every(probe, CLOCK_PROBE_INTERVAL_MS);
  socket.addEventListener('message', (ev) => {
    if (typeof ev.data !== 'string') return;
    let msg: unknown;
    try {
      msg = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (!msg || typeof msg !== 'object') return;
    const m = msg as Record<string, unknown>;
    if (m['kind'] === 'pong' && typeof m['sentMs'] === 'number' && typeof m['serverMs'] === 'number') {
      probes.push({ sentMs: m['sentMs'], serverMs: m['serverMs'], receivedMs: now() });
      if (probes.length > MAX_PROBES_KEPT) probes.shift();
      offset = estimateClockOffset(probes);
      return;
    }
    if (isState(m)) {
      const state = m as unknown as RaceRoomState;
      for (const l of stateListeners) l(state);
      return;
    }
    if (RACE_EVENT_KINDS.has(m['kind'])) {
      for (const l of eventListeners) l(m as unknown as RaceRoomEvent);
    }
  });
  socket.addEventListener('close', () => {
    closed = true;
    stopEvery(timer);
  });
  socket.addEventListener('error', () => {
    // always followed by 'close'
  });

  return {
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    serverNow: () => now() + (offset?.offsetMs ?? 0),
    clockErrorMs: () => offset?.errorMs ?? null,
    sendReading(metres, paceSPer500) {
      const t = now();
      if (t - lastReadingAt < READING_INTERVAL_MS) return;
      lastReadingAt = t;
      send({ kind: 'reading', metres, paceSPer500 });
    },
    start: () => send({ kind: 'start' }),
    abandon: () => send({ kind: 'abandon' }),
    close() {
      if (closed) return;
      closed = true;
      stopEvery(timer);
      try {
        socket.close(1000, 'left');
      } catch {
        // already closed
      }
    },
  };
};
