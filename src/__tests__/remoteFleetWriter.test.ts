// #438 Phase 2e (FR3, FR4): write a RemoteFleetPlan into BoatPass slots.
import fc from 'fast-check';
import { describe, it, expect, vi } from 'vitest';
import {
  createPresenceLanes,
  laneOffsetForRemoteSlot,
  makeRemoteFleetBones,
  makeRemoteFleetPlacements,
  publishRemoteFleetTelemetry,
  remoteSlotSweep,
  writeRemoteFleet,
  type RemoteFleetTarget,
  type RemotePlaceBoat,
} from '../lib/renderer/engine/remoteFleetWriter';
import type { RemoteFleetPlan } from '../lib/renderer/plan/remoteBoatFleet';
import { REMOTE_FLEET_INSTANCE_CAPACITY } from '../lib/renderer/passes/boat';

function fakeTarget(): RemoteFleetTarget & { writes: unknown[] } {
  const writes: unknown[] = [];
  const remoteFleet = Array.from({ length: REMOTE_FLEET_INSTANCE_CAPACITY }, (_, i) => ({
    uniforms: {} as GPUBuffer,
    skin: {} as GPUBuffer,
    bindGroup: {} as GPUBindGroup,
    write: vi.fn((_device, inputs) => writes.push({ i, ...inputs })),
    dispose: vi.fn(),
  }));
  return {
    remoteFleet,
    remoteFleetVisibleCount: { value: -1 },
    writes,
  };
}

const slot = (
  playerId: string,
  distanceM: number,
  alpha = 1,
  tint: readonly [number, number, number, number] = [0.5, 0.6, 0.7, 1],
) => ({
  playerId,
  displayName: playerId,
  distanceM,
  dir: 1 as const,
  alpha,
  tintRGBA: tint,
  strokePhase: 0,
  strokeRateSpm: 20,
  driveRatio: 0.4,
  tAnchorMs: 0,
  hasPhaseData: false,
  useBillboard: false,
  appearanceKey: 0,
  easy: false,
});

const identityPlacer: RemotePlaceBoat = (placement, distanceM, _elapsed, lane) => {
  placement.distanceMeters = distanceM;
  placement.modelMatrix[12] = distanceM;
  placement.modelMatrix[13] = lane;
};

const device = {} as GPUDevice;

