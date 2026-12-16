// #438 AC3 — a frozen scene (dt 0 every frame) snaps its camera each frame, so
// a view switch arrives and a first frame laid out before the HUD does not
// leave the lens zoomed in for the rest of the shot.
import { describe, expect, it } from 'vitest';
import { createCameraRig, stepCameraRig, type CameraView } from '../camera';
import { cameraSnaps } from '../sceneFreeze';
import { vec3 } from '../../math/vec3';

const FREEZE = { time: 12.5, progress: 0.31 };
const frame = (rig: ReturnType<typeof createCameraRig>, view: CameraView, stageAspect: number) =>
  stepCameraRig(rig, {
    boat: vec3(100, 0, 0),
    tangent: vec3(1, 0, 0),
    velocityMps: 0,
    view,
    bendSign: 0,
    dt: 0,
    aspect: 16 / 9,
    stageAspect,
    snap: cameraSnaps(FREEZE, false),
  });

describe('frozen camera (#438 AC3)', () => {
  it('snaps when frozen or seeking, not otherwise', () => {
    expect(cameraSnaps(FREEZE, false)).toBe(true);
    expect(cameraSnaps(null, true)).toBe(true);
    expect(cameraSnaps(null, false)).toBe(false);
  });

  it('frames the settled stage, not the first frame, at dt 0', () => {
    const settled = createCameraRig();
    const fresh = { ...frame(settled, 'high', 16 / 9) };
    const rig = createCameraRig();
    frame(rig, 'high', (16 / 9) * 5); // laid out before the HUD: a thin stage
    for (let i = 0; i < 5; i += 1) frame(rig, 'high', 16 / 9);
    expect(rig.applied.fovV).toBeCloseTo(fresh.fovV, 6);
    expect(rig.applied.position[0]).toBeCloseTo(fresh.position[0]!, 6);
    expect(rig.applied.position[1]).toBeCloseTo(fresh.position[1]!, 6);
  });

  it('takes a view switch at dt 0', () => {
    const rig = createCameraRig();
    frame(rig, 'chase', 16 / 9);
    const chaseY = rig.applied.position[1]!;
    frame(rig, 'high', 16 / 9);
    const want = frame(createCameraRig(), 'high', 16 / 9);
    expect(rig.applied.position[1]).toBeCloseTo(want.position[1]!, 6);
    expect(rig.applied.position[1]).not.toBeCloseTo(chaseY, 3);
  });
});
