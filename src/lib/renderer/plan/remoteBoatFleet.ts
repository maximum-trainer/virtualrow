/**
 * Remote-boat fleet planner (issue #438, Phase 2b — FR3 / FR4 / NFR1).
 *
 * Picks up to `REMOTE_FLEET_CAPACITY` visible remote rowers each frame,
 * drops the ones whose TTL has expired, and emits the per-slot inputs the
 * engine needs to write into `boatPass.remoteFleet[i]`. The engine itself
 * composes the model matrix from the route curve; this file stays pure
 * and GPU-free so the mutation gate (StrykerJS) and `fast-check` cover it
 * alongside the smoother.
 *
 * The capacity is set from AC11: the synthetic-load harness drives 20
 * remote rowers and the frame loop must stay at ≥ 55 fps on the top tier.
 * Beyond the cap the furthest-away rowers are dropped (stable by distance
 * to the local boat so the drop order is deterministic across frames).
 */

import type { PresenceAppearance, RemoteRower } from '../../adapters/presenceService';
import { remoteBoatTint, smoothRemoteRower, type SmoothedRemoteRower } from './remoteBoats';
import { boatHexToRgba } from './crewPalette';
import { cadenceForPace } from '../../domain/concept2';

export const REMOTE_FLEET_CAPACITY = 20;

/** #1083 D4 — default drive fraction when the publisher didn't send one. */
export const DEFAULT_DRIVE_RATIO = 0.4;

/** #1409 — a race colour as a linear hull tint. */
const raceTint = (hex: string): readonly [number, number, number, number] => boatHexToRgba(hex);

/** #1083 D4 — minimum stroke rate (spm) used for the free-run animation. */
export const MIN_ANIMATION_STROKE_RATE_SPM = 14;

/** #1421 (RR-23) FR3 — slower than this a rower sits easy: blades flat, no stroke. */
export const SIT_EASY_BELOW_MPS = 0.3;

/**
 * #1421 FR3 — the rate a rower is drawn at: their own when they sent one of
 * 14 spm or more, else the rate their speed implies (`cadenceForPace`).
 */
export const animationStrokeRate = (strokeRate: number | undefined, speedMps: number): number => {
  if (strokeRate !== undefined && strokeRate >= MIN_ANIMATION_STROKE_RATE_SPM) return strokeRate;
  const implied = speedMps > 0 ? cadenceForPace(500 / speedMps) : 0;
  return implied >= MIN_ANIMATION_STROKE_RATE_SPM ? implied : MIN_ANIMATION_STROKE_RATE_SPM;
};

export interface RemoteBoatSlot {
  readonly playerId: string;
  readonly displayName: string;
  /** Dead-reckoned route position, m. The engine samples the curve at this. */
  readonly distanceM: number;
  /**
   * #1418 (RR-20) FR3 / FR6 — the way the boat moves along the route: the
   * engine yaws the hull for it and mirrors its lane, so a boat coming the
   * other way passes on the far side of the centreline.
   */
  readonly dir: 1 | -1;
  /** [0, 1]; drives the hull alpha for the stale fade (FR3). */
  readonly alpha: number;
  readonly tintRGBA: readonly [number, number, number, number];
  /**
   * #1083 D1 — stroke-cycle fraction at the publisher's clock at `tAnchorMs`,
   * [0, 1), 0 = catch. The engine advances this to frame time using
   * `strokeRateSpm`.
   */
  readonly strokePhase: number;
  /**
   * #1083 D1/D4 — stroke rate used to advance `strokePhase` at frame time.
   * Falls back to a minimum when no publisher data is available so the
   * rower never freezes.
   */
  readonly strokeRateSpm: number;
  /** #1083 D1 — drive fraction of the stroke cycle. */
  readonly driveRatio: number;
  /** #1083 D1 — wall-clock at which `strokePhase` was taken, in `nowMs` units. */
  readonly tAnchorMs: number;
  /** #1083 D1 — true when the publisher sent phase data; false when running free. */
  readonly hasPhaseData: boolean;
  /**
   * #1083 D2 — deterministic hash of `playerId`, 32-bit unsigned. The engine
   * uses this to pick a male/female/auto fallback kit when the publisher's
   * own appearance is not in the payload; `appearance` overrides it.
   */
  readonly appearanceKey: number;
  /**
   * #1083 D5 — the publisher's own kit + crew when they sent it. The engine
   * prefers this over the deterministic fallback.
   */
  readonly appearance?: PresenceAppearance;
  /** #1143 / #1404 — race lane, sideways metres from the course line; unset = the live rower's own lane. */
  readonly laneOffsetM?: number;
  /**
   * Sits easy: blades flat on the water, no stroke cycle. A race crew over
   * the line (#1407 RR-10 FR6), or any rower slower than `SIT_EASY_BELOW_MPS`
   * (#1421 RR-23 FR3). Every slot is drawn with its rower, at every distance
   * (#1421 FR1, the RR-10 FR5 rule).
   */
  readonly easy: boolean;
  /** #1409 (RR-12) — the crew's race colour (`#RRGGBB`): the hull is painted in it. */
  readonly raceColour?: string;
  /** #1513 UX-05 FR6 — a race crew over the line: the boat stays, its label goes. */
  readonly finished?: true;
}

