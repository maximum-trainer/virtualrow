// #438 Phase 2b: fleet planner laws.
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { RemoteRower } from '../../lib/adapters/presenceService';
import { EVICT_AFTER_MS, remoteBoatTint } from '../../lib/renderer/plan/remoteBoats';
import {
  DEFAULT_DRIVE_RATIO,
  MIN_ANIMATION_STROKE_RATE_SPM,
  REMOTE_FLEET_CAPACITY,
  SIT_EASY_BELOW_MPS,
  animationStrokeRate,
  planRemoteBoatFleet,
  strokePhaseAt,
} from '../../lib/renderer/plan/remoteBoatFleet';
import { cadenceForPace } from '../../lib/domain/concept2';
import { remoteSlotSweep } from '../../lib/renderer/engine/remoteFleetWriter';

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
  it('#1143 carries a race opponent\'s lane offset to its slot', () => {
    const plan = planRemoteBoatFleet(
      [{ playerId: 'a', displayName: 'A', routeId: 'route', distanceM: 10, speedMps: 4, tClient: 0, tReceived: 0, laneOffsetM: 8 }],
      0,
      0,
    );
    expect(plan.slots[0]!.laneOffsetM).toBe(8);
  });

  it('#1407 (RR-10) Scenario: opponent rating 34 — one stroke cycle takes 1.76 s', () => {
    const plan = planRemoteBoatFleet(
      [{ playerId: 'a', displayName: 'A', routeId: 'route', distanceM: 10, speedMps: 5, tClient: 0, tReceived: 0, strokeRate: 34, strokePhase: 0, driveRatio: 0.4 }],
      0,
      0,
    );
    const slot = plan.slots[0]!;
    const cycleMs = 60_000 / slot.strokeRateSpm;
    expect(cycleMs / 1000).toBeCloseTo(1.76, 1);
    expect(strokePhaseAt(slot, cycleMs * 0.999)).toBeGreaterThan(0.99);
  });

  describe('#1421 (RR-23)', () => {
    const live = (patch: Partial<RemoteRower> = {}): RemoteRower => ({
      playerId: 'a', displayName: 'A', routeId: 'route', distanceM: 150, speedMps: 4, tClient: 0, tReceived: 0, ...patch,
    });

    it('Scenario: Rower 150 m ahead — their boat has a rower in it, rowing at their rate', () => {
      const [slot] = planRemoteBoatFleet([live({ strokeRate: 26 })], 0, 0).slots;
      expect(slot).not.toHaveProperty('useBillboard');
      expect(slot!.easy).toBe(false);
      expect(slot!.strokeRateSpm).toBe(26);
    });

    it('Scenario: Rower sitting still — blades rest on the water and do not move', () => {
      const [slot] = planRemoteBoatFleet([live({ speedMps: 0, strokeRate: 24 })], 0, 0).slots;
      expect(slot!.easy).toBe(true);
      expect(remoteSlotSweep('male', slot!, 0)).toBe(remoteSlotSweep('male', slot!, 1_234));
    });

    it('FR3: under 0.3 m/s sits easy; at 0.3 m/s rows', () => {
      expect(planRemoteBoatFleet([live({ speedMps: 0.29 })], 0, 0).slots[0]!.easy).toBe(true);
      expect(planRemoteBoatFleet([live({ speedMps: SIT_EASY_BELOW_MPS })], 0, 0).slots[0]!.easy).toBe(false);
    });

    it('FR3: a moving rower with no rate, or under 14 spm, rows at the rate its speed implies', () => {
      // 4 m/s is 2:05 /500 m.
      expect(animationStrokeRate(undefined, 4)).toBe(cadenceForPace(125));
      expect(animationStrokeRate(9, 4)).toBe(cadenceForPace(125));
      expect(animationStrokeRate(30, 4)).toBe(30);
      expect(animationStrokeRate(undefined, 0)).toBe(MIN_ANIMATION_STROKE_RATE_SPM);
    });

    it('FR2: a silent rower is drawn no more than 1.5 s × speed past its last word, and eases off', () => {
      const at = (nowMs: number) => planRemoteBoatFleet([live({ distanceM: 1_000, speedMps: 4 })], 0, nowMs).slots[0]!;
      expect(at(25_000).distanceM).toBeCloseTo(1_006, 6);
      expect(at(2_250).distanceM).toBeCloseTo(1_006, 6);
      expect(at(2_250).easy).toBe(false);
      expect(at(3_000).easy).toBe(true);
      expect(at(25_000).easy).toBe(true);
    });
  });

  it('#1407 FR6 — a finished race crew sits easy', () => {
    const done = { playerId: 'a', displayName: 'A', routeId: 'route', distanceM: 2000, speedMps: 4, tClient: 0, tReceived: 0, finished: true };
    expect(planRemoteBoatFleet([done], 0, 0).slots[0]!.easy).toBe(true);
    expect(planRemoteBoatFleet([{ ...done, finished: false }], 0, 0).slots[0]!.easy).toBe(false);
  });

  it('#1409 (RR-12) FR1 — a race crew\'s hull is its race colour; a live rower keeps the hashed hue', () => {
    const r = { playerId: 'a', displayName: 'A', routeId: 'route', distanceM: 10, speedMps: 5, tClient: 0, tReceived: 0 };
    const racing = planRemoteBoatFleet([{ ...r, raceColour: '#FFFFFF' }], 0, 0).slots[0]!;
    expect(racing.tintRGBA).toEqual([1, 1, 1, 1]);
    expect(racing.raceColour).toBe('#FFFFFF');
    const live = planRemoteBoatFleet([r], 0, 0).slots[0]!;
    expect(live.tintRGBA).toEqual(remoteBoatTint('a'));
    expect(live.raceColour).toBeUndefined();
  });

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

  it('#1418 (RR-20) FR3 / FR5: slots carry the dir; proximity and order use route position', () => {
    // Scenario: Reverse rower — I am 4,650 m into a 5,000 m route; they are 300 m into a reverse row.
    const rowers: RemoteRower[] = [
      { playerId: 'rev', displayName: 'Rev', routeId: 'route', distanceM: 4_700, dir: -1, speedMps: 0, tClient: 0, tReceived: 0 },
      { playerId: 'fwd', displayName: 'Fwd', routeId: 'route', distanceM: 300, speedMps: 0, tClient: 0, tReceived: 0 },
    ];
    const plan = planRemoteBoatFleet(rowers, 4_650, 0, 5_000);
    expect(plan.slots.map((s) => [s.playerId, s.dir, s.distanceM])).toEqual([
      ['rev', -1, 4_700],
      ['fwd', 1, 300],
    ]);
  });

  it('#1418 FR3: law — every slot is on the route', () => {
    fc.assert(
      fc.property(
        fc.array(fc.record({ r: arbRower, dir: fc.constantFrom<1 | -1>(1, -1) }), { maxLength: 30 }),
        fc.double({ min: 1, max: 20_000, noNaN: true }),
        fc.integer({ min: 0, max: 1_000_000 }),
        (rows, lengthM, now) => {
          const plan = planRemoteBoatFleet(rows.map(({ r, dir }) => ({ ...r, dir })), 0, now, lengthM);
          return plan.slots.every((s) => s.distanceM >= 0 && s.distanceM <= lengthM);
        },
      ),
      { seed: SEED, numRuns: 80 },
    );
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

  // #1083 — stroke animation and LOD.
  describe('#1083 stroke animation and LOD', () => {
    const base = { displayName: '', routeId: 'route', distanceM: 0, speedMps: 3, tClient: 0, tReceived: 0 };

    it('passes appearance through to the slot (D5)', () => {
      const r: RemoteRower = {
        ...base,
        playerId: 'with-appearance',
        appearance: {
          crew: 'female',
          top: [0.1, 0.2, 0.3],
          shorts: [0.4, 0.5, 0.6],
          shoes: [0, 0, 0],
          hair: [0.2, 0.1, 0.05],
          hat: [1, 1, 1],
          hairstyle: 'short',
          hatStyle: 'cap',
        },
      };
      const [slot] = planRemoteBoatFleet([r], 0, 0).slots;
      expect(slot?.appearance?.crew).toBe('female');
      expect(slot?.appearance?.top).toEqual([0.1, 0.2, 0.3]);
    });

    it('passes stroke phase, rate and drive ratio through to the slot', () => {
      const r: RemoteRower = {
        ...base,
        playerId: 'with-phase',
        strokeRate: 28,
        strokePhase: 0.25,
        driveRatio: 0.45,
      };
      const plan = planRemoteBoatFleet([r], 0, 0);
      expect(plan.slots[0]).toMatchObject({
        strokePhase: 0.25,
        strokeRateSpm: 28,
        driveRatio: 0.45,
        hasPhaseData: true,
      });
    });

    it('falls back to a deterministic phase seed when no phase data arrived', () => {
      const r: RemoteRower = { ...base, playerId: 'anon-a', strokeRate: 24 };
      const plan = planRemoteBoatFleet([r], 0, 0);
      const plan2 = planRemoteBoatFleet([r], 0, 0);
      const slot = plan.slots[0]!;
      expect(slot.hasPhaseData).toBe(false);
      expect(slot.strokePhase).toBeGreaterThanOrEqual(0);
      expect(slot.strokePhase).toBeLessThan(1);
      expect(plan2.slots[0]?.strokePhase).toBe(slot.strokePhase);
    });

    it('seeds different ids to different phases so they stroke out of unison', () => {
      // Sample across ten distinct ids; mean seed spread must be above 0.1.
      const seeds: number[] = [];
      for (let i = 0; i < 10; i += 1) {
        const r: RemoteRower = { ...base, playerId: `anon-${i}`, strokeRate: 24 };
        seeds.push(planRemoteBoatFleet([r], 0, 0).slots[0]!.strokePhase);
      }
      const unique = new Set(seeds);
      expect(unique.size).toBe(seeds.length);
    });

    it('a tiny spm gives way to the rate the speed implies (#1421 FR3), never under the floor', () => {
      const r: RemoteRower = { ...base, playerId: 'crawl', strokeRate: 5 };
      const [slot] = planRemoteBoatFleet([r], 0, 0).slots;
      expect(slot?.strokeRateSpm).toBe(Math.max(MIN_ANIMATION_STROKE_RATE_SPM, cadenceForPace(500 / 3)));
    });

    it('defaults the drive ratio when none was published', () => {
      const r: RemoteRower = { ...base, playerId: 'no-dr' };
      const [slot] = planRemoteBoatFleet([r], 0, 0).slots;
      expect(slot?.driveRatio).toBe(DEFAULT_DRIVE_RATIO);
    });

    it('strokePhaseAt wraps back into [0, 1) across a cycle', () => {
      // 30 spm → one stroke is 2 s. Anchor the rower at tReceived = nowMs so
      // ageMs = 0 and slot.tAnchorMs = nowMs; advancing from there is cleaner.
      const r: RemoteRower = {
        ...base,
        playerId: 'p',
        strokeRate: 30,
        strokePhase: 0.5,
        tReceived: 1_000,
      };
      const plan = planRemoteBoatFleet([r], 0, 1_000);
      const slot = plan.slots[0]!;
      expect(slot.tAnchorMs).toBe(1_000);
      // At the anchor: unchanged.
      expect(strokePhaseAt(slot, 1_000)).toBeCloseTo(0.5, 5);
      // +1 s: advance half a stroke; 0.5 + 0.5 = 1.0 wraps to 0.
      expect(strokePhaseAt(slot, 2_000)).toBeCloseTo(0.0, 5);
      // +2 s: a full cycle; back to 0.5.
      expect(strokePhaseAt(slot, 3_000)).toBeCloseTo(0.5, 5);
    });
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
