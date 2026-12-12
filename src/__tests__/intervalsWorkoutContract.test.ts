// #1139 FR6 (D3: repo fixture + nightly live check) — the nightly
// intervals.icu contract job pushes the committed RV-20 test workout as a
// planned event, reads it back, and checks the workout_doc intervals.icu
// built has the shape the app's adapter expects. This tests the pure
// checker against the committed fixture (which must pass) and broken copies.
import { describe, it, expect } from 'vitest';
import fixture from './fixtures/intervals-icu/rv20-rate-cap-4x500.event.json';
// @ts-expect-error — plain .mjs script module, no type declarations.
import { checkRv20WorkoutDoc, rv20EventPayload } from '../../scripts/intervals-workout-contract.mjs';

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
type Event = typeof fixture;

describe('intervals.icu RV-20 workout contract checker', () => {
  it('accepts the committed fixture', () => {
    expect(checkRv20WorkoutDoc(fixture)).toEqual([]);
  });

  it('flags a workout whose repeat block lost its distance step', () => {
    const broken: Event = clone(fixture);
    const reps = broken.workout_doc.steps[1] as { steps: Array<Record<string, unknown>> };
    delete reps.steps[0]!['distance'];
    reps.steps[0]!['duration'] = 110;
    expect(checkRv20WorkoutDoc(broken).join('\n')).toMatch(/500 m/);
  });

  it('flags a cadence band that came back flat or missing', () => {
    const broken: Event = clone(fixture);
    const reps = broken.workout_doc.steps[1] as { steps: Array<Record<string, unknown>> };
    delete reps.steps[0]!['cadence'];
    expect(checkRv20WorkoutDoc(broken).join('\n')).toMatch(/cadence/);
  });

  it('flags a missing workout_doc', () => {
    expect(checkRv20WorkoutDoc({ id: 1 }).length).toBeGreaterThan(0);
  });

  it('builds the event payload from the fixture: rowing WORKOUT with the text-syntax description', () => {
    const p = rv20EventPayload(fixture, '2027-01-01');
    expect(p).toMatchObject({
      category: 'WORKOUT',
      type: 'Rowing',
      name: fixture.name,
      description: fixture.description,
      start_date_local: '2027-01-01T00:00:00',
    });
  });
});
