import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  ASPECT_BLEND_SECONDS,
  BASE_FOV,
  MAX_FOV_V,
  MIN_FOV_V,
  PUSH_ZOOM_MAX_DEG,
  SIDE_CAMERA_BANK_MARGIN_METRES,
  SIDE_CAMERA_OFFSET_METRES,
  SIDE_CAMERA_UP_METRES,
  TARGET_FOV_H,
  cameraTarget,
  chaseBackMetres,
  createCameraRig,
  createRigTarget,
  horizontalFov,
  portraitFov,
  pushZoomDeg,
  rideFovV,
  sideOffsetMetres,
  stageFovV,
  stepCameraRig,
  verticalFovForHorizontal,
  type CameraRigState,
  type CameraView,
  type RigTarget,
} from '../camera';
import { mat4, mat4LookAt, mat4Multiply, mat4Perspective, type Mat4 } from '../../math/mat4';
import { vec3, type Vec3 } from '../../math/vec3';

// #1186 RV2-10 — the field of view is set horizontally (75°) and derived per
// aspect; the speed zoom marks a push, not cruising; the chase distance keeps
// the boat at 15-20% of the stage; the side camera stays over the water.

/** A Vec3 component (Float32Array reads are `number | undefined` under strict). */
const c = (v: Vec3, i: 0 | 1 | 2): number => v[i] ?? 0;

const DT = 1 / 60;
const WIDE = 1212 / 511; // the row stage at a 1280 x 720 window
// Heading +z, so the boat's own frame (bow +z, `ghostOverlays.ts`) is world.
const TANGENT = vec3(0, 0, 1);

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

interface Drive {
  z: number;
  speed: number;
  aspect?: number;
  view?: CameraView;
  reducedMotion?: boolean;
  snap?: boolean;
  waterEdges?: { left: number; right: number };
}

const step = (rig: CameraRigState, d: Drive): RigTarget =>
  stepCameraRig(rig, {
    boat: vec3(0, 0, d.z),
    tangent: TANGENT,
    velocityMps: d.speed,
    view: d.view ?? 'chase',
    bendSign: 0,
    dt: DT,
    aspect: d.aspect ?? WIDE,
    ...(d.reducedMotion !== undefined ? { reducedMotion: d.reducedMotion } : {}),
    ...(d.snap !== undefined ? { snap: d.snap } : {}),
    ...(d.waterEdges !== undefined ? { waterEdges: d.waterEdges } : {}),
  });

/** Row a speed profile; `speedAt(t)` in m/s. Returns the boat's z afterwards. */
const row = (rig: CameraRigState, z0: number, seconds: number, speedAt: (t: number) => number, aspect = WIDE) => {
  let z = z0;
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames; i += 1) {
    const speed = speedAt(i * DT);
    z += speed * DT;
    step(rig, { z, speed, aspect });
  }
  return z;
};

const viewProjOf = (cam: RigTarget, aspect: number): Mat4 => {
  const view = mat4LookAt(mat4(), cam.position, cam.lookAt, vec3(0, 1, 0));
  const proj = mat4Perspective(mat4(), (cam.fov * Math.PI) / 180, aspect, 0.1, 5000);
  return mat4Multiply(mat4(), proj, view);
};

/** NDC of a world point (column-major `m`), or null behind the camera. */
const ndc = (m: Mat4, p: readonly number[]): [number, number] | null => {
  const [x = 0, y = 0, z = 0] = p;
  const cx = (m[0] ?? 0) * x + (m[4] ?? 0) * y + (m[8] ?? 0) * z + (m[12] ?? 0);
  const cy = (m[1] ?? 0) * x + (m[5] ?? 0) * y + (m[9] ?? 0) * z + (m[13] ?? 0);
  const cw = (m[3] ?? 0) * x + (m[7] ?? 0) * y + (m[11] ?? 0) * z + (m[15] ?? 0);
  return cw > 1e-6 ? [cx / cw, cy / cw] : null;
};

/** Share of the frame height the boat with oars spans. */
const boatHeightShare = (cam: RigTarget, boat: Vec3, aspect: number): number => {
  const m = viewProjOf(cam, aspect);
  let lo = Infinity;
  let hi = -Infinity;
  for (const [x, y, z] of BOAT_FOOTPRINT) {
    const p = ndc(m, [c(boat, 0) + x, c(boat, 1) + y, c(boat, 2) + z]);
    if (!p) throw new Error('boat point behind the camera');
    lo = Math.min(lo, p[1]);
    hi = Math.max(hi, p[1]);
  }
  return (hi - lo) / 2;
};

