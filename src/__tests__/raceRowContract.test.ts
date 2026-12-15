// #1410 (RR-13) FR5 — the nightly intervals.icu contract job uploads
// `race-row.fit` under the app's name for it and reads the activity back.
// This drives the pure checker with the committed expectation (which must
// pass when the account echoes it) and with broken read-backs.
import { describe, it, expect } from 'vitest';
import expected from './__fixtures__/race-row.json';
import { raceRowProblems } from '../../scripts/race-row-contract.mjs';

describe('race-row contract (#1410 RR-13 FR5)', () => {
  const laps = expected.laps.map((l) => ({ ...l }));

  it('passes when the account keeps the name, the lap count and the laps', () => {
    expect(raceRowProblems(expected, { name: expected.name, icu_lap_count: 3 }, laps)).toEqual([]);
  });

  it('passes when intervals.icu leaves out the lap count', () => {
    expect(raceRowProblems(expected, { name: expected.name }, laps)).toEqual([]);
  });

  it('fails when the row lost its race name', () => {
    expect(raceRowProblems(expected, { name: 'Charles River', icu_lap_count: 3 }, laps)).toEqual([
      `name is "Charles River", expected "${expected.name}"`,
    ]);
  });

  it('fails when the laps were merged', () => {
    const problems = raceRowProblems(expected, { name: expected.name, icu_lap_count: 1 }, [
      { distance: 5000, elapsedSeconds: 1250 },
    ]);
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/icu_lap_count is 1, expected 3/);
    expect(problems[1]).toMatch(/stored laps/);
  });

  it('fails when the activity cannot be read back', () => {
    expect(raceRowProblems(expected, null, null)).toEqual(['the activity could not be read back']);
  });
});
