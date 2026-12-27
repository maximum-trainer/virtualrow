// The gfx lab's aimed shot (`GFX_AIM`): the camera looks straight at one
// kit model from a set distance, so a new landmark several hundred metres
// off the course is in frame and large enough to judge.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { aimCamera, readCameraAim } from '../cameraAim';
import { vec3 } from '../../math/vec3';

const host = (aim: unknown) => ({ __PLAYWRIGHT_TESTING: true, __ROWER3D_CAMERA_AIM: aim });
const rig = () => ({ position: vec3(1, 2, 3), lookAt: vec3(4, 5, 6) });

describe('readCameraAim', () => {
  it('reads a well-formed aim', () => {
    expect(readCameraAim(host({ at: [10, 30, -20], distanceM: 150, eyeY: 2 }))).toEqual({ at: [10, 30, -20], distanceM: 150, eyeY: 2 });
  });

  it('is null without the test seam, without an aim, or with a malformed one', () => {
    expect(readCameraAim({ __ROWER3D_CAMERA_AIM: { at: [0, 0, 0], distanceM: 1, eyeY: 1 } })).toBeNull();
    expect(readCameraAim(host(undefined))).toBeNull();
    expect(readCameraAim(host({ at: [0, 0], distanceM: 1, eyeY: 1 }))).toBeNull();
    expect(readCameraAim(host({ at: [0, Number.NaN, 0], distanceM: 1, eyeY: 1 }))).toBeNull();
    expect(readCameraAim(host({ at: [0, 0, 0], distanceM: -5, eyeY: 1 }))).toBeNull();
    expect(readCameraAim(undefined)).toBeNull();
  });
});

describe('aimCamera', () => {
  it('leaves the rig alone with no aim', () => {
    const r = rig();
    aimCamera(r, vec3(0, 0, 0), host(undefined));
    expect([...r.position]).toEqual([1, 2, 3]);
    expect([...r.lookAt]).toEqual([4, 5, 6]);
  });

  it('stands the eye between the model and the boat, the set distance out, looking at the model', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -2000, max: 2000, noNaN: true }),
        fc.double({ min: -2000, max: 2000, noNaN: true }),
        fc.double({ min: 0, max: 360, noNaN: true }),
        fc.double({ min: 20, max: 500, noNaN: true }),
        (x, z, deg, distanceM) => {
          const boat = vec3(x + Math.cos((deg * Math.PI) / 180) * 1000, 0, z + Math.sin((deg * Math.PI) / 180) * 1000);
          const r = rig();
          aimCamera(r, boat, host({ at: [x, 40, z], distanceM, eyeY: 3 }));
          expect([...r.lookAt]).toEqual([Math.fround(x), 40, Math.fround(z)]);
          expect(r.position[1]).toBe(3);
          const dx = r.position[0]! - x;
          const dz = r.position[2]! - z;
          expect(Math.hypot(dx, dz)).toBeCloseTo(distanceM, 1);
          // On the boat's side of the model.
          expect(dx * (boat[0]! - x) + dz * (boat[2]! - z)).toBeGreaterThan(0);
        },
      ),
    );
  });
});
