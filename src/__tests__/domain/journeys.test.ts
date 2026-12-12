// #1144 FR5 / FR6 — cumulative journeys and stage unlocks (Dan 12-12: one
// journey, the Thames source to sea, a new stage every 50 km; unlocks are
// the stages only).
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { THAMES_JOURNEY, journeyProgress, stagesOf, unlocksBetween } from '../../lib/domain/journeys';

describe('THAMES_JOURNEY', () => {
  it('runs 346 km from Thames Head to the sea in 50 km stages', () => {
    expect(THAMES_JOURNEY.totalMetres).toBe(346_000);
    expect(THAMES_JOURNEY.stageMetres).toBe(50_000);
    const first = THAMES_JOURNEY.waypoints[0]!;
    const last = THAMES_JOURNEY.waypoints[THAMES_JOURNEY.waypoints.length - 1]!;
    expect(first).toMatchObject({ name: 'Thames Head', km: 0 });
    expect(last.km).toBe(346);
    // Waypoints run downstream: river km rises, and the river flows east overall.
    for (let i = 1; i < THAMES_JOURNEY.waypoints.length; i++) {
      expect(THAMES_JOURNEY.waypoints[i]!.km).toBeGreaterThan(THAMES_JOURNEY.waypoints[i - 1]!.km);
    }
    expect(last.lng).toBeGreaterThan(first.lng);
  });

  it('has seven stages, the last one short, each named from and to a place', () => {
    const stages = stagesOf(THAMES_JOURNEY);
    expect(stages).toHaveLength(7);
    expect(stages[0]).toMatchObject({ index: 0, startMetres: 0, endMetres: 50_000, from: 'Thames Head' });
    expect(stages[6]).toMatchObject({ index: 6, startMetres: 300_000, endMetres: 346_000, to: 'The Nore' });
    for (const s of stages) expect(s.from).not.toBe(s.to);
  });
});

describe('journeyProgress', () => {
  it('places the rower on the line by river distance', () => {
    const p = journeyProgress(THAMES_JOURNEY, 90_000);
    expect(p.stageIndex).toBe(1);
    expect(p.stagesUnlocked).toBe(2);
    expect(p.fraction).toBeCloseTo(90 / 346, 6);
    // Oxford is at river km 90 in the waypoint list.
    const oxford = THAMES_JOURNEY.waypoints.find((w) => w.name === 'Oxford')!;
    expect(p.position.lat).toBeCloseTo(oxford.lat, 6);
    expect(p.position.lng).toBeCloseTo(oxford.lng, 6);
    expect(p.complete).toBe(false);
  });

  it('caps at the sea and says the journey is complete', () => {
    const p = journeyProgress(THAMES_JOURNEY, 400_000);
    expect(p.metres).toBe(346_000);
    expect(p.fraction).toBe(1);
    expect(p.complete).toBe(true);
    expect(p.stagesUnlocked).toBe(7);
  });

  it('law: progress never goes backwards as metres grow', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 500_000, noNaN: true }), fc.double({ min: 0, max: 100_000, noNaN: true }), (a, d) => {
        const p = journeyProgress(THAMES_JOURNEY, a);
        const q = journeyProgress(THAMES_JOURNEY, a + d);
        expect(q.fraction).toBeGreaterThanOrEqual(p.fraction);
        expect(q.stagesUnlocked).toBeGreaterThanOrEqual(p.stagesUnlocked);
      }),
    );
  });
});

describe('unlocksBetween', () => {
  it('unlocks the next stage when a 0.5 km row takes 49.8 km lifetime past 50 km', () => {
    const unlocked = unlocksBetween(THAMES_JOURNEY, 49_800, 50_300);
    expect(unlocked.map((s) => s.index)).toEqual([1]);
  });

  it('unlocks nothing inside a stage, and every stage crossed on a long row', () => {
    expect(unlocksBetween(THAMES_JOURNEY, 10_000, 40_000)).toEqual([]);
    expect(unlocksBetween(THAMES_JOURNEY, 49_000, 151_000).map((s) => s.index)).toEqual([1, 2, 3]);
    expect(unlocksBetween(THAMES_JOURNEY, 345_000, 360_000)).toEqual([]);
  });
});
