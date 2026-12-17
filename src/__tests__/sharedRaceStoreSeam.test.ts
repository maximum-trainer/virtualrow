import { describe, expect, it } from 'vitest';
import { Effect } from 'effect';
import { testRaceDeps } from '../lib/ui/sharedRaceStore';

/** The signed-in lobby journey's seam: local races with bots, only under test seams. */
describe('testRaceDeps', () => {
  it('is off without test seams or without a crew count', () => {
    expect(testRaceDeps({ __TEST_LOCAL_RACE_CREWS: 6 })).toBeNull();
    expect(testRaceDeps({ __PLAYWRIGHT_TESTING: true })).toBeNull();
    expect(testRaceDeps({ __PLAYWRIGHT_TESTING: true, __TEST_LOCAL_RACE_CREWS: '6' })).toBeNull();
    expect(testRaceDeps(undefined)).toBeNull();
  });

  it('gives a races API whose bots enter a regatta made in the lobby', async () => {
    const deps = testRaceDeps({ __PLAYWRIGHT_TESTING: true, __TEST_LOCAL_RACE_CREWS: 6 });
    expect(deps?.api).toBeTruthy();
    expect(deps?.connect).toBeTruthy();
    const race = await Effect.runPromise(
      deps!.api!.create({ kind: 'regatta', routeId: 'r-1', routeName: 'Lake', distanceM: 1000, handicaps: false }),
    );
    expect(race.entries).toHaveLength(5);
    expect(race.entries.every((e) => e.name.startsWith('Bot '))).toBe(true);
  });
});