export interface RemoteFleetPlan {
  readonly slots: readonly RemoteBoatSlot[];
  /** Rowers past their visible cap or evicted this frame. Reported for telemetry. */
  readonly droppedPlayerIds: readonly string[];
}

/**
 * Compute the per-frame fleet plan.
 *
 * Deterministic in `(rowers, localDistanceM, nowMs, routeLengthM)`:
 *   - `localDistanceM` is the local boat's route position, not its metres
 *     rowed (#1418 RR-20 FR5), so a reverse row or a return leg sorts
 *     by the real gap on the water.
 *   - Evicted ('gone') rowers are left out and reported as dropped.
 *   - The remaining rowers are sorted by proximity to `localDistanceM`
 *     (closest first) so the local rower's neighbours are drawn even
 *     when the room is above capacity.
 *   - Ties resolve lexicographically on `playerId` so two frames in a
 *     row with the same roster produce the same slot order (NFR2 —
 *     stable so property tests and golden captures can rely on it).
 */
export const planRemoteBoatFleet = (
  rowers: readonly RemoteRower[],
  localDistanceM: number,
  nowMs: number,
  routeLengthM?: number,
): RemoteFleetPlan => {
  const dropped: string[] = [];
  const visible: Array<{ smoothed: SmoothedRemoteRower; dist: number }> = [];
  for (const rower of rowers) {
    const smoothed = smoothRemoteRower(rower, nowMs, routeLengthM);
    if (smoothed.visibility === 'gone') {
      dropped.push(rower.playerId);
      continue;
    }
    visible.push({ smoothed, dist: Math.abs(smoothed.distanceM - localDistanceM) });
  }
  visible.sort((a, b) => {
    if (a.dist !== b.dist) return a.dist - b.dist;
    return a.smoothed.playerId < b.smoothed.playerId ? -1 : 1;
  });
  const slots: RemoteBoatSlot[] = [];
  for (let i = 0; i < visible.length; i += 1) {
    const { smoothed } = visible[i]!;
    if (i >= REMOTE_FLEET_CAPACITY) {
      dropped.push(smoothed.playerId);
      continue;
    }
    const hasPhaseData = smoothed.strokePhase !== undefined;
    const strokeRateSpm = animationStrokeRate(smoothed.strokeRate, smoothed.speedMps);
    const driveRatio = smoothed.driveRatio ?? DEFAULT_DRIVE_RATIO;
    const strokePhase = hasPhaseData ? smoothed.strokePhase! : deterministicPhaseSeed(smoothed.playerId);
    slots.push({
      playerId: smoothed.playerId,
      displayName: smoothed.displayName,
      distanceM: smoothed.distanceM,
      dir: smoothed.dir,
      alpha: smoothed.alpha,
      // #1409 FR1–FR3 — in a race the hull is the crew's lane / start colour.
      tintRGBA: smoothed.raceColour === undefined ? remoteBoatTint(smoothed.playerId) : raceTint(smoothed.raceColour),
      strokePhase,
      strokeRateSpm,
      driveRatio,
      tAnchorMs: nowMs - smoothed.ageMs,
      hasPhaseData,
      easy: smoothed.finished === true || smoothed.speedMps < SIT_EASY_BELOW_MPS,
      appearanceKey: hashPlayerIdU32(smoothed.playerId),
      ...(smoothed.appearance === undefined ? {} : { appearance: smoothed.appearance }),
      ...(smoothed.laneOffsetM === undefined ? {} : { laneOffsetM: smoothed.laneOffsetM }),
      ...(smoothed.raceColour === undefined ? {} : { raceColour: smoothed.raceColour }),
      ...(smoothed.finished === true ? { finished: true as const } : {}),
    });
  }
  return { slots, droppedPlayerIds: dropped };
};

/** #1513 UX-05 FR6 — a finished crew's name chip is not drawn. */
export const remoteLabelAlpha = (slot: RemoteBoatSlot): number => (slot.finished ? 0 : slot.alpha);

/**
 * Advance a slot's stroke phase to `frameNowMs`. Pure so the engine's
 * per-frame write can use it. Wraps `[0, 1)`.
 */
export const strokePhaseAt = (slot: RemoteBoatSlot, frameNowMs: number): number => {
  const dt = Math.max(0, frameNowMs - slot.tAnchorMs) / 1000;
  const cycles = (slot.strokeRateSpm / 60) * dt;
  const raw = slot.strokePhase + cycles;
  const wrapped = raw - Math.floor(raw);
  return wrapped;
};

/** FNV-1a 32-bit over `playerId`; same hash used by `remoteBoatTint`. */
const hashPlayerIdU32 = (playerId: string): number => {
  let h = 0x811c9dc5;
  for (let i = 0; i < playerId.length; i += 1) {
    h ^= playerId.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h;
};

/**
 * A deterministic phase seed in [0, 1) for a rower with no publisher data
 * yet (#1083 D4). Derives from the player id so two neighbouring rowers
 * sit visibly out of phase (AC: "two rowers at different rates must
 * visibly stroke out of phase") rather than catching in unison.
 */
const deterministicPhaseSeed = (playerId: string): number => {
  const h = hashPlayerIdU32(playerId);
  return (h / 0x1_0000_0000) % 1;
};
