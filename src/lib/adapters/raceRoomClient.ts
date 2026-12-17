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
/** #1399 (RR-02) FR1 — reconnect backoff after an unexpected close, then every 5 s. */
export const RECONNECT_DELAYS_MS: readonly number[] = [500, 1000, 2000, 4000];
export const RECONNECT_STEADY_MS = 5000;
/**
 * #1399 FR2 — close codes the room uses to refuse a socket (4401
 * unauthorized, 4403 not entered, 4404 unknown race): retrying cannot help.
 */
export const isRefusal = (code: number): boolean => code >= 4400 && code < 4500;

export type RaceConnectionStatus = 'connecting' | 'open' | 'reconnecting' | 'closed';
/** Why the room refused this socket, from its close code. */
export type RaceRefusal = 'unauthorized' | 'not-entered' | 'unknown-race' | 'refused';
export const refusalFor = (code: number): RaceRefusal =>
  code === 4401 ? 'unauthorized' : code === 4403 ? 'not-entered' : code === 4404 ? 'unknown-race' : 'refused';

export interface RaceCrewSnapshot {
  readonly id: string;
  readonly name: string;
  /** #1411 (RR-14) FR1 — ready for the start, as the room last heard. */
  readonly ready?: boolean;
  /** #1413 (RR-16) FR3 — this crew's own start after "Go", ms (head order, pursuit allowance). */
  readonly startOffsetMs?: number;
  /** #1413 FR6 — the crew's handicap allowance over the race, seconds. */
  readonly allowanceSeconds?: number;
  /** #1433 (RR-15d) FR2 — a one-at-a-time trial crew still to start: it starts when it reports ready. */
  readonly awaitingStart?: boolean;
  readonly lane: number | null;
  readonly startOrder: number | null;
  readonly metres: number;
  readonly finishSeconds: number | null;
  readonly adjustedSeconds: number | null;
  readonly falseStarts: number;
  readonly excluded: boolean;
  /** #1398 (RR-01) — did not start / did not finish. */
  readonly outcome?: 'dns' | 'dnf' | null;
  /** #1400 (RR-03) FR5 — the crew has a socket open to the room. */
  readonly connected?: boolean;
  /** #1401 (RR-04) FR3 — faster than record pace on average: result unverified. */
  readonly underReview?: boolean;
  /** #1525 (UX-17) FR1 — at the finish: seconds per 500 m and mean stroke rate. */
  readonly avgSplitSeconds?: number | null;
  readonly avgRate?: number | null;
  /** #1407 (RR-10) FR1 — the crew's last reported stroke, at server time `atMs`. */
  readonly stroke?: (RaceStrokeInput & { readonly atMs: number }) | null;
  /** #1408 (RR-11) FR1 — the room's ~3 s average speed for the crew. */
  readonly speedMps?: number;
  /** #1408 FR1 — server time of the sample `metres` came from. */
  readonly sampleAtMs?: number | null;
  /** #1407 FR2 — the crew's kit, on the snapshots that carry kits; read it with `asAppearance`. */
  readonly appearance?: unknown;
}

export interface RaceRoomState {
  readonly serverMs: number;
  /** #1411 (RR-14) FR3 — "Go", only once it is set. */
  readonly goAtMs: number | null;
  /** #1411 FR3 — "Attention"; set at the start, "Go to the start" runs until then. */
  readonly attentionAtMs?: number | null;
  /** #1411 FR8 — who hosts now (it changes if the host is away before the start). */
  readonly hostId?: string;
  readonly finished: boolean;
  /** #1398 FR6 — the host called the race off. */
  readonly abandoned?: boolean;
  /** #1403 (RR-06) FR6 — the next race "Row it again" created. */
  readonly nextRaceId?: string | null;
  /** #1430 (RR-15a) FR2 — when the room starts the race itself, null for a host's start. */
  readonly scheduledAtMs?: number | null;
  /** #1433 FR2 — a one-at-a-time trial's closing time. */
  readonly closesAtMs?: number | null;
  readonly crews: readonly RaceCrewSnapshot[];
  readonly standings: readonly Standing[];
}

