import { mat4Multiply, type Mat4 } from '../math/mat4';
import { vec3, type Vec3 } from '../math/vec3';

/** Where the rower sits: the boat's origin on the water, and the direction the bow points (XZ). */
export interface XrRigAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly forwardX: number;
  readonly forwardZ: number;
}

/** The seat, facing the way the boat travels: `travel` is already signed for a reversed row. */
export const xrRigAnchor = (boat: ArrayLike<number>, travel: ArrayLike<number>): XrRigAnchor => ({
  x: boat[0]!,
  y: boat[1]!,
  z: boat[2]!,
  forwardX: travel[0]!,
  forwardZ: travel[2]!,
});

/**
 * World from `local-floor`: the user's start pose is the seat, facing the bow. Y stays up whatever
 * the hull does, so the rower is never rolled. Columns: right = up × back, up, back, the anchor.
 */
export const xrRigMatrix = (out: Mat4, anchor: XrRigAnchor): Mat4 => {
  const length = Math.hypot(anchor.forwardX, anchor.forwardZ) || 1;
  const backX = -anchor.forwardX / length;
  const backZ = -anchor.forwardZ / length;
  out.set([backZ, 0, -backX, 0, 0, 1, 0, 0, backX, 0, backZ, 0, anchor.x, anchor.y, anchor.z, 1]);
  return out;
};

export interface XrEyePose {
  readonly view: Mat4;
  readonly position: Vec3;
  readonly lookAt: Vec3;
  /** Vertical field of view in radians, read from the projection matrix. */
  fovY: number;
}

/**
 * One eye in world space. `view` is eye-from-world (`pose·rig` inverted), so it composes with the
 * engine's projection exactly like a `mat4LookAt` view does.
 */
export const xrEyePose = (
  out: XrEyePose,
  rig: Mat4,
  rigInverse: Mat4,
  transform: XRRigidTransform,
  projectionMatrix: ArrayLike<number>,
): XrEyePose => {
  mat4Multiply(out.view, transform.inverse.matrix, rigInverse);
  const m = transform.matrix;
  const { x: px, y: py, z: pz } = transform.position;
  out.position[0] = rig[0]! * px + rig[4]! * py + rig[8]! * pz + rig[12]!;
  out.position[1] = rig[1]! * px + rig[5]! * py + rig[9]! * pz + rig[13]!;
  out.position[2] = rig[2]! * px + rig[6]! * py + rig[10]! * pz + rig[14]!;
  out.lookAt[0] = out.position[0]! - (rig[0]! * m[8]! + rig[4]! * m[9]! + rig[8]! * m[10]!);
  out.lookAt[1] = out.position[1]! - (rig[1]! * m[8]! + rig[5]! * m[9]! + rig[9]! * m[10]!);
  out.lookAt[2] = out.position[2]! - (rig[2]! * m[8]! + rig[6]! * m[9]! + rig[10]! * m[10]!);
  out.fovY = 2 * Math.atan(1 / (projectionMatrix[5] || 1));
  return out;
};

/** A scratch eye pose the per-frame code fills without allocating. */
export const scratchXrEyePose = (): XrEyePose => ({
  view: new Float32Array(16),
  position: vec3(),
  lookAt: vec3(),
  fovY: 0,
});
