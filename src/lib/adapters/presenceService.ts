/**
 * Live-rower presence adapter (issue #438, Phase 1 stub).
 *
 * Shape of the real adapter that Phase 3 will wire to the `RouteRoom` Durable
 * Object; today this file emits a canned feed so the ports, rune store, and
 * UI plumbing can land green. Since #1416 (RR-18) it is the port in a build
 * with no Worker URL. Every failure is a tagged Effect error in line with #892.
 */
import { Data, Effect } from 'effect';
import type { PresenceDirection, PresenceRowState } from '../domain/presenceWire';
export type { PresenceDirection, PresenceRowState };

/**
 * #1083 D5 — a rower's appearance over the wire. A strict subset of
 * `CrewPalette`: crew, five RGB slots, optional hairstyle + hatStyle.
 * Kept here rather than imported from the engine so the port stays
 * framework-free (the engine imports from here, not the other way round).
 */
export interface PresenceAppearance {
  readonly crew: 'male' | 'female';
  readonly top: readonly [number, number, number];
  readonly shorts: readonly [number, number, number];
  readonly shoes: readonly [number, number, number];
  readonly hair: readonly [number, number, number];
  readonly hat: readonly [number, number, number];
  readonly hairstyle?: string;
  readonly hatStyle?: string;
  /** #1142 FR3 / FR4 — the rower's hull and club blades. */
  readonly boat?: PresenceBoat;
}

/**
 * #1142 FR3 / FR4 — a rower's boat over the wire: sRGB channels in 0..1 for
 * the hull and the blade's base and accent, and the blade pattern id
 * (`BLADE_PATTERNS`; an unknown one draws plain).
 */
export interface PresenceBoat {
  readonly hull: readonly [number, number, number];
  readonly blade: readonly [number, number, number];
  readonly bladeAccent: readonly [number, number, number];
  readonly bladePattern: string;
}

/** A rower we've heard from on this route. */
export interface RemoteRower {
  readonly playerId: string;
  readonly displayName: string;
  readonly routeId: string;
  /**
   * Where the boat is along the route, m (#1418 RR-20 FR3: a live rower's
   * route position, not the metres it has rowed).
   */
  readonly distanceM: number;
  readonly speedMps: number;
  /** #1418 FR3 — the way it moves along the route; unset = toward the end. */
  readonly dir?: PresenceDirection;
  readonly strokeRate?: number;
  /**
   * #1083 D1 — stroke-cycle fraction at the publisher's clock `tClient`,
   * [0, 1), where 0 = catch. Advanced by the renderer each frame.
   */
  readonly strokePhase?: number;
  /** #1083 D1 — drive fraction of the stroke cycle; typical sculling range. */
  readonly driveRatio?: number;
  /** #1083 D5 — the rower's own kit + crew. */
  readonly appearance?: PresenceAppearance;
  /**
   * #1143 — a race opponent's lane, as sideways metres from the local boat.
   * Unset for live presence rowers, which the engine staggers by slot.
   */
  readonly laneOffsetM?: number;
  /** #1409 (RR-12) — a race crew's colour (`#RRGGBB`): its hull and the key in the standings. */
  readonly raceColour?: string;
  /** Monotonic client clock at publish (ms). */
  readonly tClient: number;
  /** Local clock when this update was received (ms). */
  readonly tReceived: number;
  /**
   * #1400 (RR-03) FR1 — a race opponent: local clock of the last room state
   * that listed it. Freshness (fade, eviction) runs from here, so a crew the
   * room still lists never fades however long it sits still.
   */
  readonly tListed?: number;
  /** #1400 FR3 — the most dead reckoning may add past `tReceived`, ms (race opponents: 1.5 s). */
  readonly maxExtrapolationMs?: number;
  /** #1400 FR5 — the room reports this crew's socket closed: drawn at half alpha, in place. */
  readonly disconnected?: boolean;
  /** #1407 (RR-10) FR6 — a race crew over the line: it sits easy, no stroke cycle. */
  readonly finished?: boolean;
  /** #1407 FR5 — a race opponent keeps its rower at every distance (no hull-only boats). */
  readonly alwaysRower?: boolean;
  /** #1422 (RR-24) FR6 — a live rower's own state; `waiting` is not drawn. */
  readonly state?: PresenceRowState;
}

