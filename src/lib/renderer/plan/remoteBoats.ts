/**
 * Remote-boat plan-layer helpers (issue #438, Phase 2 — FR3, FR4, NFR2).
 *
 * Pure, GPU-free, framework-free. Takes a `RemoteRower` as it arrived from
 * the presence port and produces the per-frame inputs the engine's fleet
 * seam (`boatPass.fleet[i].write`) needs: a dead-reckoned distance along
 * the route, a visibility verdict (fresh / stale / evicted) and a stable
 * hull tint. The engine wires this into the boat pass in Phase 2b; keeping
 * the maths pure here is what lets NFR2's `fast-check` property tests and
 * the StrykerJS mutation gate (#588 FR4) run without a device.
 *
 * Time-to-live constants come from FR3:
 *   - entries older than `STALE_AFTER_MS` are drawn faded (visibility 'stale')
 *   - entries older than `EVICT_AFTER_MS` are dropped (visibility 'gone')
 */

import type { PresenceAppearance, RemoteRower } from '../../adapters/presenceService';
import { srgbToLinear } from './crewPalette';
import { glideAfter, MAX_EXTRAPOLATION_MS } from './remoteTrack';

export const STALE_AFTER_MS = 10_000;
export const EVICT_AFTER_MS = 30_000;
/** #1400 (RR-03) FR5 — a crew whose socket is closed is drawn at this alpha. */
export const DISCONNECTED_ALPHA = 0.5;

export type RemoteBoatVisibility = 'fresh' | 'stale' | 'gone';

export interface SmoothedRemoteRower {
  readonly playerId: string;
  readonly displayName: string;
  /** Route position, m. */
  readonly distanceM: number;
  readonly speedMps: number;
  /** #1418 (RR-20) — the way the boat moves along the route. */
  readonly dir: 1 | -1;
  readonly strokeRate?: number;
  readonly strokePhase?: number;
  readonly driveRatio?: number;
  readonly appearance?: PresenceAppearance;
  /** #1143 — race lane, sideways metres from the local boat. */
  readonly laneOffsetM?: number;
  /** #1407 (RR-10) FR6 — a race crew over the line. */
  readonly finished?: boolean;
  /** #1409 (RR-12) — the crew's race colour. */
  readonly raceColour?: string;
  readonly ageMs: number;
  readonly visibility: RemoteBoatVisibility;
  /** [0, 1]; 1 at age 0, fades linearly from `STALE_AFTER_MS` to `EVICT_AFTER_MS`. */
  readonly alpha: number;
}

/** Clamp a float to `[lo, hi]`. */
const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

/**
 * Dead-reckon the rower from its last-known distance and speed.
 *
 * Laws (NFR2 property tests):
 *   - Moves along `dir` (#1418 FR7): for the same rower, the route position
 *     never moves against its `dir` as `nowMs` grows.
 *   - On the route (#1418 FR3): with `routeLengthM`, within [0, routeLengthM].
 *   - Idempotent: `smooth(r, t) === smooth(r, t)` byte-for-byte.
 *   - TTL: `ageMs > EVICT_AFTER_MS ⇒ visibility === 'gone'`.
 *   - Alpha: `fresh ⇒ alpha === 1`; `gone ⇒ alpha === 0`.
 */
