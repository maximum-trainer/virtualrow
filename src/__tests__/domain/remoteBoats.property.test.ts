// #438 Phase 2 (NFR2): property laws for the dead-reckoning smoother.
//
// Under the StrykerJS mutation gate alongside the FIT encoder (#588 FR4).
import { describe, it, expect } from 'vitest';
import fc from 'fast-check';
import type { RemoteRower } from '../../lib/adapters/presenceService';
import {
  DISCONNECTED_ALPHA,
  EVICT_AFTER_MS,
  STALE_AFTER_MS,
  remoteBoatTint,
  smoothRemoteRower,
} from '../../lib/renderer/plan/remoteBoats';

const SEED = 0x43800042;
const NUM_RUNS = 120;

const arbRower: fc.Arbitrary<RemoteRower> = fc.record({
  playerId: fc
    .stringMatching(/^(intervals|anon):[a-z0-9-]{1,32}$/)
    .filter((s) => s.length > 0),
  displayName: fc.string({ minLength: 0, maxLength: 24 }),
  routeId: fc.constant('route-contract'),
  distanceM: fc.double({ min: 0, max: 20_000, noNaN: true }),
  speedMps: fc.double({ min: 0, max: 7, noNaN: true }),
  tClient: fc.integer({ min: 0, max: 10_000_000 }),
  tReceived: fc.integer({ min: 0, max: 10_000_000 }),
});

