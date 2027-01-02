// #438 Phase 3b — wire format for the presence WebSocket (FR3). Shared by the
// Worker's RouteRoom and the browser's local room since #1424 (RR-26): the
// Worker (maximum-trainer/virtualrow-api) re-exports it from src/presence/wireFormat.ts.
//
// Three message kinds: a client `publish` (its own distance/speed/hue),
// a server `roster` (the room's current peers, excluding the sender),
// and a server `leave` (one peer dropped). All JSON over text frames.
// Keep this format narrow so a hostile client sending crafted bytes
// can't nudge the DO into a bad state; `parsePublish` rejects anything
// outside the shape and the DO drops the connection on repeated bad frames.

import { sanitizePresenceName } from './presenceName';

export interface ClientPublish {
  readonly kind: 'publish';
  readonly distanceM: number;
  readonly speedMps: number;
  readonly hueDeg: number;
  readonly strokeRate?: number;
  /**
   * #1083 D1 — stroke-cycle fraction at publish time, [0, 1), 0 = catch.
   * Combined with `strokeRate` and the roster `tMs`, each client advances
   * the remote rower's animation to the correct phase at frame time.
   */
  readonly strokePhase?: number;
  /** #1083 D1 — drive fraction of the stroke cycle; typical sculling range. */
  readonly driveRatio?: number;
  /** #1083 D5 — rower appearance so peers render the right kit + crew. */
  readonly appearance?: PresenceAppearance;
  /** #1422 (RR-24) FR6 — where the rower is in their row. */
  readonly state?: PresenceRowState;
  /**
   * #1418 (RR-20) FR1 — position along the route's own direction, 0 to the
   * route length (`distanceM` stays metres rowed: a reverse row, a return
   * leg or a lap differ from it).
   */
  readonly routeM?: number;
  /** #1418 FR1 — 1 when moving toward the route's end, -1 toward its start. */
  readonly dir?: PresenceDirection;
}

/** #1418 (RR-20) — the way a boat moves along the route. */
export type PresenceDirection = 1 | -1;

/** #1422 (RR-24) FR6 — held before the start, rowing, paused, or over the line. */
export type PresenceRowState = 'waiting' | 'rowing' | 'paused' | 'finished';
export const PRESENCE_ROW_STATES: readonly PresenceRowState[] = ['waiting', 'rowing', 'paused', 'finished'];

/** #1422 (RR-24) FR2 — the bounds `parsePublish` holds a publish to. */
export const WIRE_BOUNDS = {
  distanceM: { min: 0, max: 100_000 },
  routeM: { min: 0, max: 100_000 },
  speedMps: { min: -20, max: 20 },
  strokeRate: { min: 0, max: 60 },
  driveRatio: { min: 0.2, max: 0.6 },
} as const;

const readRowState = (v: unknown): PresenceRowState | null =>
  PRESENCE_ROW_STATES.find((s) => s === v) ?? null;

/**
 * #1083 D5 — minimum appearance the remote renderer needs. A strict subset
 * of `CrewPalette` kept small and validated on the wire. Hairstyle / hat
 * strings are opaque to the DO — the client picks a known one or ignores it.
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
  /** #1142 FR3 / FR4 — hull and club blades, sRGB 0..1, pattern id opaque. */
  readonly boat?: PresenceBoat;
}

export interface PresenceBoat {
  readonly hull: readonly [number, number, number];
  readonly blade: readonly [number, number, number];
  readonly bladeAccent: readonly [number, number, number];
  readonly bladePattern: string;
}

export interface ServerRoster {
  readonly kind: 'roster';
  /** Server time the roster was sent, ms. */
  readonly tMs: number;
  readonly rowers: ReadonlyArray<{
    readonly playerId: string;
    /** #1417 (RR-19) FR1 — server time of this rower's last publish, ms. */
    readonly tMs: number;
    readonly distanceM: number;
    readonly speedMps: number;
    readonly hueDeg: number;
    readonly strokeRate?: number;
    readonly strokePhase?: number;
    readonly driveRatio?: number;
    readonly appearance?: PresenceAppearance;
    readonly state?: PresenceRowState;
    /** #1419 (RR-21) FR2 — the rower's chosen name, cleaned; absent = "Guest". */
    readonly name?: string;
    /** #1418 (RR-20) FR2 — always set: an older client's row reads as `distanceM`, 1. */
    readonly routeM: number;
    readonly dir: PresenceDirection;
  }>;
}

/**
 * #1419 (RR-21) FR2 — sent once after connecting: the name others see. The
 * server cleans it (`sanitizePresenceName`); a name that comes out empty is
 * shown as "Guest" and never closes the connection (FR6).
 */
export interface ClientHello {
  readonly kind: 'hello';
  readonly name: string | null;
}

/** #1419 FR2 / FR6 — a hello frame, its name cleaned (null when unusable); null if not a hello. */
export const parseHello = (raw: unknown): ClientHello | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v: Readonly<Record<string, unknown>> = { ...raw };
  return v['kind'] === 'hello' ? { kind: 'hello', name: sanitizePresenceName(v['name']) } : null;
};

export interface ServerLeave {
  readonly kind: 'leave';
  readonly playerId: string;
}

