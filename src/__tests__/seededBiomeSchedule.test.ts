/**
 * #1184 (RV2-08) FR2 — seeded biome sequence.
 *
 * - Deterministic per route id (same id → same reaches on reload).
 * - Two different ids → the sequences differ.
 * - No reach longer than 900 m, none shorter than 300 m (except the last,
 *   which may be clipped to the route's end).
 * - At least five distinct biomes on any route past 1 500 m (six pool slots
 *   shuffled into the first six reaches, so by 1 800 m at most six slots
 *   are drawn and at least five distinct biomes have been seen).
 * - Acceptance: "no biome runs for more than 900 m" — adjacent reaches are
 *   never the same biome.
 */
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BIOME_POOL,
  REACH_MAX_METRES,
  REACH_MIN_METRES,
  profileAt,
  resolvePool,
  seededBiomeScheduleFor,
} from '../lib/adapters/seededBiomeSchedule';

describe('seededBiomeScheduleFor (#1184 FR2)', () => {
  it('is deterministic: same id and distance → same reaches', () => {
    const a = seededBiomeScheduleFor('route-x', 7000);
    const b = seededBiomeScheduleFor('route-x', 7000);
    expect(a).toEqual(b);
  });

  it('differs between route ids', () => {
    const a = seededBiomeScheduleFor('route-a', 7000);
    const b = seededBiomeScheduleFor('route-b', 7000);
    // Same length, but at least one reach differs in profile or bounds.
    const same = a.length === b.length && a.every((r, i) => {
      const other = b[i];
      return !!other
        && r.profile === other.profile
        && r.startMeters === other.startMeters
        && r.endMeters === other.endMeters;
    });
    expect(same).toBe(false);
  });

  it('every reach length is within [300, 900] metres (last may be clipped shorter)', () => {
    const s = seededBiomeScheduleFor('a-route', 10_000);
    for (let i = 0; i < s.length - 1; i += 1) {
      const r = s[i]!;
      const len = r.endMeters - r.startMeters;
      expect(len).toBeGreaterThanOrEqual(REACH_MIN_METRES);
      expect(len).toBeLessThanOrEqual(REACH_MAX_METRES);
    }
    const last = s[s.length - 1]!;
    expect(last.endMeters - last.startMeters).toBeLessThanOrEqual(REACH_MAX_METRES);
    // The schedule covers the whole route.
    expect(last.endMeters).toBe(10_000);
    expect(s[0]!.startMeters).toBe(0);
  });

  it('no two adjacent reaches share a biome (no biome runs > 900 m)', () => {
    const s = seededBiomeScheduleFor('any-route', 15_000);
    for (let i = 1; i < s.length; i += 1) {
      expect(s[i]!.profile).not.toBe(s[i - 1]!.profile);
    }
  });

  it('a route past 1.8 km shows at least five distinct biomes', () => {
    const s = seededBiomeScheduleFor('any-route', 3_000);
    const seen = new Set(s.map((r) => r.profile));
    expect(seen.size).toBeGreaterThanOrEqual(5);
  });

  it('empty for a zero-length route', () => {
    expect(seededBiomeScheduleFor('x', 0)).toEqual([]);
  });

  it('tag biomes go first in the pool (curator intent is preserved)', () => {
    const pool = resolvePool(['forest']);
    expect(pool[0]).toBe('forest');
    // The default pool fills the remainder, deduplicated.
    for (const p of DEFAULT_BIOME_POOL) expect(pool).toContain(p);
    const asSet = new Set(pool);
    expect(asSet.size).toBe(pool.length);
  });

  it('profileAt looks up the reach for a mid-point', () => {
    const schedule = seededBiomeScheduleFor('route-x', 7000);
    const first = schedule[0]!;
    const mid = (first.startMeters + first.endMeters) / 2;
    expect(profileAt(schedule, mid)).toBe(first.profile);
    expect(profileAt(schedule, -1)).toBeNull();
    expect(profileAt(schedule, 1_000_000)).toBeNull();
  });
});