/** What the local rower publishes. The server derives `playerId` from the auth. */
export interface PresenceUpdate {
  readonly routeId: string;
  readonly distanceM: number;
  readonly speedMps: number;
  readonly strokeRate?: number;
  readonly strokePhase?: number;
  readonly driveRatio?: number;
  readonly appearance?: PresenceAppearance;
  /** #1422 (RR-24) FR6 — held before the start, rowing, paused or finished. */
  readonly state?: PresenceRowState;
  /** #1418 (RR-20) FR1 — route position and the way the boat moves along it. */
  readonly routeM?: number;
  readonly dir?: PresenceDirection;
}

/**
 * The auth surface a connect needs. `AuthService` satisfies it structurally.
 * A null token means an anonymous rower; the server will assign `anon:<uuid>`.
 */
export interface PresenceAuth {
  getAccessToken(): string | null;
  /** The display name the rower should appear under; null → `Guest`. */
  getDisplayName(): string | null;
}

/** The hub was unreachable (offline, DNS, proxy). FR7, retryable. */
export class PresenceOffline extends Data.TaggedError('PresenceOffline')<{
  readonly message: string;
}> {}

/** The server rejected the auth material. FR8. */
export class PresenceAuthFailed extends Data.TaggedError('PresenceAuthFailed')<{
  readonly message: string;
}> {}

/** The server closed the connection for publishing too fast. FR2. */
export class PresenceRateLimited extends Data.TaggedError('PresenceRateLimited')<{
  readonly message: string;
}> {}

/** Every way the presence adapter can fail. None is thrown (#892 FR3). */
export type PresenceError = PresenceOffline | PresenceAuthFailed | PresenceRateLimited;

type Listener = (rowers: readonly RemoteRower[]) => void;

/**
 * A live connection to one route's room.
 *
 * `subscribe` + `getSnapshot` is the `useSyncExternalStore`-shaped API the
 * Svelte rune store reads; `remoteRowers$()` on the service hands this out
 * so the port can stay a `Pick` rather than a class with private state.
 */
/**
 * #1422 (RR-24) FR1 — where a session's socket is. `full`: the route's room
 * has 20 rowing (retried every 60 s); `replaced`: this rower's newer socket
 * (another tab or device) took over; `signed-out`: the room refused the auth.
 */
export type PresenceSessionStatus = 'connecting' | 'live' | 'reconnecting' | 'full' | 'replaced' | 'signed-out';

export interface PresenceSession {
  /** #1422 FR1 — the socket's state; absent on sessions with no socket (the stub). */
  status?(): PresenceSessionStatus;
  subscribeStatus?(listener: (status: PresenceSessionStatus) => void): () => void;
  readonly playerId: string;
  readonly routeId: string;
  readonly displayName: string;
  getSnapshot(): readonly RemoteRower[];
  subscribe(listener: Listener): () => void;
  close(): void;
  /** Test seam: inject a remote rower as if the hub had sent one. */
  _simulate(rower: RemoteRower): void;
  /** Test seam: drop a rower, as if the hub had evicted them. */
  _simulateLeave(playerId: string): void;
}

export interface PresenceServiceOptions {
  /**
   * Canned feed emitted on `connect`: the Phase 1 stub replays this once so
   * the rune store, settings plumbing and port contract test can exercise a
   * populated room without a transport. Empty by default (AC9 — opt-in off).
   */
  readonly cannedRowers?: readonly RemoteRower[];
  readonly now?: () => number;
}

interface InternalSession extends PresenceSession {
  readonly listeners: Set<Listener>;
  readonly rowers: Map<string, RemoteRower>;
  closed: boolean;
}

