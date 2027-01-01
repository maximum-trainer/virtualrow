/**
 * Throttled publisher for the local rower's presence (issue #1083, Phase 3).
 *
 * Opens one `PresenceSession` per route, drops per-frame updates onto a
 * `minIntervalMs` throttle, and closes the session on `.close()` or route
 * change. Pure at the lifecycle level: the Effect runner is injected so
 * the unit tests drive the publisher without a WebSocket.
 *
 * The presence port returns Effects, so `publish` failures ride a tagged
 * error channel rather than being thrown. The publisher logs once per
 * failure class and keeps going; a transient `PresenceOffline` on one
 * tick must not stop the next tick from firing.
 */

import { Either, Effect } from 'effect';
import type {
  PresenceAuth,
  PresenceError,
  PresenceService,
  PresenceSession,
  PresenceSessionStatus,
  PresenceUpdate,
} from './presenceService';

/**
 * #1422 (RR-24) FR1 — what the HUD shows: `off` with the setting off (no
 * mark), `signed-out` when there is no token to connect with, else the
 * session's own state (`connecting` until one opens).
 */
export type PresenceStatus = 'off' | PresenceSessionStatus;

/** #1422 FR4 — first retry of a failed connect, doubling to the cap. */
export const CONNECT_RETRY_INITIAL_MS = 1_000;
export const CONNECT_RETRY_MAX_MS = 30_000;

export interface PresencePublisherOptions {
  /** The presence port (#1416 RR-18 FR1: the socket adapter or the stub). */
  readonly service: Pick<PresenceService, 'connect' | 'publish'>;
  /**
   * #1416 (RR-18) FR2 — told when a session opens (so the page can bind its
   * roster to the scene) and when it closes (route change, opt-out, leave).
   */
  readonly onSession?: (session: PresenceSession | null) => void;
  readonly auth: PresenceAuth;
  /** #438 FR9 — the opt-in gate. When `false`, the publisher is a no-op. */
  readonly optInGate: () => boolean;
  /** Monotonic clock for throttling. Default `Date.now()`. */
  readonly now?: () => number;
  /** Minimum ms between `publish` calls. Default 500 (2 Hz). */
  readonly minIntervalMs?: number;
  /**
   * #1417 (RR-19) FR7 — with a session open, the last update is sent again
   * when nothing has gone out for this long (a hidden tab draws no frames),
   * so a rower sitting easy is told apart from a dead socket. Default 5000.
   */
  readonly keepAliveMs?: number;
  readonly setInterval?: (fn: () => void, ms: number) => ReturnType<typeof setInterval>;
  readonly clearInterval?: (h: ReturnType<typeof setInterval>) => void;
  readonly setTimeout?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  readonly clearTimeout?: (h: ReturnType<typeof setTimeout>) => void;
  /** #1422 (RR-24) FR1 — told each time `status` changes. */
  readonly onStatus?: (status: PresenceStatus) => void;
  /**
   * Runs an Effect. Defaults to `Effect.runPromise(Effect.either(...))`
   * so a failure resolves instead of rejecting. Injected for the tests.
   */
  readonly runEither?: <A, E>(
    effect: Effect.Effect<A, E>,
  ) => Promise<Either.Either<A, E>>;
}

export interface PresencePublisher {
  /**
   * Publish `update` for the current route; throttled. Opens the session
   * on first use, swaps it on a route change, and respects the opt-in.
   */
  tick(update: PresenceUpdate): void;
  /** Close any open session. Safe to call more than once. */
  close(): void;
  /** Test introspection: the open session's player id, or `null` if closed. */
  readonly playerId: string | null;
  /** #1422 (RR-24) FR1 */
  readonly status: PresenceStatus;
}

/**
 * Where a rowing boat has got to `aheadMs` after its last frame, at that
 * frame's speed: a tab that draws no frames (hidden, or a test that draws on
 * demand) still says where its rower is on the keep-alive, instead of
 * sending a position seconds old as if it were now (laptop run 4, 15 Dec
 * 2026: drawn up to 14 m short). The erg keeps counting while the tab is
 * hidden. A boat waiting at the start, paused or finished stays put.
 */
export const reckonForward = (update: PresenceUpdate, aheadMs: number): PresenceUpdate => {
  const rowing = update.state === undefined || update.state === 'rowing';
  const metres = rowing && update.speedMps > 0 && aheadMs > 0 ? (update.speedMps * aheadMs) / 1000 : 0;
  if (metres === 0) return update;
  return {
    ...update,
    distanceM: update.distanceM + metres,
    ...(update.routeM === undefined ? {} : { routeM: Math.max(0, update.routeM + (update.dir ?? 1) * metres) }),
  };
};

