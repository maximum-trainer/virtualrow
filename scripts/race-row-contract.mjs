// #1410 (RR-13) FR5 — what the live upload check expects of a race row once
// intervals.icu has it. Pure, so `src/__tests__/raceRowContract.test.ts` can
// drive it with the shapes intervals.icu returns.

/**
 * The checks the race-row leg makes, pure so the unit test can drive them
 * with recorded intervals.icu shapes. Returns the problems, empty when the
 * row reads back as the app meant it.
 */
export function raceRowProblems(expected, activity, storedLaps) {
  const problems = [];
  if (!activity) return ['the activity could not be read back'];
  if (activity.name !== expected.name) {
    problems.push(`name is "${activity.name}", expected "${expected.name}"`);
  }
  if (typeof activity.icu_lap_count === 'number' && activity.icu_lap_count !== expected.laps.length) {
    problems.push(`icu_lap_count is ${activity.icu_lap_count}, expected ${expected.laps.length}`);
  }
  if (storedLaps) {
    const want = JSON.stringify(expected.laps);
    const got = JSON.stringify(storedLaps);
    if (want !== got) problems.push(`stored laps are ${got}, expected ${want}`);
  }
  return problems;
}
