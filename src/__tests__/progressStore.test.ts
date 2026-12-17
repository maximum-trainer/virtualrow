// #1144 — progression store: PBs per piece, history badges, journey unlocks.
import { beforeEach, describe, expect, it } from 'vitest';
import {
  clearProgress,
  lifetimeMetres,
  loadProgress,
  rebuildProgress,
  recordCompletedRow,
} from '../lib/adapters/progressStore';
import type { ActivitySample, WorkoutSummary } from '../lib/types';
import { journeyFromData, type JourneyData } from '../lib/domain/journeys';
import thames from '../data/journeys/thames.json';

const THAMES = journeyFromData(thames as unknown as JourneyData);

const steady = (metres: number, secondsPer500: number): ActivitySample[] => {
  const speed = 500 / secondsPer500;
  const out: ActivitySample[] = [];
  const total = metres / speed;
  for (let t = 0; t < total; t++) out.push({ t, distance: t * speed });
  out.push({ t: total, distance: metres });
  return out;
};

const summary = (id: string, day: number, distance: number): WorkoutSummary =>
  ({
    id,
    routeId: 'r',
    routeName: 'R',
    startTime: new Date(2026, 11, day, 9),
    duration: 600,
    distance,
    averagePace: 120,
    calories: 0,
    isActive: false,
    sampleCount: 1,
    splitCount: 0,
  }) as WorkoutSummary;

const USER = 'u1';

describe('progressStore', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('has no record until a row is counted', () => {
    expect(loadProgress(USER)).toBeNull();
  });

  // #1425 (RR-27) FR3 — a row begun part-way sets no PB (so no ranking).
  it('a part-way row sets no PB', () => {
    const out = recordCompletedRow(USER, { id: 'p', startTime: new Date(2026, 11, 1), samples: steady(2000, 110), distance: 2000, startOffsetM: 1_000 }, [summary('p', 1, 2000)], THAMES);
    expect(out.improved).toEqual([]);
    expect(loadProgress(USER)?.pbsBySession['p']).toBeUndefined();
  });

  it('a first 2k sets PBs, a slower one does not, a faster one beats it and keeps the badge history', () => {
    const first = recordCompletedRow(USER, { id: 'a', startTime: new Date(2026, 11, 1), samples: steady(2000, 110), distance: 2000 }, [summary('a', 1, 2000)], THAMES);
    expect(first.improved.map((b) => b.pieceId)).toEqual(['100m', '500m', '1k', '2k']);

    const slower = recordCompletedRow(USER, { id: 'b', startTime: new Date(2026, 11, 2), samples: steady(2000, 115), distance: 2000 }, [summary('a', 1, 2000), summary('b', 2, 2000)], THAMES);
    expect(slower.improved).toEqual([]);

    const faster = recordCompletedRow(USER, { id: 'c', startTime: new Date(2026, 11, 3), samples: steady(2000, 107.5), distance: 2000 }, [summary('a', 1, 2000), summary('b', 2, 2000), summary('c', 3, 2000)], THAMES);
    const twoK = faster.improved.find((b) => b.pieceId === '2k');
    expect(twoK?.seconds).toBeCloseTo(430, 1);
    expect(twoK?.previousSeconds).toBeCloseTo(440, 1);
    expect(twoK?.sessionId).toBe('c');

    const record = loadProgress(USER)!;
    expect(record.pbsBySession).toMatchObject({ a: ['100m', '500m', '1k', '2k'], b: [], c: ['100m', '500m', '1k', '2k'] });
  });

  it('counting the same row twice changes nothing', () => {
    const row = { id: 'a', startTime: new Date(2026, 11, 1), samples: steady(1000, 110), distance: 1000 };
    recordCompletedRow(USER, row, [summary('a', 1, 1000)], THAMES);
    expect(recordCompletedRow(USER, row, [summary('a', 1, 1000)], THAMES).improved).toEqual([]);
  });

  it('unlocks the next Thames stage when a 0.5 km row takes 49.8 km lifetime past 50 km', () => {
    const history = [summary('old', 1, 49_800), summary('new', 2, 500)];
    const { unlocked } = recordCompletedRow(USER, { id: 'new', startTime: new Date(2026, 11, 2), samples: steady(500, 120), distance: 500 }, history, THAMES);
    expect(unlocked.map((s) => s.index)).toEqual([1]);
    expect(lifetimeMetres(history)).toBe(50_300);
  });

  it('rebuilds PBs from saved history oldest first', async () => {
    const streams: Record<string, ActivitySample[]> = { a: steady(2000, 110), b: steady(2000, 105) };
    const record = await rebuildProgress(USER, [summary('b', 5, 2000), summary('a', 1, 2000)], async (id) => streams[id] ?? null);
    const twoK = record.bests.find((b) => b.pieceId === '2k');
    expect(twoK?.sessionId).toBe('b');
    expect(twoK?.previousSeconds).toBeCloseTo(440, 6);
    expect(record.pbsBySession['a']).toEqual(['100m', '500m', '1k', '2k']);
    expect(loadProgress(USER)).toEqual(record);
    clearProgress(USER);
    expect(loadProgress(USER)).toBeNull();
  });
});
