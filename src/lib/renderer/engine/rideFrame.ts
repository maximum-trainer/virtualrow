/**
 * The per-frame data the UI shell feeds the engine (#570 FR7). Matches the
 * shape UI's `rideCanvas.ts` seam passes, kept backward-compatible: the
 * engine falls back to a canned chase camera for the smoke pages where
 * `getFrame` is absent.
 *
 * `ghost` is `GhostSource` from `src/components/rower3d/ghost.ts`; the
 * engine uses `ghostDistanceAt(ghost, elapsedSeconds)` to place the ghost.
 */

import type { GhostSource } from '../../../components/rower3d/ghost';
import type { CameraView } from './camera';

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
   * Which of the four camera views the rig renders this frame (#328, restored
   * post-React cutover). Optional for backward-compat: the smoke pages pass
   * no frame and the engine falls back to the chase camera.
   */
  view?: CameraView;
  /**
   * The route is being looped (#647). When true, boat placement wraps
   * `distanceMeters` modulo the route length rather than clamping at the
   * finish, so the boat keeps rowing past the end into another lap.
   */
  loop?: boolean;
  /**
   * #955 D8 — starting direction along the route's canonical coordinate
   * order. +1 forward, -1 reverse. Optional: the smoke pages pass no frame
   * and the engine defaults to +1.
   */
  startDirection?: 1 | -1;
}
