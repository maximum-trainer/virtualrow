import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import {
  BASE_FOV,
  CAMERA_VIEWS,
  COCKPIT_BOB_METRES,
  COCKPIT_EYE_HEIGHT_METRES,
  COCKPIT_LOOK_HEIGHT_METRES,
  COCKPIT_LOOK_METRES,
  cameraTarget,
  cockpitBobMetres,
  createCameraRig,
  createRigTarget,
  dampedFollowOffset,
  hiddenInCockpit,
  isCameraView,
  nextView,
  portraitFov,
  STERN_CAMERA_BACK_METRES,
  STERN_CAMERA_FOV,
  STERN_CAMERA_LOOK_HEIGHT_METRES,
  stepCameraRig,
} from '../camera';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { vec3 } from '../../math/vec3';

describe('camera rig', () => {
  it('ships the four views in the right order', () => {
    expect(CAMERA_VIEWS).toEqual(['chase', 'side', 'bow', 'stern', 'high', 'cockpit']);
    expect(nextView('chase')).toBe('side');
    expect(nextView('bow')).toBe('stern');
    expect(nextView('stern')).toBe('high');
    expect(nextView('high')).toBe('cockpit');
    expect(nextView('cockpit')).toBe('chase');
    expect(nextView('unknown' as never)).toBe('chase');
  });

  it('writes a stern target that faces the sculler (Dan, 11 Dec)', () => {
    // The sculler sits facing the stern (-tangent). The stern view stands
    // off the stern, low and close, and looks back up the boat at the
    // rower's chest, so face, hands and handles are in frame.
    const target = createRigTarget();
    cameraTarget(
      { boat: vec3(0, 0, 0), tangent: vec3(0, 0, -1), velocityMps: 0, view: 'stern', bendSign: 0 },
      target,
    );
    expect(target.position[2]).toBeCloseTo(STERN_CAMERA_BACK_METRES);
    // Just past the stern post (4.1 m), not inside the hull.
    expect(STERN_CAMERA_BACK_METRES).toBeGreaterThan(4.4);
    expect(STERN_CAMERA_BACK_METRES).toBeLessThan(5.5);
    // A close-up: tighter than the ride views, and not widened by speed.
    expect(target.fov).toBe(STERN_CAMERA_FOV);
    expect(STERN_CAMERA_FOV).toBeLessThan(BASE_FOV);
    const fast = cameraTarget(
      { boat: vec3(0, 0, 0), tangent: vec3(0, 0, -1), velocityMps: 10, view: 'stern', bendSign: 0 },
      createRigTarget(),
    );
    expect(fast.fov).toBe(STERN_CAMERA_FOV);
    expect(target.position[1]).toBeGreaterThan(0.8);
    expect(target.position[1]).toBeLessThan(2.6);
    expect(target.position[1]).toBeLessThan(STERN_CAMERA_LOOK_HEIGHT_METRES + 0.5);
    expect(target.position[0]).toBeCloseTo(0);
    // Looks at the rower (the boat origin), at chest height, not the waterline.
    expect(target.lookAt[2]).toBeCloseTo(0);
    expect(target.lookAt[1]).toBeCloseTo(STERN_CAMERA_LOOK_HEIGHT_METRES);
    expect(STERN_CAMERA_LOOK_HEIGHT_METRES).toBeGreaterThan(0.5);
  });

  it('points the stern view at the sculler on any heading', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 2 * Math.PI, noNaN: true }), (a) => {
        const tx = Math.sin(a);
        const tz = Math.cos(a);
        const tangent = vec3(tx, 0, tz);
        const t = cameraTarget(
          { boat: vec3(0, 0, 0), tangent, velocityMps: 0, view: 'stern', bendSign: 0 },
          createRigTarget(),
        );
        // Camera on the stern side: its offset runs along -tangent.
        const [px = NaN, , pz = NaN] = t.position;
        const along = px * tx + pz * tz;
        return Math.abs(along + STERN_CAMERA_BACK_METRES) < 1e-6;
      }),
    );
  });

  it('narrows arbitrary values to camera views', () => {
    expect(isCameraView('chase')).toBe(true);
    expect(isCameraView('elsewhere')).toBe(false);
    expect(isCameraView(42)).toBe(false);
  });

  it('writes a chase target behind the boat', () => {
    const target = createRigTarget();
    cameraTarget(
      {
        boat: vec3(0, 0, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 0,
        view: 'chase',
        bendSign: 0,
      },
      target,
    );
    // Chase sits 7 m behind along -tangent, which places it +7 on z here.
    expect(target.position[2]).toBeCloseTo(7);
    expect(target.position[1]).toBeCloseTo(2.6);
    expect(target.fov).toBeCloseTo(BASE_FOV);
  });

  it('reads reducedMotion for the fov coupling', () => {
    const target = createRigTarget();
    cameraTarget(
      {
        boat: vec3(0, 0, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 10,
        view: 'chase',
        bendSign: 0,
        reducedMotion: true,
      },
      target,
    );
    expect(target.fov).toBe(BASE_FOV);
  });

  // #937 — the chase look-at sits on the hull waterline (boat[1]), not on
  // the deck-top, so `BOAT_FOOTPRINT`'s lowest point projects to the
  // clear-rect centre and the lower half of the clear rect is HUD-clearance.
  // The 844x390 chase-view spec was failing by ~4 CSS px before this.
  it('looks at the hull waterline, not above it', () => {
    const target = createRigTarget();
    cameraTarget(
      {
        boat: vec3(0, 0.42, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 0,
        view: 'chase',
        bendSign: 0,
      },
      target,
    );
    expect(target.lookAt[1]).toBeCloseTo(0.42);
  });

  it('respects bendSign for the side view', () => {
    const target = createRigTarget();
    cameraTarget(
      {
        boat: vec3(0, 0, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 0,
        view: 'side',
        bendSign: -1,
      },
      target,
    );
    expect(target.position[0]).toBeLessThan(0);
  });

  it('clamps the fov at speed', () => {
    const target = createRigTarget();
    cameraTarget(
      {
        boat: vec3(0, 0, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 100,
        view: 'chase',
        bendSign: 0,
      },
      target,
    );
    expect(target.fov).toBeGreaterThan(BASE_FOV);
    expect(target.fov).toBeLessThanOrEqual(BASE_FOV + 11);
  });

  it('widens the field of view on a portrait aspect', () => {
    expect(portraitFov(BASE_FOV, 1.6)).toBe(BASE_FOV);
    expect(portraitFov(BASE_FOV, 0.5)).toBeGreaterThan(BASE_FOV);
    expect(portraitFov(BASE_FOV, -1)).toBe(BASE_FOV);
  });

  it('damps the offset towards the target', () => {
    const offset = vec3(0, 0, 0);
    const out = vec3();
    dampedFollowOffset(offset, vec3(0, 2, 7), vec3(0, 0, 0), 0.1, 1, out);
    expect(out[2]).toBeGreaterThan(6);
  });

  // #724 VP-06 FR4 — under a bridge deck the camera stays 1 m below it.
  it('lowers the high view to 1 m under a deck it is beneath', () => {
    const target = createRigTarget();
    const seen: Array<[number, number]> = [];
    cameraTarget(
      {
        boat: vec3(0, 0.2, 0),
        tangent: vec3(0, 0, -1),
        velocityMps: 0,
        view: 'high',
        bendSign: 0,
        ceilingAt: (x, z) => {
          seen.push([x, z]);
          return 6;
        },
      },
      target,
    );
    expect(target.position[1]).toBeCloseTo(5);
    // Asked about the camera's own spot, 18 m behind the boat.
    expect(seen).toEqual([[target.position[0], target.position[2]]]);
  });

  // #1136 RV-17 FR3 — Cockpit view sits at the sculler's head, looking
  // astern (opposite the direction of motion), with a small slide bob.
  describe('cockpit view (#1136)', () => {
    // #1142 FR5 — on the laptop (11 Dec) the damped eye trailed ~1.5 m astern
    // of the seat at a 2:00 split, past the stretcher: open water, no hull.
    it('rides rigidly with the boat at racing speed, so the eye stays over the seat (#1142 FR5)', () => {
      const rig = createCameraRig();
      const boat = vec3(0, 0, 0);
      const speed = 4.17;
      for (let i = 0; i <= 120; i += 1) {
        boat[2] = speed * (i / 60);
        const applied = stepCameraRig(rig, {
          boat, tangent: vec3(0, 0, 1), velocityMps: speed, view: 'cockpit', bendSign: 0,
          reducedMotion: true, dt: 1 / 60, aspect: 16 / 9,
        });
        expect(Math.abs(applied.position[2]! - boat[2]), `frame ${i}`).toBeLessThan(0.01);
        expect(applied.lookAt[2]! - boat[2]).toBeCloseTo(-COCKPIT_LOOK_METRES);
      }
    });

    // #1142 FR5 — the eye sits inside the sculler's head: the player's own
    // head, hair, hat, neck and torso are left out; arms, legs and boat stay.
    it('leaves only the head and torso nodes of the crewed GLBs out of the cockpit (#1142 FR5)', () => {
      for (const file of ['scull-male.glb', 'scull-female.glb']) {
        const b = readFileSync(resolve(process.cwd(), 'public/assets/boat', file));
        const json = JSON.parse(b.subarray(20, 20 + b.readUInt32LE(12)).toString()) as { nodes: { name?: string }[] };
        const names = json.nodes.map((n) => n.name ?? '');
        const hidden = names.filter((n) => hiddenInCockpit(n));
        expect(hidden).toEqual(expect.arrayContaining(['Head', 'Head_Eyes', 'Neck', 'Hair_Short_Cap', 'Hat_Cap_Brim']));
        expect(hidden.some((n) => n.startsWith('Torso_'))).toBe(true);
        for (const kept of names.filter((n) => /^(Hull|Monitor_|FootStretcher|Seat|Track_|LeftOar|RightOar|Left|Right|Arm|Hand|Thigh|Shin)/.test(n))) {
          expect(hiddenInCockpit(kept), kept).toBe(false);
        }
      }
      expect(hiddenInCockpit(undefined)).toBe(false);
    });

    it('places the eye at head height above the hull', () => {
      const target = createRigTarget();
      cameraTarget(
        {
          boat: vec3(10, 0.2, 5),
          tangent: vec3(1, 0, 0),
          velocityMps: 0,
          view: 'cockpit',
          bendSign: 0,
          reducedMotion: true,
        },
        target,
      );
      expect(target.position[0]).toBeCloseTo(10);
      expect(target.position[2]).toBeCloseTo(5);
      expect(target.position[1]).toBeCloseTo(0.2 + COCKPIT_EYE_HEIGHT_METRES);
    });

    it('looks astern (opposite the direction of motion)', () => {
      const target = createRigTarget();
      cameraTarget(
        {
          boat: vec3(0, 0, 0),
          tangent: vec3(0, 0, -1),
          velocityMps: 0,
          view: 'cockpit',
          bendSign: 0,
          reducedMotion: true,
        },
        target,
      );
      // tangent points -z, so -tangent points +z (astern).
      expect(target.lookAt[2]).toBeCloseTo(COCKPIT_LOOK_METRES);
      expect(target.lookAt[1]).toBeCloseTo(COCKPIT_LOOK_HEIGHT_METRES);
    });

    // #1142 FR5 — the stroke coach on the stretcher is in the cockpit frame.
    // Scull space: bow +Z, the monitor's screen ~0.40 m up and 0.95 m astern
    // of the seat (scripts/build_crew.py), the eye over the seat.
    it('keeps the stretcher monitor inside the frame, with and without head bob (#1142 FR5)', () => {
      const MONITOR = [0, 0.4, -0.95] as const;
      for (const [reducedMotion, phase] of [[true, 0], [false, 0.25], [false, 0.75]] as const) {
        const target = createRigTarget();
        cameraTarget(
          { boat: vec3(0, 0, 0), tangent: vec3(0, 0, 1), velocityMps: 0, view: 'cockpit', bendSign: 0, reducedMotion, strokePhase: phase },
          target,
        );
        const f = [0, 1, 2].map((k) => target.lookAt[k]! - target.position[k]!);
        const m = [0, 1, 2].map((k) => MONITOR[k]! - target.position[k]!);
        const len = (v: number[]): number => Math.hypot(...v);
        const angle = (Math.acos(f.reduce((a, x, k) => a + x * m[k]!, 0) / (len(f) * len(m))) * 180) / Math.PI;
        // Inside half the vertical FOV, with a 3° margin for the screen's own size.
        expect(angle, `reducedMotion=${reducedMotion} phase=${phase}`).toBeLessThan(target.fov / 2 - 3);
      }
    });

    it('bobs with the slide, but not with reduced motion (FR4)', () => {
      const bobbed = createRigTarget();
      cameraTarget(
        {
          boat: vec3(0, 0, 0),
          tangent: vec3(0, 0, -1),
          velocityMps: 0,
          view: 'cockpit',
          bendSign: 0,
          strokePhase: 0.25,
        },
        bobbed,
      );
      const flat = createRigTarget();
      cameraTarget(
        {
          boat: vec3(0, 0, 0),
          tangent: vec3(0, 0, -1),
          velocityMps: 0,
          view: 'cockpit',
          bendSign: 0,
          strokePhase: 0.25,
          reducedMotion: true,
        },
        flat,
      );
      const bobbedY = bobbed.position[1] ?? 0;
      const flatY = flat.position[1] ?? 0;
      expect(bobbedY).toBeGreaterThan(flatY);
      // On reduced motion the camera height varies by less than 1 cm over
      // a stroke (AC gherkin). COCKPIT_BOB_METRES is the peak-to-peak.
      expect(Math.abs(bobbedY - flatY)).toBeLessThanOrEqual(COCKPIT_BOB_METRES);
    });

    it('cockpitBobMetres is bounded and zero under reduced motion', () => {
      fc.assert(
        fc.property(fc.double({ min: -10, max: 10, noNaN: true }), (phase) => {
          expect(cockpitBobMetres(phase, true)).toBe(0);
          const bob = cockpitBobMetres(phase, false);
          expect(bob).toBeGreaterThanOrEqual(-COCKPIT_BOB_METRES / 2);
          expect(bob).toBeLessThanOrEqual(COCKPIT_BOB_METRES / 2);
        }),
      );
    });
  });

  it('leaves a camera already under the ceiling, or in open sky, alone', () => {
    for (const ceiling of [10, Number.POSITIVE_INFINITY]) {
      const target = createRigTarget();
      cameraTarget(
        {
          boat: vec3(0, 0.2, 0),
          tangent: vec3(0, 0, -1),
          velocityMps: 0,
          view: 'chase',
          bendSign: 0,
          ceilingAt: () => ceiling,
        },
        target,
      );
      expect(target.position[1]).toBeCloseTo(2.8);
    }
  });
});
