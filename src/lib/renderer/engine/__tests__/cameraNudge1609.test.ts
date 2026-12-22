import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CAMERA_MIN_RADIUS_METRES,
  CAMERA_VIEWS,
  DEFAULT_CAMERA_NUDGE,
  NUDGE_DISTANCE_MAX,
  NUDGE_DISTANCE_MIN,
  NUDGE_ORBIT_MAX_DEG,
  SIDE_CAMERA_BANK_MARGIN_METRES,
  cameraTarget,
  clampNudge,
  createRigTarget,
  type CameraNudge,
  type CameraView,
  type RigTarget,
} from '../camera';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective, type Mat4 } from '../../math/mat4';
import { vec3, type Vec3 } from '../../math/vec3';

// #1609 — camera nudges: closer/further and an orbit, per view.

const WIDE = 1212 / 511;
const TANGENT = vec3(0, 0, 1);
const BOAT = vec3(0, 0, 0);
const OPEN_WATER = { left: 40, right: 40 };
/** `BOAT_FOOTPRINT` (ghostOverlays.ts): bow, stern, blade tips, head. */
const FOOTPRINT: readonly (readonly [number, number, number])[] = [
  [0, 0, 4.1], [0, 0, -4.1], [2.9, 0, 1.4], [-2.9, 0, 1.4], [2.9, 0, -1.4], [-2.9, 0, -1.4], [0, 1.15, 0],
];

const target = (view: CameraView, nudge?: CameraNudge, waterEdges = OPEN_WATER): RigTarget =>
  cameraTarget(
    { boat: BOAT, tangent: TANGENT, velocityMps: 0, view, bendSign: 0, aspect: WIDE, waterEdges, ...(nudge ? { nudge } : {}) },
    createRigTarget(),
  );

const viewProj = (cam: RigTarget): Mat4 =>
  mat4Multiply(mat4(), mat4Perspective(mat4(), (cam.fov * Math.PI) / 180, WIDE, 0.1, 5000), mat4LookAt(mat4(), cam.position, cam.lookAt, vec3(0, 1, 0)));

const ndc = (m: Mat4, [x, y, z]: readonly [number, number, number]): [number, number] | null => {
  const cx = (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
  const cy = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
  const cw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0);
  return cw > 1e-6 ? [cx / cw, cy / cw] : null;
};

const c = (v: Vec3, i: 0 | 1 | 2): number => v[i] ?? 0;
const EXTREMES: CameraNudge[] = [
  { distance: NUDGE_DISTANCE_MIN, orbitDeg: -NUDGE_ORBIT_MAX_DEG },
  { distance: NUDGE_DISTANCE_MIN, orbitDeg: NUDGE_ORBIT_MAX_DEG },
  { distance: NUDGE_DISTANCE_MAX, orbitDeg: -NUDGE_ORBIT_MAX_DEG },
  { distance: NUDGE_DISTANCE_MAX, orbitDeg: NUDGE_ORBIT_MAX_DEG },
];

