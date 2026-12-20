import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  FRAMED_HORIZON_NDC,
  FRAMED_SIDE_MIN_UP_METRES,
  FRAMED_WATERLINE_MIN_NDC,
  cameraTarget,
  framedSideUpMetres,
  createCameraRig,
  createRigTarget,
  stepCameraRig,
  type CameraView,
  type RigTarget,
} from '../camera';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective, type Mat4 } from '../../math/mat4';
import { vec3, type Vec3 } from '../../math/vec3';

// `camera-framing` (docs/graphics-roadmap.md, phase 1): the chase camera aims
// for the horizon at ~35% from the top of the clear stage, below the mini-map
// and place caption, instead of centring the boat with only water in view.
// On a phone the world was a strip under the HUD.

const TANGENT = vec3(0, 0, 1);
const WIDE = 1212 / 511;
const PHONE = 412 / 640;

/** `BOAT_FOOTPRINT` from `ghostOverlays.ts`: bow, stern, blade tips, head. */
const BOAT_FOOTPRINT: readonly (readonly [number, number, number])[] = [
  [0, 0, 4.1],
  [0, 0, -4.1],
  [2.9, 0, 1.4],
  [-2.9, 0, 1.4],
  [2.9, 0, -1.4],
  [-2.9, 0, -1.4],
  [0, 1.15, 0],
];

const c = (v: Vec3, i: 0 | 1 | 2): number => v[i] ?? 0;

const viewProjOf = (cam: RigTarget, aspect: number): Mat4 => {
  const view = mat4LookAt(mat4(), cam.position, cam.lookAt, vec3(0, 1, 0));
  const proj = mat4Perspective(mat4(), (cam.fov * Math.PI) / 180, aspect, 0.1, 50_000);
  return mat4Multiply(mat4(), proj, view);
};

const ndcY = (m: Mat4, [x, y, z]: readonly [number, number, number]): number => {
  const cy = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
  const cw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0);
  if (cw <= 1e-6) throw new Error('point behind the camera');
  return cy / cw;
};

const target = (aspect: number, framing: boolean, view: CameraView = 'chase', boat = vec3()): RigTarget =>
  cameraTarget({ boat, tangent: TANGENT, velocityMps: 0, view, bendSign: 0, aspect, framing }, createRigTarget());

const boatBand = (cam: RigTarget, aspect: number, boat = vec3()) => {
  const m = viewProjOf(cam, aspect);
  const ys = BOAT_FOOTPRINT.map(([x, y, z]) => ndcY(m, [c(boat, 0) + x, c(boat, 1) + y, c(boat, 2) + z]));
  return { lo: Math.min(...ys), hi: Math.max(...ys), waterline: ndcY(m, [c(boat, 0), c(boat, 1), c(boat, 2)]) };
};

/** The water's horizon: a point on the water far ahead of the boat. */
const horizonY = (cam: RigTarget, aspect: number, boat = vec3(), tangent = TANGENT): number =>
  ndcY(viewProjOf(cam, aspect), [c(boat, 0) + c(tangent, 0) * 20_000, 0, c(boat, 2) + c(tangent, 2) * 20_000]);

