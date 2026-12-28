import { describe, expect, it } from 'vitest';
import {
  BASE_FOV,
  CEILING_CLEARANCE_METRES,
  FOV_MAX_RATE_DEG_PER_S,
  POSITION_TAU,
  STERN_CAMERA_BACK_METRES,
  STERN_CAMERA_FOV,
  VIEW_BLEND_SECONDS,
  CHASE_PITCH_RATIO,
  bendSignFromTangents,
  chaseBackMetres,
  rideFovV,
  createCameraRig,
  portraitFov,
  stepCameraRig,
  type CameraView,
} from '../camera';
import { vec3 } from '../../math/vec3';

// #735 VP-17 — the ride camera follows the rig target through damping and a
// filtered FOV instead of being written straight from the boat each frame.

const DT = 1 / 60;
const tangent = vec3(1, 0, 0);
// #1186 — on the 16:9 canvas these drive, the chase frames for the
// horizontal-rule FOV (about 47° up) and sits back to match.
const FOV_16_9 = rideFovV(0, 16 / 9);
const BACK = chaseBackMetres(FOV_16_9);

interface Drive {
  x: number;
  speed: number;
  dt?: number;
  view?: CameraView;
  aspect?: number;
  reducedMotion?: boolean;
  ceilingAt?: (x: number, z: number) => number;
}

const step = (rig: ReturnType<typeof createCameraRig>, d: Drive) =>
  stepCameraRig(rig, {
    boat: vec3(d.x, 0, 0),
    tangent,
    velocityMps: d.speed,
    view: d.view ?? 'chase',
    bendSign: 0,
    dt: d.dt ?? DT,
    aspect: d.aspect ?? 16 / 9,
    reducedMotion: d.reducedMotion,
    ceilingAt: d.ceilingAt,
  });

/** Row at `speed` for `seconds`, returning the boat's x afterwards. */
const rowSteady = (rig: ReturnType<typeof createCameraRig>, x0: number, speed: number, seconds: number) => {
  let x = x0;
  for (let i = 0; i < Math.round(seconds / DT); i += 1) {
    x += speed * DT;
    step(rig, { x, speed });
  }
  return x;
};