describe('#1186 FR1 — field of view set horizontally', () => {
  it('Scenario: Wide stage — 1212x511 at 4.2 m/s gives fovH 75 (+/-2) and fovV in 32-58', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 4.2 });
    row(rig, 0, 20, () => 4.2);
    expect(rig.applied.fovH).toBeGreaterThanOrEqual(TARGET_FOV_H - 2);
    expect(rig.applied.fovH).toBeLessThanOrEqual(TARGET_FOV_H + 2);
    expect(rig.applied.fov).toBeGreaterThanOrEqual(MIN_FOV_V);
    expect(rig.applied.fov).toBeLessThanOrEqual(MAX_FOV_V);
  });

  it.each([
    { name: '2.37 (1212 x 511)', aspect: WIDE, fovV: 36, tol: 1 },
    { name: '1.78 (16:9 fullscreen)', aspect: 16 / 9, fovV: 47, tol: 1 },
    { name: '1.33 (iPad landscape), clamped', aspect: 4 / 3, fovV: 58, tol: 1e-9 },
  ])('test case: aspect $name -> fovV about $fovV', ({ aspect, fovV, tol }) => {
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, aspect });
    expect(Math.abs(cam.fov - fovV)).toBeLessThanOrEqual(tol);
  });

  it('test case: phone portrait (0.46) keeps the portrait widening', () => {
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, aspect: 0.46 });
    expect(cam.fov).toBeCloseTo(portraitFov(BASE_FOV, 0.46), 9);
  });

  it('edge case: an ultra-wide monitor (3.5) floors fovV at 32 and lets fovH grow', () => {
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, aspect: 3.5 });
    expect(cam.fov).toBe(MIN_FOV_V);
    expect(cam.fovH).toBeGreaterThan(TARGET_FOV_H);
  });

  it('test case 5: a resize from 2.37 to 1.33 mid-row eases over 0.5 s, with no jump', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 4.2 });
    let z = row(rig, 0, 5, () => 4.2);
    const fovs: number[] = [rig.applied.fov];
    const backs: number[] = [z - c(rig.applied.position, 2)];
    for (let t = 0; t < ASPECT_BLEND_SECONDS + 0.2; t += DT) {
      z += 4.2 * DT;
      step(rig, { z, speed: 4.2, aspect: 4 / 3 });
      fovs.push(rig.applied.fov);
      backs.push(z - c(rig.applied.position, 2));
    }
    // 22° over 0.5 s with a smoothstep peaks near 1.1° a frame; a cut is 22°.
    for (let i = 1; i < fovs.length; i += 1) {
      expect(Math.abs((fovs[i] ?? 0) - (fovs[i - 1] ?? 0))).toBeLessThan(1.5);
      expect(Math.abs((backs[i] ?? 0) - (backs[i - 1] ?? 0))).toBeLessThan(0.5);
    }
    // Still moving a quarter of the way in; there by the end of the blend.
    expect(fovs[Math.round(0.125 / DT)]).toBeLessThan(50);
    expect(fovs[Math.ceil(ASPECT_BLEND_SECONDS / DT) + 1]).toBeCloseTo(58, 6);
  });

  it('reports fovH and fovV that agree with the stage aspect (FR5)', () => {
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, aspect: 16 / 9 });
    expect(cam.fovV).toBeCloseTo(cam.fov, 9);
    expect(cam.fovH).toBeCloseTo(horizontalFov(cam.fov, 16 / 9), 9);
  });

  it('holds the rule across the whole canvas under HUD insets, and projects for the clear stage', () => {
    // A 16:9 canvas whose HUD leaves a 2.37:1 clear stage: the canvas still
    // sees 75° across; the projection's angle spans only the stage.
    const rig = createCameraRig();
    const cam = stepCameraRig(rig, {
      boat: vec3(),
      tangent: TANGENT,
      velocityMps: 0,
      view: 'chase',
      bendSign: 0,
      dt: DT,
      aspect: 16 / 9,
      stageAspect: WIDE,
    });
    expect(cam.fovH).toBeCloseTo(TARGET_FOV_H, 6);
    expect(cam.fovV).toBeCloseTo(verticalFovForHorizontal(TARGET_FOV_H, 16 / 9), 6);
    expect(cam.fov).toBeCloseTo(stageFovV(cam.fovV, 16 / 9, WIDE), 6);
    expect(cam.fov).toBeLessThan(cam.fovV);
  });

  it('law: any landscape aspect keeps fovV in [32, 58], and fovH at 75 wherever it is unclamped', () => {
    fc.assert(
      fc.property(fc.double({ min: 1, max: 6, noNaN: true }), (aspect) => {
        const v = rideFovV(0, aspect);
        expect(v).toBeGreaterThanOrEqual(MIN_FOV_V);
        expect(v).toBeLessThanOrEqual(MAX_FOV_V);
        if (v > MIN_FOV_V && v < MAX_FOV_V) expect(horizontalFov(v, aspect)).toBeCloseTo(TARGET_FOV_H, 6);
      }),
    );
  });

  it('the high and bow views follow the same horizontal rule', () => {
    for (const view of ['high', 'bow'] as const) {
      const rig = createCameraRig();
      const cam = step(rig, { z: 0, speed: 0, view });
      expect(cam.fovH).toBeCloseTo(TARGET_FOV_H, 6);
    }
  });
});

