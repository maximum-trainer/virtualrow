import { describe, expect, it } from 'vitest';
import { mat4Invert } from '../../math/mat4';
import { vec3 } from '../../math/vec3';
import { makeFakeView } from '../../__tests__/_mockWebXR';
import { xrEyePose, xrRigMatrix, type XrEyePose, xrRigAnchor } from '../xrRig';

const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];

// Float32Array entries and `-0` fail deep equality; compare elementwise.
const expectClose = (actual: ArrayLike<number>, expected: ArrayLike<number>): void => {
  expect(actual.length).toBe(expected.length);
  for (let i = 0; i < expected.length; i++) expect(actual[i]).toBeCloseTo(expected[i]!, 6);
};

const eyeOut = (): XrEyePose => ({
  view: new Float32Array(16),
  position: vec3(),
  lookAt: vec3(),
  fovY: 0,
});

describe('xrRigMatrix', () => {
  it('is the identity for a boat at the origin facing -Z', () => {
    const out = new Float32Array(16);
    const rig = xrRigMatrix(out, { x: 0, y: 0, z: 0, forwardX: 0, forwardZ: -1 });
    expect(rig).toBe(out);
    expectClose(out, IDENTITY);
  });

  it('maps local -Z to the bow when the boat faces +X', () => {
    const out = new Float32Array(16);
    xrRigMatrix(out, { x: 0, y: 0, z: 0, forwardX: 1, forwardZ: 0 });
    // Third column is the local +Z axis in world space (the stern direction).
    expectClose(out.slice(8, 11), [-1, 0, 0]);
    // Local -Z therefore points at +X: the bow.
    expectClose([-out[8]!, -out[9]!, -out[10]!], [1, 0, 0]);
  });

  it('normalises a non-unit forward direction', () => {
    const unit = new Float32Array(16);
    const nonUnit = new Float32Array(16);
    xrRigMatrix(unit, { x: 0, y: 0, z: 0, forwardX: 0, forwardZ: -1 });
    xrRigMatrix(nonUnit, { x: 0, y: 0, z: 0, forwardX: 0, forwardZ: -7 });
    expectClose(nonUnit, unit);
  });
});

describe('xrEyePose', () => {
  const identityRig = (): { rig: Float32Array; rigInverse: Float32Array } => {
    const rig = new Float32Array(16);
    xrRigMatrix(rig, { x: 0, y: 0, z: 0, forwardX: 0, forwardZ: -1 });
    const rigInverse = new Float32Array(16);
    expect(mat4Invert(rigInverse, rig)).toBe(rigInverse);
    return { rig, rigInverse };
  };

  it('at rest with an identity rig, view is the transform inverse and lookAt is straight ahead', () => {
    const { rig, rigInverse } = identityRig();
    const view = makeFakeView('left', -0.032);
    const out = eyeOut();
    xrEyePose(out, rig, rigInverse, view.transform, view.projectionMatrix);
    expectClose(out.view, view.transform.inverse.matrix);
    expectClose(out.position, [-0.032, 1.2, 0]);
    expectClose(out.lookAt, [-0.032, 1.2, -1]);
  });

  it('shifts the eye position by a translated rig', () => {
    const rig = new Float32Array(16);
    xrRigMatrix(rig, { x: 10, y: 0, z: 5, forwardX: 0, forwardZ: -1 });
    const rigInverse = new Float32Array(16);
    mat4Invert(rigInverse, rig);
    const view = makeFakeView('right', 0.032);
    const out = eyeOut();
    xrEyePose(out, rig, rigInverse, view.transform, view.projectionMatrix);
    expectClose(out.position, [10.032, 1.2, 5]);
  });

  it('reads a 90 degree vertical field of view from the projection matrix', () => {
    const { rig, rigInverse } = identityRig();
    const view = makeFakeView('left', 0);
    const out = eyeOut();
    xrEyePose(out, rig, rigInverse, view.transform, view.projectionMatrix);
    expect(out.fovY).toBeCloseTo(Math.PI / 2, 10);
  });

  it('keeps the world put when the rig turns, by composing view from both inverses', () => {
    // Boat facing +X at (10, 0, 5): the view must equal pose·rig⁻¹, so a
    // point at the eye's own reference-space pose lands on the eye.
    const rig = new Float32Array(16);
    xrRigMatrix(rig, { x: 10, y: 0, z: 5, forwardX: 1, forwardZ: 0 });
    const rigInverse = new Float32Array(16);
    mat4Invert(rigInverse, rig);
    const view = makeFakeView('left', -0.032);
    const out = eyeOut();
    xrEyePose(out, rig, rigInverse, view.transform, view.projectionMatrix);
    // Reference-space eye position (-0.032, 1.2, 0) through the rig; the
    // left eye sits at local -X, which a +X-facing boat puts at world -Z.
    expectClose(out.position, [10, 1.2, 5 - 0.032]);
  });
});

describe('xrRigAnchor', () => {
  it('faces the travel vector as given: a reversed row is already signed, so it is not flipped back', () => {
    expect(xrRigAnchor([3, 0.1, -40], [0.6, 0, 0.8])).toEqual({ x: 3, y: 0.1, z: -40, forwardX: 0.6, forwardZ: 0.8 });
    expect(xrRigAnchor([3, 0.1, -40], [-0.6, 0, -0.8])).toMatchObject({ forwardX: -0.6, forwardZ: -0.8 });
  });
});
