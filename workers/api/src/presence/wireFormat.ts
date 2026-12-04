// #438 Phase 3b — wire format for the presence WebSocket (FR3).
//
// Three message kinds: a client `publish` (its own distance/speed/hue),
// a server `roster` (the room's current peers, excluding the sender),
// and a server `leave` (one peer dropped). All JSON over text frames.
// Keep this format narrow so a hostile client sending crafted bytes
// can't nudge the DO into a bad state; `parsePublish` rejects anything
// outside the shape and the DO drops the connection on repeated bad frames.

export interface ClientPublish {
  readonly kind: 'publish';
  readonly distanceM: number;
  readonly speedMps: number;
  readonly hueDeg: number;
  readonly strokeRate?: number;
}

export interface ServerRoster {
  readonly kind: 'roster';
  readonly tMs: number;
  readonly rowers: ReadonlyArray<{
    readonly playerId: string;
    readonly distanceM: number;
    readonly speedMps: number;
    readonly hueDeg: number;
    readonly strokeRate?: number;
  }>;
}

export interface ServerLeave {
  readonly kind: 'leave';
  readonly playerId: string;
}

export function parsePublish(raw: unknown): ClientPublish | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const v = raw as Record<string, unknown>;
  if (v['kind'] !== 'publish') return null;
  const distanceM = v['distanceM'];
  const speedMps = v['speedMps'];
  const hueDeg = v['hueDeg'];
  if (!isFiniteNumber(distanceM) || distanceM < 0 || distanceM > 100_000) return null;
  if (!isFiniteNumber(speedMps) || speedMps < -20 || speedMps > 20) return null;
  if (!isFiniteNumber(hueDeg) || hueDeg < 0 || hueDeg >= 360) return null;
  const strokeRate = v['strokeRate'];
  const out: ClientPublish = { kind: 'publish', distanceM, speedMps, hueDeg };
  if (strokeRate === undefined) return out;
  if (!isFiniteNumber(strokeRate) || strokeRate < 0 || strokeRate > 60) return null;
  return { ...out, strokeRate };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}