describe('smoothRemoteRower (NFR2 property laws)', () => {
  it('is monotone in time: later `nowMs` → distance never decreases', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 60_000 }), (rower, delta) => {
        const a = smoothRemoteRower(rower, rower.tReceived);
        const b = smoothRemoteRower(rower, rower.tReceived + delta);
        expect(b.distanceM).toBeGreaterThanOrEqual(a.distanceM);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('#1418 (RR-20) FR7: moves only along its dir, and FR3: stays on the route', () => {
    fc.assert(
      fc.property(
        arbRower,
        fc.constantFrom<1 | -1>(1, -1),
        fc.integer({ min: 0, max: 60_000 }),
        fc.double({ min: 1, max: 20_000, noNaN: true }),
        (rower, dir, delta, lengthM) => {
          const r = { ...rower, dir };
          const a = smoothRemoteRower(r, rower.tReceived, lengthM);
          const b = smoothRemoteRower(r, rower.tReceived + delta, lengthM);
          expect(b.dir).toBe(dir);
          expect((b.distanceM - a.distanceM) * dir).toBeGreaterThanOrEqual(0);
          expect(b.distanceM).toBeGreaterThanOrEqual(0);
          expect(b.distanceM).toBeLessThanOrEqual(lengthM);
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('#1418 FR3: a boat coming down the route is reckoned toward its start', () => {
    const r: RemoteRower = { playerId: 'a', displayName: 'a', routeId: 'r', distanceM: 4_700, speedMps: 4, dir: -1, tClient: 0, tReceived: 0 };
    expect(smoothRemoteRower(r, 1_000, 5_000).distanceM).toBeCloseTo(4_696, 9);
    expect(smoothRemoteRower({ ...r, distanceM: 2 }, 1_000, 5_000).distanceM).toBe(0);
  });

  it('is idempotent: equal inputs → structurally equal outputs', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 60_000 }), (rower, age) => {
        const now = rower.tReceived + age;
        expect(smoothRemoteRower(rower, now)).toEqual(smoothRemoteRower(rower, now));
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('TTL: age ≥ EVICT_AFTER_MS ⇒ visibility "gone", alpha 0', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 600_000 }), (rower, extra) => {
        const smoothed = smoothRemoteRower(rower, rower.tReceived + EVICT_AFTER_MS + extra);
        expect(smoothed.visibility).toBe('gone');
        expect(smoothed.alpha).toBe(0);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('fresh: age < STALE_AFTER_MS ⇒ visibility "fresh", alpha 1', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: STALE_AFTER_MS - 1 }), (rower, age) => {
        const smoothed = smoothRemoteRower(rower, rower.tReceived + age);
        expect(smoothed.visibility).toBe('fresh');
        expect(smoothed.alpha).toBe(1);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('stale: STALE_AFTER_MS ≤ age < EVICT_AFTER_MS ⇒ alpha in (0, 1], decreasing', () => {
    fc.assert(
      fc.property(
        arbRower,
        fc.integer({ min: STALE_AFTER_MS, max: EVICT_AFTER_MS - 2 }),
        fc.integer({ min: 1, max: EVICT_AFTER_MS - STALE_AFTER_MS - 1 }),
        (rower, age, step) => {
          const later = Math.min(age + step, EVICT_AFTER_MS - 1);
          const earlier = smoothRemoteRower(rower, rower.tReceived + age);
          const next = smoothRemoteRower(rower, rower.tReceived + later);
          expect(earlier.visibility).toBe('stale');
          expect(earlier.alpha).toBeGreaterThan(0);
          expect(earlier.alpha).toBeLessThanOrEqual(1);
          expect(next.alpha).toBeLessThanOrEqual(earlier.alpha);
        },
      ),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('clamps negative speed to zero so monotonicity still holds', () => {
    const r: RemoteRower = {
      playerId: 'intervals:test',
      displayName: 'Test',
      routeId: 'route-contract',
      distanceM: 100,
      speedMps: -4,
      tClient: 0,
      tReceived: 0,
    };
    const smoothed = smoothRemoteRower(r, 5_000);
    expect(smoothed.speedMps).toBe(0);
    expect(smoothed.distanceM).toBe(100);
  });

  it('ignores clock skew: negative age is treated as zero', () => {
    const r: RemoteRower = {
      playerId: 'intervals:test',
      displayName: 'Test',
      routeId: 'route-contract',
      distanceM: 100,
      speedMps: 4,
      tClient: 5_000,
      tReceived: 10_000,
    };
    const smoothed = smoothRemoteRower(r, 5_000);
    expect(smoothed.ageMs).toBe(0);
    expect(smoothed.distanceM).toBe(100);
    expect(smoothed.visibility).toBe('fresh');
  });
});

describe('#1400 (RR-03) race opponents', () => {
  it('#1421 (RR-23) FR2 law: with no cap given, a live rower is never drawn more than speed × 1.5 s on, and slows to a stop by 3 s', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 600_000 }), (r, dt) => {
        const out = smoothRemoteRower(r, r.tReceived + dt);
        expect(out.distanceM - r.distanceM).toBeLessThanOrEqual(r.speedMps * 1.5 + 1e-9);
        if (dt >= 3_000) expect(out.speedMps).toBe(0);
        if (dt <= 1_500) expect(out.speedMps).toBe(r.speedMps);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('law: with a cap, extrapolation never adds more than speed × cap', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 0, max: 600_000 }), (r, cap, dt) => {
        const out = smoothRemoteRower({ ...r, maxExtrapolationMs: cap }, r.tReceived + dt);
        expect(out.distanceM - r.distanceM).toBeLessThanOrEqual((r.speedMps * cap) / 1000 + 1e-9);
        expect(out.distanceM).toBeGreaterThanOrEqual(r.distanceM);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('law: a crew the room still lists never fades, however old its last metres', () => {
    fc.assert(
      fc.property(arbRower, fc.integer({ min: 0, max: 9_999 }), fc.integer({ min: 0, max: 600_000 }), (r, listedAgo, dt) => {
        const now = r.tReceived + dt;
        const out = smoothRemoteRower({ ...r, tListed: now - listedAgo }, now);
        expect(out.visibility).toBe('fresh');
        expect(out.alpha).toBe(1);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('Scenario: opponent stops at 105 m — 8 s later it is drawn within 2 m of 105 m', () => {
    const out = smoothRemoteRower(
      { playerId: 'b', displayName: 'B', routeId: 'r', distanceM: 105, speedMps: 5, tClient: 0, tReceived: 0, tListed: 7900, maxExtrapolationMs: 1500 },
      8000,
    );
    // The store decays the speed to 0 after 1.5 s; the cap alone holds it to +7.5 m.
    expect(out.distanceM).toBeLessThanOrEqual(105 + 7.5);
    const decayed = smoothRemoteRower(
      { playerId: 'b', displayName: 'B', routeId: 'r', distanceM: 105, speedMps: 0, tClient: 0, tReceived: 0, tListed: 7900, maxExtrapolationMs: 1500 },
      8000,
    );
    expect(Math.abs(decayed.distanceM - 105)).toBeLessThanOrEqual(2);
    expect(decayed.alpha).toBe(1);
  });

  it('a disconnected crew is drawn at half alpha, in place', () => {
    const out = smoothRemoteRower(
      { playerId: 'b', displayName: 'B', routeId: 'r', distanceM: 300, speedMps: 0, tClient: 0, tReceived: 0, tListed: 100, disconnected: true },
      200,
    );
    expect(out.alpha).toBe(DISCONNECTED_ALPHA);
    expect(out.visibility).toBe('fresh');
    expect(out.distanceM).toBe(300);
  });
});

describe('remoteBoatTint', () => {
  it('is deterministic in playerId (two clients see the same colour)', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 48 }), (id) => {
        expect(remoteBoatTint(id)).toEqual(remoteBoatTint(id));
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('returns a linear-RGBA tuple in [0, 1] with alpha 1', () => {
    fc.assert(
      fc.property(fc.string({ minLength: 1, maxLength: 48 }), (id) => {
        const [r, g, b, a] = remoteBoatTint(id);
        for (const c of [r, g, b]) {
          expect(c).toBeGreaterThanOrEqual(0);
          expect(c).toBeLessThanOrEqual(1);
        }
        expect(a).toBe(1);
      }),
      { seed: SEED, numRuns: NUM_RUNS },
    );
  });

  it('spreads 20 distinct ids across at least 8 distinct hues (palette fan-out)', () => {
    const ids = Array.from({ length: 20 }, (_, i) => `intervals:${i}:${(i * 37) % 97}`);
    const tints = new Set(ids.map((id) => remoteBoatTint(id).slice(0, 3).join(',')));
    expect(tints.size).toBeGreaterThanOrEqual(8);
  });
});
