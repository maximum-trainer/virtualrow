/**
 * #1221 (#1189 FR3) — what the start camera can see.
 *
 * The start loader used to await only models with an instance inside a fixed
 * 200 m (`FIRST_FRAME_LOOKAHEAD_METERS`); a bridge 600 m down a straight was
 * then registered in the first frames, in plain view. This is the visibility
 * test it awaits instead: a model is visible from the start pose when any of
 * its instances is
 *  - inside the camera's horizontal field of view, widened by the model's
 *    footprint radius (a wide model pokes into view before its centre does);
 *  - inside fog visibility: the mesh shader's haze
 *    (`sceneryFogTransmittance`, ground haze times aerial fog) leaves at
 *    least `FOG_HIDDEN_TRANSMITTANCE` of it. A distant silhouette is drawn
 *    without the haze (#725 FR9), so only the far plane limits it;
 *  - inside its own draw distance (`sceneryDrawDistanceFor`, 0 = none);
 *  - inside the far plane.
 *
 * Pure: the scene builds a {@link StartPose} from the start camera and the
 * conditions' fog, and the stream plan's `instanceXZ`.
 */
import { FOG_HIDDEN_TRANSMITTANCE } from '../passes/sceneryReveal';
import type { SceneryStreamEntry } from './sceneryStreamPlan';
import { sceneryFogVisibleMeters } from './shaderSnippets';

export interface StartPose {
  readonly eyeX: number;
  readonly eyeZ: number;
  /** Camera forward on the ground plane; need not be unit length. */
  readonly forwardX: number;
  readonly forwardZ: number;
  /** Half the horizontal field of view, radians. */
  readonly halfFovRadians: number;
  /** The aerial fog density, `frame.fog[1]` (`frame.fog.y`). */
  readonly fogDensity: number;
  /** `CAMERA_FAR_M`. */
  readonly farPlane: number;
}

/** The farthest a kit model can be and still be seen through the haze, metres. */
export const fogVisibleMeters = (fogDensity: number): number =>
  sceneryFogVisibleMeters(fogDensity, FOG_HIDDEN_TRANSMITTANCE);

/** Whether any of `instanceXZ` is visible from `pose`. */
export const visibleFromPose = (
  instanceXZ: ArrayLike<number>,
  pose: StartPose,
  drawDistance: number,
  radius: number,
  fogExempt = false,
): boolean => {
  const r = Math.max(0, radius);
  const reach = Math.min(
    pose.farPlane,
    fogExempt ? Infinity : fogVisibleMeters(pose.fogDensity),
    drawDistance > 0 ? drawDistance : Infinity,
  );
  const len = Math.hypot(pose.forwardX, pose.forwardZ) || 1;
  const fx = pose.forwardX / len;
  const fz = pose.forwardZ / len;
  const half = Math.max(0, pose.halfFovRadians);
  for (let i = 0; i + 1 < instanceXZ.length; i += 2) {
    const px = instanceXZ[i];
    const pz = instanceXZ[i + 1];
    if (px === undefined || pz === undefined) continue;
    const dx = px - pose.eyeX;
    const dz = pz - pose.eyeZ;
    const d = Math.hypot(dx, dz);
    if (d <= r) return true;
    if (d - r > reach) continue;
    const cos = Math.max(-1, Math.min(1, (dx * fx + dz * fz) / d));
    const widen = Math.asin(Math.min(1, r / d));
    if (Math.acos(cos) <= half + widen) return true;
  }
  return false;
};

export interface VisibleFromPoseOptions {
  /** Metres past which `id` is not drawn; 0 for no limit. */
  drawDistanceFor: (id: string) => number;
  /** `id`'s footprint radius, metres. */
  radiusFor: (id: string) => number;
  /** Whether `id` is drawn without the haze (a distant silhouette). */
  fogExemptFor?: (id: string) => boolean;
}

/** The ids in `plan` with an instance visible from `pose`, in plan order. */
export const sceneryVisibleFromPose = (
  plan: readonly SceneryStreamEntry[],
  pose: StartPose,
  { drawDistanceFor, radiusFor, fogExemptFor = () => false }: VisibleFromPoseOptions,
): string[] => {
  const out: string[] = [];
  for (const entry of plan) {
    if (!entry.instanceXZ) continue;
    if (visibleFromPose(entry.instanceXZ, pose, drawDistanceFor(entry.id), radiusFor(entry.id), fogExemptFor(entry.id))) out.push(entry.id);
  }
  return out;
};