/**
 * The presence adapter.
 *
 * The real transport (WSS to the `RouteRoom` Durable Object) lands in Phase 3.
 * Today `connect` returns a session that holds the canned feed and accepts
 * test-only injections; `publish` is a no-op but still typed as an Effect so
 * call-sites don't change when the real transport arrives.
 */
export class PresenceService {
  private readonly now: () => number;
  private readonly cannedRowers: readonly RemoteRower[];

  constructor(options: PresenceServiceOptions = {}) {
    this.now = options.now ?? (() => Date.now());
    this.cannedRowers = options.cannedRowers ?? [];
  }

  /**
   * Open a session for `routeId`. Resolves with the session; the subscribe
   * API on the session is the rendering seam. Nothing is sent until the
   * Effect runs, so an opt-out setting can simply never run it (FR9, AC9).
   */
  connect(routeId: string, auth: PresenceAuth): Effect.Effect<PresenceSession, PresenceError> {
    return Effect.suspend(() => {
      const token = auth.getAccessToken();
      const displayName = token ? (auth.getDisplayName() ?? 'Guest') : 'Guest';
      // The real adapter will derive `playerId` from the Worker's HMAC
      // response (FR8); the stub mints a deterministic id from the inputs so
      // tests and the port contract can rely on equality.
      const playerId = token
        ? `intervals:stub:${routeId}:${token.slice(0, 8)}`
        : `anon:stub:${routeId}`;
      const session = this.makeSession(routeId, playerId, displayName);
      for (const rower of this.cannedRowers) {
        if (rower.routeId === routeId) session._simulate(rower);
      }
      return Effect.succeed(session);
    });
  }

  /**
   * Publish the local rower's position. A no-op in Phase 1, but typed so UI
   * code already treats it as an Effect with the production error channel.
   */
  publish(
    session: PresenceSession,
    update: PresenceUpdate,
  ): Effect.Effect<void, PresenceError> {
    return Effect.suspend(() => {
      if ((session as InternalSession).closed) {
        return Effect.fail(new PresenceOffline({ message: 'Session is closed.' }));
      }
      if (update.routeId !== session.routeId) {
        // A mismatch is a bug, not a network error — surface it as offline so
        // the UI falls back to single-player rather than silently drop it.
        return Effect.fail(
          new PresenceOffline({ message: 'Update route does not match session route.' }),
        );
      }
      return Effect.void;
    });
  }

  /**
   * The `useSyncExternalStore`-shaped hand-off. FR10 lists it on the port so
   * the engine's ride scene depends on the port, not on `PresenceSession`.
   */
  remoteRowers$(session: PresenceSession): {
    getSnapshot(): readonly RemoteRower[];
    subscribe(listener: Listener): () => void;
  } {
    return {
      getSnapshot: () => session.getSnapshot(),
      subscribe: (listener) => session.subscribe(listener),
    };
  }

  private makeSession(
    routeId: string,
    playerId: string,
    displayName: string,
  ): InternalSession {
    const listeners = new Set<Listener>();
    const rowers = new Map<string, RemoteRower>();
    const snapshot = (): readonly RemoteRower[] => Array.from(rowers.values());
    const notify = () => {
      const current = snapshot();
      for (const listener of listeners) {
        try {
          listener(current);
        } catch (err) {
          console.warn('[PresenceService] Listener threw:', err);
        }
      }
    };
    const session: InternalSession = {
      playerId,
      routeId,
      displayName,
      listeners,
      rowers,
      closed: false,
      getSnapshot: snapshot,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
      close: () => {
        session.closed = true;
        listeners.clear();
        rowers.clear();
      },
      _simulate: (rower) => {
        if (session.closed) return;
        if (rower.playerId === playerId) return;
        if (rower.routeId !== routeId) return;
        rowers.set(rower.playerId, { ...rower, tReceived: this.now() });
        notify();
      },
      _simulateLeave: (id) => {
        if (session.closed) return;
        if (rowers.delete(id)) notify();
      },
    };
    return session;
  }
}

/** Production singleton. Feature-flag gated callers skip it entirely. */
export const presenceService = new PresenceService();