/** #1407 FR1 — the stroke a reading carries. */
export interface RaceStrokeInput {
  readonly spm: number;
  readonly strokePhase: number;
  readonly driveRatio: number;
}

export type RaceRoomEvent =
  | { readonly kind: 'false-start'; readonly crewId: string; readonly count: number; readonly excluded: boolean; readonly goAtMs: number | null; readonly attentionAtMs?: number | null }
  | { readonly kind: 'rejected'; readonly crewId: string; readonly reason: string }
  | { readonly kind: 'finish'; readonly crewId: string; readonly finishSeconds: number; readonly adjustedSeconds: number | null }
  | { readonly kind: 'race-finished' }
  | { readonly kind: 'dns'; readonly crewId: string }
  | { readonly kind: 'dnf'; readonly crewId: string }
  | { readonly kind: 'race-abandoned' }
  | { readonly kind: 'under-review'; readonly crewId: string }
  | { readonly kind: 'next-race'; readonly raceId: string; readonly by: string }
  /** #1411 FR7 — the host called the crews back before "Go". */
  | { readonly kind: 'recalled' }
  /** #1411 FR8 — `hostId` hosts now. */
  | { readonly kind: 'host-changed'; readonly hostId: string }
  /** #1430 FR2 — the scheduled time came with too few crews ready; the race stays open. */
  | { readonly kind: 'schedule-missed'; readonly readyCrews: number };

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
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (h: ReturnType<typeof setTimeout>) => void;
}

export interface RaceRoomConnection {
  onState(listener: (s: RaceRoomState) => void): () => void;
  onEvent(listener: (e: RaceRoomEvent) => void): () => void;
  /** Server time now, from the best clock probe; local time until one answers. */
  serverNow(): number;
  /** Half the best probe's round trip: the most the start can be off by. */
  clockErrorMs(): number | null;
  /** #1407 (RR-10) FR1 — `stroke` is the monitor's rate, the stroke phase and the drive ratio at this reading. */
  sendReading(metres: number, paceSPer500: number | null, stroke?: RaceStrokeInput): void;
  /** #1399 FR4 — where the socket is: the HUD says "Reconnecting…" while it is not open. */
  status(): RaceConnectionStatus;
  /** #1399 FR4 — listen for status changes. */
  onStatus(listener: (s: RaceConnectionStatus) => void): () => void;
  /** #1399 FR2 — why the room refused the socket, once it has. */
  refusal(): RaceRefusal | null;
  start(): void;
  /** #1411 FR1 — this crew's socket, monitor and course are ready. */
  ready(): void;
  /** #1411 FR7 — the host calls the crews back before "Go". */
  recall(): void;
  /** #1398 FR6 — the host calls the race off. */
  abandon(): void;
  /** #1403 FR6 — tell the room the next race's id (after the finish). */
  announce(raceId: string): void;
  close(): void;
}

const RACE_EVENT_KINDS: ReadonlySet<unknown> = new Set(['false-start', 'rejected', 'finish', 'race-finished', 'dns', 'dnf', 'race-abandoned', 'under-review', 'next-race', 'recalled', 'host-changed', 'schedule-missed']);

const isState = (v: Record<string, unknown>): boolean => v['kind'] === 'state' && Array.isArray(v['crews']);