describe('#1186 FR2 — the speed zoom marks a push', () => {
  it('stays shut while cruising, even at a steady 2:00 pace', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 0 });
    // Pull away from rest over 10 s, then 80 s steady: the average catches up.
    row(rig, 0, 90, (t) => Math.min(4.2, 0.42 * t));
    expect(rig.applied.fovH).toBeCloseTo(TARGET_FOV_H, 1);
  });

  it('does not read pulling away from rest as a push', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 0 });
    let z = 0;
    let widest = 0;
    for (let i = 0; i < Math.round(70 / DT); i += 1) {
      const speed = Math.min(4.2, 0.42 * i * DT);
      z += speed * DT;
      step(rig, { z, speed });
      widest = Math.max(widest, rig.applied.fovH);
    }
    expect(widest - TARGET_FOV_H).toBeLessThan(0.5);
  });

  it('opens by no more than 4° on a push above the rolling minute, then closes as the average catches up', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 4.2 });
    let z = row(rig, 0, 60, () => 4.2);
    z = row(rig, z, 8, () => 5.2);
    const pushed = rig.applied.fovH - TARGET_FOV_H;
    expect(pushed).toBeGreaterThan(2);
    expect(pushed).toBeLessThanOrEqual(PUSH_ZOOM_MAX_DEG + 1e-9);
    row(rig, z, 120, () => 5.2);
    expect(rig.applied.fovH).toBeCloseTo(TARGET_FOV_H, 1);
  });

  it('does not open when easing off below the average', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 4.5 });
    const z = row(rig, 0, 30, () => 4.5);
    row(rig, z, 10, () => 3.5);
    expect(rig.applied.fovH).toBeCloseTo(TARGET_FOV_H, 6);
  });

  it('is off under prefers-reduced-motion', () => {
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 3, reducedMotion: true });
    let z = 0;
    for (let i = 0; i < 600; i += 1) {
      z += 6 * DT;
      step(rig, { z, speed: 6, reducedMotion: true });
    }
    expect(rig.applied.fovH).toBeCloseTo(TARGET_FOV_H, 9);
  });

  it('law: the push zoom is in [0, 4] degrees and zero at or under the average', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 30, noNaN: true }), fc.double({ min: 0, max: 30, noNaN: true }), (speed, avg) => {
        const z = pushZoomDeg(speed, avg);
        expect(z).toBeGreaterThanOrEqual(0);
        expect(z).toBeLessThanOrEqual(PUSH_ZOOM_MAX_DEG);
        if (speed <= avg) expect(z).toBe(0);
      }),
    );
  });
});

describe('#1186 FR3 — Scenario: Boat is readable', () => {
  it.each([
    { name: '2.37', aspect: WIDE },
    { name: '16:9', aspect: 16 / 9 },
    { name: '4:3', aspect: 4 / 3 },
  ])('the boat with oars spans 15-20% of frame height in the chase view at $name, at rest and at 4.2 m/s', ({ aspect }) => {
    const rest = createCameraRig();
    const atRest = step(rest, { z: 0, speed: 0, aspect });
    const restShare = boatHeightShare(atRest, vec3(0, 0, 0), aspect);
    expect(restShare).toBeGreaterThanOrEqual(0.15);
    expect(restShare).toBeLessThanOrEqual(0.2);

    const moving = createCameraRig();
    step(moving, { z: 0, speed: 4.2, aspect });
    const z = row(moving, 0, 20, () => 4.2, aspect);
    const share = boatHeightShare(moving.applied, vec3(0, 0, z), aspect);
    expect(share).toBeGreaterThanOrEqual(0.15);
    expect(share).toBeLessThanOrEqual(0.2);
  });

  it('frames the distance from the zoom-free FOV, so a push widens the view instead of dollying', () => {
    expect(chaseBackMetres(36)).toBeGreaterThan(chaseBackMetres(58));
    const rig = createCameraRig();
    step(rig, { z: 0, speed: 4.2 });
    let z = row(rig, 0, 60, () => 4.2);
    const cruising = z - c(rig.applied.position, 2);
    z = row(rig, z, 8, () => 4.2);
    expect(z - c(rig.applied.position, 2)).toBeCloseTo(cruising, 2);
  });

  it('keeps the compact chase offset on a portrait canvas', () => {
    const target = cameraTarget(
      { boat: vec3(), tangent: TANGENT, velocityMps: 0, view: 'chase', bendSign: 0, aspect: 0.46 },
      createRigTarget(),
    );
    expect(target.position[2]).toBeCloseTo(-7, 5);
    expect(target.position[1]).toBeCloseTo(2.6, 5);
  });
});

