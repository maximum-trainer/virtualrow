// #1144 FR2 / FR6 — the PB and unlock toasts' data for a just-saved row.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { progressForFinishedRow } from '../lib/ui/progressOnFinish';
import { loadProgress } from '../lib/adapters/progressStore';
import type { ActivitySample, WorkoutSummary } from '../lib/types';

const steady = (metres: number, secondsPer500: number): ActivitySample[] => {
  const speed = 500 / secondsPer500;
  const out: ActivitySample[] = [];
  for (let t = 0; t < metres / speed; t++) out.push({ t, distance: t * speed });
  out.push({ t: metres / speed, distance: metres });
  return out;
};
const summary = (id: string, day: number, distance: number): WorkoutSummary =>
  ({ id, routeId: 'r', routeName: 'R', startTime: new Date(2026, 11, day), duration: 1, distance, averagePace: 1, calories: 0, isActive: false, sampleCount: 1, splitCount: 0 }) as WorkoutSummary;

describe('progressForFinishedRow', () => {
  beforeEach(() => localStorage.clear());

  it('rebuilds older PBs first, so a slower first row after #1144 is not a PB', async () => {
    const history = [summary('old', 1, 2000), summary('new', 2, 2000)];
    const loadSamples = vi.fn(async (id: string) => (id === 'old' ? steady(2000, 105) : null));
    const out = await progressForFinishedRow('u', { id: 'new', startTime: new Date(2026, 11, 2), samples: steady(2000, 110), distance: 2000 }, {
      loadSummaries: () => history,
      loadSamples,
    });
    expect(out.improved).toEqual([]);
    expect(loadSamples).toHaveBeenCalledWith('old');
    expect(loadSamples).not.toHaveBeenCalledWith('new');
    expect(loadProgress('u')?.pbsBySession).toMatchObject({ old: ['100m', '500m', '1k', '2k'], new: [] });
  });

  it('reports a PB and the stage a row opens once a record exists', async () => {
    const first = { id: 'a', startTime: new Date(2026, 11, 1), samples: steady(500, 120), distance: 49_800 };
    await progressForFinishedRow('u', first, { loadSummaries: () => [summary('a', 1, 49_800)], loadSamples: async () => null });
    const out = await progressForFinishedRow('u', { id: 'b', startTime: new Date(2026, 11, 2), samples: steady(500, 100), distance: 500 }, {
      loadSummaries: () => [summary('a', 1, 49_800), summary('b', 2, 500)],
      loadSamples: async () => null,
    });
    expect(out.improved.map((p) => p.pieceId)).toEqual(['100m', '500m']);
    expect(out.unlocked.map((s) => s.index)).toEqual([1]);
  });
});
