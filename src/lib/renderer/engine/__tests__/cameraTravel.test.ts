import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { RouteCurve } from '../../math/curve';
import { vec3, type Vec3 } from '../../math/vec3';
import { createPlacement, placeBoat } from '../characterPlacement';
import type { RideFrame } from '../rideFrame';
import { bendSignFromTangents, cameraTarget, createRigTarget, CAMERA_VIEWS, type CameraView } from '../camera';
import { bendAheadProgress, orientWaterEdges, startCameraSample } from '../cameraTravel';

// Camera views on a reversed route frame the boat the same way they do on
// the forward route: the chase sits astern of the way the boat travels, the
// bow looks where it is going, the side camera keeps the outside of a bend.

const straight = (): RouteCurve => new RouteCurve([vec3(0, 0, 0), vec3(0, 0, -200)], false);
/** A quarter bend: 100 m down −z, then 100 m along +x. */
const bend = (): RouteCurve => {
  const pts: Vec3[] = [];
  for (let i = 0; i <= 20; i += 1) pts.push(vec3(0, 0, -i * 5));
  for (let a = 1; a <= 20; a += 1) {
    const t = (a / 20) * (Math.PI / 2);
    pts.push(vec3(40 - 40 * Math.cos(t), 0, -100 - 40 * Math.sin(t)));
  }
  for (let i = 1; i <= 20; i += 1) pts.push(vec3(40 + i * 5, 0, -140));
  return new RouteCurve(pts, false);
};

const frame = (patch: Partial<RideFrame> = {}): RideFrame => ({
  paceSPer500: 120,
  distanceMeters: 50,
  cadence: 24,
  isPlaying: true,
  holdBoat: false,
  finished: false,
  intensityFactor: 1,
  elapsedSeconds: 10,
  ghost: null,
  ...patch,
});

const dot = (a: Vec3, bx: number, bz: number): number => a[0]! * bx + a[2]! * bz;

/** Travel direction from two placements a metre apart. */
const measuredTravel = (curve: RouteCurve, total: number, f: Partial<RideFrame>, reversible = false): [number, number] => {
  const a = placeBoat(createPlacement(), curve, frame(f), total, total, 0, { reversible });
  const ax = a.world[0]!;
  const az = a.world[2]!;
  const b = placeBoat(createPlacement(), curve, frame({ ...f, distanceMeters: (f.distanceMeters ?? 50) + 1 }), total, total, 0, { reversible });
  const dx = b.world[0]! - ax;
  const dz = b.world[2]! - az;
  const len = Math.hypot(dx, dz) || 1;
  return [dx / len, dz / len];
};

describe('placeBoat travel tangent', () => {
  it('points down the route on a forward row', () => {
    const p = placeBoat(createPlacement(), straight(), frame(), 200, 200);
    expect(p.travel[0]).toBeCloseTo(0, 6);
    expect(p.travel[2]).toBeCloseTo(-1, 6);
  });

  it('points back up the route on a reverse start', () => {
    const p = placeBoat(createPlacement(), straight(), frame({ startDirection: -1 }), 200, 200);
    expect(p.travel[2]).toBeCloseTo(1, 6);
    const [tx, tz] = measuredTravel(straight(), 200, { startDirection: -1 });
    expect(dot(p.travel, tx, tz)).toBeGreaterThan(0.99);
  });

  it('points back up the route during a reverse start countdown', () => {
    const p = placeBoat(createPlacement(), straight(), frame({ startDirection: -1, holdBoat: true }), 200, 200);
    expect(p.travel[2]).toBeCloseTo(1, 6);
  });

  it('follows the loop round the buoy in a turnaround basin', () => {
    // 200 m route, then into the finish basin: the travel tangent swings
    // with the boat rather than jumping at the basin exit.
    for (const d of [205, 215, 225]) {
      const p = placeBoat(createPlacement(), straight(), frame({ distanceMeters: d }), 200, 200, 0, { reversible: true });
      const [tx, tz] = measuredTravel(straight(), 200, { distanceMeters: d }, true);
      expect(Math.hypot(p.travel[0]!, p.travel[2]!)).toBeCloseTo(1, 6);
      expect(dot(p.travel, tx, tz)).toBeGreaterThan(0.95);
    }
  });

  it('matches the measured travel anywhere on forward, reverse and turnaround rows (property)', () => {
    fc.assert(
      fc.property(
        fc.double({ min: 5, max: 190, noNaN: true }),
        fc.constantFrom<1 | -1>(1, -1),
        (d, dir) => {
          const f = { distanceMeters: d, ...(dir === -1 ? { startDirection: -1 as const } : {}) };
          const p = placeBoat(createPlacement(), bend(), frame(f), bend().lengthMeters, 0);
          const [tx, tz] = measuredTravel(bend(), bend().lengthMeters, f);
          return dot(p.travel, tx, tz) > 0.98;
        },
      ),
    );
  });
});