export const smoothRemoteRower = (
  rower: RemoteRower,
  nowMs: number,
  routeLengthM?: number,
): SmoothedRemoteRower => {
  const rawAge = nowMs - rower.tReceived;
  const sampleAgeMs = rawAge < 0 ? 0 : rawAge;
  // #1400 FR1 — freshness from the last listing when the room gives one.
  const rawListedAge = rower.tListed === undefined ? sampleAgeMs : nowMs - rower.tListed;
  const ageMs = rawListedAge < 0 ? 0 : rawListedAge;
  // Dead-reckoning: project forward by last known speed. A negative speed
  // (which would have the boat row backwards) is clamped to zero so the
  // monotonicity law holds against adversarial inputs from fast-check.
  const speedMps = rower.speedMps < 0 ? 0 : rower.speedMps;
  // #1400 FR3 / #1421 (RR-23) FR2 — capped (1.5 s unless the rower says
  // otherwise), then held while its speed falls to 0, so a rower whose
  // updates stop is not drawn gliding on until eviction.
  const cap = rower.maxExtrapolationMs ?? MAX_EXTRAPOLATION_MS;
  // #1418 FR3 — reckoned along its `dir`, held on the route.
  const dir = rower.dir ?? 1;
  const glide = glideAfter(speedMps, sampleAgeMs, cap);
  const reckoned = rower.distanceM + dir * glide.metres;
  const distanceM = routeLengthM !== undefined && routeLengthM > 0 ? clamp(reckoned, 0, routeLengthM) : reckoned;
  let visibility: RemoteBoatVisibility;
  let alpha: number;
  if (ageMs >= EVICT_AFTER_MS) {
    visibility = 'gone';
    alpha = 0;
  } else if (ageMs >= STALE_AFTER_MS) {
    visibility = 'stale';
    const t = (ageMs - STALE_AFTER_MS) / (EVICT_AFTER_MS - STALE_AFTER_MS);
    alpha = clamp(1 - t, 0, 1);
  } else {
    visibility = 'fresh';
    alpha = 1;
  }
  if (rower.disconnected === true && alpha > DISCONNECTED_ALPHA) alpha = DISCONNECTED_ALPHA;
  return {
    playerId: rower.playerId,
    displayName: rower.displayName,
    distanceM,
    // #1421 FR3 — a silent rower slows to a stop, and then sits easy.
    speedMps: glide.speedMps,
    dir,
    ...(rower.strokeRate === undefined ? {} : { strokeRate: rower.strokeRate }),
    ...(rower.strokePhase === undefined ? {} : { strokePhase: rower.strokePhase }),
    ...(rower.driveRatio === undefined ? {} : { driveRatio: rower.driveRatio }),
    ...(rower.appearance === undefined ? {} : { appearance: rower.appearance }),
    ...(rower.laneOffsetM === undefined ? {} : { laneOffsetM: rower.laneOffsetM }),
    ...(rower.finished === true ? { finished: true } : {}),
    ...(rower.raceColour === undefined ? {} : { raceColour: rower.raceColour }),
    ageMs,
    visibility,
    alpha,
  };
};

/**
 * Golden-ratio-stepped HSL palette for remote hulls (FR4 — a per-instance
 * hull tint, not a second mesh). Deterministic in `playerId` so two
 * clients see the same colour for the same rower.
 */
const PALETTE_SIZE = 12;
const REMOTE_HULL_SATURATION = 0.55;
const REMOTE_HULL_LIGHTNESS = 0.52;
const HUE_STEP = 0.618033988749895; // golden-ratio conjugate

/** FNV-1a over the player id so a tiny change still spreads across the palette. */
export const hashPlayerId = (playerId: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < playerId.length; i += 1) {
    h ^= playerId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
};

/** HSL → RGB in sRGB [0, 1]; standard formula. */
const hslToRgb = (h: number, s: number, l: number): [number, number, number] => {
  const hue = ((h % 1) + 1) % 1;
  if (s === 0) return [l, l, l];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hueToRgb = (t: number): number => {
    const tt = ((t % 1) + 1) % 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [hueToRgb(hue + 1 / 3), hueToRgb(hue), hueToRgb(hue - 1 / 3)];
};

/**
 * A deterministic linear-RGBA hull tint for `playerId`. Walks the hue
 * circle in golden-ratio steps so any 12 ids pick 12 well-separated hues.
 */
export const remoteBoatTint = (
  playerId: string,
): readonly [number, number, number, number] => {
  const hash = hashPlayerId(playerId);
  const slot = hash % PALETTE_SIZE;
  const hue = (slot * HUE_STEP) % 1;
  const [r, g, b] = hslToRgb(hue, REMOTE_HULL_SATURATION, REMOTE_HULL_LIGHTNESS);
  return [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b), 1];
};
