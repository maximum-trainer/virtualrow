// #438 Phase 2b: fleet planner laws.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { RemoteRower } from '../../lib/adapters/presenceService';
import { EVICT_AFTER_MS } from '../../lib/renderer/plan/remoteBoats';
import {
  REMOTE_FLEET_CAPACITY,
  planRemoteBoatFleet,
} from '../../lib/renderer/plan/remoteBoatFleet';

const SEED = 0x43800042;

const arbRower = fc.record({
  playerId: fc.string({ minLength: 1, maxLength: 24 }).filter((s) => s.length > 0),
  displayName: fc.string({ minLength: 0, maxLength: 16 }),
  routeId: fc.constant('route'),
  distanceM: fc.double({ min: 0, max: 20_000, noNaN: true }),
  speedMps: fc.double({ min: 0, max: 7, noNaN: true }),
  tClient: fc.integer({ min: 0, max: 1_000_000 }),
  tReceived: fc.integer({ min: 0, max: 1_000_000 }),
}) satisfies fc.Arbitrary<RemoteRower>;

describe('planRemoteBoatFleet', () => {
  it('never exceeds REMOTE_FLEET_CAPACITY', () => {
    fc.assert(
      fc.property(fc.array(arbRower, { maxLength: 80 }), fc.integer({ min: 0, max: 10_000 }), (rowers, local) => {
        const plan = planRemoteBoatFleet(rowers, local, 0);
        expect(plan.slots.length).toBeLessThanOrEqual(REMOTE_FLEET_CAPACITY);
      }),
      { seed: SEED, numRuns: 80 },
    );
  });

  it('is deterministic for the same (rowers, local, now)', () => {
    fc.assert(
      fc.property(fc.array(arbRower, { minLength: 1, maxLength: 30 }), (rowers) => {
        const a = planRemoteBoatFleet(rowers, 100, 500);
        const b = planRemoteBoatFleet(rowers, 100, 500);
        expect(a).toEqual(b);
      }),
      { seed: SEED, numRuns: 60 },
    );
  });

  it('evicts rowers past the TTL and reports them as dropped', () => {
    const rower: RemoteRower = {
      playerId: 'intervals:gone',
      displayName: 'Gone',
      routeId: 'route',
      distanceM: 100,
      speedMps: 4,
      tClient: 0,
      tReceived: 0,
    };
    const plan = planRemoteBoatFleet([rower], 0, EVICT_AFTER_MS + 1);
    expect(plan.slots).toEqual([]);
    expect(plan.droppedPlayerIds).toEqual(['intervals:gone']);
  });

  it('ranks visible rowers by proximity to the local distance', () => {
    const rowers: RemoteRower[] = [
      { playerId: 'far', displayName: 'Far', routeId: 'route', distanceM: 1000, speedMps: 0, tClient: 0, tReceived: 0 },
      { playerId: 'near', displayName: 'Near', routeId: 'route', distanceM: 110, speedMps: 0, tClient: 0, tReceived: 0 },
      { playerId: 'mid', displayName: 'Mid', routeId: 'route', distanceM: 500, speedMps: 0, tClient: 0, tReceived: 0 },
    ];
    const plan = planRemoteBoatFleet(rowers, 100, 0);
    expect(plan.slots.map((s) => s.playerId)).toEqual(['near', 'mid', 'far']);
  });

  it('breaks ties lexicographically on playerId (stable across frames)', () => {
    const base = { displayName: '', routeId: 'route', distanceM: 100, speedMps: 0, tClient: 0, tReceived: 0 };
    const rowers: RemoteRower[] = [
      { ...base, playerId: 'bob' },
      { ...base, playerId: 'alice' },
      { ...base, playerId: 'carol' },
    ];
    const plan = planRemoteBoatFleet(rowers, 100, 0);
    expect(plan.slots.map((s) => s.playerId)).toEqual(['alice', 'bob', 'carol']);
  });

  it('drops the furthest rowers above capacity and reports them', () => {
    const rowers: RemoteRower[] = Array.from({ length: REMOTE_FLEET_CAPACITY + 5 }, (_, i) => ({
      playerId: `p${i.toString().padStart(3, '0')}`,
      displayName: `R${i}`,
      routeId: 'route',
      distanceM: i * 100,
      speedMps: 0,
      tClient: 0,
      tReceived: 0,
    }));
    const plan = planRemoteBoatFleet(rowers, 0, 0);
    expect(plan.slots.length).toBe(REMOTE_FLEET_CAPACITY);
    expect(plan.droppedPlayerIds).toHaveLength(5);
    // The closest ones kept, the five furthest dropped.
    const kept = new Set(plan.slots.map((s) => s.playerId));
    for (let i = REMOTE_FLEET_CAPACITY; i < rowers.length; i += 1) {
      expect(kept.has(rowers[i]!.playerId)).toBe(false);
    }
  });

  it('attaches the deterministic hull tint to each slot', () => {
    const rower: RemoteRower = {
      playerId: 'intervals:x',
      displayName: 'X',
      routeId: 'route',
      distanceM: 50,
      speedMps: 3,
      tClient: 0,
      tReceived: 0,
    };
    const plan = planRemoteBoatFleet([rower], 0, 0);
    expect(plan.slots[0]?.tintRGBA).toHaveLength(4);
    expect(plan.slots[0]?.tintRGBA[3]).toBe(1);
  });
});