describe('writeRemoteFleet', () => {
  it('#1143 places a race opponent in its drawn lane instead of the slot stagger', () => {
    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const plan: RemoteFleetPlan = {
      slots: [{ ...slot('a', 10), laneOffsetM: -16 }, slot('b', 20)],
      droppedPlayerIds: [],
    };
    writeRemoteFleet({ device, boatPass, placements, bones: makeRemoteFleetBones(), plan, elapsedSeconds: 0, placeBoat: identityPlacer });
    expect(placements[0]!.laneOffsetMeters).toBe(-16);
    expect(placements[1]!.laneOffsetMeters).toBe(laneOffsetForRemoteSlot(1));
  });

  it('writes each plan slot into boatPass.remoteFleet, in order', () => {
    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const bones = makeRemoteFleetBones();
    const plan: RemoteFleetPlan = {
      slots: [slot('a', 10), slot('b', 20), slot('c', 30)],
      droppedPlayerIds: [],
    };
    const n = writeRemoteFleet({ device, boatPass, placements, bones, plan, elapsedSeconds: 0, placeBoat: identityPlacer });
    expect(n).toBe(3);
    expect(boatPass.remoteFleetVisibleCount.value).toBe(3);
    expect(boatPass.writes).toHaveLength(3);
    const first = boatPass.writes[0] as Record<string, unknown>;
    expect(first['i']).toBe(0);
    expect(first['visible']).toBe(true);
    expect(first['ghost']).toBe(false);
  });

  it('RR-07 laptop check — draws no placeholder hull under an opponent once the scull kit is loaded', () => {
    const boatPass = fakeTarget();
    const plan: RemoteFleetPlan = { slots: [slot('a', 10), slot('b', 20)], droppedPlayerIds: [] };
    const placements = makeRemoteFleetPlacements();
    const n = writeRemoteFleet({
      device, boatPass, placements, bones: makeRemoteFleetBones(), plan, elapsedSeconds: 0, placeBoat: identityPlacer, scullLoaded: true,
    });
    // The slots are still placed (the scull instances and name chips read them) …
    expect(n).toBe(2);
    expect(boatPass.writes).toHaveLength(2);
    // … but the pass draws none of its own hulls on top of the kit scull.
    expect(boatPass.remoteFleetVisibleCount.value).toBe(0);
  });

  it('passes the slot alpha through as the W channel of tintRGBA', () => {
    const boatPass = fakeTarget();
    const plan: RemoteFleetPlan = {
      slots: [slot('a', 10, 0.25, [0.1, 0.2, 0.3, 1])],
      droppedPlayerIds: [],
    };
    writeRemoteFleet({
      device,
      boatPass,
      placements: makeRemoteFleetPlacements(),
      bones: makeRemoteFleetBones(),
      plan,
      elapsedSeconds: 0,
      placeBoat: identityPlacer,
    });
    const tint = (boatPass.writes[0] as { tintRGBA: Float32Array }).tintRGBA;
    expect(Array.from(tint)).toEqual([
      expect.closeTo(0.1, 5),
      expect.closeTo(0.2, 5),
      expect.closeTo(0.3, 5),
      expect.closeTo(0.25, 5),
    ]);
  });

  it('caps writes at boatPass.remoteFleet.length', () => {
    const boatPass = fakeTarget();
    const slots = Array.from({ length: REMOTE_FLEET_INSTANCE_CAPACITY + 5 }, (_, i) => slot(`p${i}`, i));
    const plan: RemoteFleetPlan = { slots, droppedPlayerIds: [] };
    const n = writeRemoteFleet({
      device,
      boatPass,
      placements: makeRemoteFleetPlacements(),
      bones: makeRemoteFleetBones(),
      plan,
      elapsedSeconds: 0,
      placeBoat: identityPlacer,
    });
    expect(n).toBe(REMOTE_FLEET_INSTANCE_CAPACITY);
    expect(boatPass.remoteFleetVisibleCount.value).toBe(REMOTE_FLEET_INSTANCE_CAPACITY);
  });

  it('sets remoteFleetVisibleCount to 0 on an empty plan', () => {
    const boatPass = fakeTarget();
    writeRemoteFleet({
      device,
      boatPass,
      placements: makeRemoteFleetPlacements(),
      bones: makeRemoteFleetBones(),
      plan: { slots: [], droppedPlayerIds: [] },
      elapsedSeconds: 0,
      placeBoat: identityPlacer,
    });
    expect(boatPass.remoteFleetVisibleCount.value).toBe(0);
    expect(boatPass.writes).toEqual([]);
  });

  it('threads placeBoat with the slot distance and lane offset', () => {
    const boatPass = fakeTarget();
    const placer = vi.fn(identityPlacer);
    const plan: RemoteFleetPlan = {
      slots: [slot('a', 100), slot('b', 200), slot('c', 300)],
      droppedPlayerIds: [],
    };
    writeRemoteFleet({
      device,
      boatPass,
      placements: makeRemoteFleetPlacements(),
      bones: makeRemoteFleetBones(),
      plan,
      elapsedSeconds: 7,
      placeBoat: placer,
    });
    expect(placer).toHaveBeenNthCalledWith(1, expect.anything(), 100, 7, laneOffsetForRemoteSlot(0), 1);
    expect(placer).toHaveBeenNthCalledWith(2, expect.anything(), 200, 7, laneOffsetForRemoteSlot(1), 1);
    expect(placer).toHaveBeenNthCalledWith(3, expect.anything(), 300, 7, laneOffsetForRemoteSlot(2), 1);
  });

  it('#1418 (RR-20) hands the placer each slot\'s direction', () => {
    const boatPass = fakeTarget();
    const placer = vi.fn(identityPlacer);
    writeRemoteFleet({
      device,
      boatPass,
      placements: makeRemoteFleetPlacements(),
      bones: makeRemoteFleetBones(),
      plan: { slots: [slot('up', 100), { ...slot('down', 200), dir: -1 }], droppedPlayerIds: [] },
      elapsedSeconds: 7,
      placeBoat: placer,
    });
    expect(placer.mock.calls.map((c) => c[4])).toEqual([1, -1]);
  });
});

