// #438 Phase 2e (FR3, FR4): write a RemoteFleetPlan into BoatPass slots.
import { describe, it, expect, vi } from 'vitest';
import {
  laneOffsetForRemoteSlot,
  makeRemoteFleetBones,
  makeRemoteFleetPlacements,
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
  alpha,
  tintRGBA: tint,
  strokePhase: 0,
  strokeRateSpm: 20,
  driveRatio: 0.4,
  tAnchorMs: 0,
  hasPhaseData: false,
  useBillboard: false,
  appearanceKey: 0,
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
    expect(placer).toHaveBeenNthCalledWith(1, expect.anything(), 100, 7, laneOffsetForRemoteSlot(0));
    expect(placer).toHaveBeenNthCalledWith(2, expect.anything(), 200, 7, laneOffsetForRemoteSlot(1));
    expect(placer).toHaveBeenNthCalledWith(3, expect.anything(), 300, 7, laneOffsetForRemoteSlot(2));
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
  it('centers slot 0 and alternates ± outwards', () => {
    expect(laneOffsetForRemoteSlot(0)).toBe(0);
    expect(laneOffsetForRemoteSlot(1)).toBeGreaterThan(0);
    expect(laneOffsetForRemoteSlot(2)).toBeLessThan(0);
    expect(Math.abs(laneOffsetForRemoteSlot(3))).toBeGreaterThan(Math.abs(laneOffsetForRemoteSlot(1)));
  });

  it('is deterministic (same slot always same offset)', () => {
    for (let i = 0; i < 20; i += 1) {
      expect(laneOffsetForRemoteSlot(i)).toBe(laneOffsetForRemoteSlot(i));
    }
  });
});
