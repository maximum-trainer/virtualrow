import type { RideSceneOpts } from './rideSceneTypes';
import type { TelemetryHandles } from './telemetry';

interface BoatState {
  readonly world: ArrayLike<number>;
  readonly progress: number;
  readonly distanceMeters: number;
  readonly direction: number;
}

/** #1083 Phase 4 / #1418 FR1 — this frame's local-presence update; `strokeRate` only while the stroke clock has one. */
export const localPresenceUpdate = (
  boat: BoatState,
  speedMps: number,
  totalDistanceMeters: number,
  strokePhase: number,
  smoothedCadenceSpm: number,
): Parameters<NonNullable<RideSceneOpts['publishLocalPresence']>>[0] => ({
  distanceM: boat.distanceMeters,
  speedMps,
  routeM: boat.progress * totalDistanceMeters,
  dir: boat.direction === -1 ? -1 : 1,
  ...(smoothedCadenceSpm > 0 ? { strokeRate: smoothedCadenceSpm } : {}),
  strokePhase,
  driveRatio: 0.4,
});

interface CameraState {
  readonly position: ArrayLike<number>;
  readonly lookAt: ArrayLike<number>;
  readonly fov: number;
  readonly fovV: number;
  readonly fovH: number;
}

/**
 * The flat camera's pose, once per frame (#1186 FR5 publishes both angles).
 * `ceiling` is the route's ceiling probe; a non-finite value means open sky.
 */
export const publishCameraTelemetry = (telemetry: TelemetryHandles, camera: CameraState, ceiling: number): void => {
  telemetry.camera.x = camera.position[0]!;
  telemetry.camera.y = camera.position[1]!;
  telemetry.camera.z = camera.position[2]!;
  telemetry.camera.lookX = camera.lookAt[0]!;
  telemetry.camera.lookY = camera.lookAt[1]!;
  telemetry.camera.lookZ = camera.lookAt[2]!;
  telemetry.camera.fov = camera.fov;
  telemetry.camera.fovV = camera.fovV;
  telemetry.camera.fovH = camera.fovH;
  telemetry.camera.ceiling = Number.isFinite(ceiling) ? ceiling : null;
};

/** The rower's position and stroke, once per frame. */
export const publishRowerTelemetry = (
  telemetry: TelemetryHandles,
  boat: BoatState,
  cadence: number | undefined,
  strokePhase: number,
): void => {
  telemetry.pos.x = boat.world[0]!;
  telemetry.pos.y = boat.world[1]!;
  telemetry.pos.z = boat.world[2]!;
  telemetry.pos.progress = boat.progress;
  telemetry.crew.cadenceSpm = Math.max(0, cadence ?? 0);
  telemetry.crew.strokePhase = strokePhase;
};