describe('camera views on a reversed route', () => {
  const viewTarget = (view: CameraView, dir: 1 | -1, d = 60) => {
    const curve = straight();
    const f = frame({ distanceMeters: d, ...(dir === -1 ? { startDirection: -1 as const } : {}) });
    const p = placeBoat(createPlacement(), curve, f, 200, 200);
    return {
      p,
      t: cameraTarget({ boat: p.world, tangent: p.travel, velocityMps: 4, view, bendSign: 0, aspect: 16 / 9 }, createRigTarget()),
    };
  };

  it.each(CAMERA_VIEWS.filter((v) => v !== 'side'))('%s frames the boat the same way in both directions', (view) => {
    const fwd = viewTarget(view, 1);
    const rev = viewTarget(view, -1);
    // Eye and look-at, expressed along the travel direction and up, match.
    const along = (v: Vec3, p: typeof fwd.p) => (v[0]! - p.world[0]!) * p.travel[0]! + (v[2]! - p.world[2]!) * p.travel[2]!;
    // Float32 world positions: millimetre agreement.
    expect(along(rev.t.position, rev.p)).toBeCloseTo(along(fwd.t.position, fwd.p), 3);
    expect(along(rev.t.lookAt, rev.p)).toBeCloseTo(along(fwd.t.lookAt, fwd.p), 3);
    expect(rev.t.position[1]! - rev.p.world[1]!).toBeCloseTo(fwd.t.position[1]! - fwd.p.world[1]!, 3);
    expect(rev.t.fov).toBeCloseTo(fwd.t.fov, 6);
  });

  it('chase sits astern of the boat on a reverse row', () => {
    const { p, t } = viewTarget('chase', -1);
    // Rowing back up the route (+z): the eye is behind the boat along that.
    expect((t.position[2]! - p.world[2]!) * p.travel[2]!).toBeLessThan(0);
  });

  it('side keeps the outside of a bend whichever way it is rowed', () => {
    const curve = bend();
    const L = curve.lengthMeters;
    const sideEye = (dir: 1 | -1): Vec3 => {
      // The same physical spot, just before the bend in each direction.
      const d = dir === 1 ? 95 : L - 95;
      const f = frame({ distanceMeters: d, ...(dir === -1 ? { startDirection: -1 as const } : {}) });
      const p = placeBoat(createPlacement(), curve, f, L, L);
      const ahead = curve.sample(bendAheadProgress(p.progress, p.direction, L, false));
      const aheadTangent = vec3(ahead.tangent[0]! * p.direction, 0, ahead.tangent[2]! * p.direction);
      const sign = bendSignFromTangents(p.travel, aheadTangent, 1);
      const t = cameraTarget({ boat: p.world, tangent: p.travel, velocityMps: 4, view: 'side', bendSign: sign }, createRigTarget());
      return vec3(t.position[0]! - p.world[0]!, 0, t.position[2]! - p.world[2]!);
    };
    const fwd = sideEye(1);
    const rev = sideEye(-1);
    expect(Math.sign(fwd[0]!)).toBe(Math.sign(rev[0]!));
    expect(Math.abs(fwd[0]!)).toBeGreaterThan(1);
  });
});

describe('bendAheadProgress', () => {
  it('looks 30 m ahead in the travel direction', () => {
    expect(bendAheadProgress(0.5, 1, 300, false)).toBeCloseTo(0.6, 9);
    expect(bendAheadProgress(0.5, -1, 300, false)).toBeCloseTo(0.4, 9);
  });
  it('stays on the route at either end', () => {
    expect(bendAheadProgress(0.95, 1, 300, false)).toBe(1);
    expect(bendAheadProgress(0.05, -1, 300, false)).toBe(0);
  });
  it('wraps on a closed loop', () => {
    expect(bendAheadProgress(0.95, 1, 300, true)).toBeCloseTo(0.05, 9);
    expect(bendAheadProgress(0.05, -1, 300, true)).toBeCloseTo(0.95, 9);
  });
  it('returns the progress on a zero-length route', () => {
    expect(bendAheadProgress(0.3, -1, 0, false)).toBe(0.3);
  });
});

describe('orientWaterEdges', () => {
  it('keeps the edges on a forward row', () => {
    const e = { left: 3, right: 9 };
    orientWaterEdges(e, 1);
    expect(e).toEqual({ left: 3, right: 9 });
  });
  it('swaps left and right when the boat travels against the route', () => {
    const e = { left: 3, right: 9 };
    orientWaterEdges(e, -1);
    expect(e).toEqual({ left: 9, right: 3 });
  });
});

describe('startCameraSample', () => {
  it('starts at the route start, facing down it, on a forward row', () => {
    const s = startCameraSample(straight(), 1);
    expect(s.position[2]).toBeCloseTo(0, 6);
    expect(s.tangent[2]).toBeCloseTo(-1, 6);
  });
  it('starts at the route end, facing back up it, on a reverse row', () => {
    const s = startCameraSample(straight(), -1);
    expect(s.position[2]).toBeCloseTo(-200, 6);
    expect(s.tangent[2]).toBeCloseTo(1, 6);
  });
});