describe('writeRemoteFleet with the real placeBoat', () => {
  // The slot type `makeRemoteFleetPlacements()` returns is a subset of
  // `PlacementState`: `modelMatrix`, `distanceMeters`, `laneOffsetMeters`.
  // `rideScene` used to cast that straight into `placeBoat`, which writes
  // `out.world[0..2]`, `out.progress`, `out.heading`, `out.direction` every
  // frame — the first `out.world[0] = …` threw "Cannot set properties of
  // undefined", crashing the frame loop the moment a remote roster arrived
  // (demo + the Multiplayer debug simulator both hit this).
  //
  // The fix routes the writer's placer through a scratch full-shape
  // `PlacementState`; this test proves the real `placeBoat` works end-to-end
  // through the writer without that scratch handling being wired here.
  it('does not throw when the writer threads the real placeBoat into the slot', async () => {
    const [{ placeBoat, createPlacement }, { RouteCurve }, { vec3 }] = await Promise.all([
      import('../lib/renderer/engine/characterPlacement'),
      import('../lib/renderer/math/curve'),
      import('../lib/renderer/math/vec3'),
    ]);
    const curve = new RouteCurve([vec3(0, 0, 0), vec3(50, 0, 0), vec3(100, 0, 0), vec3(150, 0, 0)]);
    const totalLengthM = 150;
    const curveLength = curve.lengthMeters;
    const syntheticFrame = {
      paceSPer500: 0,
      distanceMeters: 0,
      cadence: 0,
      isPlaying: true,
      holdBoat: false,
      finished: false,
      intensityFactor: 0,
      elapsedSeconds: 0,
      ghost: null,
    };
    const scratch = createPlacement();

    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const bones = makeRemoteFleetBones();
    const plan: RemoteFleetPlan = {
      slots: [
        slot('a', 10),
        slot('b', 25),
        slot('c', 40),
      ],
      droppedPlayerIds: [],
    };
    const realPlacer: RemotePlaceBoat = (placement, distanceM, elapsedSeconds, lane) => {
      syntheticFrame.distanceMeters = distanceM;
      syntheticFrame.elapsedSeconds = elapsedSeconds;
      placeBoat(scratch, curve, syntheticFrame, totalLengthM, curveLength, lane);
      placement.modelMatrix.set(scratch.modelMatrix);
      placement.distanceMeters = scratch.distanceMeters;
    };

    expect(() =>
      writeRemoteFleet({
        device,
        boatPass,
        placements,
        bones,
        plan,
        elapsedSeconds: 0,
        placeBoat: realPlacer,
      }),
    ).not.toThrow();

    expect(boatPass.remoteFleetVisibleCount.value).toBe(3);
    // Model matrix translation differs across slots (placeBoat advances along
    // the curve for each slot's distanceM).
    const tx0 = placements[0]!.modelMatrix[12];
    const tx2 = placements[2]!.modelMatrix[12];
    expect(tx0).not.toBe(tx2);
  });
});

describe('laneOffsetForRemoteSlot', () => {
  it('#1406 (RR-09) FR1 — never on the player’s line: +8, −8, +16, −16 m', () => {
    expect([0, 1, 2, 3].map((i) => laneOffsetForRemoteSlot(i))).toEqual([8, -8, 16, -16]);
    fc.assert(fc.property(fc.integer({ min: 0, max: 40 }), (i) => Math.abs(laneOffsetForRemoteSlot(i)) >= 6));
  });

  it('is deterministic (same slot always same offset)', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(laneOffsetForRemoteSlot(i)).toBe(laneOffsetForRemoteSlot(i));
    }
  });
});