export const createPresencePublisher = (
  options: PresencePublisherOptions,
): PresencePublisher => {
  const now = options.now ?? (() => Date.now());
  const minIntervalMs = options.minIntervalMs ?? 500;
  const runEither =
    options.runEither ?? (<A, E>(e: Effect.Effect<A, E>) => Effect.runPromise(Effect.either(e)));

  let session: PresenceSession | null = null;
  let sessionRouteId: string | null = null;
  let connecting = false;
  let lastPublishMs = Number.NEGATIVE_INFINITY;
  let seenFailureClasses = new Set<string>();
  const keepAliveMs = options.keepAliveMs ?? 5_000;
  const startInterval = options.setInterval ?? ((fn, ms) => setInterval(fn, ms));
  const stopInterval = options.clearInterval ?? ((h) => clearInterval(h));
  let lastUpdate: PresenceUpdate | null = null;
  /** When the page last handed over `lastUpdate` (its last frame). */
  let lastUpdateAtMs = 0;
  let keepAlive: ReturnType<typeof setInterval> | null = null;
  const startTimeout = options.setTimeout ?? ((fn, ms) => setTimeout(fn, ms));
  const stopTimeout = options.clearTimeout ?? ((h) => clearTimeout(h));
  let retry: ReturnType<typeof setTimeout> | null = null;
  let retryDelayMs = CONNECT_RETRY_INITIAL_MS;
  let status: PresenceStatus = 'off';
  let unsubscribeStatus: (() => void) | null = null;

  const setStatus = (next: PresenceStatus): void => {
    if (next === status) return;
    status = next;
    options.onStatus?.(next);
  };

  const cancelRetry = (): void => {
    if (retry !== null) stopTimeout(retry);
    retry = null;
  };

  /** #1422 FR4 — a failed connect is tried again, backing off, while the row is open. */
  const scheduleRetry = (routeId: string): void => {
    cancelRetry();
    const delay = retryDelayMs;
    retryDelayMs = Math.min(retryDelayMs * 2, CONNECT_RETRY_MAX_MS);
    retry = startTimeout(() => {
      retry = null;
      if (sessionRouteId === routeId && !session) openSession(routeId);
    }, delay);
  };

  const send = (open: PresenceSession, update: PresenceUpdate): void => {
    lastPublishMs = now();
    void runEither(options.service.publish(open, update)).then((result) => {
      if (Either.isLeft(result)) logFailure(result.left);
    });
  };

  const startKeepAlive = (): void => {
    if (keepAlive !== null) return;
    keepAlive = startInterval(() => {
      if (!session || !lastUpdate || lastUpdate.routeId !== sessionRouteId) return;
      if (now() - lastPublishMs >= keepAliveMs) send(session, reckonForward(lastUpdate, now() - lastUpdateAtMs));
    }, keepAliveMs);
  };

  const closeSession = (): void => {
    const had = session !== null;
    if (session) {
      try {
        session.close();
      } catch {
        // already closed
      }
    }
    session = null;
    unsubscribeStatus?.();
    unsubscribeStatus = null;
    cancelRetry();
    retryDelayMs = CONNECT_RETRY_INITIAL_MS;
    if (keepAlive !== null) {
      stopInterval(keepAlive);
      keepAlive = null;
    }
    if (had) options.onSession?.(null);
    sessionRouteId = null;
    seenFailureClasses = new Set();
  };

  /** The connect answered for the route the rower is still on: this is the session now. */
  const adoptSession = (opened: PresenceSession): void => {
    session = opened;
    retryDelayMs = CONNECT_RETRY_INITIAL_MS;
    setStatus(opened.status?.() ?? 'live');
    unsubscribeStatus = opened.subscribeStatus?.((next) => setStatus(next)) ?? null;
    startKeepAlive();
    options.onSession?.(opened);
  };

  /** #1422 FR4 — the rower moved on mid-connect: drop this one and open for where they are now. */
  const discardLateSession = (opened: PresenceSession): void => {
    try {
      opened.close();
    } catch {
      // ignore
    }
    if (sessionRouteId !== null && options.optInGate()) openSession(sessionRouteId);
  };

  /** A refused connect: signed out, or try again after a back-off. */
  const connectRefused = (err: PresenceError): void => {
    logFailure(err);
    setStatus(err._tag === 'PresenceAuthFailed' ? 'signed-out' : 'reconnecting');
    if (sessionRouteId !== null && options.optInGate()) scheduleRetry(sessionRouteId);
  };

  const connectThrew = (defect: unknown): void => {
    console.warn('[PresencePublisher] connect threw:', defect);
    if (sessionRouteId !== null && options.optInGate()) scheduleRetry(sessionRouteId);
  };

  const openSession = (routeId: string): void => {
    if (connecting) return;
    if (!options.optInGate()) return;
    connecting = true;
    if (status !== 'signed-out' && status !== 'reconnecting') setStatus('connecting');
    void runEither(options.service.connect(routeId, options.auth)).then(
      (result) => {
        connecting = false;
        if (Either.isLeft(result)) connectRefused(result.left);
        // The route may have changed while the connect was in flight.
        else if (sessionRouteId === routeId && options.optInGate()) adoptSession(result.right);
        else discardLateSession(result.right);
      },
      (defect) => {
        connecting = false;
        connectThrew(defect);
      },
    );
  };

  const logFailure = (err: PresenceError): void => {
    const tag = err._tag;
    if (seenFailureClasses.has(tag)) return;
    seenFailureClasses.add(tag);
    console.warn(`[PresencePublisher] ${tag}:`, err.message);
  };

  return {
    tick(update) {
      if (!options.optInGate()) {
        if (session || connecting || retry !== null) closeSession();
        setStatus('off');
        return;
      }
      // Route change: close the old session and open a new one.
      if (sessionRouteId !== update.routeId) {
        closeSession();
        sessionRouteId = update.routeId;
        openSession(update.routeId);
        return;
      }
      if (!session) {
        // Still connecting, or waiting to retry (#1422 FR4). A rower who has
        // just signed in connects on the next frame, not the next retry.
        if (!connecting && status === 'signed-out' && options.auth.getAccessToken()) {
          cancelRetry();
          openSession(update.routeId);
        }
        return;
      }
      lastUpdate = update;
      lastUpdateAtMs = now();
      if (now() - lastPublishMs < minIntervalMs) return;
      send(session, update);
    },
    close() {
      closeSession();
      setStatus('off');
    },
    get playerId() {
      return session?.playerId ?? null;
    },
    get status() {
      return status;
    },
  };
};
