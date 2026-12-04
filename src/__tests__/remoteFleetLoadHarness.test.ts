// #438 Phase 5 (AC11, AC12): synthetic 20-rower load harness.
//
// AC11 caps the live-rower feature at 20 remote rowers per room; the
// frame loop must stay cheap at that size. The real GPU budget lives in
// the frame-pacing E2E spec, but the plan + write layer is pure CPU and
// can be measured deterministically here: with 20 rowers churning every
// frame, planRemoteBoatFleet + writeRemoteFleet must plan, rank and
// stamp every slot in well under one frame's worth of wall-clock.
//
// The timing threshold is deliberately generous so flaky CI runners
// don't fail it on load — the signal we want is "the loop stays linear
// in roster size and doesn't do accidental O(n^2) work."
import { describe, it, expect, vi } from 'vitest';
import {
  makeRemoteFleetBones,
  makeRemoteFleetPlacements,
  writeRemoteFleet,
  type RemoteFleetTarget,
  type RemotePlaceBoat,
} from '../lib/renderer/engine/remoteFleetWriter';
import {
  planRemoteBoatFleet,
  REMOTE_FLEET_CAPACITY,
} from '../lib/renderer/plan/remoteBoatFleet';
import { REMOTE_FLEET_INSTANCE_CAPACITY } from '../lib/renderer/passes/boat';
import type { RemoteRower } from '../lib/adapters/presenceService';

function synthRoster(size: number, baseMs: number): RemoteRower[] {
  const rowers: RemoteRower[] = [];
  for (let i = 0; i < size; i += 1) {
    rowers.push({
      playerId: `p${i.toString().padStart(3, '0')}`,
      displayName: `Rower ${i}`,
      routeId: 'willowbrook',
      distanceM: 100 + i * 7.3,
      speedMps: 3.5 + ((i * 0.13) % 1.5),
      tClient: baseMs - 200,
      tReceived: baseMs - 150,
      ...(i % 3 === 0 ? { strokeRate: 22 + (i % 8) } : {}),
    });
  }
  return rowers;
}

function fakeTarget(): RemoteFleetTarget {
  const remoteFleet = Array.from({ length: REMOTE_FLEET_INSTANCE_CAPACITY }, () => ({
    uniforms: {} as GPUBuffer,
    skin: {} as GPUBuffer,
    bindGroup: {} as GPUBindGroup,
    write: vi.fn(),
    dispose: vi.fn(),
  }));
  return { remoteFleet, remoteFleetVisibleCount: { value: 0 } };
}

const identityPlacer: RemotePlaceBoat = (placement, distanceM, _elapsed, lane) => {
  placement.distanceMeters = distanceM;
  placement.modelMatrix[12] = distanceM;
  placement.modelMatrix[13] = lane;
};

const device = {} as GPUDevice;

describe('remote-fleet load harness (AC11, AC12)', () => {
  it('renders exactly REMOTE_FLEET_CAPACITY visible slots when the roster is at the cap', () => {
    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const bones = makeRemoteFleetBones();
    const rowers = synthRoster(REMOTE_FLEET_CAPACITY, 1_000);
    const plan = planRemoteBoatFleet(rowers, 150, 1_000);
    const n = writeRemoteFleet({
      device,
      boatPass,
      placements,
      bones,
      plan,
      elapsedSeconds: 0,
      placeBoat: identityPlacer,
    });
    expect(n).toBe(REMOTE_FLEET_CAPACITY);
    expect(boatPass.remoteFleetVisibleCount.value).toBe(REMOTE_FLEET_CAPACITY);
    expect(plan.droppedPlayerIds).toEqual([]);
  });

  it('caps at REMOTE_FLEET_CAPACITY and reports the rest as dropped even when the roster overflows', () => {
    const overflow = REMOTE_FLEET_CAPACITY + 7;
    const rowers = synthRoster(overflow, 1_000);
    const plan = planRemoteBoatFleet(rowers, 150, 1_000);
    expect(plan.slots).toHaveLength(REMOTE_FLEET_CAPACITY);
    expect(plan.droppedPlayerIds).toHaveLength(overflow - REMOTE_FLEET_CAPACITY);
  });

  it('simulates 60 frames at 20 rowers under a generous CPU budget', () => {
    const boatPass = fakeTarget();
    const placements = makeRemoteFleetPlacements();
    const bones = makeRemoteFleetBones();
    const rowers = synthRoster(REMOTE_FLEET_CAPACITY, 1_000);
    const start = performance.now();
    for (let frame = 0; frame < 60; frame += 1) {
      const nowMs = 1_000 + frame * 16;
      // Churn: advance each rower's distance by its speed * dt so the
      // smoother does non-trivial work every frame.
      for (const r of rowers) {
        (r as { distanceM: number }).distanceM += r.speedMps * 0.016;
      }
      const plan = planRemoteBoatFleet(rowers, 150, nowMs);
      writeRemoteFleet({
        device,
        boatPass,
        placements,
        bones,
        plan,
        elapsedSeconds: frame * 0.016,
        placeBoat: identityPlacer,
      });
    }
    const elapsedMs = performance.now() - start;
    // 60 frames * one plan+write at 20 rowers: must be well under one
    // frame's budget per frame (16 ms) in aggregate.
    expect(elapsedMs).toBeLessThan(200);
  });

  it('is deterministic for a given (roster, localDistance, now)', () => {
    const rowers = synthRoster(REMOTE_FLEET_CAPACITY, 1_000);
    const a = planRemoteBoatFleet(rowers, 150, 1_000);
    const b = planRemoteBoatFleet(rowers, 150, 1_000);
    expect(a.slots.map((s) => s.playerId)).toEqual(b.slots.map((s) => s.playerId));
  });
});
