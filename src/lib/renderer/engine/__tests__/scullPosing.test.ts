// #1141 FR1 — the scull posing that moved out of `rideScene.ts`. The pure
// helpers are tested by behaviour; the draw loop itself only runs on a GPU,
// so the slot-0 vs slots-1..N scratch wiring (the bare-hull ghost found on
// the laptop on 11 Dec, #1191 follow-up) is pinned at source as before.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { mat4 } from '../../math/mat4';
import { BOAT_BONE_ARMS, BOAT_BONE_HEAD, BOAT_BONE_HULL, BOAT_BONE_TORSO } from '../../plan/boatMesh';
import { DEFAULT_CREW_PALETTE, srgbToLinear } from '../../plan/crewPalette';
import { crewStrokePose } from '../../plan/crewStroke';
import {
  MAX_EXTRA_GHOSTS,
  createScullPoseScratch,
  fleetPrimitiveTint,
  nearCameraFade,
  poseBones,
  scullInstance,
  writeTint,
} from '../scullPosing';

const IDENTITY = Array.from(mat4());

describe('writeTint', () => {
  it('rewrites the tuple it is given, opaque', () => {
    const t: [number, number, number, number] = [9, 9, 9, 0.2];
    const out = writeTint(t, 0.1, 0.2, 0.3);
    expect(out).toBe(t);
    expect(out).toEqual([0.1, 0.2, 0.3, 1]);
  });

  it('makes a tuple when there is none', () => {
    expect(writeTint(undefined, 1, 0, 0)).toEqual([1, 0, 0, 1]);
  });
});

describe('fleetPrimitiveTint', () => {
  const hull = new Float32Array([0.5, 0.25, 0.125, 1]);

  it('paints the hull in the member’s hull colour', () => {
    expect(fleetPrimitiveTint({ nodeName: 'Hull_Main' }, hull, DEFAULT_CREW_PALETTE, undefined)).toEqual([
      0.5, 0.25, 0.125, 1,
    ]);
  });

  it('paints a crew slot in the member’s kit, never the player’s', () => {
    const kit = { ...DEFAULT_CREW_PALETTE, top: [0.9, 0.1, 0.2, 1] as const };
    // The kit holds the picker's sRGB; the tint is linear, like the vertex colours.
    const tint = fleetPrimitiveTint({ nodeName: 'Torso', slot: 'top' }, hull, kit, undefined)!;
    const expected = [srgbToLinear(0.9), srgbToLinear(0.1), srgbToLinear(0.2)];
    for (let c = 0; c < 3; c += 1) expect(tint[c]).toBeCloseTo(expected[c]!, 6);
  });

  it('leaves an unpainted primitive (oar) to its authored colours', () => {
    expect(fleetPrimitiveTint({ nodeName: 'Oar_L' }, hull, DEFAULT_CREW_PALETTE, undefined)).toBeUndefined();
  });
});

describe('nearCameraFade (#1135)', () => {
  const camera = { position: new Float32Array([0, 2, 0]), lookAt: new Float32Array([0, 2, -10]) };

  it('fades a hull right in front of the lens, and no other', () => {
    expect(nearCameraFade(camera, [0, 2, -3], 1)).toBeLessThan(1);
    expect(nearCameraFade(camera, [0, 2, -3], 0.05)).toBe(0.05);
    expect(nearCameraFade(camera, [0, 2, 20], 1)).toBe(1);
    expect(nearCameraFade(camera, [0, 2, -200], 1)).toBe(1);
    expect(nearCameraFade(camera, [30, 2, -3], 1)).toBe(1);
  });

  it('leaves the fade alone when the camera looks nowhere', () => {
    expect(nearCameraFade({ position: camera.position, lookAt: camera.position }, [0, 2, -3], 0.7)).toBe(0.7);
  });
});