describe('#1609 FR1/FR5 — clamps', () => {
  it('holds distance to 0.6..1.8 and orbit to ±60°', () => {
    expect(clampNudge('chase', { distance: 5, orbitDeg: 200 })).toEqual({ distance: NUDGE_DISTANCE_MAX, orbitDeg: NUDGE_ORBIT_MAX_DEG });
    expect(clampNudge('chase', { distance: 0.1, orbitDeg: -200 })).toEqual({ distance: NUDGE_DISTANCE_MIN, orbitDeg: -NUDGE_ORBIT_MAX_DEG });
    expect(clampNudge('high', { distance: Number.NaN, orbitDeg: Number.POSITIVE_INFINITY })).toEqual(DEFAULT_CAMERA_NUDGE);
  });

  it('gives bow no orbit and the cockpit no nudge', () => {
    expect(clampNudge('bow', { distance: 1.4, orbitDeg: 30 })).toEqual({ distance: 1.4, orbitDeg: 0 });
    expect(clampNudge('cockpit', { distance: 1.4, orbitDeg: 30 })).toEqual(DEFAULT_CAMERA_NUDGE);
    const cockpit = target('cockpit', { distance: 1.8, orbitDeg: 60 });
    expect(Array.from(cockpit.position)).toEqual(Array.from(target('cockpit').position));
  });

  it("the default nudge is today's framing, view by view", () => {
    for (const view of CAMERA_VIEWS) {
      expect(Array.from(target(view, DEFAULT_CAMERA_NUDGE).position)).toEqual(Array.from(target(view).position));
    }
  });

  it('closer is closer and further is further, and the look-at does not move', () => {
    const base = target('chase');
    const near = target('chase', { distance: 0.6, orbitDeg: 0 });
    const far = target('chase', { distance: 1.8, orbitDeg: 0 });
    const dist = (t: RigTarget) => Math.hypot(c(t.position, 0), c(t.position, 1), c(t.position, 2));
    expect(dist(near)).toBeLessThan(dist(base));
    expect(dist(far)).toBeGreaterThan(dist(base));
    expect(Array.from(near.lookAt)).toEqual(Array.from(base.lookAt));
  });

  it('a positive orbit swings the camera to one side, a negative to the other', () => {
    const left = target('chase', { distance: 1, orbitDeg: 30 });
    const right = target('chase', { distance: 1, orbitDeg: -30 });
    expect(Math.sign(c(left.position, 0))).toBe(-Math.sign(c(right.position, 0)));
  });
});

describe('#1609 FR4 — never in the boat or the bank', () => {
  it('law: the eye stays outside the boat and inside the water, for any view and nudge', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(...CAMERA_VIEWS.filter((v) => v !== 'cockpit')),
        fc.double({ min: 0, max: 3, noNaN: true }),
        fc.double({ min: -120, max: 120, noNaN: true }),
        fc.double({ min: 6, max: 60, noNaN: true }),
        fc.double({ min: 6, max: 60, noNaN: true }),
        (view, distance, orbitDeg, left, right) => {
          const t = target(view, { distance, orbitDeg }, { left, right });
          expect(Math.hypot(c(t.position, 0), c(t.position, 2))).toBeGreaterThanOrEqual(CAMERA_MIN_RADIUS_METRES - 1e-6);
          // TANGENT +z: +perp ("right") is world -x.
          const lateral = -c(t.position, 0);
          expect(lateral).toBeLessThanOrEqual(right - SIDE_CAMERA_BANK_MARGIN_METRES + 1e-6);
          expect(lateral).toBeGreaterThanOrEqual(-(left - SIDE_CAMERA_BANK_MARGIN_METRES) - 1e-6);
        },
      ),
    );
  });
});

describe('#1609 AC2 — #1136 framing holds at the extremes of every view', () => {
  // Chase, side and high frame the whole boat; the stern close-up frames
  // the sculler (its blades leave the frame by design); bow looks ahead and
  // the cockpit takes no nudge.
  const framed: Record<'chase' | 'side' | 'high' | 'stern', readonly (readonly [number, number, number])[]> = {
    chase: FOOTPRINT,
    side: FOOTPRINT,
    high: FOOTPRINT,
    stern: [[0, 1.15, 0], [0, 0, 0]],
  };
  for (const [view, points] of Object.entries(framed)) {
    it.each(EXTREMES)(`${view} at distance $distance, orbit $orbitDeg°: the boat stays in frame, its waterline at the centre`, (nudge) => {
      const t = target(view as CameraView, nudge);
      const m = viewProj(t);
      for (const p of points) {
        const q = ndc(m, p);
        expect(q, `${view} point ${p.join(',')} behind the camera`).not.toBeNull();
        expect(Math.abs(q![0])).toBeLessThanOrEqual(1);
        expect(Math.abs(q![1])).toBeLessThanOrEqual(1);
      }
      // #937 — the look-at (hull waterline) projects to the clear rect's centre.
      const centre = ndc(m, [c(t.lookAt, 0), c(t.lookAt, 1), c(t.lookAt, 2)])!;
      expect(Math.abs(centre[0])).toBeLessThan(1e-6);
      expect(Math.abs(centre[1])).toBeLessThan(1e-6);
    });
  }
});
