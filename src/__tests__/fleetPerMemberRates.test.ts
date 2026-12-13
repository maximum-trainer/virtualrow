import { describe, expect, it } from 'vitest';

import { cadenceForPace } from '../lib/domain/concept2';
import {
  advanceFleet,
  createFleet,
  mutableFleet,
  advanceFleetInPlace,
} from '../lib/renderer/engine/fleet';

/** #1140 FR1 — each fleet member has its own stroke clock driven by its own rate. */
describe('#1140 fleet per-member stroke rates', () => {
  it('tags every member with a cadence from its own effective pace', () => {
    const state = mutableFleet(createFleet({ count: 4, routeMeters: 2_000, routeId: 'rate-test' }));
    // Hand the fleet a player pace near 2:00/500m (4.17 m/s) and
    // advance a tick: `advanceFleetInPlace` smooths the pace onto that.
    for (let i = 0; i < 10; i += 1) {
      advanceFleetInPlace(state, i * 4.17, 1);
    }
    for (const m of state.members) {
      const memberMps = state.paceMps * m.speedFactor;
      const expected = cadenceForPace(500 / memberMps);
      expect(m.cadenceSpm).toBe(expected);
    }
  });

  it('advances each member strokePhase at its own cadence', () => {
    const state = mutableFleet(createFleet({ count: 4, routeMeters: 2_000, routeId: 'phase-test' }));
    for (let i = 0; i < 10; i += 1) {
      advanceFleetInPlace(state, i * 4.17, 1);
    }
    const before = state.members.map((m) => m.strokePhase);
    advanceFleetInPlace(state, 10 * 4.17 + 4.17, 1);
    const after = state.members.map((m) => m.strokePhase);
    // Everyone moved somewhere.
    for (let i = 0; i < state.members.length; i += 1) {
      expect(after[i]).not.toBe(before[i]);
    }
    // And they didn't all advance by the same step: at the same player
    // pace, the ±8% speed spread gives each member a different cadence
    // once it clears cadenceForPace's piecewise rounding.
    const steps = new Set(state.members.map((m) => Math.round(m.cadenceSpm)));
    expect(steps.size).toBeGreaterThan(1);
  });

  it('starts each member on a different phase (not in lockstep)', () => {
    const state = createFleet({ count: 4, routeMeters: 2_000, routeId: 'init-phase' });
    const phases = new Set(state.members.map((m) => m.strokePhase.toFixed(6)));
    expect(phases.size).toBe(state.members.length);
  });

  it('the acceptance scenario: pace boat at 1:45 vs player at 20 spm → cadenceForPace(105)', () => {
    // A member with speedFactor = 1 at player paceMps = 500/105 should
    // land exactly on cadenceForPace(105) = 30 spm. The pace smoother
    // has a 20 s time constant, so drive it for 200 s to converge.
    const state = mutableFleet(createFleet({ count: 1, routeMeters: 2_000, routeId: 'ac' }));
    const first = state.members[0];
    if (!first) throw new Error('fleet member missing');
    first.speedFactor = 1;
    const v = 500 / 105;
    for (let i = 0; i < 200; i += 1) advanceFleetInPlace(state, i * v, 1);
    expect(first.cadenceSpm).toBe(cadenceForPace(105));
  });

  it('keeps strokePhase in [0, 1)', () => {
    const state = mutableFleet(createFleet({ count: 4, routeMeters: 2_000, routeId: 'wrap' }));
    for (let i = 0; i < 1000; i += 1) advanceFleetInPlace(state, i * 4.17, 0.5);
    for (const m of state.members) {
      expect(m.strokePhase).toBeGreaterThanOrEqual(0);
      expect(m.strokePhase).toBeLessThan(1);
    }
  });

  it('createFleet exposes the new fields on every member', () => {
    const state = createFleet({ count: 4, routeMeters: 2_000, routeId: 'fields' });
    for (const m of state.members) {
      expect(typeof m.cadenceSpm).toBe('number');
      expect(typeof m.strokePhase).toBe('number');
    }
  });

  it('advanceFleet (new-state variant) carries the fields forward', () => {
    const state = createFleet({ count: 4, routeMeters: 2_000, routeId: 'carry' });
    const next = advanceFleet(state, 10, 1);
    for (const m of next.members) {
      expect(typeof m.cadenceSpm).toBe('number');
      expect(typeof m.strokePhase).toBe('number');
    }
  });
});