export const connectRaceRoom = (options: RaceRoomClientOptions): RaceRoomConnection => {
  const Ws = options.WebSocketCtor ?? (globalThis.WebSocket as unknown as WsCtor);
  const now = options.now ?? (() => Date.now());
  const every = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stopEvery = options.clearInterval ?? ((h) => clearInterval(h));
  const later = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = options.clearTimeout ?? ((h) => clearTimeout(h));
  const base = options.baseUrl.replace(/\/+$/, '').replace(/^http/, 'ws');
  const url = `${base}/api/races/${encodeURIComponent(options.raceId)}/ws`;

  const stateListeners = new Set<(s: RaceRoomState) => void>();
  const eventListeners = new Set<(e: RaceRoomEvent) => void>();
  const statusListeners = new Set<(s: RaceConnectionStatus) => void>();
  const probes: ClockProbe[] = [];
  let offset: { offsetMs: number; errorMs: number } | null = null;
  let lastReadingAt = -Infinity;
  /** #1399 FR3 — the latest reading, re-sent at once after a reconnect. */
  let latest: { metres: number; paceSPer500: number | null; spm?: number; strokePhase?: number; driveRatio?: number } | null = null;
  let closed = false;
  let status: RaceConnectionStatus = 'connecting';
  let refusal: RaceRefusal | null = null;
  let attempt = 0;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let socket: WebSocketLike;

  const setStatus = (next: RaceConnectionStatus): void => {
    if (next === status) return;
    status = next;
    for (const l of [...statusListeners]) l(next);
  };

  const send = (msg: unknown): void => {
    if (closed || socket.readyState !== 1) return;
    try {
      socket.send(JSON.stringify(msg));
    } catch {
      // closing; the close handler takes over
    }
  };
  const probe = (): void => send({ kind: 'ping', sentMs: now() });

  const open = (): void => {
    const ws = new Ws(url, [`bearer.${options.token}`]);
    socket = ws;
    ws.addEventListener('open', () => {
      if (ws !== socket || closed) return;
      attempt = 0;
      setStatus('open');
      // FR3 — a fresh clock, and the latest reading straight away.
      for (let i = 0; i < CLOCK_PROBES_ON_CONNECT; i++) probe();
      if (latest) {
        lastReadingAt = now();
        send({ kind: 'reading', ...latest });
      }
    });
    ws.addEventListener('message', (ev) => {
      if (ws !== socket || typeof ev.data !== 'string') return;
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
    ws.addEventListener('close', (ev) => {
      if (ws !== socket || closed) return;
      const code = typeof ev?.code === 'number' ? ev.code : 1006;
      // FR2 — a refusal stops the retries and says why.
      if (isRefusal(code)) {
        refusal = refusalFor(code);
        closed = true;
        stopEvery(timer);
        setStatus('closed');
        return;
      }
      // FR1 — anything else is a blip: back off and open another socket.
      setStatus('reconnecting');
      const delay = RECONNECT_DELAYS_MS[attempt] ?? RECONNECT_STEADY_MS;
      attempt += 1;
      retry = later(() => {
        retry = null;
        if (!closed) open();
      }, delay);
    });
    ws.addEventListener('error', () => {
      // always followed by 'close'
    });
  };

  open();
  const timer = every(probe, CLOCK_PROBE_INTERVAL_MS);

  return {
    onState(listener) {
      stateListeners.add(listener);
      return () => stateListeners.delete(listener);
    },
    onEvent(listener) {
      eventListeners.add(listener);
      return () => eventListeners.delete(listener);
    },
    onStatus(listener) {
      statusListeners.add(listener);
      return () => statusListeners.delete(listener);
    },
    status: () => status,
    refusal: () => refusal,
    serverNow: () => now() + (offset?.offsetMs ?? 0),
    clockErrorMs: () => offset?.errorMs ?? null,
    sendReading(metres, paceSPer500, stroke) {
      latest = { metres, paceSPer500, ...(stroke ?? {}) };
      const t = now();
      if (t - lastReadingAt < READING_INTERVAL_MS || socket.readyState !== 1) return;
      lastReadingAt = t;
      send({ kind: 'reading', ...latest });
    },
    start: () => send({ kind: 'start' }),
    ready: () => send({ kind: 'ready' }),
    recall: () => send({ kind: 'recall' }),
    abandon: () => send({ kind: 'abandon' }),
    announce: (raceId) => send({ kind: 'announce', raceId }),
    close() {
      if (closed) return;
      closed = true;
      stopEvery(timer);
      if (retry !== null) cancel(retry);
      setStatus('closed');
      try {
        socket.close(1000, 'left');
      } catch {
        // already closed
      }
    },
  };
};
