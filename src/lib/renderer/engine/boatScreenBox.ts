/**
 * #1751 AC3 — where the default (chase) camera puts the boat on the stage.
 *
 * The HUD must not cover the boat at any supported screen size. The ride
 * scene frames the boat from the stage size and the HUD insets; this runs
 * the same pure steps (`cameraTarget`, `projectionWithInsets`) for a boat at
 * rest, so the row page can publish the box and a spec can check the HUD
 * panels against it without a GPU.
 */
import { cameraTarget, createRigTarget, stageAspectFor } from './camera';
import { CAMERA_FAR_M } from './cameraRange';
import { BOAT_FOOTPRINT } from './ghostOverlays';
import { mat4, mat4LookAt, mat4Multiply } from '../math/mat4';
import { vec3 } from '../math/vec3';
import { projectedBounds, projectionWithInsets, type ScreenRect, type ViewportInsets } from '../math/projectionWithInsets';

const BOAT = vec3(0, 0, 0);
const BOW = vec3(0, 0, 1);
const UP = vec3(0, 1, 0);
const NEAR_M = 0.1;

/** The box round the boat (bow, stern, blade tips, head), in CSS px from the stage's top-left. */
export const chaseBoatScreenBox = (width: number, height: number, insets: ViewportInsets, framing: boolean): ScreenRect => {
  const rig = cameraTarget(
    {
      boat: BOAT,
      tangent: BOW,
      velocityMps: 0,
      view: 'chase',
      bendSign: 0,
      aspect: width / height,
      stageAspect: stageAspectFor(width, height, insets),
      framing,
    },
    createRigTarget(),
  );
  const view = mat4LookAt(mat4(), rig.position, rig.lookAt, UP);
  const proj = projectionWithInsets(mat4(), (rig.fov * Math.PI) / 180, width, height, insets, NEAR_M, CAMERA_FAR_M);
  const bounds = projectedBounds(mat4Multiply(mat4(), proj, view), BOAT_FOOTPRINT, width, height);
  return bounds ?? { left: width / 2, top: height / 2, right: width / 2, bottom: height / 2 };
};