describe('camera rig state (#735 VP-17)', () => {
  it('starts on the rig target rather than easing in from the origin', () => {
    const rig = createCameraRig();
    const applied = step(rig, { x: 500, speed: 0 });
    expect(applied.position[0]).toBeCloseTo(500 - BACK, 3);
    expect(applied.position[1]).toBeCloseTo(BACK * CHASE_PITCH_RATIO, 4);
    expect(applied.lookAt[0]).toBeCloseTo(500, 5);
    expect(applied.fov).toBeCloseTo(FOV_16_9, 5);
  });

  it('Scenario: a distance correction does not jolt the view', () => {
    const rig = createCameraRig();
    let x = rowSteady(rig, 0, 4, 10);
    const before = { pos: [...rig.applied.position], fov: rig.applied.fov };
    // One frame whose distance jumps 1.5 m: the raw per-frame speed spikes.
    x += 1.5;
    step(rig, { x, speed: 1.5 / DT });
    const moved = Math.hypot(
      rig.applied.position[0]! - before.pos[0]!,
      rig.applied.position[1]! - before.pos[1]!,
      rig.applied.position[2]! - before.pos[2]!,
    );
    expect(moved).toBeLessThan(0.25);
    expect(Math.abs(rig.applied.fov - before.fov)).toBeLessThan(0.1);
  });

  it('Scenario: steady rowing has steady FOV', () => {
    const rig = createCameraRig();
    let x = rowSteady(rig, 0, 4.1, 10);
    const fovs: number[] = [];
    // 20 s of the speeds measured on the live deploy: 4.09-4.19 m/s with a
    // delayed-sample spike to 5.1, 7.1 or 13.4 m/s every couple of seconds.
    const spikes = [5.1, 7.1, 13.4];
    for (let i = 0; i < 20 * 60; i += 1) {
      let speed = 4.09 + 0.1 * ((i * 7919) % 11) / 10;
      if (i % 120 === 60) speed = spikes[(i / 120) % 3 | 0]!;
      x += speed * DT;
      step(rig, { x, speed });
      fovs.push(rig.applied.fov);
    }
    for (let i = 0; i + 60 <= fovs.length; i += 1) {
      const window = fovs.slice(i, i + 60);
      expect(Math.max(...window) - Math.min(...window)).toBeLessThan(0.5);
    }
  });

  it('rate-limits FOV to 4 degrees a second', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 0 });
    let prev = rig.applied.fov;
    for (let i = 1; i < 120; i += 1) {
      step(rig, { x: i * 0.2, speed: 12 });
      expect(rig.applied.fov - prev).toBeLessThanOrEqual(FOV_MAX_RATE_DEG_PER_S * DT + 1e-9);
      prev = rig.applied.fov;
    }
    // A push from rest opens the zoom: wider than the zoom-free angle.
    expect(prev).toBeGreaterThan(FOV_16_9);
  });

  it('is frame-rate independent and clamps dt to 100 ms', () => {
    const at60 = createCameraRig();
    const at30 = createCameraRig();
    step(at60, { x: 0, speed: 0 });
    step(at30, { x: 0, speed: 0 });
    for (let i = 0; i < 60; i += 1) step(at60, { x: 10, speed: 0, dt: 1 / 60 });
    for (let i = 0; i < 30; i += 1) step(at30, { x: 10, speed: 0, dt: 1 / 30 });
    expect(at60.applied.position[0]).toBeCloseTo(at30.applied.position[0]!, 6);

    const clamped = createCameraRig();
    const reference = createCameraRig();
    step(clamped, { x: 0, speed: 0 });
    step(reference, { x: 0, speed: 0 });
    step(clamped, { x: 10, speed: 0, dt: 5 });
    step(reference, { x: 10, speed: 0, dt: 0.1 });
    expect(clamped.applied.position[0]).toBeCloseTo(reference.applied.position[0]!, 9);
  });

  it('lags a moving boat by about speed x tau, and half that with reduced motion', () => {
    // The high view: the landscape chase pulls its target in by this lag
    // (#1186 FR3), so it would hide what is measured here.
    const normal = createCameraRig();
    const reduced = createCameraRig();
    let x = 0;
    for (let i = 0; i < 600; i += 1) {
      x += 4 * DT;
      step(normal, { x, speed: 4, view: 'high' });
      step(reduced, { x, speed: 4, view: 'high', reducedMotion: true });
    }
    const lag = x - 18 - normal.applied.position[0]!;
    const lagReduced = x - 18 - reduced.applied.position[0]!;
    expect(lag).toBeCloseTo(4 * POSITION_TAU, 1);
    expect(lagReduced).toBeCloseTo(lag / 2, 1);
  });

  it('holds the landscape chase at its framed distance at speed (#1186 FR3)', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 4 });
    const x = rowSteady(rig, 0, 4, 10);
    expect(x - rig.applied.position[0]!).toBeCloseTo(BACK, 1);
  });

  it('pins FOV to the zoom-free angle under prefers-reduced-motion', () => {
    const rig = createCameraRig();
    rowSteady(rig, 0, 0, 0.1);
    for (let i = 0; i < 300; i += 1) step(rig, { x: i, speed: 6, reducedMotion: true });
    expect(rig.applied.fov).toBeCloseTo(FOV_16_9, 9);
  });

  it('widens the FOV for a portrait canvas', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 0, aspect: 0.5 });
    expect(rig.applied.fov).toBeCloseTo(portraitFov(BASE_FOV, 0.5), 6);
    expect(rig.applied.fov).toBeGreaterThan(BASE_FOV);
  });

  it('blends a view switch over 0.4 s instead of cutting', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 0 });
    const chase = [...rig.applied.position];
    step(rig, { x: 0, speed: 0, view: 'high' });
    // One frame in: still close to where the chase camera was.
    expect(Math.abs(rig.applied.position[0]! - chase[0]!)).toBeLessThan(1);
    for (let t = 0; t < VIEW_BLEND_SECONDS + 3; t += DT) step(rig, { x: 0, speed: 0, view: 'high' });
    expect(rig.applied.position[0]).toBeCloseTo(-18, 1);
    expect(rig.applied.position[1]).toBeCloseTo(9, 1);
  });

  it('keeps the damped camera under a bridge deck', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 0 });
    // The boat rows under a deck 3 m up: the camera must stay below it even
    // while it is still catching up from where it was.
    const ceilingAt = () => 3;
    for (let i = 0; i < 30; i += 1) step(rig, { x: i * 0.5, speed: 4, ceilingAt });
    expect(rig.applied.position[1]).toBeLessThanOrEqual(3 - CEILING_CLEARANCE_METRES + 1e-9);
  });

  it('jumps straight to the target when asked to snap (a seek)', () => {
    const rig = createCameraRig();
    rowSteady(rig, 0, 4, 2);
    stepCameraRig(rig, {
      boat: vec3(30, 0, 0),
      tangent,
      velocityMps: 0,
      view: 'chase',
      bendSign: 0,
      dt: DT,
      aspect: 16 / 9,
      snap: true,
    });
    expect(rig.applied.position[0]).toBeCloseTo(30 - BACK, 6);
  });

  it('snaps rather than sweeping when the boat jumps far (restart, new route)', () => {
    const rig = createCameraRig();
    rowSteady(rig, 0, 4, 2);
    step(rig, { x: 5000, speed: 0 });
    expect(rig.applied.position[0]).toBeCloseTo(5000 - BACK, 2);
  });
});