export function parsePublish(raw: unknown): ClientPublish | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v: Readonly<Record<string, unknown>> = { ...raw };
  if (v['kind'] !== 'publish') return null;
  const distanceM = v['distanceM'];
  const speedMps = v['speedMps'];
  const hueDeg = v['hueDeg'];
  if (!isFiniteNumber(distanceM) || distanceM < WIRE_BOUNDS.distanceM.min || distanceM > WIRE_BOUNDS.distanceM.max) return null;
  if (!isFiniteNumber(speedMps) || speedMps < WIRE_BOUNDS.speedMps.min || speedMps > WIRE_BOUNDS.speedMps.max) return null;
  if (!isFiniteNumber(hueDeg) || hueDeg < 0 || hueDeg >= 360) return null;
  const strokeRate = v['strokeRate'];
  let out: ClientPublish = { kind: 'publish', distanceM, speedMps, hueDeg };
  if (strokeRate !== undefined) {
    if (!isFiniteNumber(strokeRate) || strokeRate < WIRE_BOUNDS.strokeRate.min || strokeRate > WIRE_BOUNDS.strokeRate.max) return null;
    out = { ...out, strokeRate };
  }
  const strokePhase = v['strokePhase'];
  if (strokePhase !== undefined) {
    if (!isFiniteNumber(strokePhase) || strokePhase < 0 || strokePhase >= 1) return null;
    out = { ...out, strokePhase };
  }
  const driveRatio = v['driveRatio'];
  if (driveRatio !== undefined) {
    if (!isFiniteNumber(driveRatio) || driveRatio < WIRE_BOUNDS.driveRatio.min || driveRatio > WIRE_BOUNDS.driveRatio.max) return null;
    out = { ...out, driveRatio };
  }
  const appearance = v['appearance'];
  if (appearance !== undefined) {
    const parsed = parseAppearance(appearance);
    if (parsed === null) return null;
    out = { ...out, appearance: parsed };
  }
  const state = v['state'];
  if (state !== undefined) {
    const parsed = readRowState(state);
    if (parsed === null) return null;
    out = { ...out, state: parsed };
  }
  const routeM = v['routeM'];
  if (routeM !== undefined) {
    if (!isFiniteNumber(routeM) || routeM < WIRE_BOUNDS.routeM.min || routeM > WIRE_BOUNDS.routeM.max) return null;
    out = { ...out, routeM };
  }
  const dir = v['dir'];
  if (dir !== undefined) {
    const parsed = readDirection(dir);
    if (parsed === null) return null;
    out = { ...out, dir: parsed };
  }
  return out;
}

/** #1418 (RR-20) FR2 — 1 or -1, nothing else. */
export const readDirection = (v: unknown): PresenceDirection | null => (v === 1 ? 1 : v === -1 ? -1 : null);

const MAX_ID_LENGTH = 32;
/** #1407 (RR-10) — also validates the kit a crew joins a race with. */
export const parseAppearance = (raw: unknown): PresenceAppearance | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v: Readonly<Record<string, unknown>> = { ...raw };
  const crew = v['crew'];
  if (crew !== 'male' && crew !== 'female') return null;
  const top = parseRgb(v['top']);
  const shorts = parseRgb(v['shorts']);
  const shoes = parseRgb(v['shoes']);
  const hair = parseRgb(v['hair']);
  const hat = parseRgb(v['hat']);
  if (!top || !shorts || !shoes || !hair || !hat) return null;
  let out: PresenceAppearance = { crew, top, shorts, shoes, hair, hat };
  const hairstyle = v['hairstyle'];
  if (hairstyle !== undefined) {
    if (typeof hairstyle !== 'string' || hairstyle.length === 0 || hairstyle.length > MAX_ID_LENGTH) return null;
    out = { ...out, hairstyle };
  }
  const hatStyle = v['hatStyle'];
  if (hatStyle !== undefined) {
    if (typeof hatStyle !== 'string' || hatStyle.length === 0 || hatStyle.length > MAX_ID_LENGTH) return null;
    out = { ...out, hatStyle };
  }
  const boat = v['boat'];
  if (boat !== undefined) {
    const parsed = parseBoat(boat);
    if (parsed === null) return null;
    out = { ...out, boat: parsed };
  }
  return out;
};

const parseBoat = (raw: unknown): PresenceBoat | null => {
  if (typeof raw !== 'object' || raw === null) return null;
  const v: Readonly<Record<string, unknown>> = { ...raw };
  const hull = parseRgb(v['hull']);
  const blade = parseRgb(v['blade']);
  const bladeAccent = parseRgb(v['bladeAccent']);
  const bladePattern = v['bladePattern'];
  if (!hull || !blade || !bladeAccent) return null;
  if (typeof bladePattern !== 'string' || bladePattern.length === 0 || bladePattern.length > MAX_ID_LENGTH) return null;
  return { hull, blade, bladeAccent, bladePattern };
};

const parseRgb = (raw: unknown): readonly [number, number, number] | null => {
  if (!Array.isArray(raw) || raw.length !== 3) return null;
  const [r, g, b]: readonly unknown[] = raw;
  if (!isUnitChannel(r) || !isUnitChannel(g) || !isUnitChannel(b)) return null;
  return [r, g, b];
};

const isUnitChannel = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 1;

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

/** #1422 (RR-24) FR6 — the state a rower publishes, from where their row is. */
export const presenceRowState = (row: { readonly finished: boolean; readonly paused: boolean; readonly held: boolean }): PresenceRowState =>
  row.finished ? 'finished' : row.paused ? 'paused' : row.held ? 'waiting' : 'rowing';
