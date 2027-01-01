/**
 * Live rowers over the wire (#438, #1083): who is rowing a route, where, and how
 * they look. Pure data types, shared by the presence adapter and the engine's
 * fleet planners (#1764 FR1.2: moved out of `adapters/presenceService`, which
 * re-exports them).
 */
import type { PresenceDirection, PresenceRowState } from '../domain/presenceWire';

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
  /** #1422 (RR-24) FR6 — a live rower's own state; `waiting` is not drawn. */
  readonly state?: PresenceRowState;
}