describe('poseBones', () => {
  it('keeps the hull bone at identity for every phase and amplitude', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (p, a) => {
        const bones = [mat4(), mat4(), mat4(), mat4()];
        poseBones(bones, p, a, true);
        expect(Array.from(bones[BOAT_BONE_HULL]!)).toEqual(IDENTITY);
      }),
    );
  });

  it('holds the crew still below the tier that draws one', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 1, noNaN: true }), fc.double({ min: 0, max: 1, noNaN: true }), (p, a) => {
        const bones = [mat4(), mat4(), mat4(), mat4()];
        poseBones(bones, p, a, false);
        for (const b of [BOAT_BONE_TORSO, BOAT_BONE_ARMS, BOAT_BONE_HEAD]) {
          expect(Array.from(bones[b]!)).toEqual(IDENTITY);
        }
      }),
    );
  });

  it('leans the torso mid-drive when the crew is drawn', () => {
    const bones = [mat4(), mat4(), mat4(), mat4()];
    poseBones(bones, 0.25, 1, true);
    expect(Array.from(bones[BOAT_BONE_TORSO]!)).not.toEqual(IDENTITY);
  });
});

describe('createScullPoseScratch', () => {
  it('gives every kind of boat a pose record and matrix of its own', () => {
    const s = createScullPoseScratch(crewStrokePose('male', 0));
    const records = [s.player, s.ghost, ...s.extraGhosts, s.fleet, s.remoteFleet];
    expect(new Set(records).size).toBe(records.length);
    expect(new Set(records.map((r) => r.boatTrs)).size).toBe(records.length);
    s.extraGhosts[0]!.sweep = 0.7;
    expect(s.ghost.sweep).toBe(0);
  });

  it('starts each scull instance at its own identity matrix', () => {
    const a = scullInstance();
    const b = scullInstance();
    expect(a.model).not.toBe(b.model);
    expect(Array.from(a.model)).toEqual(IDENTITY);
    expect(MAX_EXTRA_GHOSTS).toBeGreaterThanOrEqual(2);
  });
});

describe('ghost pose scratch wiring (slot 0 vs slots 1..N)', () => {
  const source = readFileSync(path.join(__dirname, '..', 'scullPosing.ts'), 'utf8');
  it('extra ghosts are posed in scratch of their own, one each, not slot 0’s', () => {
    expect(source).toContain('const ghostPoseArgs = scullPoseScratch.ghost;');
    expect(source).toContain('drawGhost(scullPoseScratch.extraGhosts[i]!, extraGhostPlacements[i]!.world,');
  });
});

// Route-combination check (12-13): on a reverse row every ghost set off from
// the route start and rowed the other way. The draw loop needs a GPU, so the
// wiring is pinned at source: slot 0 and the extras share one options object,
// and it carries the frame's starting direction.
describe('ghost placement follows a reverse start', () => {
  const source = readFileSync(path.join(__dirname, '..', 'scullPosing.ts'), 'utf8');
  it('passes the frame startDirection to placeGhost for every slot', () => {
    const opts = /const ghostPlacementOpts = \{([\s\S]*?)\} as const;/.exec(source)?.[1] ?? '';
    expect(opts).toMatch(/rideFrame\?\.startDirection === -1/);
    expect(source.match(/= placeGhost\(/g)?.length).toBe(2);
    expect(source.match(/ghostPlacementOpts,\n\s*\);/g)?.length).toBe(2);
  });
});

// #1414 (RR-17) FR5 — the laptop race spec reads where each remote boat went.
// The draw loop needs a GPU, so the wiring is pinned at source: the telemetry
// is published from the placements the writer filled, with the fitted water.
describe('remote fleet telemetry wiring', () => {
  const source = readFileSync(path.join(__dirname, '..', 'scullPosing.ts'), 'utf8');
  it('publishes the remote placements and the fleet water every frame', () => {
    const call = /publishRemoteFleetTelemetry\(([\s\S]*?)\);/.exec(source)?.[1] ?? '';
    expect(call).toMatch(/telemetry\.remoteFleet/);
    expect(call).toMatch(/remoteFleetPlacements/);
    expect(call).toMatch(/fleetWater/);
  });
});