describe('createPresenceLanes (#1406, RR-09)', () => {
  const wide = { left: 40, right: 40 };

  it('Scenario: one live rower alongside — at least 6 m to one side, and it stays there as the order changes', () => {
    const lanes = createPresenceLanes();
    const first = lanes.assign(['ada'], wide, { hard: [], soft: [] }).get('ada')!;
    expect(Math.abs(first)).toBeGreaterThanOrEqual(6);
    // A second rower joins nearer the player, then the first is passed: no swap.
    const both = lanes.assign(['bo', 'ada'], wide, { hard: [], soft: [] });
    expect(both.get('ada')).toBe(first);
    expect(both.get('bo')).not.toBe(first);
    expect(Math.abs(both.get('bo')!)).toBeGreaterThanOrEqual(6);
  });

  it('FR2 — skips a lane within the bank clearance', () => {
    const lanes = createPresenceLanes();
    // Only 9 m of water on the right: +8 m would sit 1 m off the bank.
    const got = lanes.assign(['a', 'b'], { left: 40, right: 9 }, { hard: [], soft: [] });
    expect([...got.values()].every((x) => x < 0)).toBe(true);
    expect(new Set(got.values()).size).toBe(2);
  });

  it('FR4 — keeps off the ghost’s lane and a placeholder boat’s lane while others are free', () => {
    const lanes = createPresenceLanes();
    const got = lanes.assign(['a', 'b'], wide, { hard: [-8], soft: [8] });
    expect([...got.values()].sort((x, y) => x - y)).toEqual([-16, 16]);
  });

  it('a rower that leaves frees its lane; one that comes back may get any free lane', () => {
    const lanes = createPresenceLanes();
    const a = lanes.assign(['a', 'b'], wide, { hard: [], soft: [] });
    const freed = a.get('a')!;
    const next = lanes.assign(['b', 'c'], wide, { hard: [], soft: [] });
    expect(next.get('b')).toBe(a.get('b'));
    expect(next.get('c')).toBe(freed);
  });

  it('law — every rower at least 6 m off the line, inside the banks when any lane fits, and stable across frames', () => {
    fc.assert(
      fc.property(
        fc.uniqueArray(fc.string({ minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 8 }),
        fc.double({ min: 10, max: 80, noNaN: true }),
        fc.double({ min: 10, max: 80, noNaN: true }),
        (ids, left, right) => {
          const lanes = createPresenceLanes();
          const once = lanes.assign(ids, { left, right }, { hard: [], soft: [] });
          const again = lanes.assign([...ids].reverse(), { left, right }, { hard: [], soft: [] });
          for (const id of ids) {
            const x = once.get(id)!;
            expect(Math.abs(x)).toBeGreaterThanOrEqual(6);
            expect(x > 0 ? right - x : left + x).toBeGreaterThanOrEqual(2 - 1e-9);
            expect(again.get(id)).toBe(x);
          }
        },
      ),
    );
  });
});

describe('writeRemoteFleet lanes by player (#1406 FR3)', () => {
  it('takes each presence rower’s lane from laneFor, not its proximity rank', () => {
    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const plan: RemoteFleetPlan = { slots: [slot('bo', 10), slot('ada', 20)], droppedPlayerIds: [] };
    const laneFor = (id: string) => (id === 'ada' ? 8 : -8);
    writeRemoteFleet({ device, boatPass, placements, bones: makeRemoteFleetBones(), plan, elapsedSeconds: 0, placeBoat: identityPlacer, laneFor });
    expect(placements[0]!.laneOffsetMeters).toBe(-8);
    expect(placements[1]!.laneOffsetMeters).toBe(8);
  });
});


describe('remoteSlotSweep (#1407 RR-10 FR6)', () => {
  it('strokes while racing and rests at the idle midway once the crew sits easy', () => {
    const rowing = slot('a', 100);
    const atCatch = remoteSlotSweep('male', rowing, 0);
    const atFinish = remoteSlotSweep('male', rowing, 1500); // half a cycle at 20 spm
    expect(atCatch).not.toBeCloseTo(atFinish, 3);
    const easy = { ...rowing, easy: true };
    const restA = remoteSlotSweep('male', easy, 0);
    const restB = remoteSlotSweep('male', easy, 1500);
    expect(restA).toBeCloseTo(restB, 9);
    expect(restA).toBeCloseTo((atCatch + atFinish) / 2, 9);
  });
});

describe('#1414 (RR-17) FR5 — publishRemoteFleetTelemetry', () => {
  const water = { left: 30, right: 22 };

  it('publishes each placed boat’s lane, metres and race colour with the water it was fitted to', () => {
    const placements = makeRemoteFleetPlacements();
    placements[0]!.laneOffsetMeters = 8;
    placements[0]!.distanceMeters = 120;
    placements[1]!.laneOffsetMeters = -16;
    placements[1]!.distanceMeters = 118;
    const slots = [
      { ...slot('a', 120), raceColour: '#D55E00' },
      { ...slot('b', 118) },
    ];
    const out = { water: { left: 0, right: 0 }, members: [] as { id: string; colour: string; laneMeters: number; distanceMeters: number }[] };
    publishRemoteFleetTelemetry(out, slots, placements, 2, water);
    expect(out.water).toEqual(water);
    expect(out.members).toEqual([
      { id: 'a', colour: '#D55E00', laneMeters: 8, distanceMeters: 120 },
      { id: 'b', colour: '', laneMeters: -16, distanceMeters: 118 },
    ]);
  });

  it('reuses its member records and drops the boats no longer drawn', () => {
    const placements = makeRemoteFleetPlacements();
    const out = { water: { left: 0, right: 0 }, members: [] as { id: string; colour: string; laneMeters: number; distanceMeters: number }[] };
    publishRemoteFleetTelemetry(out, [slot('a', 1), slot('b', 2)], placements, 2, water);
    const first = out.members[0];
    publishRemoteFleetTelemetry(out, [slot('c', 3)], placements, 1, water);
    expect(out.members).toHaveLength(1);
    expect(out.members[0]).toBe(first);
    expect(out.members[0]!.id).toBe('c');
    publishRemoteFleetTelemetry(out, [], placements, 0, water);
    expect(out.members).toHaveLength(0);
  });
});
