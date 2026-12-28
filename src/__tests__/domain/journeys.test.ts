// #1144 FR5 / FR6 — cumulative journeys and stage unlocks (maintainer 12-12: one
// journey, the Thames source to sea, a new stage every 50 km; unlocks are
// the stages only). The Thames line is baked from OpenStreetMap data.
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { journeyFromData, journeyProgress, stagesOf, unlocksBetween, type JourneyData } from '../../lib/domain/journeys';
import thames from '../../data/journeys/thames.json';
import { loadThamesJourney } from '../../lib/ui/thamesJourney';

const THAMES = journeyFromData(thames as unknown as JourneyData);

/** A straight line due east along the equator: 1° of longitude ≈ 111.195 km. */
const straight: JourneyData = {
  id: 't',
  name: 'Test',
  source: 'test',
  start: 'Start',
  end: 'End',
  totalMetres: 0,
  line: [
    [0, 0],
    [1, 0],
    [2, 0],
  ],
  landmarks: [
    { name: 'Halfway Lock', kind: 'lock', metres: 111_195, lat: 0, lng: 1 },
    { name: 'Late Bridge', kind: 'bridge', metres: 200_000, lat: 0, lng: 1.8 },
  ],
};

describe('journeyFromData', () => {
  it('measures the line itself for the total length', () => {
    const j = journeyFromData(straight);
    expect(j.totalMetres / 1000).toBeCloseTo(222.39, 1);
    expect(j.cumulative).toHaveLength(3);
  });

  it('places the rower by distance along the line and names the landmarks either side', () => {
    const j = journeyFromData(straight);
    const p = journeyProgress(j, 55_597);
    expect(p.position.lng).toBeCloseTo(0.5, 3);
    expect(p.passed).toBeNull();
    expect(p.next?.name).toBe('Halfway Lock');
    expect(journeyProgress(j, 150_000).passed?.name).toBe('Halfway Lock');
  });
});

describe('the Thames journey (baked from OSM via Overture)', () => {
  it('runs about 338 km from Thames Head to the estuary off Southend', () => {
    expect(THAMES.start).toBe('Thames Head');
    expect(THAMES.end).toBe('Southend');
    expect(THAMES.totalMetres / 1000).toBeGreaterThan(330);
    expect(THAMES.totalMetres / 1000).toBeLessThan(350);
    const [first] = THAMES.line;
    const last = THAMES.line[THAMES.line.length - 1]!;
    expect(first![0]).toBeCloseTo(-2.0297, 3); // the Thames Head spring
    expect(first![1]).toBeCloseTo(51.6945, 3);
    expect(last[0]).toBeGreaterThan(0.6);
  });

  it('has the locks, bridges and sights in order downstream, each on the line', () => {
    const names = THAMES.landmarks.map((l) => l.name);
    for (const n of ["St.John's Lock", 'Osney Lock', 'Henley Bridge', 'Windsor Castle', 'Hampton Court Palace', 'Hammersmith Bridge', 'Tower Bridge', 'Thames Barrier']) {
      expect(names).toContain(n);
    }
    expect(THAMES.landmarks.filter((l) => l.kind === 'lock').length).toBeGreaterThanOrEqual(40);
    for (let i = 1; i < THAMES.landmarks.length; i++) {
      expect(THAMES.landmarks[i]!.metres).toBeGreaterThanOrEqual(THAMES.landmarks[i - 1]!.metres);
    }
    const at = (n: string) => THAMES.landmarks.find((l) => l.name === n)!.metres / 1000;
    expect(at('Osney Lock')).toBeLessThan(at('Henley Bridge'));
    expect(at('Putney Bridge')).toBeLessThan(at('Tower Bridge'));
    // Each landmark's position along the line is where the line actually is.
    for (const l of THAMES.landmarks) {
      const p = journeyProgress(THAMES, l.metres).position;
      expect(Math.abs(p.lat - l.lat) + Math.abs(p.lng - l.lng)).toBeLessThan(0.03);
    }
  });

  it('has seven 50 km stages, the last one short, named after places on the river', () => {
    const stages = stagesOf(THAMES);
    expect(stages).toHaveLength(7);
    expect(stages[0]).toMatchObject({ startMetres: 0, endMetres: 50_000, from: 'Thames Head' });
    expect(stages[6]).toMatchObject({ startMetres: 300_000, endMetres: THAMES.totalMetres, to: 'Southend' });
    for (const s of stages) expect(s.from).not.toBe(s.to);
  });

  it('caps at the sea and says the journey is complete', () => {
    const p = journeyProgress(THAMES, 400_000);
    expect(p.metres).toBe(THAMES.totalMetres);
    expect(p.fraction).toBe(1);
    expect(p.complete).toBe(true);
    expect(p.stagesUnlocked).toBe(7);
  });

  it('law: progress never goes backwards as metres grow', () => {
    fc.assert(
      fc.property(fc.double({ min: 0, max: 500_000, noNaN: true }), fc.double({ min: 0, max: 100_000, noNaN: true }), (a, d) => {
        const p = journeyProgress(THAMES, a);
        const q = journeyProgress(THAMES, a + d);
        expect(q.fraction).toBeGreaterThanOrEqual(p.fraction);
        expect(q.stagesUnlocked).toBeGreaterThanOrEqual(p.stagesUnlocked);
      }),
    );
  });

  it('loads on demand as the same journey', async () => {
    const j = await loadThamesJourney();
    expect(j.totalMetres).toBe(THAMES.totalMetres);
    expect(await loadThamesJourney()).toBe(j);
  });
});

describe('unlocksBetween', () => {
  it('unlocks the next stage when a 0.5 km row takes 49.8 km lifetime past 50 km', () => {
    expect(unlocksBetween(THAMES, 49_800, 50_300).map((s) => s.index)).toEqual([1]);
  });

  it('unlocks nothing inside a stage, and every stage crossed on a long row', () => {
    expect(unlocksBetween(THAMES, 10_000, 40_000)).toEqual([]);
    expect(unlocksBetween(THAMES, 49_000, 151_000).map((s) => s.index)).toEqual([1, 2, 3]);
    expect(unlocksBetween(THAMES, 337_000, 360_000)).toEqual([]);
  });
});