describe('camera-framing', () => {
  it('changes nothing with the flag off', () => {
    for (const aspect of [WIDE, 16 / 9, PHONE]) {
      const plain = cameraTarget({ boat: vec3(), tangent: TANGENT, velocityMps: 0, view: 'chase', bendSign: 0, aspect }, createRigTarget());
      expect(Array.from(target(aspect, false).lookAt)).toEqual(Array.from(plain.lookAt));
    }
  });

  it.each([
    { name: 'a narrow phone', aspect: 0.46 },
    { name: 'phone portrait', aspect: PHONE },
    { name: '16:9', aspect: 16 / 9 },
    { name: 'the wide row stage', aspect: WIDE },
  ])('brings the horizon down to its target on $name, the boat staying above its floor', ({ aspect }) => {
    const before = target(aspect, false);
    const after = target(aspect, true);
    expect(horizonY(before, aspect)).toBeGreaterThan(FRAMED_HORIZON_NDC);
    const waterline = boatBand(after, aspect).waterline;
    if (waterline > FRAMED_WATERLINE_MIN_NDC + 1e-6) expect(horizonY(after, aspect)).toBeCloseTo(FRAMED_HORIZON_NDC, 3);
    else expect(waterline).toBeCloseTo(FRAMED_WATERLINE_MIN_NDC, 3);
    expect(horizonY(after, aspect)).toBeLessThan(horizonY(before, aspect));
  });

  it('never aims lower than today where the horizon is already low enough', () => {
    const aspect = 4 / 3;
    expect(horizonY(target(aspect, false), aspect)).toBeLessThanOrEqual(FRAMED_HORIZON_NDC);
    expect(Array.from(target(aspect, true).lookAt)).toEqual(Array.from(target(aspect, false).lookAt));
  });

  it('keeps the whole boat with its oars inside the clear stage', () => {
    for (const aspect of [WIDE, 16 / 9, 4 / 3, PHONE, 0.46]) {
      const band = boatBand(target(aspect, true), aspect);
      expect(band.lo, `aspect ${aspect}`).toBeGreaterThan(-0.95);
      expect(band.hi, `aspect ${aspect}`).toBeLessThan(0.95);
    }
  });

  it('moves only the aim, not the camera, and leaves the other views but side alone', () => {
    for (const aspect of [WIDE, PHONE]) {
      expect(Array.from(target(aspect, true).position)).toEqual(Array.from(target(aspect, false).position));
    }
    for (const view of ['bow', 'stern', 'high'] as const) {
      expect(Array.from(target(WIDE, true, view).lookAt)).toEqual(Array.from(target(WIDE, false, view).lookAt));
    }
  });

  it('cockpit: the rower facing astern sees the banks and sky, the stern deck still in frame', () => {
    // The cockpit looked 11° down from 1.05 m: on a wide stage the water ran
    // to the top edge, with no bank or sky (reports/gfx/surv14, cock1).
    const astern = vec3(0, 0, -1);
    for (const aspect of [WIDE, 16 / 9, PHONE]) {
      const before = target(aspect, false, 'cockpit');
      const after = target(aspect, true, 'cockpit');
      expect(Array.from(after.position)).toEqual(Array.from(before.position));
      const was = horizonY(before, aspect, vec3(), astern);
      const now = horizonY(after, aspect, vec3(), astern);
      // Down to the target where it stood above it; a portrait phone's is already lower.
      if (was > FRAMED_HORIZON_NDC) expect(now, `aspect ${aspect}`).toBeCloseTo(FRAMED_HORIZON_NDC, 3);
      else expect(now).toBeCloseTo(was, 6);
      expect(now).toBeGreaterThanOrEqual(Math.min(was, FRAMED_HORIZON_NDC) - 1e-3);
      // Never above the horizon: the look-at stays under the eye.
      expect(after.lookAt[1]!).toBeLessThan(after.position[1]!);
      // The stern deck, 2.5 m astern at deck height, stays inside the stage.
      expect(ndcY(viewProjOf(after, aspect), [0, 0.25, -2.5])).toBeGreaterThan(-1);
    }
  });

  it('law: frames the same at any heading and position', () => {
    fc.assert(
      fc.property(
        fc.double({ min: -Math.PI, max: Math.PI, noNaN: true }),
        fc.double({ min: -500, max: 500, noNaN: true }),
        fc.double({ min: -500, max: 500, noNaN: true }),
        (angle, x, z) => {
          const tangent = vec3(Math.sin(angle), 0, Math.cos(angle));
          const boat = vec3(x, 0, z);
          const cam = cameraTarget({ boat, tangent, velocityMps: 0, view: 'chase', bendSign: 0, aspect: PHONE, framing: true }, createRigTarget());
          const waterline = boatBand(cam, PHONE, boat).waterline;
          expect(waterline).toBeGreaterThanOrEqual(FRAMED_WATERLINE_MIN_NDC - 1e-6);
          expect(horizonY(cam, PHONE, boat, tangent)).toBeCloseTo(horizonY(target(PHONE, true), PHONE), 3);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('rides through the damped rig the same way', () => {
    const rig = createCameraRig();
    let z = 0;
    for (let i = 0; i < 600; i += 1) {
      z += 4.2 / 60;
      stepCameraRig(rig, { boat: vec3(0, 0, z), tangent: TANGENT, velocityMps: 4.2, view: 'chase', bendSign: 0, dt: 1 / 60, aspect: PHONE, framing: true });
    }
    const band = boatBand(rig.applied, PHONE, vec3(0, 0, z));
    expect(band.lo).toBeGreaterThan(-0.95);
    expect(horizonY(rig.applied, PHONE)).toBeLessThan(FRAMED_HORIZON_NDC + 0.05);
  });
});

/** The water's horizon straight ahead of a camera, whichever way it looks. */
const lookHorizonY = (cam: RigTarget, aspect: number): number => {
  const dx = c(cam.lookAt, 0) - c(cam.position, 0);
  const dz = c(cam.lookAt, 2) - c(cam.position, 2);
  const d = Math.hypot(dx, dz);
  return ndcY(viewProjOf(cam, aspect), [c(cam.position, 0) + (dx / d) * 20_000, 0, c(cam.position, 2) + (dz / d) * 20_000]);
};

describe('camera-framing: the side view', () => {
  it.each([
    { name: 'phone portrait', aspect: PHONE },
    { name: '16:9', aspect: 16 / 9 },
    { name: 'the wide row stage', aspect: WIDE },
  ])('brings the horizon down from the top of the frame on $name, the boat staying in view', ({ aspect }) => {
    const before = target(aspect, false, 'side');
    const after = target(aspect, true, 'side');
    expect(Array.from(after.position)).toEqual(Array.from(before.position));
    const was = lookHorizonY(before, aspect);
    const waterline = boatBand(after, aspect).waterline;
    if (was <= FRAMED_HORIZON_NDC) expect(Array.from(after.lookAt)).toEqual(Array.from(before.lookAt));
    else if (waterline > FRAMED_WATERLINE_MIN_NDC + 1e-6) expect(lookHorizonY(after, aspect)).toBeCloseTo(FRAMED_HORIZON_NDC, 3);
    else expect(waterline).toBeCloseTo(FRAMED_WATERLINE_MIN_NDC, 3);
    const band = boatBand(after, aspect);
    expect(band.lo).toBeGreaterThan(-0.95);
    expect(band.hi).toBeLessThan(0.95);
  });

  it('on narrow water, where the side camera comes in close, still lifts the horizon off the top', () => {
    const edges = { left: 8, right: 8 };
    const at = (framing: boolean) =>
      cameraTarget({ boat: vec3(), tangent: TANGENT, velocityMps: 0, view: 'side', bendSign: 0, aspect: WIDE, waterEdges: edges, framing }, createRigTarget());
    expect(lookHorizonY(at(true), WIDE)).toBeLessThan(lookHorizonY(at(false), WIDE));
    const band = boatBand(at(true), WIDE);
    if (band.waterline > FRAMED_WATERLINE_MIN_NDC + 1e-6) expect(lookHorizonY(at(true), WIDE)).toBeCloseTo(FRAMED_HORIZON_NDC, 3);
    else expect(band.waterline).toBeCloseTo(FRAMED_WATERLINE_MIN_NDC, 3);
    // The whole boat, blades included, stays in the stage.
    expect(band.lo).toBeGreaterThan(-0.95);
    expect(band.hi).toBeLessThan(0.95);
    // Lower in proportion, never into the swell.
    expect(at(true).position[1]).toBeLessThan(at(false).position[1]!);
    expect(at(true).position[1]).toBeGreaterThanOrEqual(FRAMED_SIDE_MIN_UP_METRES);
  });

  it('law: the side camera\'s height is monotone in its distance out, between the floor and the open-water height', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 30, noNaN: true }), fc.double({ min: 0, max: 30, noNaN: true }), (a, b) => {
        const [lo, hi] = a < b ? [a, b] : [b, a];
        expect(framedSideUpMetres(lo)).toBeLessThanOrEqual(framedSideUpMetres(hi));
        expect(framedSideUpMetres(-hi)).toBe(framedSideUpMetres(hi));
        expect(framedSideUpMetres(hi)).toBeGreaterThanOrEqual(FRAMED_SIDE_MIN_UP_METRES);
        expect(framedSideUpMetres(hi)).toBeLessThanOrEqual(2.2);
      }),
    );
  });

  it('changes nothing in the side view with the flag off', () => {
    const plain = cameraTarget({ boat: vec3(), tangent: TANGENT, velocityMps: 0, view: 'side', bendSign: 0, aspect: WIDE }, createRigTarget());
    expect(Array.from(target(WIDE, false, 'side').lookAt)).toEqual(Array.from(plain.lookAt));
  });
});