describe('bendSignFromTangents (#735 FR5)', () => {
  const ahead = (deg: number) => vec3(Math.cos((deg * Math.PI) / 180), 0, Math.sin((deg * Math.PI) / 180));

  it('puts the side camera on the outside of the bend', () => {
    // Heading +x and turning towards +z (the rig's +perp side): the outside
    // is -perp, so the sign is negative.
    expect(bendSignFromTangents(tangent, ahead(20), 0)).toBe(-1);
    expect(bendSignFromTangents(tangent, ahead(-20), 0)).toBe(1);
  });

  it('keeps its previous side on a straight or barely curved reach', () => {
    expect(bendSignFromTangents(tangent, ahead(0.2), -1)).toBe(-1);
    expect(bendSignFromTangents(tangent, ahead(-0.2), 1)).toBe(1);
    expect(bendSignFromTangents(tangent, ahead(0), 0)).toBe(0);
  });
});

describe('stern close-up (maintainer, 11 Dec)', () => {
  it('draws at the stern view\'s fixed FOV, not the speed-coupled one', () => {
    const rig = createCameraRig();
    const first = step(rig, { x: 100, speed: 4, view: 'stern' });
    expect(first.fov).toBeCloseTo(STERN_CAMERA_FOV, 5);
    expect(first.position[0]).toBeCloseTo(100 - STERN_CAMERA_BACK_METRES, 5);
    let x = 100;
    for (let i = 0; i < 120; i += 1) {
      x += 4 * DT;
      step(rig, { x, speed: 4, view: 'stern' });
    }
    expect(step(rig, { x, speed: 4, view: 'stern' }).fov).toBeCloseTo(STERN_CAMERA_FOV, 5);
  });

  it('holds the stern camera at its set distance while the boat moves, with no follow lag', () => {
    // Laptop run, 11 Dec: at demo speed the damped follow trailed the stern
    // camera to ~8.4 m behind the boat instead of 4.8 m.
    const rig = createCameraRig();
    let x = 100;
    step(rig, { x, speed: 9, view: 'stern' });
    for (let i = 0; i < 240; i += 1) {
      x += 9 * DT;
      step(rig, { x, speed: 9, view: 'stern' });
    }
    const cam = step(rig, { x, speed: 9, view: 'stern' });
    expect(x - cam.position[0]!).toBeCloseTo(STERN_CAMERA_BACK_METRES, 2);
    expect(cam.lookAt[0]).toBeCloseTo(x, 2);
  });

  it('eases into the stern FOV on a V switch, then back out', () => {
    const rig = createCameraRig();
    step(rig, { x: 0, speed: 4 });
    for (let i = 0; i < 60; i += 1) step(rig, { x: 0, speed: 4, view: 'stern' });
    expect(step(rig, { x: 0, speed: 4, view: 'stern' }).fov).toBeCloseTo(STERN_CAMERA_FOV, 3);
    const back = step(rig, { x: 0, speed: 4, view: 'chase' });
    expect(back.fov).toBeGreaterThan(STERN_CAMERA_FOV);
  });
});
