import { describe, expect, it } from 'vitest';
import type { RemoteRower } from '../lib/adapters/presenceService';
import { createRemoteRoster, remoteRowerClock } from '../lib/renderer/engine/remoteRoster';

/**
 * RR-07 / RR-09 laptop check (15 Dec 2026): after the start, opponents the
 * race board put 1–15 m from me were drawn metres behind. Rower times are on
 * the wall clock; the smoother was stepped on the frame clock.
 */
const WALL = 1_765_000_000_000;

const crew = (metres: number, atMs: number): RemoteRower => ({
  playerId: 'bot-4',
  displayName: 'Bot 4',
  routeId: 'r',
  distanceM: metres,
  speedMps: 4.5,
  tClient: atMs,
  tReceived: atMs,
  tListed: atMs,
  maxExtrapolationMs: 1500,
});

describe('remote roster clock', () => {
  it('stamps on the same clock as the race store and presence (Date.now)', () => {
    const before = Date.now();
    const t = remoteRowerClock();
    expect(t).toBeGreaterThanOrEqual(before);
    expect(t).toBeLessThanOrEqual(Date.now());
  });

  it('draws a crew near its newest sample, not its oldest', () => {
    let now = WALL;
    const roster = createRemoteRoster(() => now);
    // Ten states a second apart while the crew rows 4.5 m/s.
    let last = null;
    for (let s = 0; s <= 10; s += 1) {
      now = WALL + s * 1000;
      const sample = crew(s * 4.5, now);
      // Frames at 60 Hz between the states.
      for (let f = 0; f < 60; f += 1) {
        last = roster.step([sample], 0);
        now += 1000 / 60;
      }
    }
    const drawn = last?.plan.slots[0]?.distanceM ?? 0;
    // Newest sample 45 m at 10 s; drawn 300 ms behind → about 46 m, never the oldest (~9 m).
    expect(drawn).toBeGreaterThan(40);
    expect(drawn).toBeLessThan(50);
  });

  it('keeps a fresh crew visible (no eviction from a clock mismatch)', () => {
    const now = WALL;
    const roster = createRemoteRoster(() => now);
    const step = roster.step([crew(10, now)], 0);
    expect(step?.plan.slots).toHaveLength(1);
    expect(step?.plan.slots[0]?.alpha).toBe(1);
    expect(step?.nowMs).toBe(WALL);
  });

  it('returns null with nobody on the water', () => {
    expect(createRemoteRoster(() => WALL).step([], 0)).toBeNull();
  });
});
