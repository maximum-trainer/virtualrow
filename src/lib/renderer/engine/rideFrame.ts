/**
 * The per-frame data the UI shell feeds the engine (#570 FR7). Matches the
 * shape UI's `rideCanvas.ts` seam passes, kept backward-compatible: the
 * engine falls back to a canned chase camera for the smoke pages where
 * `getFrame` is absent.
 *
 * `ghost` is `GhostSource` from `src/lib/scene/ghost.ts`; the
 * engine uses `ghostDistanceAt(ghost, elapsedSeconds)` to place the ghost.
 */

import type { GhostSource } from '../../scene/ghost';
import type { CameraNudge, CameraView } from './camera';

export interface RideFrame {
  paceSPer500: number;
  distanceMeters: number;
  cadence: number;
  isPlaying: boolean;
  holdBoat: boolean;
  finished: boolean;
  intensityFactor: number;
  elapsedSeconds: number;
  ghost: GhostSource | null;
  /**
   * #970 — ghost rowers from slots 1..N, each its own `GhostSource`. Slot 0
   * is `ghost` above (the HUD ghost); these render as extra scull boats
   * with no HUD gap. The engine caps the number drawn by `tierCaps
   * .extraGhostCount` so a weaker GPU falls back to slot 0 only. Optional
   * for backward-compat: an older shell passes none and the engine just
   * draws slot 0.
   */
  extraGhosts?: readonly GhostSource[];
  /**
   * #1146 FR4 — a structured workout is running: the coach launch shadows
   * the boat. Optional; absent is a free row.
   */
  structuredWorkout?: boolean;
  /**
   * Which of the four camera views the rig renders this frame (#328, restored
   * post-#542 cutover). Optional for backward-compat: the smoke pages pass
   * no frame and the engine falls back to the chase camera.
   */
  view?: CameraView | undefined;
  /** #1609 — the rower's nudge to `view`; absent is today's framing. */
  cameraNudge?: CameraNudge | undefined;
  /**
   * The route is being looped (#647). When true, boat placement wraps
   * `distanceMeters` modulo the route length rather than clamping at the
   * finish, so the boat keeps rowing past the end into another lap.
   */
  loop?: boolean | undefined;
  /**
   * #955 D8 — starting direction along the route's canonical coordinate
   * order. +1 forward, -1 reverse. Optional: the smoke pages pass no frame
   * and the engine defaults to +1.
   */
  startDirection?: 1 | -1;
  /**
   * #1425 (RR-27) FR2 — a row begun part-way ("Start alongside"): traversal
   * metres already covered at the first stroke, along `startDirection`.
   * Added to `distanceMeters` for placement only; metres rowed start at 0.
   */
  startOffsetM?: number;
  /** #1425 (RR-27) FR4 — the live rower pinned with "Row with": their chip shows at any distance. */
  pinnedPlayerId?: string;
  /**
   * #1128 — per-stroke drive and recovery times from the PM5 (0x0035, in
   * seconds). The engine uses their ratio to warp the stroke phase so the
   * drive is short and the recovery long, matching real sculling. Absent on
   * the FTMS path and on pre-#1128 shells; the engine then falls back to a
   * rate-curve derived driveFraction.
   */
  driveTimeSeconds?: number;
  strokeRecoveryTimeSeconds?: number;
  /**
   * #1191 FR3 — the ghost's own clock, in seconds since the first stroke,
   * minus explicit pauses (Pause button, BLE reconnect gap). Decoupled
   * from `elapsedSeconds` so the ghost does not wait when the PM5 clock
   * stops while the rower rests in Just Row. Absent on pre-#1191 shells;
   * the engine then falls back to `elapsedSeconds` (old behaviour).
   */
  ghostElapsedSeconds?: number;
  /** #1139 FR3 — yaw the hull swings off line during a structured rest. */
  restYawRad?: number | undefined;
  /** #1404 (RR-07) FR1 — the player boat's lane offset from the course line, metres. */
  laneOffsetM?: number | undefined;
  /**
   * #1191 FR6 — one short label per ghost slot (index 0 is the HUD
   * ghost, 1..N are extras), shown floating above the hull when the
   * player is close enough to read it. Null, undefined, or an empty
   * string mean no label for that slot. Optional on pre-#1191 shells.
   */
  ghostLabels?: readonly (string | null | undefined)[];
}

/**
 * #736 — copy every RideFrame field the placement reads into `dst`, so a
 * scratch frame can stand in for a spread. #1425 (RR-27) also carries the
 * start direction and a part-way start's offset.
 */
export const copyRideFrame = (dst: RideFrame, src: RideFrame): RideFrame => {
  dst.paceSPer500 = src.paceSPer500;
  dst.distanceMeters = src.distanceMeters;
  dst.cadence = src.cadence;
  dst.isPlaying = src.isPlaying;
  dst.holdBoat = src.holdBoat;
  dst.finished = src.finished;
  dst.intensityFactor = src.intensityFactor;
  dst.elapsedSeconds = src.elapsedSeconds;
  dst.ghost = src.ghost;
  dst.view = src.view;
  dst.cameraNudge = src.cameraNudge; // #1609
  dst.loop = src.loop;
  dst.restYawRad = src.restYawRad; // #1139 FR3
  dst.laneOffsetM = src.laneOffsetM; // #1404 FR1
  if (src.startDirection === undefined) delete dst.startDirection;
  else dst.startDirection = src.startDirection;
  if (src.startOffsetM === undefined) delete dst.startOffsetM;
  else dst.startOffsetM = src.startOffsetM;
  return dst;
};
