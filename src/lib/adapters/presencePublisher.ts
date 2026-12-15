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
  PresenceUpdate,
} from './presenceService';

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
}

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
  let keepAlive: ReturnType<typeof setInterval> | null = null;

  const send = (open: PresenceSession, update: PresenceUpdate): void => {
    lastPublishMs = now();
    lastUpdate = update;
    void runEither(options.service.publish(open, update)).then((result) => {
      if (Either.isLeft(result)) logFailure(result.left);
    });
  };

  const startKeepAlive = (): void => {
    if (keepAlive !== null) return;
    keepAlive = startInterval(() => {
      if (!session || !lastUpdate || lastUpdate.routeId !== sessionRouteId) return;
      if (now() - lastPublishMs >= keepAliveMs) send(session, lastUpdate);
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
    if (keepAlive !== null) {
      stopInterval(keepAlive);
      keepAlive = null;
    }
    if (had) options.onSession?.(null);
    sessionRouteId = null;
    seenFailureClasses = new Set();
  };

  const openSession = (routeId: string): void => {
    if (connecting) return;
    if (!options.optInGate()) return;
    connecting = true;
    void runEither(options.service.connect(routeId, options.auth)).then(
      (result) => {
        connecting = false;
        if (Either.isRight(result)) {
          // The route may have changed while the connect was in flight.
          if (sessionRouteId === routeId && options.optInGate()) {
            session = result.right;
            startKeepAlive();
            options.onSession?.(session);
          } else {
            try {
              result.right.close();
            } catch {
              // ignore
            }
          }
        } else {
          logFailure(result.left);
        }
      },
      (defect) => {
        connecting = false;
        console.warn('[PresencePublisher] connect threw:', defect);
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
        if (session || connecting) closeSession();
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
        // Still connecting, or connect failed and we gave up. The next
        // route change will trigger another attempt.
        return;
      }
      lastUpdate = update;
      if (now() - lastPublishMs < minIntervalMs) return;
      send(session, update);
    },
    close() {
      closeSession();
    },
    get playerId() {
      return session?.playerId ?? null;
    },
  };
};