describe('#1186 — Scenario: Verticals stay vertical enough', () => {
  const leanAtEdge = (cam: RigTarget, aspect: number, side: 1 | -1): number => {
    const m = viewProjOf(cam, aspect);
    const eye = cam.position;
    const fwd = Math.atan2(c(cam.lookAt, 0) - c(eye, 0), c(cam.lookAt, 2) - c(eye, 2));
    // Sweep yaw outwards until a post 15 m from the camera reaches the edge.
    for (let a = 0; a < Math.PI / 2; a += 0.0005) {
      const yaw = fwd + side * a;
      const base = [c(eye, 0) + 15 * Math.sin(yaw), 0, c(eye, 2) + 15 * Math.cos(yaw)];
      const b = ndc(m, base);
      if (!b || Math.abs(b[0]) < 0.97) continue;
      const t = ndc(m, [base[0] ?? 0, 3, base[2] ?? 0]);
      if (!t) throw new Error('post top behind the camera');
      const dx = (t[0] - b[0]) * aspect;
      const dy = t[1] - b[1];
      return (Math.abs(Math.atan2(dx, dy)) * 180) / Math.PI;
    }
    throw new Error('post never reached the frame edge');
  };

  it('a post 15 m from the camera at the frame edge leans at most 8° (1212x511, at rest and rowing)', () => {
    const rest = createCameraRig();
    const atRest = step(rest, { z: 0, speed: 0 });
    const moving = createCameraRig();
    step(moving, { z: 0, speed: 4.2 });
    row(moving, 0, 20, () => 4.2);
    for (const cam of [atRest, moving.applied]) {
      for (const side of [1, -1] as const) expect(leanAtEdge(cam, WIDE, side)).toBeLessThanOrEqual(8);
    }
  });
});

describe('#1186 FR4 — side camera over the water', () => {
  it('sits 2.2 m up and 12 m out on open water', () => {
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, view: 'side', waterEdges: { left: 30, right: 30 } });
    expect(c(cam.position, 1)).toBeCloseTo(SIDE_CAMERA_UP_METRES, 5);
    expect(Math.hypot(c(cam.position, 0), c(cam.position, 2))).toBeCloseTo(SIDE_CAMERA_OFFSET_METRES, 5);
  });

  it('pulls in from a near bank, and crosses to the wider side when the near one is too tight', () => {
    expect(sideOffsetMetres(1, { left: 30, right: 9 })).toBeCloseTo(9 - SIDE_CAMERA_BANK_MARGIN_METRES, 9);
    expect(sideOffsetMetres(1, { left: 30, right: 5 })).toBeCloseTo(-SIDE_CAMERA_OFFSET_METRES, 9);
    expect(sideOffsetMetres(-1, { left: 6, right: 4 })).toBeCloseTo(-(6 - SIDE_CAMERA_BANK_MARGIN_METRES), 9);
    expect(sideOffsetMetres(1, undefined)).toBe(SIDE_CAMERA_OFFSET_METRES);
  });

  it('law: never places the camera inside the bank', () => {
    fc.assert(
      fc.property(
        fc.constantFrom(-1, 1),
        fc.double({ min: 0, max: 80, noNaN: true }),
        fc.double({ min: 0, max: 80, noNaN: true }),
        (sign, left, right) => {
          const o = sideOffsetMetres(sign, { left, right });
          const edge = o >= 0 ? right : left;
          expect(Math.abs(o)).toBeLessThanOrEqual(Math.max(0, edge - SIDE_CAMERA_BANK_MARGIN_METRES) + 1e-9);
        },
      ),
    );
  });

  it('the near bank fills at most 10% of the frame height (it is behind the camera)', () => {
    const edges = { left: 25, right: 14 };
    const rig = createCameraRig();
    const cam = step(rig, { z: 0, speed: 0, view: 'side', waterEdges: edges });
    const m = viewProjOf(cam, WIDE);
    // TANGENT is +z: the rig's +perp ("right") side is world -x.
    const bankX = c(cam.position, 0) < 0 ? -edges.right : edges.left;
    let lo = Infinity;
    let hi = -Infinity;
    for (let z = -300; z <= 300; z += 2) {
      for (const y of [0, 2]) {
        const p = ndc(m, [bankX, y, z]);
        if (!p || Math.abs(p[0]) > 1 || Math.abs(p[1]) > 1) continue;
        lo = Math.min(lo, p[1]);
        hi = Math.max(hi, p[1]);
      }
    }
    const share = hi > lo ? (hi - lo) / 2 : 0;
    expect(share).toBeLessThanOrEqual(0.1);
  });
});
